//! vscode-js-debug's DAP server, which Node and TypeScript debugging needs:
//! the copy Gear keeps in its data folder, fetched from Microsoft's GitHub
//! releases when the user asks for it (about 1.3 MB).

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, Manager};

const LATEST: &str = "https://api.github.com/repos/microsoft/vscode-js-debug/releases/latest";
const DOWNLOADS: &str = "https://github.com/microsoft/vscode-js-debug/releases/download/";
const MAX_BYTES: u64 = 50 * 1024 * 1024;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
    browser_download_url: String,
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("js-debug"))
}

/// The server script inside an extracted release.
fn server_in(dir: &Path) -> PathBuf {
    dir.join("js-debug").join("src").join("dapDebugServer.js")
}

fn version_key(dir: &Path) -> Vec<u64> {
    dir.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .trim_start_matches('v')
        .split('.')
        .map(|x| x.parse().unwrap_or(0))
        .collect()
}

/// The newest complete copy under `root`.
fn installed_in(root: &Path) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(root)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| server_in(p).is_file())
        .collect();
    found.sort_by_key(|p| version_key(p));
    found.last().map(|p| server_in(p))
}

/// The release's DAP archive, from Microsoft's repository only, and its tag as a folder name.
fn archive_of(r: &Release) -> Result<(&Asset, &str), String> {
    let tag = r.tag_name.as_str();
    if tag.is_empty()
        || !tag
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err(format!("unexpected release name {tag:?}"));
    }
    let name = format!("js-debug-dap-{tag}.tar.gz");
    let asset = r
        .assets
        .iter()
        .find(|a| a.name == name)
        .ok_or_else(|| format!("the {tag} release has no {name}"))?;
    if !asset.browser_download_url.starts_with(DOWNLOADS) {
        return Err("the download isn't on Microsoft's js-debug releases".into());
    }
    if asset.size == 0 || asset.size > MAX_BYTES {
        return Err(format!("unexpected download size ({} bytes)", asset.size));
    }
    Ok((asset, tag))
}

/// The js-debug server Gear already has, if any.
#[tauri::command]
pub fn js_debug_installed(app: AppHandle) -> Option<String> {
    installed_in(&root(&app).ok()?).map(|p| p.to_string_lossy().into_owned())
}

/// Fetch the latest js-debug DAP server and unpack it; returns the server script's path.
#[tauri::command]
pub async fn js_debug_install(app: AppHandle) -> Result<String, String> {
    let root = root(&app)?;
    let client = reqwest::Client::builder()
        .user_agent("Gear")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;
    let body = client
        .get(LATEST)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("couldn't reach GitHub: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("couldn't reach GitHub: {e}"))?;
    let release: Release =
        serde_json::from_slice(&body).map_err(|e| format!("unexpected answer from GitHub: {e}"))?;
    let (asset, tag) = archive_of(&release)?;
    let bytes = client
        .get(&asset.browser_download_url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("the download failed: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("the download failed: {e}"))?;
    if bytes.len() as u64 != asset.size {
        return Err(format!(
            "the download was cut short ({} of {} bytes)",
            bytes.len(),
            asset.size
        ));
    }
    let tag = tag.to_string();
    tauri::async_runtime::spawn_blocking(move || unpack(&root, &tag, &bytes))
        .await
        .map_err(|e| e.to_string())?
}

/// Unpack into `<root>/<tag>` by way of a temporary folder, so a half-unpacked copy is never used.
fn unpack(root: &Path, tag: &str, bytes: &[u8]) -> Result<String, String> {
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let archive = root.join(format!("{tag}.tar.gz"));
    let part = root.join(format!("{tag}.part"));
    let dest = root.join(tag);
    let _ = std::fs::remove_dir_all(&part);
    std::fs::create_dir_all(&part).map_err(|e| e.to_string())?;
    std::fs::write(&archive, bytes).map_err(|e| e.to_string())?;
    // tar ships with Windows 10 and later, macOS and Linux.
    let mut cmd = std::process::Command::new("tar");
    cmd.arg("-xzf").arg(&archive).arg("-C").arg(&part);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(|e| format!("couldn't run tar: {e}"));
    let _ = std::fs::remove_file(&archive);
    let out = out?;
    if !out.status.success() {
        let _ = std::fs::remove_dir_all(&part);
        return Err(format!(
            "couldn't unpack it: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    if !server_in(&part).is_file() {
        let _ = std::fs::remove_dir_all(&part);
        return Err("the download doesn't hold js-debug's server".into());
    }
    let _ = std::fs::remove_dir_all(&dest);
    std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
    Ok(server_in(&dest).to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, url: &str, size: u64) -> Release {
        Release {
            tag_name: tag.into(),
            assets: vec![
                Asset {
                    name: format!("ms-vscode.js-debug.{tag}.vsix"),
                    size: 9,
                    browser_download_url: format!("{DOWNLOADS}{tag}/x.vsix"),
                },
                Asset {
                    name: format!("js-debug-dap-{tag}.tar.gz"),
                    size,
                    browser_download_url: url.into(),
                },
            ],
        }
    }

    #[test]
    fn takes_only_microsofts_dap_archive() {
        let ok = release(
            "v1.151.0",
            &format!("{DOWNLOADS}v1.151.0/js-debug-dap-v1.151.0.tar.gz"),
            1_265_567,
        );
        assert_eq!(
            archive_of(&ok).map(|(a, t)| (a.size, t)),
            Ok((1_265_567, "v1.151.0"))
        );
        assert!(archive_of(&release("v1.1", "https://evil.example/x.tar.gz", 10)).is_err());
        assert!(archive_of(&release("../v1", &format!("{DOWNLOADS}x"), 10)).is_err());
        assert!(archive_of(&release("v1.1", &format!("{DOWNLOADS}x"), MAX_BYTES + 1)).is_err());
    }

    #[test]
    fn finds_the_newest_complete_copy() {
        let dir = std::env::temp_dir().join(format!("gear-jsdebug-{}", std::process::id()));
        for v in ["v1.9.0", "v1.10.0", "v1.11.0.part"] {
            let s = server_in(&dir.join(v));
            std::fs::create_dir_all(s.parent().unwrap()).unwrap();
            if !v.ends_with(".part") {
                std::fs::write(&s, "").unwrap();
            }
        }
        assert_eq!(installed_in(&dir), Some(server_in(&dir.join("v1.10.0"))));
        assert_eq!(installed_in(&dir.join("none")), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
