//! The branch picker's, changes tab's (a turn's changes too) and history
//! tab's git commands, over `vespcode_git`, for a chat's folder.

use std::collections::HashMap;
use std::path::Path;

use vespcode_proto::{GitChanges, GitCommitDetail, GitFileState, GitHistoryPage, GitRepo, RestorePreview};

use crate::err;

/// Null when `cwd` isn't in a checkout.
#[tauri::command]
pub async fn git_repo(cwd: String) -> Result<Option<GitRepo>, String> {
    vespcode_git::repo(Path::new(&cwd)).await.map_err(err)
}

#[tauri::command]
pub async fn git_switch_branch(cwd: String, name: String) -> Result<(), String> {
    vespcode_git::switch(Path::new(&cwd), &name).await.map_err(err)
}

/// Branches off `from` and checks the new branch out.
#[tauri::command]
pub async fn git_create_branch(cwd: String, name: String, from: String) -> Result<(), String> {
    vespcode_git::create(Path::new(&cwd), &name, &from).await.map_err(err)
}

#[tauri::command]
pub async fn git_delete_branch(cwd: String, name: String) -> Result<(), String> {
    vespcode_git::delete(Path::new(&cwd), &name).await.map_err(err)
}

/// The checkout's uncommitted changes as a patch; null when `cwd` isn't in one.
#[tauri::command]
pub async fn git_changes(cwd: String) -> Result<Option<GitChanges>, String> {
    vespcode_git::changes(Path::new(&cwd)).await.map_err(err)
}

/// Each uncommitted file at or under `cwd`, by its path from `cwd`; null when
/// `cwd` isn't in a checkout.
#[tauri::command]
pub async fn git_status(cwd: String) -> Result<Option<HashMap<String, GitFileState>>, String> {
    let files = vespcode_git::status_under(Path::new(&cwd)).await.map_err(err)?;
    Ok(files.map(|files| files.into_iter().collect()))
}

/// The committed (`HEAD`) text of `path` (relative to `cwd`), for the editor's
/// change marks; null when it has none.
#[tauri::command]
pub async fn git_head_text(cwd: String, path: String) -> Result<Option<String>, String> {
    crate::editor::resolve(&cwd, &path)?;
    vespcode_git::head_text(Path::new(&cwd), &path).await.map_err(err)
}

/// `limit` commits of the checkout's history from `cursor` on (every branch,
/// remote branch and tag, children first); null outside a checkout.
#[tauri::command]
pub async fn git_history(
    cwd: String,
    cursor: Option<usize>,
    limit: Option<usize>,
) -> Result<Option<GitHistoryPage>, String> {
    vespcode_git::history(
        Path::new(&cwd),
        cursor.unwrap_or(0),
        limit.unwrap_or(vespcode_git::HISTORY_DEFAULT_LIMIT),
    )
    .await
    .map_err(err)
}

/// The commits matching `query` through the whole history, a page at a time.
#[tauri::command]
pub async fn git_search_history(
    cwd: String,
    query: String,
    cursor: Option<usize>,
    limit: Option<usize>,
) -> Result<Option<GitHistoryPage>, String> {
    vespcode_git::search_history(
        Path::new(&cwd),
        &query,
        cursor.unwrap_or(0),
        limit.unwrap_or(vespcode_git::HISTORY_DEFAULT_LIMIT),
    )
    .await
    .map_err(err)
}

/// `git fetch --all`: remote branches only, never HEAD or the files.
#[tauri::command]
pub async fn git_fetch_all(cwd: String) -> Result<(), String> {
    vespcode_git::fetch_all(Path::new(&cwd)).await.map_err(err)
}

/// One commit's message and what it changed against its first parent; null
/// outside a checkout.
#[tauri::command]
pub async fn git_commit_detail(
    cwd: String,
    sha: String,
) -> Result<Option<GitCommitDetail>, String> {
    vespcode_git::commit_detail(Path::new(&cwd), &sha)
        .await
        .map_err(err)
}

/// What a chat's turn changed in its checkout, as a patch: the one
/// `message_id` replies in, else the latest (so far, while it runs); null
/// when no checkpoint of it was kept (outside a checkout).
#[tauri::command]
pub async fn git_turn_changes(
    engine: tauri::State<'_, vespcode_engine::Engine>,
    chat_id: String,
    message_id: Option<String>,
) -> Result<Option<GitChanges>, String> {
    engine.turn_changes(&chat_id, message_id.as_deref()).await.map_err(err)
}

/// Puts back what a chat's latest turn changed: every file, or only `paths`
/// (from the checkout's top folder). Returns the paths put back.
#[tauri::command]
pub async fn git_revert_turn(
    engine: tauri::State<'_, vespcode_engine::Engine>,
    chat_id: String,
    paths: Option<Vec<String>>,
) -> Result<Vec<String>, String> {
    engine.revert_turn(&chat_id, paths).await.map_err(err)
}

/// What [`git_restore_checkpoint`] would do.
#[tauri::command]
pub async fn git_restore_preview(
    engine: tauri::State<'_, vespcode_engine::Engine>,
    chat_id: String,
    prompt_id: String,
) -> Result<RestorePreview, String> {
    engine.preview_restore(&chat_id, &prompt_id).await.map_err(err)
}

/// Puts a chat's checkout back to how its prompt `prompt_id` found it.
/// Returns the paths put back.
#[tauri::command]
pub async fn git_restore_checkpoint(
    engine: tauri::State<'_, vespcode_engine::Engine>,
    chat_id: String,
    prompt_id: String,
) -> Result<Vec<String>, String> {
    engine.restore_checkpoint(&chat_id, &prompt_id).await.map_err(err)
}

/// Takes a chat's latest restore or undo back, while no turn came since.
/// Returns the paths put back.
#[tauri::command]
pub async fn git_undo_restore(
    engine: tauri::State<'_, vespcode_engine::Engine>,
    chat_id: String,
) -> Result<Vec<String>, String> {
    engine.undo_restore(&chat_id).await.map_err(err)
}
