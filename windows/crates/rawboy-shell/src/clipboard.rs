use std::time::Duration;

use rawboy_host::com::shell_path;
use rawboy_host::{stat, ErrorCode, HostError, HostPath, Result};
use windows::core::w;
use windows::Win32::Foundation::{GlobalFree, HANDLE};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{CF_HDROP, DROPEFFECT_COPY};

/// Puts the files themselves on the clipboard, as Explorer's Copy does.
pub fn copy_files(paths: &[String]) -> Result<()> {
    let mut names = Vec::new();
    for path in paths {
        let path = HostPath::parse(path)?;
        stat(&path)?;
        names.push(shell_path(&path)?);
    }
    if names.is_empty() {
        return Err(HostError::new(ErrorCode::Invalid, "No files to copy"));
    }

    // DROPFILES: where the names start, a point and a flag that don't matter here, and that they are UTF-16. Then the names,
    // each with a zero after it, and one more zero.
    let mut files: Vec<u8> = [20u32, 0, 0, 0, 1].iter().flat_map(|n| n.to_le_bytes()).collect();
    for name in &names {
        files.extend(name.iter().chain(&[0]).flat_map(|c| c.to_le_bytes()));
    }
    files.extend([0, 0]);

    let failed = |e: windows::core::Error| HostError::new(ErrorCode::Busy, format!("The clipboard can't be used: {e}"));
    unsafe {
        // Another program may be reading it.
        let mut tries = 0;
        while let Err(e) = OpenClipboard(None) {
            tries += 1;
            if tries == 10 {
                return Err(failed(e));
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let copied = EmptyClipboard().and_then(|()| {
            set(u32::from(CF_HDROP.0), &files)?;
            // Or pasting might move them.
            set(RegisterClipboardFormatW(w!("Preferred DropEffect")), &DROPEFFECT_COPY.0.to_le_bytes())
        });
        let _ = CloseClipboard();
        copied.map_err(failed)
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
