use std::fs::{File, OpenOptions};
use std::io::ErrorKind;
use std::os::windows::fs::{FileExt, OpenOptionsExt};

use windows::Win32::Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE};

use crate::change::retry;
use crate::{stat, EntryKind, ErrorCode, HostError, HostPath, Result};

/// The whole file. Downloads an online-only one.
pub fn read_file(path: &HostPath) -> Result<Vec<u8>> {
    read_range(path, 0, u64::MAX)
}

/// Up to [length] bytes from [start]; fewer, or none, where the file ends first. Downloads an online-only file, or the
/// part of it that the sync client can fetch alone.
pub fn read_range(path: &HostPath, start: u64, length: u64) -> Result<Vec<u8>> {
    let failed = |e: std::io::Error| HostError::io(&e, path);
    let file = retry(|| open(path))?;
    let left = file.metadata().map_err(failed)?.len().saturating_sub(start);
    // Never more than the file has: [length] comes from the page.
    let wanted =
        usize::try_from(length.min(left)).map_err(|_| HostError::new(ErrorCode::Io, format!("{path} is too big")))?;
    let mut bytes = Vec::new();
    bytes
        .try_reserve_exact(wanted)
        .map_err(|_| HostError::new(ErrorCode::Io, format!("Not enough memory for {path}")))?;
    bytes.resize(wanted, 0);
    let mut done = 0;
    while done < wanted {
        match file.seek_read(&mut bytes[done..], start + done as u64) {
            Ok(0) => break, // it got shorter meanwhile
            Ok(n) => done += n,
            Err(e) if e.kind() == ErrorKind::Interrupted => {}
            Err(e) => return Err(failed(e)),
        }
    }
    bytes.truncate(done);
    Ok(bytes)
}

/// Opens [path] so that other programs can still write, rename and delete it.
fn open(path: &HostPath) -> Result<File> {
    OpenOptions::new()
        .read(true)
        .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE).0)
        .open(path.verbatim().to_os_string())
        .map_err(|e| {
            // Windows calls a folder "access denied".
            if matches!(stat(path), Ok(s) if s.kind == EntryKind::Folder) {
                return HostError::new(ErrorCode::WrongKind, format!("{path} is a folder"));
            }
            HostError::io(&e, path)
        })
}
