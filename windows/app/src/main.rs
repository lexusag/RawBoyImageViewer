//! RawBoy Viewer for Windows: a window for the page of `web/packages/viewer/app`, and the two plugins behind it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
fn main() {
    rawboy_shell::add(tauri::Builder::default())
        .plugin(rawboy_host::init())
        .run(tauri::generate_context!())
        .expect("the window opens");
}

#[cfg(not(windows))]
fn main() {
    println!("This needs Windows.");
}
