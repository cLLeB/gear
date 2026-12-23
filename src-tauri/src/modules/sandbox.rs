//! Runs the AI's commands so that they can only change files in the project
//! (and a temporary folder of their own). Reading stays possible.
//!
//! macOS: `sandbox-exec`. Linux: bubblewrap. Both can cut off the network,
//! all but this computer. Windows: a lower integrity level, set by starting
//! the command through this program itself (see `run_as_helper`); it doesn't
//! limit the network.
//!
//! When the sandbox can't be set up the command doesn't run at all.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Deserialize;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sandbox {
    /// The only folder its commands may change.
    pub root: String,
    #[serde(default)]
    pub network: bool,
    /// The repository a copy of the project belongs to: git keeps its commits there.
    #[serde(default)]
    pub git_dir: Option<String>,
    /// Folders outside the project the user added to it.
    #[serde(default)]
    pub extra: Vec<String>,
}

/// Would let a command run something outside the sandbox later on.
const PROTECTED: &[&str] = &[
    ".git/hooks",
    ".git/config",
    ".gear",
    ".claude",
    ".mcp.json",
    ".vscode",
];

/// The folders a command may change, and what in them it may not.
struct Places {
    open: Vec<PathBuf>,
    closed: Vec<PathBuf>,
}

impl Places {
    fn of(root: &Path, git_dir: Option<&Path>) -> Self {
        let mut open = vec![root.to_path_buf()];
        let mut closed: Vec<PathBuf> = PROTECTED.iter().map(|p| root.join(p)).collect();
        // In a copy this only names the repository; changed, it would name another folder.
        if root.join(".git").is_file() {
            closed.push(root.join(".git"));
        }
        if let Some(git) = git_dir {
            open.push(git.to_path_buf());
            closed.extend([git.join("hooks"), git.join("config")]);
        }
        Self { open, closed }
    }

    fn add(&mut self, folder: PathBuf) {
        self.closed.extend(PROTECTED.iter().map(|p| folder.join(p)));
        self.open.push(folder);
    }
}

/// A drive, the home folder, or something around it.
fn holds_everything(folder: &Path) -> bool {
    folder.parent().is_none()
        || dirs::home_dir()
            .and_then(|h| h.canonicalize().ok())
            .is_some_and(|h| h.starts_with(folder))
}

#[cfg(windows)]
const HELPER_FLAG: &str = "--gear-sandbox";

fn own_temp() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("gear-sandbox");
    std::fs::create_dir_all(&dir).map_err(|e| format!("sandbox: {e}"))?;
    std::fs::canonicalize(&dir).map_err(|e| format!("sandbox: {e}"))
}

/// Temporary files and package caches go where it may write.
fn redirect(cmd: &mut Command, tmp: &Path) {
    #[cfg(windows)]
    let tmp = crate::modules::fs::to_canon(tmp).replace('/', "\\");
    #[cfg(not(windows))]
    let tmp = tmp.to_string_lossy().into_owned();
    for key in ["TMPDIR", "TMP", "TEMP"] {
        cmd.env(key, &tmp);
    }
    cmd.env(
        "npm_config_cache",
        format!("{tmp}{}npm", std::path::MAIN_SEPARATOR),
    );
    cmd.env("npm_config_update_notifier", "false");
    cmd.env(
        "PIP_CACHE_DIR",
        format!("{tmp}{}pip", std::path::MAIN_SEPARATOR),
    );
    cmd.env("GEAR_SANDBOX", "1");
}

fn inside(cmd: &Command, program: &str, before: &[String]) -> Command {
    let mut out = Command::new(program);
    out.args(before).arg(cmd.get_program()).args(cmd.get_args());
    for (k, v) in cmd.get_envs() {
        match v {
            Some(v) => out.env(k, v),
            None => out.env_remove(k),
        };
    }
    if let Some(dir) = cmd.get_current_dir() {
        out.current_dir(dir);
    }
    out
}

/// The same command, confined.
pub fn wrap(cmd: Command, sandbox: &Sandbox) -> Result<Command, String> {
    let root = std::fs::canonicalize(&sandbox.root).map_err(|e| format!("sandbox: {e}"))?;
    if holds_everything(&root) {
        return Err(
            "sandbox: open a project folder first; this one holds your whole home folder".into(),
        );
    }
    let tmp = own_temp()?;
    let git_dir = sandbox
        .git_dir
        .as_deref()
        .and_then(|d| std::fs::canonicalize(d).ok())
        .filter(|d| d.join("HEAD").is_file() && d.join("objects").is_dir());
    let mut places = Places::of(&root, git_dir.as_deref());
    for dir in sandbox
        .extra
        .iter()
        .filter_map(|d| std::fs::canonicalize(d).ok())
    {
        if dir.is_dir() && !holds_everything(&dir) {
            places.add(dir);
        }
    }
    #[cfg(target_os = "macos")]
    let mut out = {
        let profile = seatbelt(&places, &tmp, sandbox.network);
        inside(&cmd, "/usr/bin/sandbox-exec", &["-p".into(), profile])
    };
    #[cfg(target_os = "linux")]
    let mut out = {
        let bwrap = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"]
            .into_iter()
            .find(|p| Path::new(p).is_file())
            .ok_or("sandbox: install bubblewrap (the package is called bubblewrap), or turn the sandbox off")?;
        inside(&cmd, bwrap, &bubblewrap(&places, &tmp, sandbox.network))
    };
    #[cfg(windows)]
    let mut out = {
        win::allow_writes(&places, &tmp)?;
        let exe = std::env::current_exe().map_err(|e| format!("sandbox: {e}"))?;
        inside(&cmd, &exe.to_string_lossy(), &[HELPER_FLAG.into()])
    };
    redirect(&mut out, &tmp);
    crate::modules::proc::hide_console(&mut out);
    Ok(out)
}

#[cfg(any(target_os = "macos", test))]
fn seatbelt(places: &Places, tmp: &Path, network: bool) -> String {
    let quote = |p: &Path| {
        let p = p.to_string_lossy();
        format!("\"{}\"", p.replace('\\', "\\\\").replace('"', "\\\""))
    };
    let mut p = String::from("(version 1)\n(allow default)\n(deny file-write*)\n");
    p.push_str("(allow file-write* (literal \"/dev/null\") (literal \"/dev/zero\") (literal \"/dev/tty\") (literal \"/dev/dtracehelper\") (subpath \"/dev/fd\"))\n");
    for dir in places.open.iter().map(PathBuf::as_path).chain([tmp]) {
        p.push_str(&format!("(allow file-write* (subpath {}))\n", quote(dir)));
    }
    for dir in &places.closed {
        p.push_str(&format!("(deny file-write* (subpath {}))\n", quote(dir)));
    }
    if !network {
        p.push_str("(deny network*)\n(allow network* (local ip \"localhost:*\") (remote ip \"localhost:*\"))\n(allow network-outbound (literal \"/private/var/run/syslog\"))\n");
    }
    p
}

#[cfg(any(target_os = "linux", test))]
fn bubblewrap(places: &Places, tmp: &Path, network: bool) -> Vec<String> {
    let s = |p: &Path| p.to_string_lossy().into_owned();
    let mut a: Vec<String> = [
        "--die-with-parent",
        "--unshare-pid",
        "--ro-bind",
        "/",
        "/",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
    ]
    .map(String::from)
    .to_vec();
    // The project may itself be under /tmp, so /tmp comes first.
    a.extend(["--bind".into(), s(tmp), "/tmp".into()]);
    for dir in [tmp]
        .into_iter()
        .chain(places.open.iter().map(PathBuf::as_path))
    {
        a.extend(["--bind".into(), s(dir), s(dir)]);
    }
    for p in places.closed.iter().filter(|p| p.exists()) {
        a.extend(["--ro-bind".into(), s(p), s(p)]);
    }
    if !network {
        a.push("--unshare-net".into());
    }
    a.push("--".into());
    a
}

/// Null when commands can be confined on this computer, otherwise why not.
#[tauri::command]
pub fn sandbox_problem() -> Option<String> {
    #[cfg(target_os = "linux")]
    if !["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"]
        .iter()
        .any(|p| Path::new(p).is_file())
    {
        return Some("Install bubblewrap first (the package is called bubblewrap).".into());
    }
    None
}

/// When this process was started to run a confined command: does so and
/// returns its exit code. Has to come before anything else at start.
pub fn run_as_helper() -> Option<i32> {
    #[cfg(windows)]
    {
        if std::env::args_os().nth(1)?.to_str()? != HELPER_FLAG {
            return None;
        }
        Some(match win::run_rest_of_command_line() {
            Ok(code) => code,
            Err(e) => {
                eprintln!("sandbox: {e}");
                126
            }
        })
    }
    #[cfg(not(windows))]
    None
}

#[cfg(windows)]
mod win {
    use std::collections::HashSet;
    use std::ffi::c_void;
    use std::io::Error;
    use std::mem::{size_of, zeroed};
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::ptr::{null, null_mut};
    use std::sync::Mutex;

    use windows_sys::Win32::Foundation::{
        CloseHandle, LocalFree, SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT,
    };
    use windows_sys::Win32::Security::Authorization::{
        ConvertStringSecurityDescriptorToSecurityDescriptorW, ConvertStringSidToSidW,
        GetNamedSecurityInfoW, SetNamedSecurityInfoW, SDDL_REVISION_1, SE_FILE_OBJECT,
    };
    use windows_sys::Win32::Security::{
        CreateRestrictedToken, EqualSid, GetAce, GetSecurityDescriptorSacl, SetTokenInformation,
        TokenIntegrityLevel, ACL, DISABLE_MAX_PRIVILEGE, LABEL_SECURITY_INFORMATION, PSID,
        SID_AND_ATTRIBUTES, SYSTEM_MANDATORY_LABEL_ACE, TOKEN_ADJUST_DEFAULT, TOKEN_ASSIGN_PRIMARY,
        TOKEN_DUPLICATE, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Console::{
        GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE,
    };
    use windows_sys::Win32::System::Environment::GetCommandLineW;
    use windows_sys::Win32::System::Threading::{
        CreateProcessAsUserW, GetCurrentProcess, GetExitCodeProcess, OpenProcessToken,
        ResumeThread, TerminateProcess, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED,
        CREATE_UNICODE_ENVIRONMENT, INFINITE, PROCESS_INFORMATION, STARTF_USESTDHANDLES,
        STARTUPINFOW,
    };

    /// Windows lets no process change or delete what has a higher integrity
    /// level than its own. This one is below everything of the user's, and
    /// above what browsers confine themselves to, so that the project isn't
    /// opened up to those.
    const CONFINED: &str = "S-1-16-6144";
    const NORMAL: &str = "S-1-16-8192";
    const SE_GROUP_INTEGRITY: u32 = 0x20;

    fn last<T>(what: &str) -> Result<T, String> {
        Err(format!("{what}: {}", Error::last_os_error()))
    }
    fn code(n: u32, what: &str) -> Result<(), String> {
        if n == 0 {
            Ok(())
        } else {
            Err(format!("{what}: {}", Error::from_raw_os_error(n as i32)))
        }
    }
    fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
        s.encode_wide().chain(Some(0)).collect()
    }

    /// Freed with LocalFree.
    struct Local(*mut c_void);
    impl Drop for Local {
        fn drop(&mut self) {
            unsafe { LocalFree(self.0) };
        }
    }
    struct Handle(HANDLE);
    impl Drop for Handle {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }

    fn sid(text: &str) -> Result<Local, String> {
        let mut out: PSID = null_mut();
        let w = wide(std::ffi::OsStr::new(text));
        if unsafe { ConvertStringSidToSidW(w.as_ptr(), &mut out) } == 0 {
            return last("sid");
        }
        Ok(Local(out))
    }

    unsafe fn has_level(name: &[u16], level: PSID) -> bool {
        let mut acl: *mut ACL = null_mut();
        let mut descriptor = null_mut();
        let read = GetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            LABEL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            null_mut(),
            &mut acl,
            &mut descriptor,
        );
        if read != 0 {
            return false;
        }
        let _descriptor = Local(descriptor);
        let mut ace: *mut c_void = null_mut();
        if acl.is_null() || (*acl).AceCount == 0 || GetAce(acl, 0, &mut ace) == 0 {
            return false;
        }
        let sid = &(*(ace as *const SYSTEM_MANDATORY_LABEL_ACE)).SidStart as *const u32;
        EqualSid(sid as PSID, level) != 0
    }

    /// Gives a file or folder an integrity level; what is made in the folder
    /// later gets it too. True when it had to be changed.
    fn set_level(path: &Path, level: &str) -> Result<bool, String> {
        let name = wide(path.as_os_str());
        let inherit = if path.is_dir() { "OICI" } else { "" };
        let sddl = wide(std::ffi::OsStr::new(&format!(
            "S:(ML;{inherit};NW;;;{level})"
        )));
        let who = sid(level)?;
        unsafe {
            if has_level(&name, who.0) {
                return Ok(false);
            }
            let mut descriptor = null_mut();
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                null_mut(),
            ) == 0
            {
                return last("level");
            }
            let _descriptor = Local(descriptor);
            let (mut present, mut acl, mut defaulted) = (0, null_mut(), 0);
            if GetSecurityDescriptorSacl(descriptor, &mut present, &mut acl, &mut defaulted) == 0 {
                return last("level");
            }
            code(
                SetNamedSecurityInfoW(
                    name.as_ptr(),
                    SE_FILE_OBJECT,
                    LABEL_SECURITY_INFORMATION,
                    null_mut(),
                    null_mut(),
                    null(),
                    acl,
                ),
                "setting the level",
            )?;
        }
        Ok(true)
    }

    /// Opens the project to confined commands. The first time that means
    /// every file in it, which takes a moment in a big one.
    pub fn allow_writes(places: &super::Places, tmp: &Path) -> Result<(), String> {
        static DONE: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);
        let mut done = DONE.lock().map_err(|_| "sandbox: lock".to_string())?;
        let done = done.get_or_insert_with(HashSet::new);
        let named = |p: &Path, e: String| format!("sandbox: {e} of {}", p.display());
        set_level(tmp, CONFINED).map_err(|e| named(tmp, e))?;
        for root in &places.open {
            if done.contains(root) {
                continue;
            }
            let who = sid(CONFINED)?;
            // The folder itself last: once it has the level, everything has.
            if !unsafe { has_level(&wide(root.as_os_str()), who.0) } {
                for entry in everything_in(root) {
                    let p = entry.path();
                    let skip = p == root || places.closed.iter().any(|c| p.starts_with(c));
                    if !skip && !entry.path_is_symlink() {
                        // One that can't be changed (in use, someone else's) stays closed.
                        let _ = set_level(p, CONFINED);
                    }
                }
                set_level(root, CONFINED).map_err(|e| named(root, e))?;
            }
            done.insert(root.to_path_buf());
        }
        // Looked at each time: they may have been made since.
        for p in places.closed.iter().filter(|p| p.exists()) {
            if set_level(p, NORMAL).map_err(|e| named(p, e))? && p.is_dir() {
                for entry in everything_in(p) {
                    let _ = set_level(entry.path(), NORMAL);
                }
            }
        }
        Ok(())
    }

    fn everything_in(dir: &Path) -> impl Iterator<Item = ignore::DirEntry> {
        ignore::WalkBuilder::new(dir)
            .standard_filters(false)
            .follow_links(false)
            .build()
            .flatten()
    }

    /// The program and arguments after the helper flag, exactly as they came.
    pub fn after_flag(line: &[u16]) -> Option<Vec<u16>> {
        let flag: Vec<u16> = format!(" {} ", super::HELPER_FLAG).encode_utf16().collect();
        let at = line.windows(flag.len()).position(|w| w == flag)?;
        Some(line[at + flag.len()..].to_vec())
    }

    pub fn run_rest_of_command_line() -> Result<i32, String> {
        let line = unsafe {
            let p = GetCommandLineW();
            let len = (0..).take_while(|&i| *p.add(i) != 0).count();
            std::slice::from_raw_parts(p, len).to_vec()
        };
        run_confined(after_flag(&line).ok_or("no command")?)
    }

    pub fn run_confined(mut line: Vec<u16>) -> Result<i32, String> {
        line.push(0);
        unsafe {
            let mut token: HANDLE = null_mut();
            let rights =
                TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ASSIGN_PRIMARY | TOKEN_ADJUST_DEFAULT;
            if OpenProcessToken(GetCurrentProcess(), rights, &mut token) == 0 {
                return last("token");
            }
            let token = Handle(token);
            let mut confined: HANDLE = null_mut();
            if CreateRestrictedToken(
                token.0,
                DISABLE_MAX_PRIVILEGE,
                0,
                null(),
                0,
                null(),
                0,
                null(),
                &mut confined,
            ) == 0
            {
                return last("restricting");
            }
            let confined = Handle(confined);
            let level = sid(CONFINED)?;
            let label = TOKEN_MANDATORY_LABEL {
                Label: SID_AND_ATTRIBUTES {
                    Sid: level.0,
                    Attributes: SE_GROUP_INTEGRITY,
                },
            };
            if SetTokenInformation(
                confined.0,
                TokenIntegrityLevel,
                (&label as *const TOKEN_MANDATORY_LABEL).cast(),
                size_of::<TOKEN_MANDATORY_LABEL>() as u32,
            ) == 0
            {
                return last("restricting");
            }

            let mut start: STARTUPINFOW = zeroed();
            start.cb = size_of::<STARTUPINFOW>() as u32;
            start.dwFlags = STARTF_USESTDHANDLES;
            start.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
            start.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
            start.hStdError = GetStdHandle(STD_ERROR_HANDLE);
            for h in [start.hStdInput, start.hStdOutput, start.hStdError] {
                SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
            }
            let mut p: PROCESS_INFORMATION = zeroed();
            if CreateProcessAsUserW(
                confined.0,
                null(),
                line.as_mut_ptr(),
                null(),
                null(),
                1,
                CREATE_NO_WINDOW | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT,
                null(),
                null(),
                &start,
                &mut p,
            ) == 0
            {
                return last("starting");
            }
            let process = Handle(p.hProcess);
            let thread = Handle(p.hThread);
            // Whatever it started ends with this process.
            let job = match crate::modules::proc::job::ProcessJob::create_for(p.dwProcessId) {
                Ok(j) => j,
                Err(e) => {
                    TerminateProcess(process.0, 1);
                    return Err(format!("job: {e}"));
                }
            };
            ResumeThread(thread.0);
            WaitForSingleObject(process.0, INFINITE);
            let mut exit = 0;
            GetExitCodeProcess(process.0, &mut exit);
            drop(job);
            Ok(exit as i32)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rules_name_the_project_and_nothing_else() {
        let places = |root: &str| Places::of(Path::new(root), Some(Path::new("/r/.git")));
        let p = seatbelt(&places("/w/a \"b\""), Path::new("/t"), false);
        for dir in ["/w/a \\\"b\\\"", "/t", "/r/.git"] {
            assert!(
                p.contains(&format!("(allow file-write* (subpath \"{dir}\"))")),
                "{p}"
            );
        }
        assert!(p.contains("hooks") && p.contains("(deny network*)"));
        assert!(!seatbelt(&places("/w"), Path::new("/t"), true).contains("network"));
        let b = bubblewrap(&places("/tmp/w"), Path::new("/tmp/gear-sandbox"), false);
        let tmp = b.iter().position(|a| a == "/tmp").unwrap();
        assert!(b.iter().position(|a| a == "/tmp/w").unwrap() > tmp);
        assert!(b.contains(&"--unshare-net".to_string()));
        assert_eq!(b.last().unwrap(), "--");
        let open = bubblewrap(&places("/w"), Path::new("/t"), true);
        assert!(!open.contains(&"--unshare-net".to_string()));
        let mut more = places("/w");
        more.add(PathBuf::from("/api"));
        let p = seatbelt(&more, Path::new("/t"), false);
        assert!(p.contains("(allow file-write* (subpath \"/api\"))"));
        assert!(more.closed.contains(&Path::new("/api").join(".git/hooks")));
    }

    #[test]
    fn refuses_a_folder_that_holds_everything() {
        let home = dirs::home_dir().unwrap();
        let s = Sandbox {
            root: home.to_string_lossy().into_owned(),
            network: true,
            git_dir: None,
            extra: vec![],
        };
        assert!(wrap(Command::new("x"), &s)
            .unwrap_err()
            .contains("home folder"));
    }

    #[cfg(windows)]
    fn git(args: &[&str], dir: &Path) {
        let ok = Command::new("git")
            .args(["-c", "user.name=a", "-c", "user.email=a@a"])
            .args(args)
            .current_dir(crate::modules::fs::to_canon(dir))
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    /// Commands really run confined; `run_confined` is what the helper does.
    #[cfg(windows)]
    #[test]
    fn writes_in_the_project_only() {
        let base = std::env::temp_dir().join(format!("gear-sbx-{}", std::process::id()));
        let root = base.join("project");
        std::fs::create_dir_all(root.join(".git/hooks")).unwrap();
        std::fs::write(root.join("old.txt"), "old").unwrap();
        std::fs::write(base.join("secret.txt"), "readable").unwrap();
        let root = std::fs::canonicalize(&root).unwrap();
        let tmp = own_temp().unwrap();
        git(&["init", "-q"], &root);
        git(&["commit", "-q", "--allow-empty", "-m", "first"], &root);
        let copy = base.join("copy");
        git(&["worktree", "add", "-q", &copy.to_string_lossy()], &root);
        win::allow_writes(&Places::of(&root, None), &tmp).unwrap();
        let dir = crate::modules::fs::to_canon(&root).replace('/', "\\");
        let shell = crate::modules::pty::shell_init::windows_shell_path();
        let run = |script: &str| {
            let line = format!("\"{}\" -NoProfile -ExecutionPolicy Bypass -Command \"$ErrorActionPreference='Stop'; Set-Location '{dir}'; {script}\"", shell.display());
            win::run_confined(line.encode_utf16().collect()).unwrap()
        };
        assert_eq!(run("'a' | Set-Content new.txt; 'b' | Set-Content old.txt; mkdir sub | Out-Null; 'c' | Set-Content sub/x.txt"), 0);
        assert_eq!(
            std::fs::read_to_string(root.join("old.txt"))
                .unwrap()
                .trim(),
            "b"
        );
        assert!(root.join("sub/x.txt").is_file());
        assert_ne!(run("'x' | Set-Content ../outside.txt"), 0);
        assert!(!base.join("outside.txt").exists());
        assert_ne!(run("Remove-Item ../secret.txt"), 0);
        assert_ne!(run("Move-Item ../secret.txt stolen.txt"), 0);
        assert!(base.join("secret.txt").is_file());
        assert_eq!(
            run("if ((Get-Content ../secret.txt) -ne 'readable') { exit 3 }"),
            0
        );
        assert_ne!(run("'x' | Set-Content .git/hooks/pre-commit"), 0);
        assert!(!root.join(".git/hooks/pre-commit").exists());
        // Made by the user after it was opened up: still part of the project.
        std::fs::write(root.join("later.txt"), "x").unwrap();
        assert_eq!(run("Remove-Item later.txt; Remove-Item old.txt"), 0);
        // Everyday tools work in it.
        assert_eq!(run("git add new.txt; git -c user.name=a -c user.email=a@a commit -qm x; exit $LASTEXITCODE"), 0);
        // Programs it starts are confined too, and the exit code comes through.
        assert_eq!(run("cmd /c 'echo x> ..\\outside.txt'; exit 7"), 7);
        assert!(!base.join("outside.txt").exists());
        // In a copy of the project git writes to the repository.
        let copy = std::fs::canonicalize(&copy).unwrap();
        win::allow_writes(&Places::of(&copy, Some(&root.join(".git"))), &tmp).unwrap();
        let there = crate::modules::fs::to_canon(&copy).replace('/', "\\");
        assert_eq!(run(&format!("Set-Location '{there}'; 'x' | Set-Content y.txt; git add y.txt; git -c user.name=a -c user.email=a@a commit -qm y; exit $LASTEXITCODE")), 0);
        assert_ne!(
            run(&format!("'gitdir: x' | Set-Content '{there}\\.git'")),
            0
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(windows)]
    #[test]
    fn passes_the_command_on_unchanged() {
        let line: Vec<u16> =
            "\"C:\\a b\\gear.exe\" --gear-sandbox pwsh -Command \"x --gear-sandbox \\\"y\\\"\""
                .encode_utf16()
                .collect();
        assert_eq!(
            String::from_utf16(&win::after_flag(&line).unwrap()).unwrap(),
            "pwsh -Command \"x --gear-sandbox \\\"y\\\"\""
        );
    }
}
