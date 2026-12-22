use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::{File, OpenOptions};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::{mpsc, Arc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use windows::core::PCWSTR;
use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Threading::{CreateEventW, SetEvent, WaitForMultipleObjects, INFINITE};
use windows::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};

use crate::folder::own_attributes;
use crate::{list_folder, stat, EntryKind, ErrorCode, HostError, HostPath, Result};

/// How long changes are collected for, from the first one on.
const COLLECTED: Duration = Duration::from_millis(200);

/// Names in the watched folder that changed; one name is in one of the two sets.
///
/// Both are empty when there are no names to give, but the folder has to be listed again all the same: it was emptied, or
/// is gone. That is the last change then.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
#[cfg_attr(feature = "tauri", derive(serde::Serialize), serde(rename_all = "camelCase"))]
pub struct FileChange {
    /// Appeared, went or were renamed: the folder has to be listed again.
    pub structural: BTreeSet<String>,
    /// Still there, with new contents, or replaced by a file of the same name (as careful programs save).
    pub modified: BTreeSet<String>,
}

/// Watches until it is dropped. After that [`watch`]'s callback isn't called any more, unless the callback itself dropped
/// it.
pub struct Watcher {
    stop: Arc<OwnedHandle>,
    thread: Option<JoinHandle<()>>,
}

impl Drop for Watcher {
    fn drop(&mut self) {
        let _ = unsafe { SetEvent(handle(&*self.stop)) };
        if let Some(thread) = self.thread.take().filter(|t| t.thread().id() != thread::current().id()) {
            let _ = thread.join();
        }
    }
}

/// Tells about changes to the things directly in [folder], on a thread of its own. Hidden and temporary files are left
/// out; what this crate itself writes is told like anything else. From when this returns, nothing is missed.
///
/// While it is watched, Windows doesn't let anyone rename a folder above [folder] or eject its drive.
pub fn watch(folder: &HostPath, on_change: impl FnMut(FileChange) + Send + 'static) -> Result<Watcher> {
    if stat(folder)?.kind == EntryKind::File {
        return Err(HostError::new(ErrorCode::WrongKind, format!("{folder} is a file")));
    }
    let stop = Arc::new(event(folder)?);
    let (started, start) = mpsc::channel();
    let thread = thread::spawn({
        let (folder, stop) = (folder.clone(), stop.clone());
        // Windows ends a thread's requests with the thread, so the first one has to be made on it.
        move || match Request::start(&folder) {
            Ok(request) => {
                let _ = started.send(Ok(()));
                run(&folder, request, &stop, on_change);
            }
            Err(e) => {
                let _ = started.send(Err(e));
            }
        }
    });
    let watcher = Watcher { stop, thread: Some(thread) };
    start.recv().map_err(|_| HostError::new(ErrorCode::Io, format!("{folder} can't be watched")))??;
    Ok(watcher)
}

fn run(folder: &HostPath, mut request: Request, stop: &OwnedHandle, mut on_change: impl FnMut(FileChange)) {
    let mut names = Names::default();
    let mut due: Option<Instant> = None;
    loop {
        let wait = due.map(|t| t.saturating_duration_since(Instant::now()));
        if wait == Some(Duration::ZERO) {
            due = None;
            if let Some(change) = std::mem::take(&mut names).change(folder) {
                on_change(change);
            }
            continue;
        }
        // Rounded up, or the last part of a millisecond would be spent spinning.
        let wait = wait.map_or(INFINITE, |w| w.as_millis() as u32 + 1);
        let events = [handle(stop), handle(&request.ready)];
        match unsafe { WaitForMultipleObjects(&events, false, wait) } {
            WAIT_TIMEOUT => continue,
            woken if woken.0 == WAIT_OBJECT_0.0 + 1 => {}
            _ => return,
        }
        let more = match request.finish() {
            // More happened than Windows could keep.
            Some(0) => {
                names.lost = true;
                request.read(folder)
            }
            Some(length) => {
                for (action, name) in records(&request.buffer[..], length) {
                    names.add(action, name);
                }
                request.read(folder)
            }
            None => Err(HostError::new(ErrorCode::NotFound, format!("{folder} is gone"))),
        };
        if more.is_err() {
            on_change(FileChange::default());
            return;
        }
        due = due.or_else(|| names.any().then(|| Instant::now() + COLLECTED));
    }
}

/// What happened to each name since the last time.
#[derive(Default)]
struct Names {
    /// Whether there was such a file before, and whether there is one now.
    seen: BTreeMap<String, (bool, bool)>,
    /// Some names are missing.
    lost: bool,
}

impl Names {
    fn any(&self) -> bool {
        self.lost || !self.seen.is_empty()
    }

    fn add(&mut self, action: FILE_ACTION, name: String) {
        let is_temporary = name.len() >= 4 && name.is_char_boundary(name.len() - 4) && {
            name[name.len() - 4..].eq_ignore_ascii_case(".tmp")
        };
        if name.starts_with('.') || is_temporary {
            return;
        }
        let (before, now) = match action {
            FILE_ACTION_ADDED | FILE_ACTION_RENAMED_NEW_NAME => (false, true),
            FILE_ACTION_REMOVED | FILE_ACTION_RENAMED_OLD_NAME => (true, false),
            _ => (true, true),
        };
        self.seen.entry(name).and_modify(|seen| seen.1 = now).or_insert((before, now));
    }

    fn change(self, folder: &HostPath) -> Option<FileChange> {
        let mut change = FileChange::default();
        // One by one is quicker for a few names, and the whole folder at once for many.
        let listed: Option<HashMap<String, (EntryKind, bool)>> = (self.lost || self.seen.len() > 50)
            .then(|| list_folder(folder).unwrap_or_default())
            .map(|entries| entries.into_iter().map(|e| (e.name, (e.kind, e.hidden))).collect());
        if self.lost {
            let shown = listed.iter().flatten().filter(|(_, (_, hidden))| !hidden);
            change.structural = shown.map(|(name, _)| name.clone()).collect();
        }
        for (name, (before, now)) in self.seen {
            let there = match &listed {
                Some(listed) => listed.get(&name).copied(),
                None => describe(&folder.child(&name)),
            };
            match there {
                Some((_, true)) => {}
                // A folder is "modified" when something in it comes or goes.
                Some((EntryKind::Folder, _)) if before && now => {}
                Some(_) if before && now && !self.lost => {
                    change.modified.insert(name);
                }
                _ => {
                    change.structural.insert(name);
                }
            }
        }
        (self.lost || change != FileChange::default()).then_some(change)
    }
}

/// What [path] is, and whether it is hidden; `None` if it is gone again.
fn describe(path: &HostPath) -> Option<(EntryKind, bool)> {
    let (attributes, _) = own_attributes(path).ok()??;
    let kind = if attributes.contains(FILE_ATTRIBUTE_DIRECTORY) { EntryKind::Folder } else { EntryKind::File };
    Some((kind, attributes.contains(FILE_ATTRIBUTE_HIDDEN)))
}

/// The standing question to Windows what changed in a folder. Between two of them, Windows keeps what happens itself.
struct Request {
    folder: File,
    ready: OwnedHandle,
    /// Windows writes to these two until the request is over, so they stay where they are.
    overlapped: Box<OVERLAPPED>,
    /// As big as network drives allow; u32s, for the alignment the records need.
    buffer: Box<[u32; 16 * 1024]>,
    pending: bool,
}

impl Request {
    fn start(path: &HostPath) -> Result<Self> {
        let folder = OpenOptions::new()
            .access_mode(FILE_LIST_DIRECTORY.0)
            .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE).0)
            .custom_flags((FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED).0)
            .open(path.verbatim().to_os_string())
            .map_err(|e| HostError::io(&e, path))?;
        let ready = event(path)?;
        let mut request =
            Self { folder, ready, overlapped: Box::default(), buffer: Box::new([0; 16 * 1024]), pending: false };
        request.read(path)?;
        Ok(request)
    }

    fn read(&mut self, path: &HostPath) -> Result<()> {
        *self.overlapped = OVERLAPPED { hEvent: handle(&self.ready), ..Default::default() };
        unsafe {
            ReadDirectoryChangesW(
                handle(&self.folder),
                self.buffer.as_mut_ptr().cast(),
                size_of_val(&*self.buffer) as u32,
                false,
                FILE_NOTIFY_CHANGE_FILE_NAME
                    | FILE_NOTIFY_CHANGE_DIR_NAME
                    | FILE_NOTIFY_CHANGE_SIZE
                    | FILE_NOTIFY_CHANGE_LAST_WRITE,
                None,
                Some(&mut *self.overlapped),
                None,
            )
        }
        .map_err(|e| HostError::windows(&e, path))?;
        self.pending = true;
        Ok(())
    }

    /// Waits for the request to end. How many bytes of the buffer it filled; `None` if it failed.
    fn finish(&mut self) -> Option<usize> {
        let mut length = 0;
        let done = unsafe { GetOverlappedResult(handle(&self.folder), &*self.overlapped, &mut length, true) };
        self.pending = false;
        done.ok().map(|()| length as usize)
    }
}

impl Drop for Request {
    fn drop(&mut self) {
        if self.pending {
            let _ = unsafe { CancelIoEx(handle(&self.folder), Some(&*self.overlapped)) };
            self.finish();
        }
    }
}

/// Reads `FILE_NOTIFY_INFORMATION`s: how far on the next one starts, the action, the name's length (both in bytes), the name.
fn records(buffer: &[u32], length: usize) -> Vec<(FILE_ACTION, String)> {
    // In 16 bit units, for the names; the numbers before them take two each, the low half first.
    let units: Vec<u16> = buffer.iter().flat_map(|u| [*u as u16, (*u >> 16) as u16]).take(length / 2).collect();
    let mut found = Vec::new();
    let mut rest = &units[..];
    while let [next, next_high, action, action_high, bytes, bytes_high, name @ ..] = rest {
        let number = |low: &u16, high: &u16| u32::from(*high) << 16 | u32::from(*low);
        let name = &name[..name.len().min(number(bytes, bytes_high) as usize / 2)];
        found.push((FILE_ACTION(number(action, action_high)), String::from_utf16_lossy(name)));
        match rest.get(number(next, next_high) as usize / 2..) {
            Some(following) if following.len() < rest.len() => rest = following,
            _ => break,
        }
    }
    found
}

/// A flag that threads can wait for; it stays up until Windows or nobody takes it down.
fn event(path: &HostPath) -> Result<OwnedHandle> {
    let event = unsafe { CreateEventW(None, true, false, PCWSTR::null()) }.map_err(|e| HostError::windows(&e, path))?;
    Ok(unsafe { OwnedHandle::from_raw_handle(event.0) })
}

fn handle(of: &impl AsRawHandle) -> HANDLE {
    HANDLE(of.as_raw_handle())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn collected(events: &[(FILE_ACTION, &str)]) -> Vec<(String, (bool, bool))> {
        let mut names = Names::default();
        for (action, name) in events {
            names.add(*action, name.to_string());
        }
        names.seen.into_iter().collect()
    }

    #[test]
    fn compares_before_with_after() {
        let saved =
            [(FILE_ACTION_REMOVED, "a.xmp"), (FILE_ACTION_RENAMED_NEW_NAME, "a.xmp"), (FILE_ACTION_MODIFIED, "a.xmp")];
        assert_eq!(collected(&saved), [("a.xmp".into(), (true, true))]);
        let added = [(FILE_ACTION_ADDED, "a.jpg"), (FILE_ACTION_MODIFIED, "a.jpg")];
        assert_eq!(collected(&added), [("a.jpg".into(), (false, true))]);
        let renamed = [(FILE_ACTION_RENAMED_OLD_NAME, "a"), (FILE_ACTION_RENAMED_NEW_NAME, "b")];
        assert_eq!(collected(&renamed), [("a".into(), (true, false)), ("b".into(), (false, true))]);
    }

    #[test]
    fn leaves_out_temporary_names() {
        let events = [".rawboy-1.tmp", ".hidden", "~WRD1.TMP", "tmp", "é.tm"].map(|n| (FILE_ACTION_ADDED, n));
        assert_eq!(collected(&events).into_iter().map(|(n, _)| n).collect::<Vec<_>>(), ["tmp", "é.tm"]);
    }

    #[test]
    fn reads_records() {
        // "ab.x" and, 20 bytes on, "é".
        let buffer = [20, 1, 8, 0x0062_0061, 0x0078_002e, 0, 3, 2, 0x0000_00e9];
        let expected = [(FILE_ACTION_ADDED, "ab.x".to_string()), (FILE_ACTION_MODIFIED, "é".to_string())];
        assert_eq!(records(&buffer, 36), expected);
        assert_eq!(records(&buffer, 0), []);
    }
}
