//! Watching a real folder.
#![cfg(windows)]

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use rawboy_host::*;
use windows::core::HSTRING;
use windows::Win32::Storage::FileSystem::{SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN};

fn host(path: &Path) -> HostPath {
    HostPath::parse(path.to_str().unwrap()).unwrap()
}

fn start(folder: &Path) -> (Watcher, Receiver<FileChange>) {
    let (send, changes) = mpsc::channel();
    let watcher = watch(&host(folder), move |change| {
        println!("{change:?}");
        let _ = send.send(change);
    });
    (watcher.unwrap(), changes)
}

/// Everything told until it has been quiet for a while.
fn told(changes: &Receiver<FileChange>) -> Vec<FileChange> {
    let mut all = Vec::new();
    let mut wait = Duration::from_secs(5);
    while let Ok(change) = changes.recv_timeout(wait) {
        all.push(change);
        wait = Duration::from_millis(700);
    }
    all
}

fn set(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(|n| n.to_string()).collect()
}

fn structural(changes: &[FileChange]) -> BTreeSet<String> {
    changes.iter().flat_map(|c| c.structural.clone()).collect()
}

fn modified(changes: &[FileChange]) -> BTreeSet<String> {
    changes.iter().flat_map(|c| c.modified.clone()).collect()
}

#[test]
fn tells_what_comes_goes_and_changes() {
    let dir = tempfile::tempdir().unwrap();
    let at = |name: &str| dir.path().join(name);
    for name in ["gone.jpg", "old name.jpg", "edited.xmp", "saved.xmp"] {
        fs::write(at(name), "1").unwrap();
    }
    fs::create_dir(at("sub")).unwrap();
    let (_watcher, changes) = start(dir.path());

    fs::write(at("Київ é.jpg"), "new").unwrap();
    fs::create_dir(at("new folder")).unwrap();
    assert_eq!(structural(&told(&changes)), set(&["Київ é.jpg", "new folder"]));

    fs::remove_file(at("gone.jpg")).unwrap();
    fs::rename(at("old name.jpg"), at("new name.jpg")).unwrap();
    let all = told(&changes);
    assert_eq!((structural(&all), modified(&all)), (set(&["gone.jpg", "old name.jpg", "new name.jpg"]), set(&[])));

    // In place, and through a temporary file, as this crate and other careful programs save.
    fs::write(at("edited.xmp"), "2").unwrap();
    write_file_atomic(&host(&at("saved.xmp")), b"2").unwrap();
    let all = told(&changes);
    assert_eq!((structural(&all), modified(&all)), (set(&[]), set(&["edited.xmp", "saved.xmp"])));
}

#[test]
fn leaves_out_hidden_files_and_what_is_below() {
    let dir = tempfile::tempdir().unwrap();
    let at = |name: &str| dir.path().join(name);
    fs::create_dir(at("sub")).unwrap();
    fs::write(at("Thumbs.db"), "1").unwrap();
    unsafe { SetFileAttributesW(&HSTRING::from(at("Thumbs.db").as_path()), FILE_ATTRIBUTE_HIDDEN) }.unwrap();
    let (_watcher, changes) = start(dir.path());

    fs::write(at(r"sub\below.jpg"), "1").unwrap();
    fs::write(at(".hidden"), "1").unwrap();
    fs::write(at("download.tmp"), "1").unwrap();
    fs::OpenOptions::new().write(true).open(at("Thumbs.db")).unwrap().set_len(10).unwrap();
    fs::write(at("last.jpg"), "1").unwrap();
    let all = told(&changes);
    assert_eq!((structural(&all), modified(&all)), (set(&["last.jpg"]), set(&[])));
}

#[test]
fn collects_bursts() {
    let dir = tempfile::tempdir().unwrap();
    let (_watcher, changes) = start(dir.path());
    let begun = Instant::now();
    for i in 0..300 {
        fs::write(dir.path().join(format!("IMG_{i}.jpg")), "photo").unwrap();
    }
    let took = begun.elapsed();
    let all = told(&changes);
    assert_eq!(structural(&all).len(), 300);
    // One for every 200 ms or more, and one for what came after.
    let most = took.as_millis() as usize / 200 + 2;
    assert!(all.len() <= most, "{} changes in {took:?}", all.len());
}

/// More at once than Windows keeps, while the callback is busy.
#[test]
fn misses_nothing_when_too_much_happens() {
    let dir = tempfile::tempdir().unwrap();
    let (send, changes) = mpsc::channel();
    let (go_on, wait) = mpsc::channel::<()>();
    let _watcher = watch(&host(dir.path()), move |change| {
        let _ = send.send(change);
        let _ = wait.recv();
    })
    .unwrap();
    fs::write(dir.path().join("first"), "").unwrap();
    changes.recv_timeout(Duration::from_secs(5)).unwrap();
    for i in 0..3000 {
        fs::write(dir.path().join(format!("a photo with a rather long name {i}.jpg")), "").unwrap();
    }
    drop(go_on);
    assert!(structural(&told(&changes)).len() >= 3000);
}

#[test]
fn stops_when_dropped() {
    let dir = tempfile::tempdir().unwrap();
    let (watcher, changes) = start(dir.path());
    drop(watcher);
    fs::write(dir.path().join("later.jpg"), "1").unwrap();
    assert_eq!(changes.recv_timeout(Duration::from_secs(1)), Err(RecvTimeoutError::Disconnected));
}

#[test]
fn says_when_the_folder_is_gone() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("folder");
    fs::create_dir(&folder).unwrap();
    let (_watcher, changes) = start(&folder);
    fs::remove_dir(&folder).unwrap();
    assert_eq!(told(&changes), [FileChange::default()]);
}

#[test]
fn says_what_it_cannot_watch() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("file"), "").unwrap();
    let code = |name| watch(&host(&dir.path().join(name)), |_| {}).err().unwrap().code;
    assert_eq!(code("file"), ErrorCode::WrongKind);
    assert_eq!(code("none"), ErrorCode::NotFound);
}
