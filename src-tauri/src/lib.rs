pub mod modules;

use fs::to_canon;
use modules::{
    agent, chronicle, control, dap, db, fs, git, history, lsp, net, pty, secrets, shell, vibrancy,
    workspace,
};
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};
use tauri_plugin_window_state::StateFlags;

/// Drained on first read so HMR / re-mounts can't replay the launch dir.
#[derive(Default)]
struct LaunchDir(Mutex<Option<String>>);

/// Files passed via the OS "Open With" action. Drained like LaunchDir.
#[derive(Default)]
struct LaunchFiles(Mutex<Vec<String>>);

#[tauri::command]
fn get_launch_dir(state: State<'_, LaunchDir>) -> Option<String> {
    state.0.lock().expect("LaunchDir mutex poisoned").take()
}

#[tauri::command]
fn get_launch_files(state: State<'_, LaunchFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().expect("LaunchFiles mutex poisoned"))
}

enum LaunchEntry {
    Dir(std::path::PathBuf),
    File(std::path::PathBuf),
}

#[derive(Default, Debug, PartialEq)]
struct LaunchTarget {
    dir: Option<String>,
    files: Vec<String>,
}

/// First dir arg (else the first file's parent) becomes the workspace; every
/// file arg is opened. Kept free of fs/env access so it stays unit-testable.
fn resolve_launch_target(entries: Vec<LaunchEntry>) -> LaunchTarget {
    let mut dir = None;
    let mut files = Vec::new();
    for entry in entries {
        match entry {
            LaunchEntry::Dir(path) => {
                if dir.is_none() {
                    dir = Some(to_canon(&path));
                }
            }
            LaunchEntry::File(path) => {
                if dir.is_none() {
                    dir = path.parent().map(to_canon);
                }
                files.push(to_canon(&path));
            }
        }
    }
    LaunchTarget { dir, files }
}

fn parse_launch_target(args: impl Iterator<Item = String>) -> LaunchTarget {
    let entries = args
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter_map(|arg| std::fs::canonicalize(arg).ok())
        .filter_map(|path| {
            let meta = std::fs::metadata(&path).ok()?;
            Some(if meta.is_dir() {
                LaunchEntry::Dir(path)
            } else {
                LaunchEntry::File(path)
            })
        })
        .collect();
    resolve_launch_target(entries)
}

#[tauri::command]
fn is_store_build() -> bool {
    cfg!(feature = "store-build")
}

#[tauri::command]
fn toggle_devtools(window: tauri::WebviewWindow, open: bool) {
    if open {
        window.open_devtools();
    } else {
        window.close_devtools();
    }
}

/// See `modules::sandbox::run_as_helper`.
pub fn run_as_sandbox_helper() -> Option<i32> {
    modules::sandbox::run_as_helper()
}

/// See `modules::git::askpass`.
pub fn run_as_askpass_helper() -> Option<i32> {
    modules::git::askpass::run_as_helper()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Windows notify shim: Codex/Gemini hooks can't write the terminal marker
    // themselves, so they re-invoke Gear as `Gear.exe __gear_notify <agent>
    // <event>`. Handle it before any window/state setup and exit immediately.
    #[cfg(windows)]
    {
        let args: Vec<String> = std::env::args().collect();
        if args.get(1).map(String::as_str) == Some("__gear_notify") {
            if let (Some(agent), Some(event)) = (args.get(2), args.get(3)) {
                agent::emit_hook_marker(agent, event);
            }
            use std::io::Write;
            let mut out = std::io::stdout();
            let _ = out.write_all(b"{}");
            let _ = out.flush();
            std::process::exit(0);
        }
    }

    // Parsed once: canonicalizing argv touches the filesystem, and the dir must
    // be identical across init_launch_cwd, the registry authorization, and the
    // LaunchDir state or the frontend and backend disagree about the workspace.
    let launch = parse_launch_target(std::env::args());
    let launch_dir = launch.dir.clone();
    workspace::init_launch_cwd(launch_dir.as_deref());

    let control_state = control::ControlState::default();
    let control_for_setup = control_state.clone();

    // For Microsoft Store builds this binary is compiled with --no-default-features
    // which drops the `updater` feature. The Store manages updates itself.
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let target = parse_launch_target(argv.into_iter());
            let has_files = !target.files.is_empty();
            for file in target.files {
                let _ = app.emit("gear:launch-file", file);
            }
            // Only navigate to a directory when the user explicitly opened one
            // (no files). When a file is opened, target.dir is just the file's
            // parent set as workspace context — not something the user asked for.
            if !has_files {
                if let Some(dir) = target.dir {
                    let _ = app.emit("gear:launch-dir", dir);
                }
            }
            // Bring the existing window to the front so the user sees it.
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_process::init());

    #[cfg(not(feature = "store-build"))]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    // Cmd+Q quits past the window, so route it through the close guard.
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .menu(modules::app_menu::build)
            .on_menu_event(modules::app_menu::handle_event);
    }

    builder
        // Skip restoring VISIBLE — frontend calls window.show() after first
        // paint so the user never sees a transparent window-shadow flash on
        // Windows/Linux.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .plugin(modules::hotkey::plugin())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_os::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(tauri_plugin_log::log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            control::start(app.handle().clone(), control_for_setup.clone())?;
            git::askpass::init(app.handle().clone());
            // Serves agent hook markers; see modules::pty::notify_pipe for why
            // the console is not a usable transport for hook-spawned processes.
            #[cfg(windows)]
            pty::notify_pipe::serve(app.handle().clone());
            let _ = app;
            Ok(())
        })
        .manage(pty::PtyState::default())
        .manage(modules::acp::AgentProcesses::default())
        .manage(modules::ide_link::IdeLink::default())
        .manage(modules::voice::VoiceState::default())
        .manage(control_state)
        .manage(chronicle::ChronicleState::default())
        .manage(lsp::LspState::default())
        .manage(dap::DapState::default())
        .manage(db::DbState::default())
        .manage(modules::logview::LogState::default())
        .manage(modules::heapsnap::HeapState::default())
        .manage(shell::ShellState::default())
        .manage(history::HistoryState::default())
        .manage(secrets::SecretsState::default())
        .manage(fs::watch::FsWatchState::default())
        .manage({
            let registry = workspace::WorkspaceRegistry::default();
            workspace::bootstrap_registry(&registry);
            if let Some(dir) = launch_dir.as_deref() {
                let _ = registry.authorize(dir);
            }
            registry
        })
        .manage(LaunchDir(Mutex::new(launch.dir)))
        .manage(LaunchFiles(Mutex::new(launch.files)))
        .invoke_handler(tauri::generate_handler![
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            pty::pty_set_paused,
            pty::pty_close_all,
            pty::pty_has_foreground_process,
            pty::pty_has_foreground_job,
            pty::pty_authorize_cwd,
            pty::pty_list_shells,
            pty::pty_shell_name,
            history::history_suggest,
            history::history_commands,
            history::history_record,
            history::history_list,
            vibrancy::window_backdrop_kind,
            vibrancy::window_set_backdrop,
            modules::hotkey::window_set_global_hotkey,
            lsp::lsp_detect,
            lsp::lsp_host_pid,
            lsp::lsp_resolve_root,
            lsp::lsp_spawn,
            lsp::lsp_send,
            lsp::lsp_kill,
            dap::dap_free_port,
            dap::dap_spawn_tcp,
            dap::dap_send,
            dap::dap_kill,
            modules::js_debug::js_debug_installed,
            modules::js_debug::js_debug_install,
            db::db_connect,
            db::db_query,
            db::db_batch,
            db::db_schema,
            db::db_close,
            modules::logview::log_open,
            modules::logview::log_refresh,
            modules::logview::log_rows,
            modules::logview::log_filter,
            modules::logview::log_search,
            modules::logview::log_histogram,
            modules::logview::log_row_at_time,
            modules::logview::log_close,
            modules::secretscan::secrets_scan,
            modules::secretscan::secrets_hook_script,
            modules::heapsnap::heap_open,
            modules::heapsnap::heap_summary,
            modules::heapsnap::heap_instances,
            modules::heapsnap::heap_references,
            modules::heapsnap::heap_retainers,
            modules::heapsnap::heap_path,
            modules::heapsnap::heap_diff,
            modules::heapsnap::heap_new_instances,
            modules::heapsnap::heap_close,
            fs::tree::list_subdirs,
            fs::tree::fs_read_dir,
            fs::file::fs_read_file,
            fs::file::fs_write_file,
            fs::file::fs_set_encoding,
            fs::file::fs_record_external_edit,
            fs::file::fs_stat,
            fs::file::fs_canonicalize,
            fs::mutate::fs_copy,
            fs::mutate::fs_move,
            fs::mutate::fs_write_new,
            fs::mutate::fs_create_file,
            fs::mutate::fs_create_dir,
            fs::mutate::fs_rename,
            fs::mutate::fs_delete,
            fs::clipboard::clipboard_read_files,
            fs::clipboard_image::clipboard_save_image,
            fs::watch::fs_watch_add,
            fs::watch::fs_watch_remove,
            fs::search::fs_search,
            fs::search::fs_list_files,
            fs::texts::fs_changed_texts,
            fs::grep::fs_grep,
            fs::stats::fs_workspace_stats,
            fs::stats::fs_duplicate_files,
            fs::bytes::fs_read_bytes,
            fs::devtools::fs_write_bytes,
            fs::devtools::fs_disk_usage,
            fs::devtools::fs_compare_dirs,
            modules::bench::http_bench,
            modules::bench::http_bench_cancel,
            modules::tlscheck::tls_inspect,
            modules::browser::browser_open,
            modules::browser::browser_set_bounds,
            modules::browser::browser_set_visible,
            modules::browser::browser_navigate,
            modules::browser::browser_command,
            modules::browser::browser_set_zoom,
            modules::browser::browser_pick,
            modules::browser::browser_devtools,
            modules::browser::browser_eval,
            modules::oauth::oauth_callback,
            modules::oauth::oauth_cancel,
            modules::hooks::hook_run,
            modules::sandbox::sandbox_problem,
            modules::browser::browser_screenshot,
            modules::browser::browser_close,
            modules::acp::acp_detect,
            modules::acp::acp_env_vars,
            modules::acp::acp_installed,
            modules::claude_sessions::claude_sessions_list,
            modules::claude_sessions::claude_session_read,
            modules::claude_sessions::claude_session_forget,
            modules::codex_sessions::codex_sessions_list,
            modules::codex_sessions::codex_session_read,
            modules::claude_usage::claude_usage,
            modules::voice::voice_system_info,
            modules::voice::voice_system_start,
            modules::voice::voice_system_stop,
            modules::voice::voice_open_settings,
            modules::acp::acp_start,
            modules::ide_link::ide_link_start,
            modules::ide_link::ide_link_send,
            modules::ide_link::ide_link_broadcast,
            modules::acp::acp_send,
            modules::acp::acp_stop,
            modules::acp::acp_reap,
            modules::mock::mock_start,
            modules::mock::mock_set_routes,
            modules::mock::mock_stop,
            modules::mock::mock_status,
            modules::mock::mock_clear_log,
            fs::sqlite::sqlite_query,
            fs::scrollback::scrollback_save,
            fs::scrollback::scrollback_load,
            fs::scrollback::scrollback_prune,
            fs::grep::fs_glob,
            git::commands::git_resolve_repo,
            git::commands::git_panel_snapshot,
            git::commands::git_status,
            git::commands::git_diff,
            git::commands::git_diff_content,
            git::commands::git_blob_diff,
            git::commands::git_stage,
            git::commands::git_unstage,
            git::commands::git_discard,
            git::commands::git_commit,
            modules::keepawake::keep_awake,
            git::askpass::askpass_answer,
            git::commands::git_fetch,
            git::commands::git_pull_ff_only,
            git::commands::git_push,
            git::commands::git_log,
            git::commands::git_show_commit,
            git::commands::git_commit_files,
            git::commands::git_commit_file_diff,
            git::commands::git_remote_url,
            git::commands::git_list_branches,
            git::commands::git_checkout_branch,
            git::commands::git_create_branch,
            git::commands::git_list_stash,
            git::commands::git_push_stash,
            git::commands::git_pop_stash,
            git::commands::git_drop_stash,
            git::commands::git_blame,
            shell::shell_run_command,
            shell::shell_run_with_input,
            shell::shell_session_open,
            shell::shell_session_run,
            shell::shell_session_close,
            shell::shell_bg_spawn,
            shell::shell_bg_logs,
            shell::shell_bg_kill,
            shell::shell_bg_list,
            workspace::wsl_list_distros,
            workspace::wsl_default_distro,
            workspace::wsl_home,
            workspace::workspace_authorize,
            workspace::workspace_current_dir,
            control::control_frontend_ready,
            control::control_respond,
            get_launch_dir,
            get_launch_files,
            toggle_devtools,
            is_store_build,
            secrets::secrets_get,
            secrets::secrets_set,
            secrets::secrets_delete,
            secrets::secrets_get_all,
            net::lm_ping,
            net::ai_http_request,
            net::ai_http_stream,
            agent::agent_enable_hooks,
            agent::agent_hooks_status,
            agent::agent_enable_present_hooks,
            chronicle::chronicle_range,
            chronicle::chronicle_restore_file,
            chronicle::chronicle_record_command,
            chronicle::chronicle_record_agent,
            chronicle::chronicle_file_history,
            chronicle::chronicle_checkout_sandbox,
            chronicle::chronicle_search,
            chronicle::chronicle_prune,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // Drop the loopback listener and its discovery descriptor so a later
            // CLI invocation can't dial a dead port.
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(state) = app.try_state::<control::ControlState>() {
                    state.shutdown();
                }
                if let Some(state) = app.try_state::<dap::DapState>() {
                    state.kill_all();
                }
                if let Some(state) = app.try_state::<modules::ide_link::IdeLink>() {
                    modules::ide_link::shutdown(&state);
                }
            }
        });
}

#[cfg(test)]
mod launch_target_tests {
    use super::{resolve_launch_target, LaunchEntry, LaunchTarget};
    use std::path::PathBuf;

    #[test]
    fn no_entries_resolves_to_empty() {
        assert_eq!(resolve_launch_target(vec![]), LaunchTarget::default());
    }

    #[test]
    fn dir_arg_sets_workspace_and_opens_nothing() {
        let out = resolve_launch_target(vec![LaunchEntry::Dir(PathBuf::from("/home/u/proj"))]);
        assert_eq!(out.dir.as_deref(), Some("/home/u/proj"));
        assert!(out.files.is_empty());
    }

    #[test]
    fn file_arg_opens_file_and_uses_parent_as_workspace() {
        let out = resolve_launch_target(vec![LaunchEntry::File(PathBuf::from(
            "/home/u/proj/main.rs",
        ))]);
        assert_eq!(out.dir.as_deref(), Some("/home/u/proj"));
        assert_eq!(out.files, vec!["/home/u/proj/main.rs".to_string()]);
    }

    #[test]
    fn multiple_files_all_open_and_first_parent_wins() {
        let out = resolve_launch_target(vec![
            LaunchEntry::File(PathBuf::from("/a/one.txt")),
            LaunchEntry::File(PathBuf::from("/b/two.txt")),
        ]);
        assert_eq!(out.dir.as_deref(), Some("/a"));
        assert_eq!(
            out.files,
            vec!["/a/one.txt".to_string(), "/b/two.txt".to_string()]
        );
    }

    #[test]
    fn explicit_dir_takes_precedence_over_file_parent() {
        let out = resolve_launch_target(vec![
            LaunchEntry::Dir(PathBuf::from("/workspace")),
            LaunchEntry::File(PathBuf::from("/other/x.rs")),
        ]);
        assert_eq!(out.dir.as_deref(), Some("/workspace"));
        assert_eq!(out.files, vec!["/other/x.rs".to_string()]);
    }
}
