//! Checkpoints: a checkout's working tree as it was at some moment, kept so a
//! turn's changes can be shown and the files put back later, across restarts.
//!
//! A checkpoint is `git add -A` into an index of VespCode's own, then
//! `git write-tree`. Trees carry untracked (unignored) files, so a file that
//! was already untracked when a turn started diffs as the edit it is.
//!
//! - **Objects stay in VespCode's folder.** Each repository has one store (a
//!   bare repository) under the checkpoints folder, shared by its checkouts
//!   and chats and borrowing the repository's objects as an alternate. Git
//!   writes there (`GIT_OBJECT_DIRECTORY`); the user's object database, refs
//!   and index are never touched.
//! - **Only the first is slow.** A store keeps an index per checkout, so git
//!   reads only the files changed since the last checkpoint.
//! - **The work is bounded.** Untracked files past [`MAX_UNTRACKED_FILE_BYTES`]
//!   and untracked folders past the untracked budget are left out (they never
//!   show as changes, and are never put back; tracked files always are), and a
//!   checkpoint gives up after [`CHECKPOINT_TIMEOUT`].
//!
//! Objects are kept alive by refs made only for collecting garbage
//! ([`Checkpoints::sweep`]), which is when checkpoints were dropped
//! ([`Checkpoints::mark_stale`]) or enough of it piled up. Ones borrowed from the repository aren't: if it
//! collects them (history rewritten long ago), restoring says so and touches
//! nothing.

use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt as _;
use vespcode_proto::GitChanges;

use super::{GitError, Output, branch_at, command, diff_args, git, git_blocking, killable, spawn_error, toplevel};

/// Largest untracked file a checkpoint carries; leaves room for ordinary
/// binary assets (screenshots, fonts).
const MAX_UNTRACKED_FILE_BYTES: u64 = 8 * 1024 * 1024;
/// Budget for untracked content, applied to each untracked folder on its own
/// and then to everything left. Source trees fit with room to spare; build
/// output, dependencies and datasets don't.
const MAX_UNTRACKED_FILES: usize = 10_000;
const MAX_UNTRACKED_BYTES: u64 = 256 * 1024 * 1024;
/// Past this a listing from git (untracked paths, changed paths) isn't
/// trusted to be workable.
const MAX_LISTING_BYTES: usize = 8 * 1024 * 1024;
/// Backstop for taking one (a hung mount or clean filter).
const CHECKPOINT_TIMEOUT: Duration = Duration::from_secs(120);
/// Path bytes per git invocation: Windows caps a command line at 32,767
/// UTF-16 units.
const MAX_PATH_ARGUMENT_BYTES: usize = 16 * 1024;

/// Loose objects (those starting `17`, as git samples them) past which a
/// store is worth collecting; git's own threshold, 6700 in all.
const GC_SAMPLE: usize = 27;
/// A store or index younger than this may be in use by a turn just starting;
/// so may objects (the same, as git's `gc` takes it).
const SWEEP_GRACE: Duration = Duration::from_secs(60 * 60);
const PRUNE_GRACE: &str = "--prune=1.hour.ago";
/// In a store that checkpoints were dropped from since it was last collected.
const STALE: &str = "stale";
/// An index no checkpoint has used for this long goes.
const INDEX_MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// Where a store's refs go, each named after its tree.
const REFS: &str = "refs/checkpoints/";

/// Git settings a checkpoint doesn't take from the user's. Files are stored
/// byte for byte: line-ending conversion would hand a file back with other
/// endings than it had (a repo's own `.gitattributes` still apply). The rest
/// would tie VespCode's index to the checkout's.
const CONFIG: [&str; 8] = [
    "-c",
    "core.autocrlf=false",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.untrackedCache=false",
    "-c",
    "core.splitIndex=false",
];

/// Pathspecs on stdin, NUL-separated: no argv limit, no quoting.
const FROM_STDIN: [&str; 2] = ["--pathspec-from-file=-", "--pathspec-file-nul"];

/// A path as git spells it from the root: bytes, maybe not UTF-8.
type RawPath = Vec<u8>;

/// A checkout as it was at some moment.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    /// The store's folder name, under the checkpoints folder.
    store: String,
    /// The checkout's top folder, as git prints it.
    root: String,
    /// The branch that was checked out; none on a detached HEAD.
    #[serde(default)]
    branch: Option<String>,
    tree: String,
    /// Untracked paths left out of `tree`. A checkpoint taken after this one
    /// leaves them as they are here.
    #[serde(default)]
    skipped: Vec<RawPath>,
}

impl Checkpoint {
    pub fn root(&self) -> &str {
        &self.root
    }

    pub fn branch(&self) -> Option<&str> {
        self.branch.as_deref()
    }
}

/// How much two checkpoints differ.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ChangeStats {
    pub files: u32,
    pub additions: u32,
    pub deletions: u32,
}

/// Files put back: which, and the checkout just before.
#[derive(Debug, Clone)]
pub struct Restored {
    pub before: Checkpoint,
    /// From the checkout's top folder.
    pub paths: Vec<String>,
}

/// A path two checkpoints differ in.
struct Change {
    path: RawPath,
    /// What the first has there; none when the second added it.
    old: Option<String>,
}

/// A repository's store: where its checkpoints' objects go.
#[derive(Clone)]
struct CheckpointStore {
    name: String,
    dir: PathBuf,
}

impl CheckpointStore {
    fn apply_to(&self, cmd: &mut std::process::Command) {
        // Its `info/alternates` borrows the repository's objects.
        cmd.env("GIT_OBJECT_DIRECTORY", self.dir.join("objects"));
    }

    /// The index kept for the checkout at `root`. Beside it, the tree last
    /// written from it ([`tree_file`]).
    fn index(&self, root: &str) -> PathBuf {
        self.dir.join(format!("index-{:016x}", fnv(root)))
    }

    /// A command in the checkout at `root` that reads the store's objects;
    /// in the store itself once the checkout is gone.
    fn read_command(&self, root: &str, args: &[&str]) -> std::process::Command {
        let root = Path::new(root);
        let mut cmd = if root.is_dir() {
            command(root, args)
        } else {
            let mut full = vec!["--git-dir=."];
            full.extend(args);
            command(&self.dir, &full)
        };
        self.apply_to(&mut cmd);
        cmd
    }

    /// Whether any of `objects` can't be read.
    async fn missing(&self, root: &str, objects: &[String]) -> Result<bool, GitError> {
        if objects.is_empty() {
            return Ok(false);
        }
        let cmd = self.read_command(root, &["cat-file", "--batch-check"]);
        let out = run_with(cmd, Some((objects.join("\n") + "\n").into_bytes())).await?.checked()?;
        Ok(out.lines().any(|line| line.ends_with(" missing")))
    }
}

/// Takes checkpoints and puts them back, keeping their objects under one folder.
pub struct Checkpoints {
    dir: PathBuf,
    /// Held while a store is made, or an index is used: one checkpoint of a
    /// checkout at a time.
    locks: Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>,
    /// The top folder of each checkout a checkpoint was taken in, by folder.
    roots: Mutex<HashMap<PathBuf, String>>,
    /// The store of each checkout's repository, by its top folder.
    stores: Mutex<HashMap<String, CheckpointStore>>,
}

impl Checkpoints {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            // Absolute: git resolves it against the checkout, not this process.
            dir: std::path::absolute(&dir).unwrap_or(dir),
            locks: Mutex::default(),
            roots: Mutex::default(),
            stores: Mutex::default(),
        }
    }

    /// The checkout `cwd` is in, as it is now; `None` outside a checkout.
    pub async fn take(&self, cwd: &Path) -> Result<Option<Checkpoint>, GitError> {
        let Some(root) = self.root_of(cwd).await? else {
            return Ok(None);
        };
        self.write(root, None).await.map(Some)
    }

    /// [`toplevel`], remembered while the checkout is still there.
    async fn root_of(&self, cwd: &Path) -> Result<Option<String>, GitError> {
        let known = self.roots.lock().unwrap_or_else(PoisonError::into_inner).get(cwd).cloned();
        if let Some(root) = known
            && cwd.is_dir()
            && Path::new(&root).join(".git").exists()
        {
            return Ok(Some(root));
        }
        let root = toplevel(cwd).await?;
        let mut roots = self.roots.lock().unwrap_or_else(PoisonError::into_inner);
        match &root {
            Some(root) => roots.insert(cwd.to_path_buf(), root.clone()),
            None => roots.remove(cwd),
        };
        Ok(root)
    }

    /// The checkout `base` is of, as it is now. What either leaves out stays
    /// as it is in `base`, so a folder that crossed the budget since doesn't
    /// show as thousands of added or deleted files.
    pub async fn take_after(&self, base: &Checkpoint) -> Result<Checkpoint, GitError> {
        self.write(base.root.clone(), Some(base)).await
    }

    /// What changed between two checkpoints of a checkout, as one patch, but
    /// for the paths in `except`.
    pub async fn diff(&self, from: &Checkpoint, to: &Checkpoint, except: &[String]) -> Result<GitChanges, GitError> {
        let store = self.store_of(from)?;
        let excluded = excluding(except);
        let mut args = diff_args(&[&from.tree, &to.tree, "--"]);
        args.extend(excluded.iter().map(String::as_str));
        let patch = stdout_of(store.read_command(&from.root, &args)).await?;
        Ok(GitChanges {
            root: from.root.clone(),
            patch: String::from_utf8_lossy(&patch).into_owned(),
            skipped: 0,
        })
    }

    /// How much changed between them, counted as [`Checkpoints::diff`] shows it.
    pub async fn stats(&self, from: &Checkpoint, to: &Checkpoint, except: &[String]) -> Result<ChangeStats, GitError> {
        if from.tree == to.tree {
            return Ok(ChangeStats::default());
        }
        let store = self.store_of(from)?;
        let excluded = excluding(except);
        let mut args = vec!["diff", "--no-ext-diff", "--find-renames", "--numstat", &from.tree, &to.tree, "--"];
        args.extend(excluded.iter().map(String::as_str));
        let out = stdout_of(store.read_command(&from.root, &args)).await?;
        let mut stats = ChangeStats::default();
        for line in String::from_utf8_lossy(&out).lines() {
            // `-` for a binary file.
            let mut counts = line.split('\t').map(|n| n.parse::<u32>().unwrap_or(0));
            stats.files += 1;
            stats.additions += counts.next().unwrap_or(0);
            stats.deletions += counts.next().unwrap_or(0);
        }
        Ok(stats)
    }

    /// The paths that differ between them, but for those in `except`; both
    /// sides of a rename.
    pub async fn changed_paths(
        &self,
        from: &Checkpoint,
        to: &Checkpoint,
        except: &[String],
    ) -> Result<Vec<String>, GitError> {
        let changes = self.changes(from, to).await?;
        let paths = changes.iter().map(|c| String::from_utf8_lossy(&c.path).into_owned());
        Ok(paths.filter(|p| !except.contains(p)).collect())
    }

    /// What [`Checkpoints::restore`] would do to the checkout, as a patch.
    pub async fn preview(&self, to: &Checkpoint) -> Result<GitChanges, GitError> {
        let now = self.take_after(to).await?;
        self.diff(&now, to, &[]).await
    }

    /// The branch checked out now where `checkpoint` was taken.
    pub async fn branch_now(&self, checkpoint: &Checkpoint) -> Result<Option<String>, GitError> {
        branch_at(Path::new(&checkpoint.root)).await
    }

    /// Puts the checkout's files back as they were at `to`: every path that
    /// differs, or only those in `only` (from the root; give both sides of a
    /// rename). A file added since is deleted, with the folders that leaves
    /// empty; any other is written back. The index and HEAD are left alone,
    /// as are submodules and paths the checkpoint left out.
    pub async fn restore(&self, to: &Checkpoint, only: Option<&[String]>) -> Result<Restored, GitError> {
        let store = self.store_of(to)?;
        let root = Path::new(&to.root);
        let before = self.take_after(to).await?;
        let wanted: Option<HashSet<&str>> = only.map(|p| p.iter().map(String::as_str).collect());
        let (mut added, mut changed, mut objects) = (Vec::new(), Vec::new(), Vec::new());
        for change in self.changes(to, &before).await? {
            let path = String::from_utf8_lossy(&change.path).into_owned();
            if wanted.as_ref().is_some_and(|w| !w.contains(path.as_str())) {
                continue;
            }
            match change.old {
                None => added.push(path),
                Some(object) => {
                    changed.push(change.path);
                    objects.push(object);
                }
            }
        }
        // Before anything is touched: everything to write back is there.
        if store.missing(&to.root, &objects).await? {
            return Err(GitError::Failed(
                "Some of these files' earlier contents are gone from the repository, so they can't be restored.".into(),
            ));
        }

        // Deletions first: a file since turned into a folder needs the folder
        // gone before it can come back.
        let delete_root = root.to_path_buf();
        let deleted = added.clone();
        tokio::task::spawn_blocking(move || remove_added(&delete_root, &deleted))
            .await
            .map_err(|e| GitError::Failed(format!("Restoring files: {e}")))??;

        let mut paths = added;
        if !changed.is_empty() {
            let index = store.dir.join(format!("restore-{}", uuid::Uuid::new_v4()));
            let written = write_back(root, &store, &index, &to.tree, &changed).await;
            let _ = tokio::fs::remove_file(&index).await;
            written?;
            paths.extend(changed.iter().map(|p| String::from_utf8_lossy(p).into_owned()));
        }
        paths.sort();
        Ok(Restored { before, paths })
    }

    /// Notes that `dropped` aren't wanted any more: the next sweep collects
    /// what only they used.
    pub fn mark_stale<'a>(&self, dropped: impl IntoIterator<Item = &'a Checkpoint>) {
        let stores: HashSet<&str> = dropped.into_iter().map(|c| c.store.as_str()).collect();
        for store in stores {
            let dir = self.dir.join(store);
            if dir.is_dir()
                && let Err(error) = std::fs::write(dir.join(STALE), "")
            {
                eprintln!("[git] marking {}: {error}", dir.display());
            }
        }
    }

    /// Deletes the stores none of `live` (every checkpoint still wanted) is
    /// in, and collects the others' garbage when some were dropped, or
    /// there's enough of it. For the start of a launch, before any checkpoint
    /// is taken; blocking.
    pub fn sweep(&self, live: &[Checkpoint]) {
        let mut trees: HashMap<&str, HashSet<String>> = HashMap::new();
        for checkpoint in live {
            trees.entry(&checkpoint.store).or_default().insert(checkpoint.tree.clone());
        }
        // Before the first collection, which turns may start during: what the
        // indexes name is taken to be there, and goes in their checkpoints.
        for (store, trees) in &mut trees {
            trees.extend(index_trees(&self.dir.join(store)));
        }
        let Ok(entries) = std::fs::read_dir(&self.dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            match entry.file_name().to_str().and_then(|name| trees.get(name)) {
                Some(trees) => {
                    sweep_indexes(&path);
                    if let Err(error) = collect(&path, trees) {
                        eprintln!("[git] collecting {}: {error}", path.display());
                    }
                }
                None if older_than(&path, SWEEP_GRACE) => {
                    let _ = std::fs::remove_dir_all(&path);
                }
                None => {}
            }
        }
    }

    /// The store `checkpoint` is in.
    fn store_of(&self, checkpoint: &Checkpoint) -> Result<CheckpointStore, GitError> {
        let dir = self.dir.join(&checkpoint.store);
        if !dir.is_dir() {
            return Err(GitError::Failed("This checkpoint is gone.".into()));
        }
        Ok(CheckpointStore {
            name: checkpoint.store.clone(),
            dir,
        })
    }

    /// The store for the checkout at `root`, made if it's new; remembered
    /// while it's there.
    async fn store(&self, root: &str) -> Result<CheckpointStore, GitError> {
        let known = self.stores.lock().unwrap_or_else(PoisonError::into_inner).get(root).cloned();
        if let Some(store) = known
            && store.dir.join("objects").join("info").join("alternates").is_file()
        {
            return Ok(store);
        }
        let store = self.open_store(Path::new(root)).await?;
        self.stores
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(root.to_owned(), store.clone());
        Ok(store)
    }

    async fn open_store(&self, root: &Path) -> Result<CheckpointStore, GitError> {
        // `--git-path` resolves a linked worktree to the shared database.
        let listed = git(
            root,
            &["rev-parse", "--show-object-format", "--path-format=absolute", "--git-path", "objects"],
        )
        .await?
        .checked()?;
        let mut lines = listed.lines();
        let (Some(format), Some(objects)) = (lines.next(), lines.next().filter(|p| !p.is_empty())) else {
            return Err(GitError::Failed("Git didn't say where its objects are.".into()));
        };
        let name = format!("{:016x}", fnv(objects));
        let dir = self.dir.join(&name);
        let info = dir.join("objects").join("info");
        let alternates = info.join("alternates");
        let lock = self.lock(&dir);
        let _held = lock.lock().await;
        // Written last: a store without it wasn't finished.
        if !alternates.is_file() {
            tokio::fs::create_dir_all(&dir).await.map_err(io_error)?;
            let format = format!("--object-format={format}");
            let mut args = vec!["init", "--quiet", "--bare", "--template="];
            if format != "--object-format=sha1" {
                args.push(&format);
            }
            git(&dir, &args).await?.checked()?;
            tokio::fs::create_dir_all(&info).await.map_err(io_error)?;
            let line = format!("{}\n", alternate_line(objects));
            tokio::fs::write(&alternates, line).await.map_err(io_error)?;
        }
        Ok(CheckpointStore { name, dir })
    }

    /// The lock on a store or an index.
    fn lock(&self, path: &Path) -> Arc<tokio::sync::Mutex<()>> {
        let mut locks = self.locks.lock().unwrap_or_else(PoisonError::into_inner);
        locks.entry(path.to_path_buf()).or_default().clone()
    }

    async fn write(&self, root: String, base: Option<&Checkpoint>) -> Result<Checkpoint, GitError> {
        let store = match base {
            Some(base) => self.store_of(base)?,
            None => self.store(&root).await?,
        };
        let index = store.index(&root);
        let lock = self.lock(&index);
        let _held = lock.lock().await;
        // Its git children are killed on drop, so timing out stops them too.
        let taken = Box::pin(write_tree(&store, &index, &root, base));
        let (tree, skipped) = match tokio::time::timeout(CHECKPOINT_TIMEOUT, taken).await {
            Ok(result) => result?,
            Err(_) => {
                return Err(GitError::Failed(format!(
                    "The checkpoint took over {}s.",
                    CHECKPOINT_TIMEOUT.as_secs()
                )));
            }
        };
        Ok(Checkpoint {
            branch: branch_at(Path::new(&root)).await?,
            store: store.name,
            root,
            tree,
            skipped,
        })
    }

    /// The paths that differ between two checkpoints, submodules aside (their
    /// commits are theirs).
    async fn changes(&self, from: &Checkpoint, to: &Checkpoint) -> Result<Vec<Change>, GitError> {
        if from.tree == to.tree {
            return Ok(Vec::new());
        }
        let store = self.store_of(from)?;
        let args = ["diff", "--no-ext-diff", "--no-renames", "--raw", "--no-abbrev", "-z", &from.tree, &to.tree, "--"];
        let bytes = stdout_of(store.read_command(&from.root, &args)).await?;
        if bytes.len() > MAX_LISTING_BYTES {
            return Err(GitError::Failed("Too many files changed to put back.".into()));
        }
        let mut changes = Vec::new();
        for [meta, path] in split_nul(&bytes).as_chunks::<2>().0 {
            // `:<old mode> <new mode> <old object> <new object> <status>`
            let meta = String::from_utf8_lossy(meta);
            let fields: Vec<&str> = meta.trim_start_matches(':').split(' ').collect();
            let [old_mode, new_mode, old, _, _] = fields[..] else {
                return Err(GitError::Failed("Git listed the changes unreadably.".into()));
            };
            if [old_mode, new_mode].contains(&"160000") {
                continue;
            }
            changes.push(Change {
                path: path.clone(),
                old: (old_mode != "000000").then(|| old.to_owned()),
            });
        }
        Ok(changes)
    }
}

/// Writes `paths` in the checkout as `tree` has them, through an index of
/// their own.
async fn write_back(
    root: &Path,
    store: &CheckpointStore,
    index: &Path,
    tree: &str,
    paths: &[RawPath],
) -> Result<(), GitError> {
    index_git(root, store, index, &["read-tree", tree], None).await?.checked()?;
    let listed = nul_separated("", paths);
    index_git(root, store, index, &["checkout-index", "--force", "-z", "--stdin"], Some(listed))
        .await?
        .checked()?;
    Ok(())
}

/// Deletes the files added under `root`, then the folders that left empty
/// (never `root` itself). A file already gone is fine.
fn remove_added(root: &Path, paths: &[String]) -> Result<(), GitError> {
    let mut parents = HashSet::new();
    for path in paths {
        let full = root.join(path);
        match std::fs::symlink_metadata(&full) {
            Ok(meta) if meta.is_dir() => continue,
            Ok(_) => {}
            Err(_) => continue,
        }
        if let Err(e) = std::fs::remove_file(&full) {
            return Err(GitError::Failed(format!("Couldn't delete {path}: {e}")));
        }
        let mut dir = Path::new(path).parent();
        while let Some(d) = dir.filter(|d| !d.as_os_str().is_empty()) {
            parents.insert(d.to_path_buf());
            dir = d.parent();
        }
    }
    // Deepest first, so a parent is empty once its children went.
    let mut parents: Vec<PathBuf> = parents.into_iter().collect();
    parents.sort_by_key(|p| std::cmp::Reverse(p.components().count()));
    for dir in parents {
        // Fails on a folder with anything left in it: kept.
        let _ = std::fs::remove_dir(root.join(dir));
    }
    Ok(())
}

/// The checkout at `root` as a tree, and the untracked paths left out of it.
/// The index must be the caller's alone.
async fn write_tree(
    store: &CheckpointStore,
    index: &Path,
    root: &str,
    base: Option<&Checkpoint>,
) -> Result<(String, Vec<RawPath>), GitError> {
    let root = Path::new(root);
    let mut skipped = untracked_to_skip(root).await?;
    if let Some(base) = base {
        let known: HashSet<&[u8]> = skipped.iter().map(Vec::as_slice).collect();
        let inherited: Vec<RawPath> = base.skipped.iter().filter(|p| !known.contains(p.as_slice())).cloned().collect();
        skipped.extend(inherited);
    }
    // Left by a git that was killed.
    let stale_lock = index.with_extension("lock");
    let _ = tokio::fs::remove_file(&stale_lock).await;
    let kept = index.is_file();
    let base_tree = base.map(|b| b.tree.as_str());
    let tree = match fill_index(store, index, root, base_tree, &skipped).await {
        // The index kept may be damaged, or name objects since collected:
        // once more from nothing.
        Err(_) if kept => {
            let _ = tokio::fs::remove_file(index).await;
            let _ = tokio::fs::remove_file(&stale_lock).await;
            fill_index(store, index, root, base_tree, &skipped).await?
        }
        result => result?,
    };
    tokio::fs::write(tree_file(index), &tree).await.map_err(io_error)?;
    Ok((tree, skipped))
}

async fn fill_index(
    store: &CheckpointStore,
    index: &Path,
    root: &Path,
    base: Option<&str>,
    skipped: &[RawPath],
) -> Result<String, GitError> {
    match base {
        // Exactly the base; `-m` keeps what the index knows of files it has
        // the same (so they needn't be read again), `-i` leaves the checkout
        // out of it.
        Some(tree) => {
            index_git(root, store, index, &["read-tree", "-i", "-m", tree], None).await?.checked()?;
        }
        // What the last checkpoint had and a new one wouldn't.
        None if index.is_file() => {
            drop_ignored(store, index, root).await?;
            if !skipped.is_empty() {
                let mut args = vec!["rm", "-r", "--cached", "--force", "--quiet", "--ignore-unmatch"];
                args.extend(FROM_STDIN);
                let specs = nul_separated(":(top,literal)", skipped);
                index_git(root, store, index, &args, Some(specs)).await?.checked()?;
            }
        }
        None => {}
    }
    let mut specs = b".\0".to_vec();
    specs.extend(nul_separated(":(top,exclude,literal)", skipped));
    let mut args = vec!["add", "-A", "--ignore-errors"];
    args.extend(FROM_STDIN);
    index_git(root, store, index, &args, Some(specs)).await?.checked()?;
    let tree = index_git(root, store, index, &["write-tree"], None).await?.checked()?;
    Ok(tree.trim().to_owned())
}

/// Takes out of the index the files ignored since they went in, but for those
/// the checkout itself tracks.
async fn drop_ignored(store: &CheckpointStore, index: &Path, root: &Path) -> Result<(), GitError> {
    let list = ["ls-files", "--cached", "--ignored", "--exclude-standard", "-z"];
    let mut cmd = command(root, &list);
    cmd.env("GIT_INDEX_FILE", index);
    let ignored = split_nul(&stdout_of(cmd).await?);
    if ignored.is_empty() {
        return Ok(());
    }
    let tracked: HashSet<RawPath> = split_nul(&stdout_of(command(root, &list)).await?).into_iter().collect();
    let dropped: Vec<RawPath> = ignored.into_iter().filter(|p| !tracked.contains(p)).collect();
    if !dropped.is_empty() {
        let args = ["update-index", "--force-remove", "-z", "--stdin"];
        let paths = nul_separated("", &dropped);
        index_git(root, store, index, &args, Some(paths)).await?.checked()?;
    }
    Ok(())
}

/// Runs git on one of the store's indexes and its objects, `stdin` piped in.
async fn index_git(
    root: &Path,
    store: &CheckpointStore,
    index: &Path,
    args: &[&str],
    stdin: Option<Vec<u8>>,
) -> Result<Output, GitError> {
    let mut full = CONFIG.to_vec();
    full.extend(args);
    let mut cmd = command(root, &full);
    cmd.env("GIT_INDEX_FILE", index);
    store.apply_to(&mut cmd);
    run_with(cmd, stdin).await
}

pub(crate) async fn run_with(mut cmd: std::process::Command, stdin: Option<Vec<u8>>) -> Result<Output, GitError> {
    if stdin.is_some() {
        cmd.stdin(Stdio::piped());
    }
    let mut child = killable(cmd).spawn().map_err(spawn_error)?;
    // Fed while its output is read: either pipe can fill up.
    let pipe = child.stdin.take();
    let feed = async {
        if let (Some(mut pipe), Some(input)) = (pipe, stdin) {
            pipe.write_all(&input).await?;
            pipe.shutdown().await?;
        }
        Ok(())
    };
    let (fed, out) = tokio::join!(feed, child.wait_with_output());
    let out = Output::from(out.map_err(spawn_error)?);
    // A short pathspec list would drop exclusions: a failed write fails, if
    // git didn't say why itself.
    if out.ok() {
        fed.map_err(io_error)?;
    }
    Ok(out)
}

/// A store's indexes (and their trees) unused for long, and those a restore
/// left behind.
fn sweep_indexes(store: &Path) {
    let Ok(entries) = std::fs::read_dir(store) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let max_age = if name.starts_with("index-") {
            INDEX_MAX_AGE
        } else if name.starts_with("restore-") {
            SWEEP_GRACE
        } else {
            continue;
        };
        if older_than(&entry.path(), max_age) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Where the tree last written from `index` is kept.
fn tree_file(index: &Path) -> PathBuf {
    index.with_extension("tree")
}

/// The trees last written from a store's indexes.
fn index_trees(store: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(store) else {
        return Vec::new();
    };
    let paths = entries.flatten().map(|e| e.path());
    paths
        .filter(|p| p.extension().is_some_and(|e| e == "tree"))
        .filter_map(|p| std::fs::read_to_string(p).ok())
        .filter(|tree| !tree.is_empty())
        .collect()
}

/// Collects a store's garbage, all but `trees`, when some were dropped or
/// there's enough of it.
fn collect(store: &Path, trees: &HashSet<String>) -> Result<(), GitError> {
    let stale = store.join(STALE);
    // Dropped just now, its objects may still be too young to go: later.
    let dropped = older_than(&stale, SWEEP_GRACE);
    let loose = std::fs::read_dir(store.join("objects").join("17")).map_or(0, Iterator::count);
    if !dropped && loose <= GC_SAMPLE {
        return Ok(());
    }
    if dropped {
        // First, so one dropped meanwhile marks it again.
        std::fs::remove_file(&stale).map_err(io_error)?;
    }
    let collected = collect_now(store, trees);
    if dropped && collected.is_err() {
        let _ = std::fs::write(&stale, "");
    }
    collected
}

fn collect_now(store: &Path, trees: &HashSet<String>) -> Result<(), GitError> {
    let trees: HashSet<&str> = trees.iter().map(String::as_str).collect();
    // Refs to exactly the trees wanted; one that's gone can't have one.
    let listed = git_blocking(store, &["--git-dir=.", "for-each-ref", "--format=%(objectname)", REFS])?.checked()?;
    let refs: HashSet<&str> = listed.lines().collect();
    let mut updates = String::new();
    for tree in refs.difference(&trees) {
        updates += &format!("delete {REFS}{tree}\n");
    }
    for tree in trees.difference(&refs) {
        if git_blocking(store, &["--git-dir=.", "cat-file", "-e", tree])?.ok() {
            updates += &format!("create {REFS}{tree} {tree}\n");
        }
    }
    if !updates.is_empty() {
        let mut cmd = command(store, &["--git-dir=.", "update-ref", "--stdin"]);
        cmd.stdin(Stdio::piped());
        let mut child = cmd.spawn().map_err(spawn_error)?;
        if let Some(mut pipe) = child.stdin.take() {
            std::io::Write::write_all(&mut pipe, updates.as_bytes()).map_err(io_error)?;
        }
        Output::from(child.wait_with_output().map_err(spawn_error)?).checked()?;
    }
    git_blocking(store, &["--git-dir=.", "-c", "gc.autoDetach=false", "gc", "--quiet", PRUNE_GRACE])?.checked()?;
    Ok(())
}

fn older_than(path: &Path, age: Duration) -> bool {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .is_ok_and(|at| SystemTime::now().duration_since(at).is_ok_and(|d| d > age))
}

fn io_error(e: std::io::Error) -> GitError {
    GitError::Failed(format!("Checkpoint: {e}"))
}

/// A folder as a line of `info/alternates`, where one starting with `"` is
/// read as a C-quoted path and one starting with `#` as a comment.
fn alternate_line(dir: &str) -> String {
    if dir.starts_with(['"', '#']) {
        format!("\"{}\"", dir.replace('\\', "\\\\").replace('"', "\\\""))
    } else {
        dir.to_owned()
    }
}

/// Pathspecs leaving `paths` out.
fn excluding(paths: &[String]) -> Vec<String> {
    paths.iter().map(|p| format!(":(top,exclude,literal){p}")).collect()
}

/// `paths`, each after `prefix` and ended by a NUL.
fn nul_separated(prefix: &str, paths: &[RawPath]) -> Vec<u8> {
    let mut out = Vec::new();
    for path in paths {
        out.extend_from_slice(prefix.as_bytes());
        out.extend_from_slice(path);
        out.push(0);
    }
    out
}

/// FNV-1a: names on disk, so the same in every build.
fn fnv(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

/// Runs `cmd` for its raw stdout (paths may not be UTF-8), or the error git printed.
async fn stdout_of(cmd: std::process::Command) -> Result<Vec<u8>, GitError> {
    let out = killable(cmd).output().await.map_err(spawn_error)?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(Output::from(out).error())
    }
}

#[cfg(unix)]
fn path_argument(path: &[u8]) -> OsString {
    use std::os::unix::ffi::OsStringExt as _;
    OsString::from_vec(path.to_vec())
}

#[cfg(not(unix))]
fn path_argument(path: &[u8]) -> OsString {
    OsString::from(String::from_utf8_lossy(path).into_owned())
}

/// `paths` in consecutive batches of at most `budget` bytes (a NUL each); a
/// path over budget is a batch of its own.
fn path_batches(paths: &[Vec<u8>], budget: usize) -> Vec<&[Vec<u8>]> {
    let mut batches = Vec::new();
    let mut start = 0;
    let mut bytes = 0;
    for (i, path) in paths.iter().enumerate() {
        let cost = path.len() + 1;
        if i > start && bytes + cost > budget {
            batches.push(&paths[start..i]);
            start = i;
            bytes = 0;
        }
        bytes += cost;
    }
    if start < paths.len() {
        batches.push(&paths[start..]);
    }
    batches
}

/// The untracked paths `git add` has to leave out, as git spells them from
/// the root.
///
/// Git lists untracked content as units: a file, or a wholly untracked
/// folder. A folder over the budget goes whole (a build tree is useless in
/// part); inside the folders that fit, and among loose files, only files past
/// [`MAX_UNTRACKED_FILE_BYTES`] go. If the rest is still over budget, the
/// largest units go until it fits.
async fn untracked_to_skip(root: &Path) -> Result<Vec<RawPath>, GitError> {
    let out = stdout_of(command(
        root,
        &["ls-files", "--others", "--exclude-standard", "--directory", "-z"],
    ))
    .await?;
    if out.len() > MAX_LISTING_BYTES {
        return Err(GitError::Failed("Too many untracked paths to snapshot.".into()));
    }
    let units = split_nul(&out);
    if units.is_empty() {
        return Ok(Vec::new());
    }

    // Measure folders with a walk that stops at the budget before asking git
    // to list them: git lists a folder in full, which takes seconds on a
    // build tree. The walk runs on a blocking thread that outlives this
    // future if the snapshot times out; the flag stops it.
    let stop = Arc::new(AtomicBool::new(false));
    let _stop_walk = StopOnDrop(stop.clone());
    let walk_root = root.to_path_buf();
    let (mut skipped, dirs, files) = tokio::task::spawn_blocking(move || triage_units(&walk_root, units, &stop))
        .await
        .map_err(|e| GitError::Failed(format!("Untracked walk: {e}")))?;

    // Files inside the folders that fit, in git's own spelling: only git
    // knows which are ignored, and the names go back to git as pathspecs.
    let mut measured: Vec<Unit> = files
        .into_iter()
        .map(|path| Unit {
            files: vec![path.clone()],
            path,
        })
        .collect();
    let dir_units: HashMap<Vec<u8>, usize> = dirs
        .iter()
        .enumerate()
        .map(|(i, dir)| (dir.clone(), measured.len() + i))
        .collect();
    measured.extend(dirs.iter().map(|dir| Unit {
        path: dir.clone(),
        files: Vec::new(),
    }));
    for batch in path_batches(&dirs, MAX_PATH_ARGUMENT_BYTES) {
        let mut cmd = command(
            root,
            &["--literal-pathspecs", "ls-files", "--others", "--exclude-standard", "-z", "--"],
        );
        cmd.args(batch.iter().map(|dir| path_argument(dir)));
        let out = stdout_of(cmd).await?;
        if out.len() > MAX_LISTING_BYTES {
            // Too much to measure: leave every folder out, keep the loose files.
            skipped.extend(dirs);
            return Ok(skipped);
        }
        for file in split_nul(&out) {
            // Untracked units never nest: the file belongs to the one listed
            // folder among its ancestors.
            let owner = file
                .iter()
                .enumerate()
                .filter(|(_, b)| **b == b'/')
                .find_map(|(end, _)| dir_units.get(&file[..=end]));
            if let Some(&owner) = owner {
                measured[owner].files.push(file);
            }
        }
    }

    let stat_root = root.to_path_buf();
    let (oversized, excess) = tokio::task::spawn_blocking(move || fit_units(&stat_root, measured))
        .await
        .map_err(|e| GitError::Failed(format!("Untracked stat: {e}")))?;
    skipped.extend(oversized);
    skipped.extend(excess);
    Ok(skipped)
}

struct StopOnDrop(Arc<AtomicBool>);

impl Drop for StopOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}


/// An untracked unit (a loose file, or a wholly untracked folder) and the
/// files in it.
struct Unit {
    path: RawPath,
    files: Vec<RawPath>,
}

fn split_nul(bytes: &[u8]) -> Vec<RawPath> {
    bytes
        .split(|b| *b == 0)
        .filter(|p| !p.is_empty())
        .map(<[u8]>::to_vec)
        .collect()
}

/// Sorts untracked units into folders over budget (skipped whole), folders
/// that fit, and loose files. Git ends a folder with a slash.
fn triage_units(root: &Path, units: Vec<RawPath>, stop: &AtomicBool) -> (Vec<RawPath>, Vec<RawPath>, Vec<RawPath>) {
    let mut skipped = Vec::new();
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    for unit in units {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        if !unit.ends_with(b"/") {
            files.push(unit);
        } else if dir_exceeds_budget(&root.join(path_argument(&unit))) {
            skipped.push(unit);
        } else {
            dirs.push(unit);
        }
    }
    (skipped, dirs, files)
}

/// True once `dir` holds more unignored content than the untracked budget.
/// Stops at the budget, so the cost is bounded. Files past the per-file cap
/// count as files but not bytes: they're left out one by one, and mustn't
/// condemn the folder around them.
fn dir_exceeds_budget(dir: &Path) -> bool {
    let mut files = 0usize;
    let mut bytes = 0u64;
    let walk = ignore::WalkBuilder::new(dir)
        .hidden(false)
        .ignore(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .filter_entry(|e| e.file_name() != ".git")
        .build();
    for entry in walk.flatten() {
        let Some(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            continue;
        }
        files += 1;
        if kind.is_file()
            && let Ok(meta) = entry.metadata()
            && meta.len() <= MAX_UNTRACKED_FILE_BYTES
        {
            bytes += meta.len();
        }
        if files > MAX_UNTRACKED_FILES || bytes > MAX_UNTRACKED_BYTES {
            return true;
        }
    }
    false
}

/// Files past the per-file cap, then the units to leave out so the rest fits
/// the budget: largest first, so one big folder or a pile of assets costs
/// only itself and new source files keep showing. A path gone since git
/// listed it costs nothing; `git add --ignore-errors` copes.
fn fit_units(root: &Path, units: Vec<Unit>) -> (Vec<RawPath>, Vec<RawPath>) {
    let mut oversized = Vec::new();
    // (path, files, bytes) each unit would add.
    let mut costs = Vec::with_capacity(units.len());
    for unit in units {
        let (mut files, mut bytes) = (0usize, 0u64);
        for file in unit.files {
            let Ok(meta) = std::fs::symlink_metadata(root.join(path_argument(&file))) else {
                continue;
            };
            if meta.is_file() && meta.len() > MAX_UNTRACKED_FILE_BYTES {
                oversized.push(file);
                continue;
            }
            files += 1;
            if meta.is_file() {
                bytes += meta.len();
            }
        }
        costs.push((unit.path, files, bytes));
    }
    let mut files: usize = costs.iter().map(|c| c.1).sum();
    let mut bytes: u64 = costs.iter().map(|c| c.2).sum();
    let mut excess = Vec::new();
    if files <= MAX_UNTRACKED_FILES && bytes <= MAX_UNTRACKED_BYTES {
        return (oversized, excess);
    }
    // Largest first, measured against the budget it overruns most.
    let weight =
        |f: usize, b: u64| (f as f64 / MAX_UNTRACKED_FILES as f64).max(b as f64 / MAX_UNTRACKED_BYTES as f64);
    costs.sort_by(|a, b| weight(b.1, b.2).total_cmp(&weight(a.1, a.2)));
    for (path, unit_files, unit_bytes) in costs {
        if files <= MAX_UNTRACKED_FILES && bytes <= MAX_UNTRACKED_BYTES {
            break;
        }
        files -= unit_files;
        bytes -= unit_bytes;
        // A loose file's oversized self is already left out.
        if unit_files > 0 || unit_bytes > 0 {
            excess.push(path);
        }
    }
    (oversized, excess)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    /// A repository at `<tmp>/repo` with `a.txt` committed on `main`; `None` without git.
    async fn fixture() -> Option<(tempfile::TempDir, PathBuf, Checkpoints)> {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        std::fs::write(repo.join("a.txt"), "one\ntwo\n").unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.email", "test@example.com"],
            &["config", "user.name", "Test"],
            &["config", "commit.gpgsign", "false"],
            &["config", "core.autocrlf", "false"],
            &["add", "."],
            &["commit", "-q", "-m", "first"],
        ] {
            if !git(&repo, args).await.ok()?.ok() {
                return None;
            }
        }
        let checkpoints = Checkpoints::new(dir.path().join("checkpoints"));
        Some((dir, repo, checkpoints))
    }

    impl Checkpoints {
        /// The checkout now.
        async fn now(&self, repo: &Path) -> Checkpoint {
            self.take(repo).await.unwrap().unwrap()
        }

        /// What changed in the checkout since `base`.
        async fn since(&self, base: &Checkpoint) -> GitChanges {
            let now = self.take_after(base).await.unwrap();
            self.diff(base, &now, &[]).await.unwrap()
        }
    }

    /// Every file in the checkout's object database.
    fn checkout_objects(repo: &Path) -> BTreeSet<PathBuf> {
        fn collect(dir: &Path, out: &mut BTreeSet<PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    collect(&path, out);
                } else {
                    out.insert(path);
                }
            }
        }
        let mut out = BTreeSet::new();
        collect(&repo.join(".git").join("objects"), &mut out);
        out
    }

    fn changed_paths(changes: &GitChanges) -> Vec<&str> {
        changes
            .patch
            .lines()
            .filter_map(|l| l.strip_prefix("diff --git a/"))
            .map(|l| l.split(" b/").next().unwrap())
            .collect()
    }

    fn sized_file(path: &Path, len: u64) {
        std::fs::File::create(path).and_then(|f| f.set_len(len)).unwrap();
    }

    fn read(path: PathBuf) -> String {
        std::fs::read_to_string(path).unwrap()
    }

    #[tokio::test]
    async fn diffs_without_writing_to_the_checkout() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        // Changed before: not shown.
        std::fs::write(repo.join("a.txt"), "one\ntwo\nbefore\n").unwrap();
        std::fs::write(repo.join("notes.txt"), "untracked before\n").unwrap();
        let before = checkout_objects(&repo);

        let start = checkpoints.now(&repo).await;
        assert_eq!(start.branch(), Some("main"));
        std::fs::write(repo.join("a.txt"), "one\ntwo\nbefore\nduring\n").unwrap();
        std::fs::write(repo.join("notes.txt"), "untracked before\nand during\n").unwrap();
        std::fs::write(repo.join("new.txt"), "new\n").unwrap();
        let end = checkpoints.take_after(&start).await.unwrap();
        // Later changes aren't between them.
        std::fs::write(repo.join("a.txt"), "after\n").unwrap();

        let changes = checkpoints.diff(&start, &end, &[]).await.unwrap();
        assert_eq!(changed_paths(&changes), ["a.txt", "new.txt", "notes.txt"]);
        assert!(changes.patch.contains("+during"));
        assert!(!changes.patch.contains("+before"));
        // Untracked at the start: an edit, not a new file.
        assert!(changes.patch.contains("+and during"));
        assert!(!changes.patch.contains("+untracked before"));
        let stats = checkpoints.stats(&start, &end, &[]).await.unwrap();
        assert_eq!((stats.files, stats.additions, stats.deletions), (3, 3, 0));

        let except = ["new.txt".to_owned()];
        let changes = checkpoints.diff(&start, &end, &except).await.unwrap();
        assert_eq!(changed_paths(&changes), ["a.txt", "notes.txt"]);
        assert_eq!(checkpoints.stats(&start, &end, &except).await.unwrap().files, 2);
        assert_eq!(checkpoints.changed_paths(&start, &end, &except).await.unwrap(), ["a.txt", "notes.txt"]);
        assert_eq!(checkout_objects(&repo), before, "objects leaked into the checkout");
        assert!(git(&repo, &["diff", "--cached", "--quiet"]).await.unwrap().ok());
    }

    #[tokio::test]
    async fn an_unchanged_checkout_is_the_same_tree() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        std::fs::write(repo.join("a.txt"), "dirty\n").unwrap();
        let start = checkpoints.now(&repo).await;
        assert!(checkpoints.since(&start).await.patch.is_empty());
        assert_eq!(checkpoints.now(&repo).await, start);
    }

    #[tokio::test]
    async fn any_checkpoint_is_put_back_and_forth() {
        let Some((tmp, repo, checkpoints)) = fixture().await else { return };
        std::fs::write(repo.join("b.txt"), "b\n").unwrap();
        let first = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "second\n").unwrap();
        std::fs::create_dir_all(repo.join("src/deep")).unwrap();
        std::fs::write(repo.join("src/deep/new.txt"), "new\n").unwrap();
        let second = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "third\n").unwrap();
        std::fs::remove_file(repo.join("b.txt")).unwrap();

        // Another launch: only what's on disk and in the checkpoints is left.
        let saved = serde_json::to_string(&(first, second)).unwrap();
        let (first, second): (Checkpoint, Checkpoint) = serde_json::from_str(&saved).unwrap();
        drop(checkpoints);
        let checkpoints = Checkpoints::new(tmp.path().join("checkpoints"));

        let preview = checkpoints.preview(&first).await.unwrap();
        assert_eq!(changed_paths(&preview), ["a.txt", "b.txt", "src/deep/new.txt"]);

        let restored = checkpoints.restore(&first, None).await.unwrap();
        assert_eq!(restored.paths, ["a.txt", "b.txt", "src/deep/new.txt"]);
        assert_eq!(read(repo.join("a.txt")), "one\ntwo\n");
        assert_eq!(read(repo.join("b.txt")), "b\n");
        assert!(!repo.join("src").exists(), "emptied folders go");
        assert!(checkpoints.since(&first).await.patch.is_empty());

        // Forward, to a later one.
        checkpoints.restore(&second, None).await.unwrap();
        assert_eq!(read(repo.join("a.txt")), "second\n");
        assert_eq!(read(repo.join("src/deep/new.txt")), "new\n");

        // And to before any of it.
        checkpoints.restore(&restored.before, None).await.unwrap();
        assert_eq!(read(repo.join("a.txt")), "third\n");
        assert!(!repo.join("b.txt").exists());
        assert!(git(&repo, &["diff", "--cached", "--quiet"]).await.unwrap().ok());
    }

    #[tokio::test]
    async fn one_file_is_put_back() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        let start = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "changed\n").unwrap();
        std::fs::write(repo.join("kept.txt"), "kept\n").unwrap();
        let restored = checkpoints.restore(&start, Some(&["a.txt".to_owned()])).await.unwrap();
        assert_eq!(restored.paths, ["a.txt"]);
        assert_eq!(read(repo.join("a.txt")), "one\ntwo\n");
        assert!(repo.join("kept.txt").exists());
    }

    #[tokio::test]
    async fn files_committed_since_are_put_back_too() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        let start = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "committed\n").unwrap();
        git(&repo, &["commit", "-qam", "second"]).await.unwrap().checked().unwrap();
        checkpoints.restore(&start, None).await.unwrap();
        assert_eq!(read(repo.join("a.txt")), "one\ntwo\n");
        // The commit stays.
        assert_eq!(git(&repo, &["rev-list", "--count", "HEAD"]).await.unwrap().stdout.trim(), "2");
    }

    #[tokio::test]
    async fn contents_gone_are_found_out_before_anything_is_touched() {
        let Some((tmp, repo, checkpoints)) = fixture().await else { return };
        let start = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "changed\n").unwrap();
        std::fs::write(repo.join("new.txt"), "new\n").unwrap();
        // The committed blob is the repository's, and it drops it.
        let blob = git(&repo, &["rev-parse", "HEAD:a.txt"]).await.unwrap().stdout.trim().to_owned();
        let object = repo.join(".git/objects").join(&blob[..2]).join(&blob[2..]);
        let aside = tmp.path().join("aside");
        std::fs::rename(&object, &aside).unwrap();
        assert!(checkpoints.restore(&start, None).await.is_err());
        assert_eq!(read(repo.join("a.txt")), "changed\n");
        assert!(repo.join("new.txt").exists());
        std::fs::rename(&aside, &object).unwrap();
        checkpoints.restore(&start, None).await.unwrap();
        assert!(!repo.join("new.txt").exists());
    }

    #[tokio::test]
    async fn line_endings_are_kept_whatever_autocrlf_says() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        git(&repo, &["config", "core.autocrlf", "true"]).await.unwrap().checked().unwrap();
        std::fs::write(repo.join("a.txt"), "lf\nlf\n").unwrap();
        std::fs::write(repo.join("crlf.txt"), "crlf\r\ncrlf\r\n").unwrap();
        let start = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "changed\n").unwrap();
        std::fs::write(repo.join("crlf.txt"), "changed\r\n").unwrap();
        checkpoints.restore(&start, None).await.unwrap();
        assert_eq!(std::fs::read(repo.join("a.txt")).unwrap(), b"lf\nlf\n");
        assert_eq!(std::fs::read(repo.join("crlf.txt")).unwrap(), b"crlf\r\ncrlf\r\n");
    }

    #[tokio::test]
    async fn oversized_untracked_files_are_left_out() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        std::fs::write(repo.join("grows.bin"), "small\n").unwrap();
        let start = checkpoints.now(&repo).await;
        std::fs::write(repo.join("small.txt"), "small\n").unwrap();
        sized_file(&repo.join("dump.bin"), MAX_UNTRACKED_FILE_BYTES + 1);
        sized_file(&repo.join("grows.bin"), MAX_UNTRACKED_FILE_BYTES + 1);
        assert_eq!(changed_paths(&checkpoints.since(&start).await), ["small.txt"]);

        // A later checkpoint doesn't carry what the kept index had of it.
        let later = checkpoints.now(&repo).await;
        std::fs::remove_file(repo.join("small.txt")).unwrap();
        std::fs::remove_file(repo.join("grows.bin")).unwrap();
        checkpoints.restore(&later, None).await.unwrap();
        assert!(repo.join("small.txt").exists());
        assert!(!repo.join("grows.bin").exists());
        assert!(repo.join("dump.bin").exists());
    }

    #[tokio::test]
    async fn files_ignored_since_leave_later_checkpoints() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        std::fs::create_dir(repo.join("out")).unwrap();
        std::fs::write(repo.join("out/made.txt"), "made\n").unwrap();
        checkpoints.now(&repo).await;
        // `a.txt` is tracked, so ignoring it changes nothing.
        std::fs::write(repo.join(".gitignore"), "out/\na.txt\n").unwrap();
        let start = checkpoints.now(&repo).await;
        std::fs::write(repo.join("out/made.txt"), "again\n").unwrap();
        std::fs::write(repo.join("a.txt"), "changed\n").unwrap();
        assert_eq!(changed_paths(&checkpoints.since(&start).await), ["a.txt"]);
    }

    #[tokio::test]
    async fn a_damaged_index_is_started_over() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        let start = checkpoints.now(&repo).await;
        let store = checkpoints.store_of(&start).unwrap();
        let index = store.index(&start.root);
        std::fs::write(&index, "nonsense").unwrap();
        assert_eq!(checkpoints.now(&repo).await, start);
        std::fs::write(index.with_extension("lock"), "").unwrap();
        assert_eq!(checkpoints.now(&repo).await, start);
    }

    #[tokio::test]
    async fn worktrees_share_a_store() {
        let Some((tmp, repo, checkpoints)) = fixture().await else { return };
        let tree = tmp.path().join("tree");
        let arg = tree.to_string_lossy().into_owned();
        git(&repo, &["worktree", "add", "-q", "-b", "side", &arg]).await.unwrap().checked().unwrap();
        let (main, side) = tokio::join!(checkpoints.now(&repo), checkpoints.now(&tree));
        assert_eq!(main.store, side.store);
        assert_eq!(side.branch(), Some("side"));
        std::fs::write(tree.join("a.txt"), "side\n").unwrap();
        assert!(checkpoints.since(&main).await.patch.is_empty());
        let end = checkpoints.take_after(&side).await.unwrap();
        // Its changes can be read once it's gone.
        git(&repo, &["worktree", "remove", "--force", &arg]).await.unwrap().checked().unwrap();
        assert!(checkpoints.diff(&side, &end, &[]).await.unwrap().patch.contains("+side"));
    }

    #[tokio::test]
    async fn a_plain_folder_has_no_checkpoint() {
        let dir = tempfile::tempdir().unwrap();
        if git(dir.path(), &["rev-parse", "--git-dir"]).await.is_ok_and(|o| o.ok()) {
            return;
        }
        let checkpoints = Checkpoints::new(dir.path().join("checkpoints"));
        assert!(checkpoints.take(dir.path()).await.unwrap().is_none());
    }

    /// Makes everything in `dir` two hours old.
    fn age(dir: &Path) {
        let at = SystemTime::now() - 2 * SWEEP_GRACE;
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                age(&path);
                continue;
            }
            // Git's objects are read-only.
            let mut permissions = std::fs::metadata(&path).unwrap().permissions();
            let read_only = permissions.readonly();
            #[allow(clippy::permissions_set_readonly_false)]
            permissions.set_readonly(false);
            std::fs::set_permissions(&path, permissions.clone()).unwrap();
            std::fs::File::options().write(true).open(&path).unwrap().set_modified(at).unwrap();
            permissions.set_readonly(read_only);
            std::fs::set_permissions(&path, permissions).unwrap();
        }
    }

    /// Whether the store has `object` itself.
    fn has(store: &Path, object: &str) -> bool {
        git_blocking(store, &["--git-dir=.", "cat-file", "-e", object]).unwrap().ok()
    }

    /// The object `path` is in `checkpoint`.
    fn object(store: &Path, checkpoint: &Checkpoint, path: &str) -> String {
        let spec = format!("{}:{path}", checkpoint.tree);
        git_blocking(store, &["--git-dir=.", "rev-parse", &spec]).unwrap().checked().unwrap().trim().to_owned()
    }

    #[tokio::test]
    async fn what_dropped_checkpoints_alone_used_is_collected() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        std::fs::write(repo.join("a.txt"), "dropped\n").unwrap();
        let dropped = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "live\n").unwrap();
        let live = checkpoints.now(&repo).await;
        let store = checkpoints.store_of(&live).unwrap().dir;
        let gone = object(&store, &dropped, "a.txt");
        let kept = object(&store, &live, "a.txt");

        // Nothing dropped, and little garbage: left alone.
        age(&store);
        checkpoints.sweep(std::slice::from_ref(&live));
        assert!(has(&store, &gone));
        // Dropped just now: not yet.
        checkpoints.mark_stale([&dropped]);
        checkpoints.sweep(std::slice::from_ref(&live));
        assert!(has(&store, &gone) && store.join(STALE).exists());

        age(&store);
        checkpoints.sweep(std::slice::from_ref(&live));
        assert!(!has(&store, &gone), "its space is back");
        assert!(!store.join(STALE).exists());
        assert!(has(&store, &kept));
        std::fs::write(repo.join("a.txt"), "later\n").unwrap();
        checkpoints.restore(&live, None).await.unwrap();
        assert_eq!(read(repo.join("a.txt")), "live\n");
    }

    #[tokio::test]
    async fn what_the_index_names_outlives_its_checkpoints() {
        let Some((_tmp, repo, checkpoints)) = fixture().await else { return };
        let live = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "current\n").unwrap();
        let dropped = checkpoints.now(&repo).await;
        let store = checkpoints.store_of(&live).unwrap().dir;
        let named = object(&store, &dropped, "a.txt");
        checkpoints.mark_stale([&dropped]);
        age(&store);
        checkpoints.sweep(std::slice::from_ref(&live));
        assert!(!store.join(STALE).exists());
        // The file is as the index last saw it, so git won't store it again.
        assert!(has(&store, &named));
        let next = checkpoints.now(&repo).await;
        std::fs::write(repo.join("a.txt"), "later\n").unwrap();
        checkpoints.restore(&next, None).await.unwrap();
        assert_eq!(read(repo.join("a.txt")), "current\n");
    }

    #[tokio::test]
    async fn a_store_nothing_needs_goes() {
        let Some((tmp, repo, checkpoints)) = fixture().await else { return };
        let dropped = checkpoints.now(&repo).await;
        let store = checkpoints.store_of(&dropped).unwrap().dir;
        checkpoints.sweep(&[]);
        assert!(store.is_dir(), "too young to be sure");
        checkpoints.sweep(std::slice::from_ref(&dropped));
        assert!(tmp.path().join("checkpoints").read_dir().unwrap().count() == 1);
        // Marking one that's gone makes nothing.
        std::fs::remove_dir_all(&store).unwrap();
        checkpoints.mark_stale([&dropped]);
        assert!(!store.exists());
    }

    #[test]
    fn path_batches_keep_every_path() {
        let paths: Vec<Vec<u8>> = ["aaa", "bbb", "cc", "dddddddddd", "e"]
            .iter()
            .map(|p| p.as_bytes().to_vec())
            .collect();
        let batches = path_batches(&paths, 8);
        let sizes: Vec<usize> = batches.iter().map(|b| b.len()).collect();
        assert_eq!(sizes, vec![2, 1, 1, 1]);
        assert_eq!(batches.concat(), paths);
    }
}
