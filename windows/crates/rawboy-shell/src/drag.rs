use std::sync::mpsc::{channel, Sender};

use rawboy_host::{ErrorCode, HostError, Result};
use windows::core::HSTRING;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Ole::{DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::Shell::{DefSubclassProc, SHDoDragDrop, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_APP};

use crate::apps::{data_object, shell_paths};
use crate::main_window::Handle;

/// Asks the window to drag the files that come with it.
const DRAG: u32 = WM_APP + 0x52;

struct Request {
    files: Vec<HSTRING>,
    done: Sender<windows::core::Result<()>>,
}

/// Lets [`start`] work in [window]. On the window's own thread.
pub fn listen(window: HWND) {
    unsafe {
        let _ = SetWindowSubclass(window, Some(hear_requests), 2, 0);
    }
}

/// Drags the files, for as long as a mouse button is down. Blocks until they were dropped, or not.
pub fn start(window: Handle, paths: &[String]) -> Result<()> {
    let files = shell_paths(paths)?;
    let (done, result) = channel();
    let request = Box::into_raw(Box::new(Request { files, done }));
    let failed = |e: windows::core::Error| HostError::new(ErrorCode::Io, format!("The files can't be dragged: {e}"));
    // A drag belongs to the thread of the window. It takes that over with a message loop of its own, so it has to begin from a
    // message, not from inside one of Tauri's callbacks, which would hear nothing until it ends.
    if let Err(e) = unsafe { PostMessageW(Some(window.get()), DRAG, WPARAM(0), LPARAM(request as isize)) } {
        drop(unsafe { Box::from_raw(request) });
        return Err(failed(e));
    }
    result.recv().unwrap_or(Ok(())).map_err(failed)
}

/// Whether Ctrl is held: files are copied then.
pub fn copies() -> bool {
    is_down(VK_CONTROL.0)
}

fn is_down(key: u16) -> bool {
    unsafe { GetAsyncKeyState(key.into()) < 0 }
}

/// # Safety
/// [DRAG] is only sent by [`start`].
unsafe extern "system" fn hear_requests(
    window: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    _: usize,
) -> LRESULT {
    if message != DRAG {
        return DefSubclassProc(window, message, w, l);
    }
    let Request { files, done } = *Box::from_raw(l.0 as *mut Request);
    // Let go already: a drag would drop them at once, wherever the pointer is.
    let result = if is_down(VK_LBUTTON.0) || is_down(VK_RBUTTON.0) { drag(window, &files) } else { Ok(()) };
    let _ = done.send(result);
    LRESULT(0)
}

fn drag(window: HWND, files: &[HSTRING]) -> windows::core::Result<()> {
    let effects = DROPEFFECT_COPY | DROPEFFECT_MOVE | DROPEFFECT_LINK;
    unsafe { SHDoDragDrop(Some(window), &data_object(files)?, None, effects) }.map(|_| ())
}
