use windows::core::HSTRING;
use windows::Win32::Foundation::SIZE;
use windows::Win32::UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_THUMBNAILONLY};

use super::OwnedBitmap;
use crate::com::{on_shell_thread, shell_path};
use crate::{ErrorCode, HostError, HostPath, Result};

/// Explorer's thumbnail of [path], not an icon.
pub fn thumbnail(path: &HostPath, max_pixels: u32) -> Result<OwnedBitmap> {
    let name: HSTRING = shell_path(path)?;
    let edge = i32::try_from(max_pixels).unwrap_or(i32::MAX);
    let bitmap = on_shell_thread(move || unsafe {
        let item: IShellItemImageFactory = SHCreateItemFromParsingName(&name, None)?;
        item.GetImage(SIZE { cx: edge, cy: edge }, SIIGBF_THUMBNAILONLY).map(OwnedBitmap)
    });
    match bitmap {
        Some(Ok(bitmap)) => Ok(bitmap),
        _ => Err(HostError::new(ErrorCode::Unsupported, format!("Windows has no thumbnail of {path}"))),
    }
}
