//! Hosts coding agents that speak the Agent Client Protocol (Claude Code,
//! Codex and Gemini CLI, through their ACP entry points) as child processes.
//! The protocol itself — JSON-RPC over newline-delimited stdio — is handled
//! in the frontend; this module starts the process with the user's PATH,
//! streams each stdout line to the UI, writes replies to stdin, keeps the
//! last stderr lines to explain failures, and stops the whole process tree.
//!
//! The agents sign in with the user's own subscription (Claude Pro/Max,
//! ChatGPT, Google account), so no API key is involved.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Write};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use shared_child::SharedChild;
use tauri::ipc::Channel;
use tauri::State;

use crate::modules::lsp::env::{resolve_binary, server_env_overlay};

/// Lines longer than this are dropped rather than buffered without end.
const MAX_LINE: usize = 32 * 1024 * 1024;
const STDERR_TAIL: usize = 60;

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AgentOutput {
    /// One JSON-RPC message from the agent.
    Message { line: String },
    /// A line the agent wrote to stderr (logs, auth prompts, crashes).
    Log { line: String },
    Exit {
        code: Option<i32>,
        stderr: Vec<String>,
    },
}

struct Running {
    child: Arc<SharedChild>,
    stdin: Arc<Mutex<ChildStdin>>,
    #[cfg(windows)]
    _job: Option<crate::modules::proc::job::ProcessJob>,
}

#[derive(Default)]
pub struct AgentProcesses(Mutex<HashMap<String, Running>>);

/// The values of the named environment variables (the user's login shell
/// environment first, then Gear's own), for `${VAR}` placeholders in MCP
/// server configs. Only names that look like variables are answered.
#[tauri::command]
pub fn acp_env_vars(names: Vec<String>) -> HashMap<String, String> {
    let overlay = server_env_overlay();
    names
        .into_iter()
        .take(64)
        .filter(|n| {
            !n.is_empty()
                && n.len() <= 128
                && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        })
        .filter_map(|n| {
            let v = overlay
                .get(&n)
                .cloned()
                .or_else(|| std::env::var(&n).ok())?;
            Some((n, v))
        })
        .collect()
}

/// Where each program is installed, or null; lets the UI offer only agents that exist.
#[tauri::command]
pub async fn acp_detect(programs: Vec<String>) -> HashMap<String, Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        programs
            .into_iter()
            .map(|p| {
                let found = resolve_binary(&p).map(|b| b.to_string_lossy().into_owned());
                (p, found)
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// An ACP adapter npx has already downloaded: its entry script and version.
#[derive(Serialize, Debug, PartialEq)]
pub struct InstalledAdapter {
    entry: String,
    version: String,
}

/// npm package names: an optional `@scope/` and a name, nothing that walks paths.
fn valid_package(name: &str) -> bool {
    let body = name.strip_prefix('@').unwrap_or(name);
    let parts: Vec<&str> = body.split('/').collect();
    let ok = |p: &str| {
        !p.is_empty()
            && p != "."
            && p != ".."
            && p.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    };
    name.len() <= 214
        && parts.iter().all(|p| ok(p))
        && parts.len() == if name.starts_with('@') { 2 } else { 1 }
}

/// "1.20.3" → (1, 20, 3); a pre-release counts as below its release.
fn version_key(v: &str) -> (u64, u64, u64, bool) {
    let (core, pre) = match v.split_once('-') {
        Some((c, _)) => (c, true),
        None => (v, false),
    };
    let mut n = core.split('.').map(|x| x.parse::<u64>().unwrap_or(0));
    (
        n.next().unwrap_or(0),
        n.next().unwrap_or(0),
        n.next().unwrap_or(0),
        !pre,
    )
}

/// The newest copy of `package` in npx's cache (`<cache>/_npx/<hash>/node_modules/<package>`).
fn newest_in_cache(cache: &std::path::Path, package: &str) -> Option<InstalledAdapter> {
    let mut best: Option<InstalledAdapter> = None;
    for dir in std::fs::read_dir(cache.join("_npx")).ok()?.flatten() {
        let root = dir.path().join("node_modules").join(package);
        let Ok(text) = std::fs::read_to_string(root.join("package.json")) else {
            continue;
        };
        let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        let Some(version) = json.get("version").and_then(|v| v.as_str()) else {
            continue;
        };
        let bin = match json.get("bin") {
            Some(serde_json::Value::String(b)) => Some(b.as_str()),
            Some(serde_json::Value::Object(m)) => m.values().find_map(|v| v.as_str()),
            _ => None,
        };
        let Some(bin) = bin else { continue };
        let entry = root.join(bin);
        // The bin must stay inside the package.
        if bin.split(['/', '\\']).any(|p| p == "..") || !entry.is_file() {
            continue;
        }
        if best
            .as_ref()
            .is_none_or(|b| version_key(version) > version_key(&b.version))
        {
            best = Some(InstalledAdapter {
                entry: entry.to_string_lossy().into_owned(),
                version: version.to_string(),
            });
        }
    }
    best
}

/// npm's cache folder: `npm_config_cache`, else npm's default for the platform.
fn npm_cache() -> Option<std::path::PathBuf> {
    let overlay = server_env_overlay();
    let var = |n: &str| {
        overlay
            .get(n)
            .cloned()
            .or_else(|| std::env::var(n).ok())
            .filter(|v| !v.is_empty())
    };
    if let Some(c) = var("npm_config_cache").or_else(|| var("NPM_CONFIG_CACHE")) {
        return Some(c.into());
    }
    #[cfg(windows)]
    {
        var("LOCALAPPDATA").map(|d| std::path::Path::new(&d).join("npm-cache"))
    }
    #[cfg(not(windows))]
    {
        dirs::home_dir().map(|h| h.join(".npm"))
    }
}

/// The adapter npx already downloaded, so it can start with node directly:
/// going through npx costs several seconds on every start.
#[tauri::command]
pub async fn acp_installed(package: String) -> Option<InstalledAdapter> {
    if !valid_package(&package) {
        return None;
    }
    tauri::async_runtime::spawn_blocking(move || newest_in_cache(&npm_cache()?, &package))
        .await
        .ok()
        .flatten()
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Starts `program args…` in `cwd` and streams its output to `on_output`.
#[tauri::command]
pub fn acp_start(
    state: State<'_, AgentProcesses>,
    id: String,
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
    env: Option<HashMap<String, String>>,
    on_output: Channel<AgentOutput>,
) -> Result<(), String> {
    if !valid_id(&id) {
        return Err(format!("invalid agent id: {id}"));
    }
    if state.0.lock().map_err(|e| e.to_string())?.contains_key(&id) {
        return Err(format!("agent {id} is already running"));
    }
    let binary =
        resolve_binary(&program).ok_or_else(|| format!("{program} was not found on PATH"))?;
    let mut cmd = Command::new(&binary);
    cmd.args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .envs(server_env_overlay())
        .envs(env.unwrap_or_default());
    if let Some(dir) = cwd.filter(|d| !d.is_empty()) {
        cmd.current_dir(dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let child = Arc::new(
        SharedChild::spawn(&mut cmd).map_err(|e| format!("could not start {program}: {e}"))?,
    );
    let stdin = child.take_stdin().ok_or("no stdin")?;
    let stdout = child.take_stdout().ok_or("no stdout")?;
    let stderr = child.take_stderr().ok_or("no stderr")?;
    #[cfg(windows)]
    let job = crate::modules::proc::job::ProcessJob::create_for(child.id()).ok();

    let tail: Arc<Mutex<VecDeque<String>>> = Arc::default();
    {
        let tail = Arc::clone(&tail);
        let out = on_output.clone();
        std::thread::Builder::new()
            .name(format!("gear-acp-err-{id}"))
            .spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    if let Ok(mut t) = tail.lock() {
                        if t.len() == STDERR_TAIL {
                            t.pop_front();
                        }
                        t.push_back(line.clone());
                    }
                    let _ = out.send(AgentOutput::Log { line });
                }
            })
            .map_err(|e| e.to_string())?;
    }
    {
        let child = Arc::clone(&child);
        let out = on_output;
        let id2 = id.clone();
        let tail = Arc::clone(&tail);
        std::thread::Builder::new()
            .name(format!("gear-acp-out-{id}"))
            .spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut buf = Vec::new();
                loop {
                    buf.clear();
                    match reader.read_until(b'\n', &mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(_) if buf.len() > MAX_LINE => continue,
                        Ok(_) => {
                            let line = String::from_utf8_lossy(&buf).trim_end().to_string();
                            if !line.is_empty() {
                                let _ = out.send(AgentOutput::Message { line });
                            }
                        }
                    }
                }
                let code = child.wait().ok().and_then(|s| s.code());
                // Give the stderr reader a moment to drain the last lines.
                std::thread::sleep(std::time::Duration::from_millis(100));
                let stderr = tail
                    .lock()
                    .map(|t| t.iter().cloned().collect())
                    .unwrap_or_default();
                let _ = out.send(AgentOutput::Exit { code, stderr });
                log::info!("acp agent {id2} exited with {code:?}");
            })
            .map_err(|e| e.to_string())?;
    }
    state.0.lock().map_err(|e| e.to_string())?.insert(
        id,
        Running {
            child,
            stdin: Arc::new(Mutex::new(stdin)),
            #[cfg(windows)]
            _job: job,
        },
    );
    Ok(())
}

/// Writes one JSON-RPC message (a single line) to the agent.
#[tauri::command]
pub fn acp_send(state: State<'_, AgentProcesses>, id: String, line: String) -> Result<(), String> {
    if line.contains('\n') {
        return Err("a message must be a single line".into());
    }
    let stdin = {
        let map = state.0.lock().map_err(|e| e.to_string())?;
        Arc::clone(
            &map.get(&id)
                .ok_or_else(|| format!("agent {id} is not running"))?
                .stdin,
        )
    };
    let mut w = stdin.lock().map_err(|e| e.to_string())?;
    w.write_all(line.as_bytes())
        .and_then(|_| w.write_all(b"\n"))
        .and_then(|_| w.flush())
        .map_err(|e| format!("agent {id} stopped accepting input: {e}"))
}

/// Stops the agent and everything it started.
#[tauri::command]
pub fn acp_stop(state: State<'_, AgentProcesses>, id: String) -> Result<(), String> {
    let running = state.0.lock().map_err(|e| e.to_string())?.remove(&id);
    if let Some(r) = running {
        let _ = r.child.kill();
        // Dropping the job (Windows) kills the rest of the tree, e.g. node under npx.
    }
    Ok(())
}

/// Forgets agents whose process has ended, so their ids can be reused.
#[tauri::command]
pub fn acp_reap(state: State<'_, AgentProcesses>) -> Vec<String> {
    let Ok(mut map) = state.0.lock() else {
        return Vec::new();
    };
    let ended: Vec<String> = map
        .iter()
        .filter(|(_, r)| matches!(r.child.try_wait(), Ok(Some(_))))
        .map(|(k, _)| k.clone())
        .collect();
    for k in &ended {
        map.remove(k);
    }
    ended
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_names_cannot_walk_paths() {
        assert!(valid_package("@agentclientprotocol/claude-agent-acp"));
        assert!(valid_package("left-pad"));
        assert!(!valid_package("@a/../b"));
        assert!(!valid_package("../x"));
        assert!(!valid_package("@a/b/c"));
        assert!(!valid_package("a\\b"));
        assert!(!valid_package(""));
    }

    #[test]
    fn finds_the_newest_downloaded_copy() {
        let cache = std::env::temp_dir().join(format!("gear-acp-cache-{}", std::process::id()));
        let put = |hash: &str, version: &str, bin: &str| {
            let root = cache.join("_npx").join(hash).join("node_modules/@s/pkg");
            std::fs::create_dir_all(root.join("dist")).unwrap();
            std::fs::write(root.join("dist/index.js"), "").unwrap();
            std::fs::write(
                root.join("package.json"),
                format!(r#"{{"version":"{version}","bin":{bin}}}"#),
            )
            .unwrap();
        };
        put("a", "0.9.0", r#""dist/index.js""#);
        put("b", "0.10.1", r#"{"pkg":"dist/index.js"}"#);
        put("c", "0.11.0-beta.1", r#""dist/index.js""#);
        put("d", "9.0.0", r#""../../evil.js""#);
        let found = newest_in_cache(&cache, "@s/pkg").unwrap();
        assert_eq!(found.version, "0.11.0-beta.1");
        assert!(version_key("0.11.0") > version_key("0.11.0-beta.1"));
        assert!(version_key("0.10.1") > version_key("0.9.0"));
        assert!(newest_in_cache(&cache, "@s/other").is_none());
        std::fs::remove_dir_all(&cache).unwrap();
    }

    #[test]
    fn ids_are_limited_to_safe_characters() {
        assert!(valid_id("claude-1"));
        assert!(valid_id("a_b"));
        assert!(!valid_id(""));
        assert!(!valid_id("a b"));
        assert!(!valid_id(&"x".repeat(65)));
    }
}
