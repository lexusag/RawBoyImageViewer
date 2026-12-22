use windows::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems};

use crate::com::{on_shell_thread, shell_path};
use crate::{stat, ErrorCode, HostError, HostPath, Result};

/// Opens [path]'s folder in Explorer, with [path] selected.
pub fn reveal(path: &HostPath) -> Result<()> {
    stat(path)?;
    let plain = shell_path(path)?;
    let shown = on_shell_thread(move || unsafe {
        let item = ILCreateFromPathW(&plain);
        if item.is_null() {
            return Err(windows::core::Error::from_thread());
        }
        let shown = SHOpenFolderAndSelectItems(item, None, 0);
        ILFree(Some(item));
        shown
    });
    match shown {
        Some(Ok(())) => Ok(()),
        Some(Err(e)) => Err(HostError::windows(&e, path)),
        None => Err(HostError::new(ErrorCode::Io, format!("{path} can't be shown"))),
    }
}
