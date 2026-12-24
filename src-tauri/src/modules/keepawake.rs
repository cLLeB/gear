//! Keeps the computer from going to sleep by itself while something runs.
//! The screen may still turn off, and closing the lid or choosing Sleep still
//! works. Released when asked, and at the latest when Gear ends.

use std::sync::Mutex;

static HOLD: Mutex<Option<imp::Hold>> = Mutex::new(None);

/// `why` starts (or continues) holding; None lets the computer sleep again.
/// Returns whether it is held now.
#[tauri::command]
pub async fn keep_awake(why: Option<String>) -> Result<bool, String> {
    let mut hold = HOLD.lock().map_err(|e| e.to_string())?;
    match why {
        None => *hold = None,
        Some(why) if hold.is_none() => *hold = Some(imp::Hold::new(&why)?),
        Some(_) => {}
    }
    Ok(hold.is_some())
}

#[cfg(windows)]
mod imp {
    use std::sync::mpsc;

    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED,
    };

    /// The request belongs to the thread that made it, so one thread is kept
    /// for it; it ends, and with it the request, when this is dropped.
    pub struct Hold {
        _alive: mpsc::Sender<()>,
    }

    impl Hold {
        pub fn new(_why: &str) -> Result<Self, String> {
            let (alive, dropped) = mpsc::channel::<()>();
            let (ready, done) = mpsc::channel();
            std::thread::spawn(move || {
                // SAFETY: plain call without pointers.
                let ok = unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
                let _ = ready.send(ok != 0);
                let _ = dropped.recv();
                // SAFETY: as above.
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            });
            match done.recv() {
                Ok(true) => Ok(Self { _alive: alive }),
                _ => Err("Windows refused to stay awake".into()),
            }
        }
    }
}

#[cfg(unix)]
mod imp {
    use std::process::{Child, Command, Stdio};

    /// The system's own tool, running for as long as this exists.
    pub struct Hold(Child);

    impl Hold {
        pub fn new(why: &str) -> Result<Self, String> {
            command(why)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map(Self)
                .map_err(|e| format!("can't keep the computer awake: {e}"))
        }
    }

    #[cfg(target_os = "macos")]
    fn command(_why: &str) -> Command {
        let mut c = Command::new("/usr/bin/caffeinate");
        // Ends with Gear even if Gear can't end it.
        c.args(["-i", "-w", &std::process::id().to_string()]);
        c
    }

    #[cfg(not(target_os = "macos"))]
    fn command(why: &str) -> Command {
        let mut c = Command::new("systemd-inhibit");
        c.args(["--what=idle:sleep", "--who=Gear", "--mode=block"])
            .arg(format!("--why={why}"))
            .args(["tail", "-f", "/dev/null", "--pid"])
            .arg(std::process::id().to_string());
        c
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn holds_and_lets_go() {
        let ask = |why: Option<&str>| {
            tauri::async_runtime::block_on(keep_awake(why.map(String::from))).unwrap()
        };
        assert!(ask(Some("test")));
        assert!(ask(Some("again")));
        assert!(!ask(None));
        assert!(!ask(None));
    }
}
