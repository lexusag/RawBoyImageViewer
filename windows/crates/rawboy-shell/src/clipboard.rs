use std::time::Duration;

use rawboy_host::{ErrorCode, HostError, HostPath, Result};
use windows::core::w;
use windows::Win32::Foundation::{GlobalFree, HANDLE};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{CF_HDROP, DROPEFFECT_COPY};
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

use crate::apps::shell_paths;

/// Puts the files themselves on the clipboard, as Explorer's Copy does.
pub fn copy_files(paths: &[String]) -> Result<()> {
    let names = shell_paths(paths)?;

    // DROPFILES: where the names start, a point and a flag that don't matter here, and that they are UTF-16. Then the names,
    // each with a zero after it, and one more zero.
    let mut files: Vec<u8> = [20u32, 0, 0, 0, 1].iter().flat_map(|n| n.to_le_bytes()).collect();
    for name in &names {
        files.extend(name.iter().chain(&[0]).flat_map(|c| c.to_le_bytes()));
    }
    files.extend([0, 0]);

    let _open = Open::now()?;
    unsafe {
        let copied = EmptyClipboard().and_then(|()| {
            set(u32::from(CF_HDROP.0), &files)?;
            // Or pasting might move them.
            set(RegisterClipboardFormatW(w!("Preferred DropEffect")), &DROPEFFECT_COPY.0.to_le_bytes())
        });
        copied.map_err(failed)
    }
}

/// The files on the clipboard, those with a path; none when there is something else.
pub fn files() -> Result<Vec<String>> {
    if unsafe { IsClipboardFormatAvailable(u32::from(CF_HDROP.0)) }.is_err() {
        return Ok(Vec::new());
    }
    let _open = Open::now()?;
    unsafe {
        let drop = HDROP(GetClipboardData(u32::from(CF_HDROP.0)).map_err(failed)?.0);
        let name = |i| {
            let mut name = vec![0; DragQueryFileW(drop, i, None) as usize + 1];
            let length = DragQueryFileW(drop, i, Some(&mut name)) as usize;
            Some(HostPath::parse(&String::from_utf16(&name[..length]).ok()?).ok()?.to_string())
        };
        Ok((0..DragQueryFileW(drop, u32::MAX, None)).filter_map(name).collect())
    }
}

fn failed(e: windows::core::Error) -> HostError {
    HostError::new(ErrorCode::Busy, format!("The clipboard can't be used: {e}"))
}

/// The clipboard is this thread's, until it is dropped.
struct Open;

impl Open {
    fn now() -> Result<Self> {
        // Another program may be reading it.
        let mut tries = 0;
        while let Err(e) = unsafe { OpenClipboard(None) } {
            tries += 1;
            if tries == 10 {
                return Err(failed(e));
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        Ok(Self)
    }
}

impl Drop for Open {
    fn drop(&mut self) {
        let _ = unsafe { CloseClipboard() };
    }
}

/// # Safety
/// The clipboard is open.
unsafe fn set(format: u32, bytes: &[u8]) -> windows::core::Result<()> {
    let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
    let start = GlobalLock(memory).cast::<u8>();
    if start.is_null() {
        let error = windows::core::Error::from_thread();
        let _ = GlobalFree(Some(memory));
        return Err(error);
    }
    start.copy_from_nonoverlapping(bytes.as_ptr(), bytes.len());
    let _ = GlobalUnlock(memory);
    // It is the clipboard's from now on, unless that failed.
    if let Err(e) = SetClipboardData(format, Some(HANDLE(memory.0))) {
        let _ = GlobalFree(Some(memory));
        return Err(e);
    }
    Ok(())
}
