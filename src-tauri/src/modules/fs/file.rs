use std::io::Write;
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::Emitter;
use tempfile::NamedTempFile;

use super::encoding::{self, Charset};
use super::to_canon;
use crate::modules::workspace::{resolve_path, WorkspaceEnv};

const MAX_READ_BYTES: u64 = 10 * 1024 * 1024; // 10 MB
/// Ceiling for explicit "open anyway"; mirrored as FORCE_READ_LIMIT in useDocument.ts.
const FORCE_MAX_READ_BYTES: u64 = 50 * 1024 * 1024;

fn mtime_millis(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ReadResult {
    Text {
        content: String,
        size: u64,
        mtime: u64,
        /// Named only when it isn't plain UTF-8.
        #[serde(skip_serializing_if = "Option::is_none")]
        encoding: Option<&'static str>,
    },
    Binary {
        size: u64,
    },
    /// File exceeds MAX_READ_BYTES. UI decides whether to offer "open anyway".
    TooLarge {
        size: u64,
        limit: u64,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StatKind {
    File,
    Dir,
    Symlink,
}

#[derive(Serialize)]
pub struct FileStat {
    pub size: u64,
    pub mtime: u64,
    pub kind: StatKind,
}

#[tauri::command]
pub fn fs_read_file(
    path: String,
    workspace: Option<WorkspaceEnv>,
    force: Option<bool>,
) -> Result<ReadResult, String> {
    let workspace = WorkspaceEnv::from_option(workspace);
    let p = resolve_path(&path, &workspace);
    let meta = std::fs::metadata(&p).map_err(|e| {
        log::debug!("fs_read_file stat({}) failed: {e}", p.display());
        e.to_string()
    })?;

    let size = meta.len();
    let limit = if force.unwrap_or(false) {
        FORCE_MAX_READ_BYTES
    } else {
        MAX_READ_BYTES
    };
    if size > limit {
        return Ok(ReadResult::TooLarge { size, limit });
    }

    let bytes = std::fs::read(&p).map_err(|e| {
        log::debug!("fs_read_file read({}) failed: {e}", p.display());
        e.to_string()
    })?;

    Ok(match encoding::decode_file(&p, &bytes) {
        Some((content, charset)) => ReadResult::Text {
            content,
            size,
            mtime: mtime_millis(&meta),
            encoding: (charset != Charset::UTF8).then(|| charset.label()),
        },
        None => ReadResult::Binary { size },
    })
}

/// Reads and writes this file in the encoding the user picked, until the app
/// closes. None goes back to working it out from the file.
#[tauri::command]
pub fn fs_set_encoding(
    path: String,
    encoding: Option<String>,
    workspace: Option<WorkspaceEnv>,
) -> Result<(), String> {
    let charset = match encoding {
        Some(label) => {
            Some(Charset::from_label(&label).ok_or_else(|| format!("unknown encoding {label}"))?)
        }
        None => None,
    };
    let target = resolve_path(&path, &WorkspaceEnv::from_option(workspace));
    encoding::choose(target, charset);
    Ok(())
}

#[derive(Serialize, Clone)]
struct FileWrittenEvent {
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
}

/// Atomic write via O_EXCL tempfile in the target's parent, then rename.
/// The random suffix is what blocks pre-staged symlink attacks.
fn write_atomic(target: &Path, content: &[u8]) -> std::io::Result<()> {
    let parent = target.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no parent")
    })?;
    let mut tmp = NamedTempFile::new_in(parent)?;
    tmp.as_file_mut().write_all(content)?;
    tmp.as_file_mut().sync_all()?;
    tmp.persist(target).map_err(|e| e.error)?;
    Ok(())
}

#[tauri::command]
pub fn fs_write_file(
    path: String,
    content: String,
    workspace: Option<WorkspaceEnv>,
    source: Option<String>,
    workspace_root: Option<String>,
    chronicle: tauri::State<'_, crate::modules::chronicle::ChronicleState>,
    app: tauri::AppHandle,
) -> Result<u64, String> {
    let workspace = WorkspaceEnv::from_option(workspace);
    let target = resolve_path(&path, &workspace);

    // Capture the pre-write content for the timeline BEFORE we overwrite it, so
    // the "before" state of every edit is recoverable.
    let before = std::fs::read(&target).ok();

    // A file keeps the encoding it had, whoever writes it.
    let bytes = encoding::encode_file(&target, before.as_deref(), &content)?;

    write_atomic(&target, &bytes).map_err(|e| {
        log::warn!("fs_write_file({}) failed: {e}", target.display());
        e.to_string()
    })?;

    // Post-write mtime so the editor can track disk state for conflict
    // detection without a follow-up stat.
    let mtime = std::fs::metadata(&target)
        .map(|m| mtime_millis(&m))
        .unwrap_or(0);

    record_file_edit(
        &chronicle,
        workspace_root.as_deref(),
        &path,
        before,
        &bytes,
        source.as_deref(),
    );

    let _ = app.emit(
        "fs:file-written",
        FileWrittenEvent {
            path: path.clone(),
            source,
        },
    );

    Ok(mtime)
}

/// Record an edit that something else already made on disk - an AI agent
/// writing with its own tools - so the timeline (and restore) covers it like
/// Gear's own saves. `before` is None when the file was created.
#[tauri::command]
pub fn fs_record_external_edit(
    path: String,
    before: Option<String>,
    after: String,
    source: Option<String>,
    workspace_root: String,
    chronicle: tauri::State<'_, crate::modules::chronicle::ChronicleState>,
) {
    record_file_edit(
        &chronicle,
        Some(&workspace_root),
        &path,
        before.map(String::into_bytes),
        after.as_bytes(),
        source.as_deref(),
    );
}

/// Record a file edit into Chronicle: store before/after blobs and emit a
/// `file` event. Best-effort — capture must never fail a write.
fn record_file_edit(
    chronicle: &crate::modules::chronicle::ChronicleState,
    workspace_root: Option<&str>,
    path: &str,
    before: Option<Vec<u8>>,
    after: &[u8],
    source: Option<&str>,
) {
    use crate::modules::chronicle::event::{ChronicleEvent, EventPayload};

    let Some(root) = workspace_root else {
        return;
    };
    let after_blob = chronicle.put_blob(root, after).ok();
    let before_blob = before.and_then(|b| chronicle.put_blob(root, &b).ok());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    chronicle.emit(ChronicleEvent {
        ts: now,
        session_id: "session".into(),
        actor: source.unwrap_or("user").to_string(),
        cwd: None,
        workspace_root: root.to_string(),
        file_path: Some(path.to_string()),
        summary: format!("edit {path}"),
        payload: EventPayload::File {
            path: path.to_string(),
            op: "modified".into(),
            before_blob,
            after_blob,
            added: 0,
            removed: 0,
        },
        parent_id: None,
    });
}

#[tauri::command]
pub fn fs_canonicalize(path: String, workspace: Option<WorkspaceEnv>) -> Result<String, String> {
    let workspace = WorkspaceEnv::from_option(workspace);
    let p = resolve_path(&path, &workspace);
    let canon = std::fs::canonicalize(&p).map_err(|e| e.to_string())?;
    Ok(to_canon(canon))
}

#[tauri::command]
pub fn fs_stat(path: String, workspace: Option<WorkspaceEnv>) -> Result<FileStat, String> {
    let workspace = WorkspaceEnv::from_option(workspace);
    let p = resolve_path(&path, &workspace);
    let meta = std::fs::metadata(&p).map_err(|e| e.to_string())?;
    let kind = if meta.is_dir() {
        StatKind::Dir
    } else if meta.file_type().is_symlink() {
        StatKind::Symlink
    } else {
        StatKind::File
    };
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(FileStat {
        size: meta.len(),
        mtime,
        kind,
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn overwrites_existing_target() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("note.txt");
        std::fs::write(&target, b"old").unwrap();
        write_atomic(&target, b"new").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"new");
    }

    #[test]
    fn does_not_follow_legacy_staging_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let outside = dir.path().join("outside.txt");
        std::fs::write(&outside, b"untouched").unwrap();

        let target = dir.path().join("note.txt");
        // Pre-stage a symlink at the legacy deterministic staging path.
        let legacy = dir.path().join(".note.txt.Gear.tmp");
        symlink(&outside, &legacy).unwrap();

        write_atomic(&target, b"payload").unwrap();

        assert_eq!(std::fs::read(&target).unwrap(), b"payload");
        // The pre-staged symlink target must not have been written through.
        assert_eq!(std::fs::read(&outside).unwrap(), b"untouched");
    }
}
