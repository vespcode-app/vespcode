//! The move from Outcode, VespCode's name before 0.3: its data folder
//! (`~/.outcode`) and what the system keeps under the app's identifier
//! (`com.outcode`: the page's own storage, the window's place).
//!
//! Nothing moves unasked. The first launch that finds Outcode's folder and
//! none of VespCode's starts empty and has the page ask ([`migration_offer`]);
//! a yes is written down and the app restarts, and [`prepare`] does the move
//! on the way up, before anything is open: the window's webview holds its
//! storage from the moment it exists, and the store its database.
//!
//! `<data dir>/migration.json` says where that stands, so the question is
//! asked once. Worktrees stay where they are: git knows them by their path.

use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

const RECORD: &str = "migration.json";
/// Left behind in Outcode's folder.
const WORKTREES: &str = "worktrees";
/// Under an identifier's folders: big, rebuilt on demand, or the old app's own.
const NOT_COPIED: [&str; 7] =
    ["Cache", "Code Cache", "GPUCache", "GrShaderCache", "ShaderCache", "GraphiteDawnCache", "logs"];
/// How long the move waits on files the launch before this one (it restarts
/// into this one) hasn't let go of yet.
const PATIENCE: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Step {
    /// The page asks; with an `error`, after a move that failed.
    Offer,
    /// Yes: move on the next launch.
    Migrate,
    Done,
    Declined,
}

#[derive(Debug, Serialize, Deserialize)]
struct Record {
    step: Step,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

/// Where the move stands, for the commands.
pub struct Migration {
    data: PathBuf,
    legacy: PathBuf,
}

/// The data folder's name for `identifier`: `.vespcode`, or `.vespcode.dev`
/// for the dev config (`com.vespcode.dev`).
pub fn data_dir_name(identifier: &str) -> &'static str {
    if identifier.ends_with(".dev") { ".vespcode.dev" } else { ".vespcode" }
}

/// Run before the app is built. Offers the move when there's something to
/// move, and does it when the last launch was told to.
pub fn prepare(identifier: &str) -> Option<Migration> {
    let home = dirs::home_dir()?;
    let mut roots: Vec<PathBuf> =
        [dirs::config_dir(), dirs::data_dir(), dirs::data_local_dir()].into_iter().flatten().collect();
    // Where WKWebView keeps a page's storage.
    #[cfg(target_os = "macos")]
    roots.push(home.join("Library").join("WebKit"));
    roots.sort();
    roots.dedup();
    Some(prepare_in(&home, &roots, identifier))
}

/// [`prepare`], given the home folder and the folders (`roots`) the system
/// keeps each app's own in, by identifier.
fn prepare_in(home: &Path, roots: &[PathBuf], identifier: &str) -> Migration {
    let name = data_dir_name(identifier);
    let migration = Migration {
        data: home.join(name),
        legacy: home.join(name.replace("vespcode", "outcode")),
    };

    match migration.record().map(|r| r.step) {
        None if !migration.data.exists() && migration.legacy.is_dir() => {
            migration.write(Step::Offer, None);
        }
        Some(Step::Migrate) => {
            let legacy_identifier = identifier.replace("vespcode", "outcode");
            let moved = patiently(|| {
                copy_app_dirs(roots, &legacy_identifier, identifier)?;
                move_data(&migration.legacy, &migration.data)?;
                vespcode_store::relocate(&migration.data, &migration.legacy).map_err(io::Error::other)
            });
            match moved {
                Ok(()) => migration.write(Step::Done, None),
                Err(e) => migration.write(Step::Offer, Some(e.to_string())),
            }
        }
        _ => {}
    }
    migration
}

impl Migration {
    fn record(&self) -> Option<Record> {
        serde_json::from_slice(&fs::read(self.data.join(RECORD)).ok()?).ok()
    }

    fn write(&self, step: Step, error: Option<String>) {
        let record = Record { step, error };
        let _ = fs::create_dir_all(&self.data);
        if let Ok(text) = serde_json::to_string_pretty(&record) {
            let _ = fs::write(self.data.join(RECORD), text);
        }
    }
}

/// Retries `work` while it fails, for [`PATIENCE`]. Every step of the move
/// can be run again.
fn patiently(mut work: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    let started = Instant::now();
    loop {
        match work() {
            Err(_) if started.elapsed() < PATIENCE => std::thread::sleep(Duration::from_millis(250)),
            done => return done,
        }
    }
}

/// Moves everything in `legacy` but its worktrees into `data`, over what
/// the launch that asked left there.
fn move_data(legacy: &Path, data: &Path) -> io::Result<()> {
    let mut names: Vec<OsString> = Vec::new();
    for entry in fs::read_dir(legacy)? {
        let name = entry?.file_name();
        if name != WORKTREES {
            names.push(name);
        }
    }
    // The database first: a still running Outcode holds it open, and this
    // way the move fails there before anything has moved.
    names.sort_by_key(|name| !name.to_string_lossy().contains(".db"));

    fs::create_dir_all(data)?;
    for name in names {
        let to = data.join(&name);
        remove(&to)?;
        fs::rename(legacy.join(&name), to)?;
    }
    // Gone unless worktrees are left in it.
    let _ = fs::remove_dir(legacy);
    Ok(())
}

/// Copies the folders the system keeps for `from` (an identifier) to `to`'s:
/// the page's storage, so its projects and layout come along.
fn copy_app_dirs(roots: &[PathBuf], from: &str, to: &str) -> io::Result<()> {
    for root in roots {
        let (from, to) = (root.join(from), root.join(to));
        if from.is_dir() {
            remove(&to)?;
            copy_dir(&from, &to)?;
        }
    }
    Ok(())
}

fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let kind = entry.file_type()?;
        if kind.is_dir() {
            if !NOT_COPIED.iter().any(|skipped| name == *skipped) {
                copy_dir(&entry.path(), &to.join(name))?;
            }
        } else if kind.is_file() {
            fs::copy(entry.path(), to.join(name))?;
        }
    }
    Ok(())
}

/// Deletes a file or a folder; fine when there's neither.
fn remove(path: &Path) -> io::Result<()> {
    let removed = match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(e) => Err(e),
    };
    match removed {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// What the page asks about.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationOffer {
    /// Outcode's data folder.
    from: String,
    /// VespCode's.
    to: String,
    /// Why the last try at moving failed.
    error: Option<String>,
}

/// The move the page should ask about, if any.
#[tauri::command]
pub fn migration_offer(migration: State<'_, Option<Migration>>) -> Option<MigrationOffer> {
    let migration = migration.as_ref()?;
    let record = migration.record().filter(|r| r.step == Step::Offer)?;
    Some(MigrationOffer {
        from: migration.legacy.to_string_lossy().into_owned(),
        to: migration.data.to_string_lossy().into_owned(),
        error: record.error,
    })
}

/// The answer: `migrate` restarts the app into the move; otherwise it's
/// never asked again.
#[tauri::command]
pub fn migration_answer(app: AppHandle, migration: State<'_, Option<Migration>>, migrate: bool) {
    let Some(migration) = migration.as_ref() else { return };
    if migrate {
        migration.write(Step::Migrate, None);
        app.restart();
    }
    migration.write(Step::Declined, None);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: PathBuf, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn data_moves_over_a_fresh_folder_and_worktrees_stay() {
        let home = tempfile::tempdir().unwrap();
        let (legacy, data) = (home.path().join(".outcode"), home.path().join(".vespcode"));
        write(legacy.join("outcode.db"), "db");
        write(legacy.join("settings.json"), "old");
        write(legacy.join("themes/Ember.json"), "{}");
        write(legacy.join("worktrees/a/file"), "kept");
        write(data.join("settings.json"), "fresh");
        write(data.join("themes/Fresh.json"), "{}");
        write(data.join(RECORD), "{}");

        move_data(&legacy, &data).unwrap();

        assert_eq!(fs::read_to_string(data.join("settings.json")).unwrap(), "old");
        assert_eq!(fs::read_to_string(data.join("outcode.db")).unwrap(), "db");
        assert!(data.join("themes/Ember.json").exists());
        assert!(!data.join("themes/Fresh.json").exists());
        assert!(data.join(RECORD).exists());
        assert!(legacy.join("worktrees/a/file").exists());
        assert!(!legacy.join("settings.json").exists());

        // Again, as after a try that failed half way: nothing left to do.
        move_data(&legacy, &data).unwrap();
        assert_eq!(fs::read_to_string(data.join("settings.json")).unwrap(), "old");
    }

    #[test]
    fn a_folder_without_worktrees_is_gone_after_the_move() {
        let home = tempfile::tempdir().unwrap();
        let (legacy, data) = (home.path().join(".outcode"), home.path().join(".vespcode"));
        write(legacy.join("settings.json"), "old");
        move_data(&legacy, &data).unwrap();
        assert!(!legacy.exists());
    }

    #[test]
    fn asks_once_then_moves_on_the_launch_after_a_yes() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let roots = [home.join("AppData")];
        let (legacy, data) = (home.join(".outcode.dev"), home.join(".vespcode.dev"));
        {
            let store = vespcode_store::Store::open(&legacy).unwrap();
            store.create_chat("/a", Default::default()).unwrap();
        }
        fs::rename(legacy.join("vespcode.db"), legacy.join("outcode.db")).unwrap();
        write(roots[0].join("com.outcode.dev/EBWebView/Default/Local Storage/leveldb/1.log"), "keys");
        let step = |m: &Migration| m.record().map(|r| r.step);

        // The first launch: asks, and starts empty.
        let migration = prepare_in(home, &roots, "com.vespcode.dev");
        assert_eq!(step(&migration), Some(Step::Offer));
        assert!(vespcode_store::Store::open(&data).unwrap().chats().unwrap().is_empty());
        write(roots[0].join("com.vespcode.dev/EBWebView/fresh"), "");
        // Launched again unanswered: still asking, nothing moved.
        assert_eq!(step(&prepare_in(home, &roots, "com.vespcode.dev")), Some(Step::Offer));
        assert!(legacy.join("outcode.db").exists());

        migration.write(Step::Migrate, None);
        let migration = prepare_in(home, &roots, "com.vespcode.dev");
        assert_eq!(step(&migration), Some(Step::Done));
        assert_eq!(vespcode_store::Store::open(&data).unwrap().chats().unwrap().len(), 1);
        assert!(!legacy.exists());
        assert!(roots[0].join("com.vespcode.dev/EBWebView/Default/Local Storage/leveldb/1.log").exists());
        assert!(!roots[0].join("com.vespcode.dev/EBWebView/fresh").exists());
    }

    #[test]
    fn a_new_install_or_a_no_is_never_asked() {
        let home = tempfile::tempdir().unwrap();
        let migration = prepare_in(home.path(), &[], "com.vespcode");
        assert!(migration.record().is_none());

        write(home.path().join(".outcode/settings.json"), "{}");
        let migration = prepare_in(home.path(), &[], "com.vespcode");
        migration.write(Step::Declined, None);
        let migration = prepare_in(home.path(), &[], "com.vespcode");
        assert_eq!(migration.record().map(|r| r.step), Some(Step::Declined));
        assert!(home.path().join(".outcode/settings.json").exists());
    }

    #[test]
    fn copying_skips_caches() {
        let root = tempfile::tempdir().unwrap();
        let (from, to) = (root.path().join("com.outcode"), root.path().join("com.vespcode"));
        write(from.join("EBWebView/Default/Local Storage/leveldb/000003.log"), "keys");
        write(from.join("EBWebView/Default/Cache/data_0"), "big");
        write(from.join("logs/app.log"), "log");

        copy_dir(&from, &to).unwrap();

        assert!(to.join("EBWebView/Default/Local Storage/leveldb/000003.log").exists());
        assert!(!to.join("EBWebView/Default/Cache").exists());
        assert!(!to.join("logs").exists());
    }
}
