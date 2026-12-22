use std::ffi::c_void;
use std::os::windows::fs::MetadataExt;

use windows::core::HSTRING;
use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_FILES, FILETIME, HANDLE};
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::SystemServices::{IO_REPARSE_TAG_MOUNT_POINT, IO_REPARSE_TAG_SYMLINK};

use crate::{ErrorCode, HostError, HostPath, Result};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "tauri", derive(serde::Serialize), serde(rename_all = "camelCase"))]
pub enum EntryKind {
    File,
    Folder,
}

/// One thing in a folder, as the folder's own listing gives it.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "tauri", derive(serde::Serialize), serde(rename_all = "camelCase"))]
pub struct FolderEntry {
    pub name: String,
    pub kind: EntryKind,
    /// Bytes; `None` for folders and for links, whose target only [`stat`] looks up.
    pub size: Option<u64>,
    /// Milliseconds since 1970; `None` for links, and where the file system keeps no time.
    pub modified: Option<i64>,
    /// Only a placeholder is here (a cloud sync folder): reading the file downloads it.
    pub online_only: bool,
    /// Hidden in Windows, or a name starting with a dot. "System" alone doesn't hide: folders with an icon of their own
    /// have it, and Explorer shows them.
    pub hidden: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "tauri", derive(serde::Serialize), serde(rename_all = "camelCase"))]
pub struct FileStat {
    pub kind: EntryKind,
    /// Bytes; `None` for folders.
    pub size: Option<u64>,
    pub modified: Option<i64>,
    pub online_only: bool,
}

/// Everything in [folder], hidden things too, in no particular order.
pub fn list_folder(folder: &HostPath) -> Result<Vec<FolderEntry>> {
    Ok(list_attributes(folder)?.into_iter().map(|(entry, _)| entry).collect())
}

/// [list_folder], with whether each is a link to somewhere else.
pub(crate) fn list_attributes(folder: &HostPath) -> Result<Vec<(FolderEntry, bool)>> {
    let mut data = WIN32_FIND_DATAW::default();
    let find = match find_first(&folder.verbatim_children(), &mut data) {
        Ok(find) => find,
        Err(error) => {
            // Asked for a file's children, Windows answers with one of several errors; an empty drive has none to show.
            return match stat(folder)?.kind {
                EntryKind::File => Err(HostError::new(ErrorCode::WrongKind, format!("{folder} is a file"))),
                EntryKind::Folder if error.code() == ERROR_FILE_NOT_FOUND.to_hresult() => Ok(Vec::new()),
                EntryKind::Folder => Err(HostError::windows(&error, folder)),
            };
        }
    };
    let mut entries = Vec::new();
    loop {
        entries.extend(entry(&data).map(|e| (e, tag(&data).is_some_and(is_link_tag))));
        if let Err(error) = unsafe { FindNextFileW(*find, &mut data) } {
            if error.code() == ERROR_NO_MORE_FILES.to_hresult() {
                return Ok(entries);
            }
            return Err(HostError::windows(&error, folder));
        }
    }
}

/// What [path] is. A link is what it points to.
pub fn stat(path: &HostPath) -> Result<FileStat> {
    let name = path.verbatim();
    let mut data = WIN32_FILE_ATTRIBUTE_DATA::default();
    unsafe { GetFileAttributesExW(&name, GetFileExInfoStandard, (&raw mut data).cast()) }
        .map_err(|e| HostError::windows(&e, path))?;
    if data.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 && is_link(&name) {
        // This opens the target, but not for reading.
        let target = std::fs::metadata(name.to_os_string()).map_err(|e| HostError::io(&e, path))?;
        return Ok(describe(target.file_attributes(), target.file_size(), target.last_write_time()));
    }
    let size = join(data.nFileSizeHigh, data.nFileSizeLow);
    Ok(describe(data.dwFileAttributes, size, ticks(data.ftLastWriteTime)))
}

/// Reads one listing entry; `None` for `.` and `..`.
fn entry(data: &WIN32_FIND_DATAW) -> Option<FolderEntry> {
    let length = data.cFileName.iter().position(|&c| c == 0).unwrap_or(data.cFileName.len());
    let name = String::from_utf16_lossy(&data.cFileName[..length]);
    if name == "." || name == ".." {
        return None;
    }
    let size = join(data.nFileSizeHigh, data.nFileSizeLow);
    let mut stat = describe(data.dwFileAttributes, size, ticks(data.ftLastWriteTime));
    if tag(data) == Some(IO_REPARSE_TAG_SYMLINK) {
        // The link's own size (0) and time say nothing about the photo.
        (stat.size, stat.modified) = (None, None);
    }
    Some(FolderEntry {
        hidden: data.dwFileAttributes & FILE_ATTRIBUTE_HIDDEN.0 != 0 || name.starts_with('.'),
        name,
        kind: stat.kind,
        size: stat.size,
        modified: stat.modified,
        online_only: stat.online_only,
    })
}

fn describe(attributes: u32, size: u64, modified: u64) -> FileStat {
    // Listing a cloud folder fetches names, not files, so only files count as online-only.
    let folder = attributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0;
    let recalled = FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_OFFLINE;
    FileStat {
        kind: if folder { EntryKind::Folder } else { EntryKind::File },
        size: (!folder).then_some(size),
        modified: unix_ms(modified),
        online_only: !folder && attributes & recalled.0 != 0,
    }
}

/// What the folder says about [path] itself, a link's own attributes included; `None` if there is nothing. Not for a top.
pub(crate) fn own_attributes(path: &HostPath) -> Result<Option<(FILE_FLAGS_AND_ATTRIBUTES, bool)>> {
    let mut data = WIN32_FIND_DATAW::default();
    match find_first(&path.verbatim(), &mut data) {
        Ok(_) => Ok(Some((FILE_FLAGS_AND_ATTRIBUTES(data.dwFileAttributes), tag(&data).is_some_and(is_link_tag)))),
        Err(e) if e.code() == ERROR_FILE_NOT_FOUND.to_hresult() => Ok(None),
        Err(e) => Err(HostError::windows(&e, path)),
    }
}

/// Symbolic links and junctions.
fn is_link_tag(tag: u32) -> bool {
    tag == IO_REPARSE_TAG_SYMLINK || tag == IO_REPARSE_TAG_MOUNT_POINT
}

fn is_link(name: &HSTRING) -> bool {
    let mut data = WIN32_FIND_DATAW::default();
    find_first(name, &mut data).is_ok() && tag(&data) == Some(IO_REPARSE_TAG_SYMLINK)
}

/// The kind of reparse point: cloud placeholders are ones too, and must not be followed.
fn tag(data: &WIN32_FIND_DATAW) -> Option<u32> {
    (data.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0).then_some(data.dwReserved0)
}

/// Closes a search handle, which `CloseHandle` can't.
struct Find(HANDLE);

impl std::ops::Deref for Find {
    type Target = HANDLE;
    fn deref(&self) -> &HANDLE {
        &self.0
    }
}

impl Drop for Find {
    fn drop(&mut self) {
        let _ = unsafe { FindClose(self.0) };
    }
}

/// The names, sizes, times and attributes come from the folder itself in big blocks; short (8.3) names are left out.
fn find_first(pattern: &HSTRING, data: &mut WIN32_FIND_DATAW) -> windows::core::Result<Find> {
    let data: *mut c_void = (data as *mut WIN32_FIND_DATAW).cast();
    unsafe {
        FindFirstFileExW(pattern, FindExInfoBasic, data, FindExSearchNameMatch, None, FIND_FIRST_EX_LARGE_FETCH)
            .map(Find)
    }
}

fn join(high: u32, low: u32) -> u64 {
    u64::from(high) << 32 | u64::from(low)
}

fn ticks(time: FILETIME) -> u64 {
    join(time.dwHighDateTime, time.dwLowDateTime)
}

/// Windows counts 100 ns steps from 1601; 0 means there is no time.
fn unix_ms(ticks: u64) -> Option<i64> {
    const UNIX_EPOCH: i64 = 116_444_736_000_000_000;
    (ticks != 0).then(|| (ticks as i64 - UNIX_EPOCH).div_euclid(10_000))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_placeholders_by_their_attributes() {
        let online_only = |attributes: FILE_FLAGS_AND_ATTRIBUTES| describe(attributes.0, 1, 0).online_only;
        assert!(online_only(FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS));
        assert!(online_only(FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_ARCHIVE));
        assert!(online_only(FILE_ATTRIBUTE_OFFLINE));
        // "Always keep on this device", and a synced file that is here.
        assert!(!online_only(FILE_ATTRIBUTE_PINNED | FILE_ATTRIBUTE_REPARSE_POINT));
        assert!(!online_only(FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_RECALL_ON_OPEN));
    }

    #[test]
    fn counts_time_from_1970() {
        assert_eq!(unix_ms(0), None);
        assert_eq!(unix_ms(116_444_736_000_000_000), Some(0));
        assert_eq!(unix_ms(116_444_736_000_000_000 + 12_345_678), Some(1234));
        assert_eq!(unix_ms(116_444_736_000_000_000 - 1), Some(-1));
    }
}
