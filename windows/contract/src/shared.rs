//! Memory shared with the page, as an app's decoder would share a photo.

use std::time::Instant;

use rawboy_host::{HostError, SharedBytes, SharedRef};
use tauri::{command, Webview};
use windows::Win32::System::ProcessStatus::{GetPerformanceInfo, PERFORMANCE_INFORMATION};

#[derive(serde::Serialize)]
pub struct Shared {
    bytes: SharedRef,
    /// Making the memory and handing it over; filling it isn't in it.
    ms: f64,
}

/// [length] bytes, of which every 4093rd is its position modulo 251.
#[command(async)]
pub fn share(webview: Webview, length: usize) -> Result<Shared, HostError> {
    let start = Instant::now();
    let mut bytes = SharedBytes::new(&webview, length)?;
    let made = start.elapsed();
    for (i, byte) in bytes.bytes_mut().iter_mut().enumerate().step_by(4093) {
        *byte = (i % 251) as u8;
    }
    let start = Instant::now();
    let bytes = bytes.post()?;
    Ok(Shared { bytes, ms: (made + start.elapsed()).as_secs_f64() * 1000.0 })
}

/// As when decoding fails half-way.
#[command(async)]
pub fn share_and_drop(webview: Webview, length: usize) -> Result<(), HostError> {
    SharedBytes::new(&webview, length).map(drop)
}

/// What all programs together have reserved, in MB: shared memory counts for none of them alone.
#[command]
pub fn memory_in_use() -> Result<f64, String> {
    let mut info = PERFORMANCE_INFORMATION { cb: size_of::<PERFORMANCE_INFORMATION>() as u32, ..Default::default() };
    unsafe { GetPerformanceInfo(&mut info, info.cb) }.map_err(|e| e.to_string())?;
    Ok((info.CommitTotal * info.PageSize) as f64 / 1024.0 / 1024.0)
}
