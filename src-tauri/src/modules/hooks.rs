//! Runs a hook: a command the user keeps for certain moments of the AI's
//! work. It gets the event as JSON on stdin; its exit code and output decide.

use std::collections::HashMap;
use std::io::Write;
use std::process::{Command, Stdio};
use std::time::Duration;

use super::shell::CommandOutput;

/// Hooks are written for a POSIX shell. On Windows that is Git Bash, with
/// PowerShell for hooks that ask for it and for computers without Git.
fn command_for(command: &str, shell: Option<&str>) -> Command {
    #[cfg(windows)]
    {
        let bash = (shell != Some("powershell"))
            .then(crate::modules::pty::shell_init::git_bash_path)
            .flatten();
        let mut cmd = match bash {
            Some(path) => {
                let mut c = Command::new(path);
                c.args(["-c", command]);
                c
            }
            None => {
                let mut c = Command::new(crate::modules::pty::shell_init::windows_shell_path());
                c.args([
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-Command",
                    command,
                ]);
                c
            }
        };
        crate::modules::proc::hide_console(&mut cmd);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = if shell == Some("powershell") {
            let mut c = Command::new("pwsh");
            c.args(["-NoProfile", "-Command", command]);
            c
        } else {
            let mut c = Command::new("/bin/sh");
            c.args(["-c", command]);
            c
        };
        crate::modules::proc::hide_console(&mut cmd);
        cmd
    }
}

fn run(mut cmd: Command, stdin: String, limit: Duration) -> Result<CommandOutput, String> {
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    super::shell::run_child(
        cmd,
        limit,
        Some(Box::new(move |mut pipe| {
            // A hook that doesn't read its input is fine.
            let _ = pipe.write_all(stdin.as_bytes());
        })),
        None,
    )
}

#[tauri::command]
pub async fn hook_run(
    command: String,
    shell: Option<String>,
    cwd: Option<String>,
    stdin: String,
    env: HashMap<String, String>,
    timeout_ms: u64,
) -> Result<CommandOutput, String> {
    let mut cmd = command_for(&command, shell.as_deref());
    if let Some(dir) = cwd.filter(|d| std::path::Path::new(d).is_dir()) {
        cmd.current_dir(dir);
    }
    cmd.envs(env);
    let limit = Duration::from_millis(timeout_ms.clamp(100, 600_000));
    tauri::async_runtime::spawn_blocking(move || run(cmd, stdin, limit))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gets_the_event_and_reports_exit_code_and_output() {
        // Git Bash on Windows, sh elsewhere: the same script runs in both.
        #[cfg(windows)]
        if crate::modules::pty::shell_init::git_bash_path().is_none() {
            return;
        }
        let mut cmd = command_for(
            "read -r x; echo \"got $x in $WHO\"; echo no >&2; exit 2",
            None,
        );
        cmd.env("WHO", "me");
        let out = run(cmd, "{\"a\":1}\n".into(), Duration::from_secs(20)).unwrap();
        assert_eq!(out.stdout.trim(), "got {\"a\":1} in me");
        assert_eq!(out.stderr.trim(), "no");
        assert_eq!(out.exit_code, Some(2));
    }

    #[test]
    fn a_hook_that_hangs_is_stopped() {
        let sleep = if cfg!(windows) {
            "Start-Sleep 30"
        } else {
            "sleep 30"
        };
        let shell = cfg!(windows).then_some("powershell");
        let out = run(
            command_for(sleep, shell),
            String::new(),
            Duration::from_millis(400),
        )
        .unwrap();
        assert!(out.timed_out);
    }
}
