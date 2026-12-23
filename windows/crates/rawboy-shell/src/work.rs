//! Exports and packing, which can take an hour: meanwhile the computer doesn't go to sleep by itself, and signing out or
//! shutting down shows what it would interrupt.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Runtime, Window};
use windows::core::w;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
use windows::Win32::System::Shutdown::{ShutdownBlockReasonCreate, ShutdownBlockReasonDestroy};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::WM_QUERYENDSESSION;

use crate::main_window::handle;

static WORKING: AtomicBool = AtomicBool::new(false);

/// Work that takes long begins, or has ended.
pub fn set<R: Runtime>(window: &Window<R>, working: bool) {
    if WORKING.swap(working, Ordering::Relaxed) == working {
        return;
    }
    let owner = window.clone();
    // Both belong to a thread: staying awake ends with the thread that asked for it, and a window's reason is its own thread's.
    let _ = window.run_on_main_thread(move || {
        // Two changes may come in the wrong order: only the latest counts.
        let working = WORKING.load(Ordering::Relaxed);
        unsafe { SetThreadExecutionState(if working { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }) };
        let Ok(window) = handle(&owner) else { return };
        let _ = unsafe {
            if working {
                ShutdownBlockReasonCreate(window.get(), w!("Photos are still being exported or packed."))
            } else {
                ShutdownBlockReasonDestroy(window.get())
            }
        };
    });
}

/// Lets [window] answer when the user signs out. On the window's own thread.
pub fn listen(window: HWND) {
    unsafe {
        let _ = SetWindowSubclass(window, Some(hear_sign_out), 3, 0);
    }
}

unsafe extern "system" fn hear_sign_out(
    window: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    _: usize,
) -> LRESULT {
    if message == WM_QUERYENDSESSION && WORKING.load(Ordering::Relaxed) {
        return LRESULT(0); // Windows shows the reason, with "Sign out anyway"
    }
    DefSubclassProc(window, message, w, l)
}
