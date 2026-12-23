//! RawBoy Viewer for Windows: a window for the page of `web/packages/viewer/app`, the two plugins behind it, RawBoy Desktop to
//! hand photos to, and updates.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod hand_off;

#[cfg(windows)]
fn main() {
    #[cfg_attr(not(debug_assertions), allow(unused_mut))]
    let mut context = tauri::generate_context!();
    #[cfg(debug_assertions)]
    if let Some(port) = std::env::var("RAWBOY_DEVTOOLS_PORT").ok().and_then(|port| port.parse().ok()) {
        open_devtools_port(context.config_mut(), port);
    }
    let mut builder = rawboy_shell::add(tauri::Builder::default()).plugin(rawboy_host::init()).invoke_handler(
        tauri::generate_handler![hand_off::has_rawboy, hand_off::open_in_rawboy, hand_off::send_to_auto,],
    );
    // Only installers of a release are told where updates are and whose signature to trust (windows-installer.yml).
    if context.config().plugins.0.contains_key("updater") {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder.run(context).expect("the window opens");
}

/// Lets `windows/tools/smoke.mjs` watch the page. The features are those Tauri turns off itself: arguments of our own replace
/// its own.
#[cfg(all(windows, debug_assertions))]
fn open_devtools_port(config: &mut tauri::Config, port: u16) {
    for window in &mut config.app.windows {
        window.additional_browser_args = Some(format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
        ));
    }
}

#[cfg(not(windows))]
fn main() {
    println!("This needs Windows.");
}
