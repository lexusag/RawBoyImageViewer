use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::os::windows::fs::OpenOptionsExt;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use windows::Win32::Foundation::ERROR_NOT_SAME_DEVICE;
use windows::Win32::Storage::FileSystem::*;

use crate::folder::{list_attributes, own_attributes};
use crate::{stat, EntryKind, ErrorCode, HostError, HostPath, Result};

/// Writes the whole file or, when it fails, leaves the old one as it was: a sync client or another program never sees half
/// of it. The folder must exist.
///
/// The bytes go into a temporary file beside it, reach the disk, and take the name in one step. (`ReplaceFileW` would keep
/// more of the old file, such as its creation date, but needs two steps, with no file of that name in between.)
pub fn write_file_atomic(path: &HostPath, bytes: &[u8]) -> Result<()> {
    if path.is_top() {
        return Err(is_folder(path));
    }
    let mut path = path.clone();
    let mut old = own_attributes(&path)?;
    if let Some((_, true)) = old {
        // Keep the link, and write what it points to.
        let target = fs::canonicalize(path.verbatim().to_os_string()).map_err(|e| HostError::io(&e, &path))?;
        path = HostPath::parse(&target.to_string_lossy())?;
        old = own_attributes(&path)?;
    }
    let attributes = old.map_or(FILE_FLAGS_AND_ATTRIBUTES(0), |(attributes, _)| attributes);
    if attributes.contains(FILE_ATTRIBUTE_DIRECTORY) {
        return Err(is_folder(&path));
    }
    if attributes.contains(FILE_ATTRIBUTE_READONLY) {
        return Err(HostError::new(ErrorCode::Denied, format!("{path} is read-only")));
    }

    let temporary = Temporary::beside(&path);
    let failed = |e: std::io::Error| HostError::io(&e, &path);
    let mut file = OpenOptions::new().write(true).create_new(true).open(temporary.os()).map_err(failed)?;
    file.write_all(bytes).and_then(|()| file.sync_all()).map_err(failed)?;
    drop(file);
    let kept = attributes
        & (FILE_ATTRIBUTE_HIDDEN
            | FILE_ATTRIBUTE_SYSTEM
            | FILE_ATTRIBUTE_NOT_CONTENT_INDEXED
            | FILE_ATTRIBUTE_PINNED
            | FILE_ATTRIBUTE_UNPINNED);
    if kept.0 != 0 {
        unsafe { SetFileAttributesW(&temporary.0.verbatim(), kept | FILE_ATTRIBUTE_ARCHIVE) }
            .map_err(|e| HostError::windows(&e, &path))?;
    }
    Ok(rename(&temporary.0, &path, true)?)
}

/// Moves or renames; a change of case only is a rename too. With [replace], a file may take another file's place. The
/// target's folder must exist.
pub fn move_to(from: &HostPath, to: &HostPath, replace: bool) -> Result<()> {
    let kind = stat(from)?.kind;
    if from.is_top() {
        return Err(HostError::new(ErrorCode::Denied, format!("{from} can't be moved")));
    }
    let same = from.is_same(to);
    if !same {
        check_target(from, kind, to, replace)?;
    }
    match rename(from, to, replace && !same) {
        Err(MoveError::OtherDrive) if kind == EntryKind::File => {
            copy_into_place(from, kind, to, replace)?;
            let remove = |path: &HostPath| fs::remove_file(path.verbatim().to_os_string());
            retry(|| remove(from).map_err(|e| held_or(HostError::io(&e, from), &[from]))).inspect_err(|_| {
                // Not moved after all. Where the copy replaced a file, that one is gone, so the copy stays.
                if !replace {
                    let _ = remove(to);
                }
            })
        }
        Err(MoveError::OtherDrive) => Err(HostError::new(
            ErrorCode::Unsupported,
            format!("{from} is a folder, which can't move to another drive"),
        )),
        Err(MoveError::Failed(e)) => Err(e),
        Ok(()) => Ok(()),
    }
}

/// Copies a file, or a folder with everything in it. With [replace], a file may take another file's place. The target's
/// folder must exist. Downloads online-only files.
pub fn copy(from: &HostPath, to: &HostPath, replace: bool) -> Result<()> {
    let kind = stat(from)?.kind;
    if from.is_same(to) {
        return Err(exists(to));
    }
    check_target(from, kind, to, replace)?;
    copy_into_place(from, kind, to, replace)
}

/// Makes the folder and the ones above it; fine when it is there already.
pub fn make_folder(path: &HostPath) -> Result<()> {
    fs::create_dir_all(path.verbatim().to_os_string()).map_err(|e| match stat(path) {
        Ok(s) if s.kind == EntryKind::File => HostError::new(ErrorCode::WrongKind, format!("{path} is a file")),
        _ => HostError::io(&e, path),
    })
}

/// Says early, and by the right name, what Windows would refuse. Another program can still take the name afterwards, so
/// without [replace] the move itself is one that doesn't overwrite.
fn check_target(from: &HostPath, kind: EntryKind, to: &HostPath, replace: bool) -> Result<()> {
    if kind == EntryKind::Folder && to.is_within(from) {
        return Err(HostError::new(ErrorCode::Invalid, format!("{to} is inside {from}")));
    }
    let there = if to.is_top() { true } else { own_attributes(to)?.is_some() };
    if !there {
        return Ok(());
    }
    // A link that leads nowhere is still in the way.
    let file_there = matches!(stat(to), Ok(s) if s.kind == EntryKind::File);
    if replace && file_there && kind == EntryKind::File {
        return Ok(());
    }
    Err(exists(to))
}

/// Copies under a temporary name first, so that the real one never stands for half a copy.
fn copy_into_place(from: &HostPath, kind: EntryKind, to: &HostPath, replace: bool) -> Result<()> {
    let temporary = Temporary::beside(to);
    match kind {
        EntryKind::File => copy_file(from, &temporary.0)?,
        EntryKind::Folder => copy_folder(from, &temporary.0)?,
    }
    Ok(rename(&temporary.0, to, replace)?)
}

/// With the file's dates and attributes. [to] is a new name.
fn copy_file(from: &HostPath, to: &HostPath) -> Result<()> {
    retry(|| {
        fs::copy(from.verbatim().to_os_string(), to.verbatim().to_os_string())
            .map(|_| ())
            .map_err(|e| HostError::io(&e, from))
    })
}

fn copy_folder(from: &HostPath, to: &HostPath) -> Result<()> {
    fs::create_dir(to.verbatim().to_os_string()).map_err(|e| HostError::io(&e, to))?;
    for (entry, link) in list_attributes(from)? {
        let (from, to) = (from.child(&entry.name), to.child(&entry.name));
        match entry.kind {
            EntryKind::File => copy_file(&from, &to)?,
            // It may lead back up here, and the copy would never end.
            EntryKind::Folder if link => {
                let message = format!("{from} is a link to another folder, which can't be copied");
                return Err(HostError::new(ErrorCode::Unsupported, message));
            }
            EntryKind::Folder => copy_folder(&from, &to)?,
        }
    }
    Ok(())
}

/// A new name in [path]'s folder, hidden from the viewer by its dot; sync clients leave `.tmp` files alone. What still has
/// the name in the end is removed.
struct Temporary(HostPath);

impl Temporary {
    fn beside(path: &HostPath) -> Self {
        static COUNT: AtomicU64 = AtomicU64::new(0);
        let count = COUNT.fetch_add(1, Ordering::Relaxed);
        let time = std::time::UNIX_EPOCH.elapsed().map_or(0, |t| t.as_nanos());
        Self(path.beside(&format!(".rawboy-{:x}-{time:x}-{count:x}.tmp", std::process::id())))
    }

    fn os(&self) -> std::ffi::OsString {
        self.0.verbatim().to_os_string()
    }
}

impl Drop for Temporary {
    fn drop(&mut self) {
        match own_attributes(&self.0) {
            Ok(Some((a, _))) if a.contains(FILE_ATTRIBUTE_DIRECTORY) => {
                let _ = fs::remove_dir_all(self.os());
            }
            Ok(Some(_)) => {
                // A copy of a read-only file is read-only too.
                let _ = unsafe { SetFileAttributesW(&self.0.verbatim(), FILE_ATTRIBUTE_NORMAL) };
                let _ = fs::remove_file(self.os());
            }
            _ => {}
        }
    }
}

enum MoveError {
    OtherDrive,
    Failed(HostError),
}

impl From<MoveError> for HostError {
    fn from(error: MoveError) -> Self {
        match error {
            MoveError::OtherDrive => HostError::new(ErrorCode::Io, "The temporary file is on another drive"),
            MoveError::Failed(e) => e,
        }
    }
}

/// One step on the disk: afterwards [to] is the whole new file, or nothing has changed.
fn rename(from: &HostPath, to: &HostPath, replace: bool) -> std::result::Result<(), MoveError> {
    let mut other_drive = false;
    let done = retry(|| {
        let done = if replace {
            // Also takes the place of a file that another program has open, if that one allows it.
            fs::rename(from.verbatim().to_os_string(), to.verbatim().to_os_string()).map_err(|e| {
                other_drive = e.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE.0 as i32);
                HostError::io(&e, to)
            })
        } else {
            unsafe { MoveFileExW(&from.verbatim(), &to.verbatim(), MOVEFILE_WRITE_THROUGH) }.map_err(|e| {
                other_drive = e.code() == ERROR_NOT_SAME_DEVICE.to_hresult();
                HostError::windows(&e, to)
            })
        };
        done.map_err(|e| held_or(e, &[from, to]))
    });
    done.map_err(|e| if other_drive { MoveError::OtherDrive } else { MoveError::Failed(e) })
}

/// Virus scanners, indexers and sync clients hold a file for a moment after it changed: tries again five times over half a
/// second.
pub(crate) fn retry<T>(mut work: impl FnMut() -> Result<T>) -> Result<T> {
    for wait in [20, 40, 80, 160, 200] {
        match work() {
            Err(e) if e.code == ErrorCode::Busy => std::thread::sleep(Duration::from_millis(wait)),
            done => return done,
        }
    }
    work()
}

/// Windows says "access denied" when a file can't be renamed or deleted because it is open; that is `Busy` here.
pub(crate) fn held_or(error: HostError, paths: &[&HostPath]) -> HostError {
    if error.code == ErrorCode::Denied {
        if let Some(path) = paths.iter().find(|p| is_held(p)) {
            return HostError::new(ErrorCode::Busy, format!("{path} is open in another program"));
        }
    }
    error
}

/// Whether another program has [path] open: asks for it alone, for a moment.
fn is_held(path: &HostPath) -> bool {
    let opened: std::io::Result<File> = OpenOptions::new()
        .access_mode(DELETE.0)
        .share_mode(0)
        .custom_flags((FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT).0)
        .open(path.verbatim().to_os_string());
    matches!(opened, Err(e) if HostError::io(&e, path).code == ErrorCode::Busy)
}

fn is_folder(path: &HostPath) -> HostError {
    HostError::new(ErrorCode::WrongKind, format!("{path} is a folder"))
}

fn exists(path: &HostPath) -> HostError {
    HostError::new(ErrorCode::Exists, format!("{path} already exists"))
}
