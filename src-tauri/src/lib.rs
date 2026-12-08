mod antigravity;
mod avatars;
mod browser;
mod chat;
mod claude;
mod codex;
mod editor;
mod file_watch;
mod files;
mod folders;
mod fonts;
mod git;
mod grok;
mod http;
mod keep_awake;
mod mcp;
#[cfg(target_os = "macos")]
mod menu;
mod migration;
mod search;
mod settings;
#[cfg(target_os = "macos")]
mod shell_path;
mod sign_in;
mod task_output;
mod terminal;
mod themes;
mod updater;
mod watch_list;

use std::path::PathBuf;

use vespcode_engine::Engine;
use tauri::Manager;
use tauri::webview::PageLoadEvent;
use tauri_plugin_window_state::StateFlags;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything else: it writes the environment, and what's started
    // later inherits it.
    // SAFETY: nothing has started a thread yet.
    #[cfg(target_os = "macos")]
    let shell_path = unsafe { shell_path::adopt() };
    let context = tauri::generate_context!();
    // Before the window and the store exist: they hold what this moves.
    let migration = migration::prepare(&context.config().identifier);
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu::build);
    builder
        // Geometry only: the saved file would otherwise also pin `decorations`
        // and visibility, so a later change to either in tauri.conf.json would
        // be overridden by whatever the last run left behind.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_log::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        // Without its click handler for links that open a new window: it's
        // injected into every webview, browser tabs' pages too, where it
        // swallowed those clicks. The page opens its own links (`openLink`).
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // A reload takes the page's channels (and so its watchers) with it.
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Started {
                let app = webview.app_handle();
                if let (Some(watches), Some(engine)) =
                    (app.try_state::<chat::Watches>(), app.try_state::<Engine>())
                {
                    watches.clear(&engine, webview.label());
                }
                if let Some(terminals) = app.try_state::<vespcode_terminal::Terminals>() {
                    terminals.kill_owned_by(webview.label());
                }
                if let Some(outputs) = app.try_state::<task_output::TaskOutputs>() {
                    outputs.stop_owned_by(webview.label());
                }
                if let Some(watches) = app.try_state::<file_watch::FileWatches>() {
                    watches.stop_owned_by(webview.label());
                }
                if let Some(browsers) = app.try_state::<browser::Browsers>() {
                    browsers.close_owned_by(app, webview.label());
                }
            }
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            if let Err(e) = &shell_path {
                log::warn!("PATH is as the system gave it: {e}");
            }
            app.manage(migration);
            let data_dir = data_dir(app)?;
            let settings_file = settings::SettingsFile::open(&data_dir)?;
            claude::configure(&settings_file.get());
            app.manage(settings_file);
            app.manage(claude::SignIns::default());
            app.manage(codex::SignIns::default());
            app.manage(antigravity::SignIns::default());
            app.manage(grok::SignIns::default());
            app.manage(themes::ThemesDir::open(data_dir.join("themes"))?);
            app.manage(updater::Updates::default());
            app.manage(avatars::Avatars::default());
            app.manage(browser::Browsers::new(&data_dir));
            let engine = chat::engine(app.handle(), &data_dir)?;
            app.manage(mcp::SecretRequests::default());
            mcp::start(app.handle(), &data_dir, &engine);
            let settings = app.state::<settings::SettingsFile>().get();
            app.manage(keep_awake::KeepAwake::start(&engine, &settings)?);
            app.manage(engine);
            app.manage(chat::Watches::default());
            app.manage(chat::DataDir(data_dir.clone()));
            app.manage(vespcode_terminal::Terminals::default());
            app.manage(task_output::TaskOutputs::default());
            app.manage(file_watch::FileWatches::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            chat::chat_create,
            chat::worktrees_default_dir,
            chat::chat_set_config,
            chat::chat_handoff,
            chat::chat_fork,
            chat::harness_catalog,
            chat::chat_send,
            chat::chat_warm,
            chat::chat_warm_new,
            chat::chat_interrupt,
            chat::chat_answer,
            chat::chat_stop_task,
            chat::chat_queue_cancel,
            chat::chat_queue_send_now,
            chat::chat_queue_reorder,
            chat::harness_commands,
            chat::attachment_save,
            chat::attachment_add,
            chat::attachment_data_url,
            chat::chat_rename,
            mcp::secret_answer,
            claude::claude_status,
            claude::claude_sign_in_start,
            claude::claude_sign_in_wait,
            claude::claude_sign_in_code,
            claude::claude_sign_in_cancel,
            claude::claude_sign_out,
            claude::claude_update,
            claude::claude_install,
            claude::claude_latest_version,
            claude::claude_usage,
            codex::codex_status,
            codex::codex_sign_in_start,
            codex::codex_sign_in_wait,
            codex::codex_sign_in_cancel,
            codex::codex_sign_out,
            codex::codex_update,
            codex::codex_install,
            codex::codex_latest_version,
            codex::codex_usage,
            antigravity::antigravity_status,
            antigravity::antigravity_sign_in_start,
            antigravity::antigravity_sign_in_wait,
            antigravity::antigravity_sign_in_code,
            antigravity::antigravity_sign_in_cancel,
            antigravity::antigravity_sign_out,
            antigravity::antigravity_update,
            antigravity::antigravity_install,
            antigravity::antigravity_latest_version,
            antigravity::antigravity_usage,
            grok::grok_status,
            grok::grok_sign_in_start,
            grok::grok_sign_in_wait,
            grok::grok_sign_in_cancel,
            grok::grok_sign_out,
            grok::grok_update,
            grok::grok_install,
            grok::grok_latest_version,
            grok::grok_usage,
            chat::chat_set_pinned,
            chat::chat_set_archived,
            chat::chat_delete,
            chat::chat_watch,
            chat::chat_watch_messages,
            chat::chat_unwatch,
            folders::folder_icon,
            git::git_repo,
            git::git_switch_branch,
            git::git_create_branch,
            git::git_delete_branch,
            git::git_changes,
            git::git_status,
            git::git_head_text,
            git::git_history,
            git::git_search_history,
            git::git_fetch_all,
            git::git_commit_detail,
            git::git_turn_changes,
            git::git_revert_turn,
            git::git_restore_preview,
            git::git_restore_checkpoint,
            git::git_undo_restore,
            avatars::git_avatars,
            editor::read_file,
            editor::read_file_bytes,
            editor::write_file,
            files::file_open,
            files::list_files,
            files::list_folder,
            files::rename_path,
            files::trash_path,
            file_watch::files_watch,
            file_watch::files_unwatch,
            search::search_text,
            settings::settings_get,
            settings::settings_update,
            settings::settings_reset,
            settings::settings_reload,
            settings::settings_path,
            settings::settings_reveal,
            terminal::terminal_spawn,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_foreground,
            terminal::terminal_kill,
            task_output::task_output_watch,
            task_output::task_output_unwatch,
            browser::browser_open,
            browser::browser_list,
            browser::browser_close,
            browser::browser_navigate,
            browser::browser_go,
            browser::browser_place,
            browser::browser_hide,
            browser::browser_freeze,
            browser::browser_set_viewport,
            browser::browser_devtools,
            browser::browser_capture,
            browser::browser_pick,
            browser::browser_pick_cancel,
            browser::browser_set_shortcuts,
            fonts::fonts_list,
            themes::themes_list,
            themes::themes_open_dir,
            updater::update_check,
            updater::update_install,
            migration::migration_offer,
            migration::migration_answer,
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| {
            // Shells get the hangup a closing terminal window gives them.
            if let tauri::RunEvent::Exit = event {
                app.state::<vespcode_terminal::Terminals>().kill_all();
            }
            // ⚠ Exiting closes Claude's stdin, and a CLI mid login refresh
            // then logs the user out: close the runs and wait it out first.
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                let engine = app.state::<Engine>();
                if engine.any_live() {
                    api.prevent_exit();
                    engine.close_all();
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        vespcode_harness::claude::settle_refresh().await;
                        app.exit(0);
                    });
                }
            }
        });
}

/// An error as a command hands it to the page.
fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// Runs `work` on a blocking thread, for a command that reads the disk.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(err)?
}

/// `~/.vespcode`, or `~/.vespcode.dev` for the dev config (`com.vespcode.dev`).
fn data_dir(app: &tauri::App) -> tauri::Result<PathBuf> {
    let dir = app.path().home_dir()?.join(migration::data_dir_name(&app.config().identifier));
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
