// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Started to run one of the AI's commands confined, not as the app.
    if let Some(code) = gear_lib::run_as_sandbox_helper() {
        std::process::exit(code);
    }
    // Started by git or ssh to ask the user something.
    if let Some(code) = gear_lib::run_as_askpass_helper() {
        std::process::exit(code);
    }
    #[cfg(target_os = "macos")]
    {
        // Disable macOS press-and-hold character popup, so key repeat works in
        // the terminal.
        use objc2::msg_send;
        use objc2_foundation::{ns_string, NSUserDefaults};
        unsafe {
            let defaults = NSUserDefaults::standardUserDefaults();
            let key = ns_string!("ApplePressAndHoldEnabled");
            let _: () = msg_send![&defaults, setBool: false, forKey: key];
        }
    }

    gear_lib::run()
}
