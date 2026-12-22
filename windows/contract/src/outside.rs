//! What the user, Explorer and other programs do.

use std::path::Path;
use std::time::{Duration, Instant};

use tauri::command;
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
use windows::Win32::System::Ole::CF_HDROP;
use windows::Win32::System::Threading::GetCurrentProcessId;
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE,
};

/// Starts the app a second time from [folder], and says how that one ended.
#[command]
pub async fn start_again(folder: String, args: Vec<String>) -> Result<Option<i32>, String> {
    let app = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut second = std::process::Command::new(app)
        .args(args)
        .current_dir(Path::new(&folder))
        .spawn()
        .map_err(|e| e.to_string())?;
    second.wait().map(|s| s.code()).map_err(|e| e.to_string())
}

/// Waits until this app shows a dialog, and closes it. False if none came.
#[command]
pub async fn cancel_dialog() -> bool {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(10) {
        let mut dialog = HWND::default();
        unsafe {
            let _ = EnumWindows(Some(find_dialog), LPARAM(&raw mut dialog as isize));
            if !dialog.is_invalid() {
                // A file dialog that is still being built ignores it.
                std::thread::sleep(Duration::from_millis(500));
                return PostMessageW(Some(dialog), WM_CLOSE, WPARAM(0), LPARAM(0)).is_ok();
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

unsafe extern "system" fn find_dialog(window: HWND, found: LPARAM) -> BOOL {
    let mut process = 0;
    GetWindowThreadProcessId(window, Some(&mut process));
    let mut class = [0; 16];
    let length = GetClassNameW(window, &mut class) as usize;
    let ours = process == GetCurrentProcessId() && IsWindowVisible(window).as_bool();
    if ours && String::from_utf16_lossy(&class[..length]) == "#32770" {
        *(found.0 as *mut HWND) = window;
        return false.into();
    }
    true.into()
}

/// What pasting would paste.
#[command]
pub fn files_on_clipboard() -> Result<Vec<String>, String> {
    unsafe {
        OpenClipboard(None).map_err(|e| e.to_string())?;
        let files = GetClipboardData(u32::from(CF_HDROP.0)).map(|data| {
            let drop = HDROP(data.0);
            let count = DragQueryFileW(drop, u32::MAX, None);
            let name = |i| {
                let mut name = [0; 1024];
                let length = DragQueryFileW(drop, i, Some(&mut name)) as usize;
                String::from_utf16_lossy(&name[..length])
            };
            (0..count).map(name).collect()
        });
        let _ = CloseClipboard();
        files.map_err(|e| e.to_string())
    }
}
