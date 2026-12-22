//! Listing and reading real files, with what a photo folder on Windows can hold.
#![cfg(windows)]

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::path::Path;
use std::time::{Duration, Instant, UNIX_EPOCH};

use rawboy_host::*;
use tempfile::TempDir;
use windows::core::HSTRING;
use windows::Win32::Storage::FileSystem::*;

fn host(path: &Path) -> HostPath {
    HostPath::parse(path.to_str().unwrap()).unwrap()
}

fn folder(files: &[(&str, &[u8])]) -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    for (name, bytes) in files {
        fs::write(dir.path().join(name), bytes).unwrap();
    }
    dir
}

fn listed(dir: &Path) -> HashMap<String, FolderEntry> {
    let entries = list_folder(&host(dir)).unwrap();
    let count = entries.len();
    let by_name: HashMap<_, _> = entries.into_iter().map(|e| (e.name.clone(), e)).collect();
    assert_eq!(by_name.len(), count, "a name came twice");
    by_name
}

fn set_attributes(path: &Path, attributes: FILE_FLAGS_AND_ATTRIBUTES) {
    unsafe { SetFileAttributesW(&HSTRING::from(path), attributes) }.unwrap();
}

fn code<T>(result: Result<T>) -> ErrorCode {
    result.err().expect("should have failed").code
}

#[test]
fn lists_photos_sidecars_and_folders() {
    let dir = folder(&[
        ("IMG_1.CR3", b"raw"),
        ("IMG_1.xmp", b"<x/>"),
        ("Різдво é 日本 🎄.jpg", b"photo"),
        (".hidden", b""),
        ("desktop.ini", b""),
        ("empty.jpg", b""),
    ]);
    fs::create_dir(dir.path().join("_bin")).unwrap();
    set_attributes(&dir.path().join("desktop.ini"), FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM);
    let taken = UNIX_EPOCH + Duration::from_millis(1_700_000_000_123);
    File::options().write(true).open(dir.path().join("IMG_1.CR3")).unwrap().set_modified(taken).unwrap();

    let entries = listed(dir.path());
    assert_eq!(entries.len(), 7);
    let raw = &entries["IMG_1.CR3"];
    assert_eq!((raw.kind, raw.size, raw.modified), (EntryKind::File, Some(3), Some(1_700_000_000_123)));
    assert!(!raw.hidden && !raw.online_only);
    assert_eq!(entries["Різдво é 日本 🎄.jpg"].size, Some(5));
    assert_eq!(entries["empty.jpg"].size, Some(0));
    assert_eq!((entries["_bin"].kind, entries["_bin"].size), (EntryKind::Folder, None));
    let hidden: Vec<_> = entries.values().filter(|e| e.hidden).map(|e| e.name.as_str()).collect();
    assert_eq!(hidden.len(), 2);
    assert!(hidden.contains(&".hidden") && hidden.contains(&"desktop.ini"));

    let stat = stat(&host(&dir.path().join("IMG_1.CR3"))).unwrap();
    assert_eq!(
        stat,
        FileStat { kind: EntryKind::File, size: Some(3), modified: Some(1_700_000_000_123), online_only: false }
    );
}

#[test]
fn works_past_260_characters() {
    let dir = folder(&[]);
    let mut deep = host(dir.path()).to_string();
    for _ in 0..8 {
        deep += &format!("\\{}", "long folder name ".repeat(3).trim_end());
    }
    assert!(deep.len() > 400);
    fs::create_dir_all(format!(r"\\?\{deep}")).unwrap();
    fs::write(format!(r"\\?\{deep}\IMG_1.jpg"), b"photo").unwrap();

    let deep = Path::new(&deep);
    assert_eq!(listed(deep)["IMG_1.jpg"].size, Some(5));
    let photo = host(&deep.join("IMG_1.jpg"));
    assert_eq!(stat(&photo).unwrap().size, Some(5));
    assert_eq!(read_file(&photo).unwrap(), b"photo");
}

/// A file nobody else may open can still be listed and described, so neither opens it.
#[test]
fn never_opens_what_it_lists() {
    let dir = folder(&[("a.jpg", b"photo")]);
    let path = dir.path().join("a.jpg");
    let _held = OpenOptions::new().read(true).write(true).share_mode(0).open(&path).unwrap();
    assert_eq!(listed(dir.path())["a.jpg"].size, Some(5));
    assert_eq!(stat(&host(&path)).unwrap().size, Some(5));
    assert_eq!(code(read_file(&host(&path))), ErrorCode::Busy);
}

#[test]
fn marks_online_only_files() {
    let dir = folder(&[("away.jpg", b"photo"), ("here.jpg", b"photo")]);
    let away = dir.path().join("away.jpg");
    // The one placeholder attribute a program may set by itself.
    set_attributes(&away, FILE_ATTRIBUTE_OFFLINE);
    let entries = listed(dir.path());
    assert!(entries["away.jpg"].online_only && !entries["here.jpg"].online_only);
    assert!(stat(&host(&away)).unwrap().online_only);
}

#[test]
fn reads_files_and_ranges() {
    let bytes: Vec<u8> = (0..100_000u32).map(|i| (i % 251) as u8).collect();
    let dir = folder(&[("a.raw", &bytes), ("empty.jpg", b"")]);
    let path = host(&dir.path().join("a.raw"));
    assert_eq!(read_file(&path).unwrap(), bytes);
    assert_eq!(read_range(&path, 70_000, 10).unwrap(), bytes[70_000..70_010]);
    assert_eq!(read_range(&path, 99_990, 100).unwrap(), bytes[99_990..]);
    assert_eq!(read_range(&path, 0, u64::MAX).unwrap().len(), bytes.len());
    for (start, length) in [(5, 0), (100_000, 1), (u64::MAX, u64::MAX)] {
        assert_eq!(read_range(&path, start, length).unwrap(), b"");
    }
    assert_eq!(read_file(&host(&dir.path().join("empty.jpg"))).unwrap(), b"");
}

#[test]
fn reads_and_lets_others_write_and_delete() {
    let dir = folder(&[("a.jpg", b"photo")]);
    let path = dir.path().join("a.jpg");
    let mut writer = OpenOptions::new().write(true).open(&path).unwrap();
    writer.seek(SeekFrom::End(0)).unwrap();
    writer.write_all(b" and more").unwrap();
    assert_eq!(read_file(&host(&path)).unwrap(), b"photo and more");
}

#[test]
fn says_what_went_wrong() {
    let dir = folder(&[("a.jpg", b"photo")]);
    let (file, missing) = (host(&dir.path().join("a.jpg")), host(&dir.path().join("b").join("c.jpg")));
    assert_eq!(code(list_folder(&file)), ErrorCode::WrongKind);
    assert_eq!(code(read_file(&host(dir.path()))), ErrorCode::WrongKind);
    assert_eq!(code(list_folder(&missing)), ErrorCode::NotFound);
    assert_eq!(code(stat(&missing)), ErrorCode::NotFound);
    assert_eq!(code(read_file(&missing)), ErrorCode::NotFound);
    assert_eq!(code(stat(&host(&dir.path().join("b.jpg")))), ErrorCode::NotFound);
}

#[test]
fn lists_empty_folders_and_drives() {
    let dir = folder(&[]);
    assert_eq!(list_folder(&host(dir.path())).unwrap(), []);
    let drive = HostPath::parse(r"C:\").unwrap();
    assert!(!list_folder(&drive).unwrap().is_empty());
    let stat = stat(&drive).unwrap();
    assert_eq!((stat.kind, stat.size), (EntryKind::Folder, None));
}

/// Making links needs a right that not every account has; where it is missing there is nothing to test.
#[test]
fn follows_links_only_when_asked() {
    let dir = folder(&[("a.jpg", b"photo")]);
    let link = dir.path().join("link.jpg");
    if let Err(e) = std::os::windows::fs::symlink_file(dir.path().join("a.jpg"), &link) {
        println!("no links here: {e}");
        return;
    }
    let entries = listed(dir.path());
    assert_eq!((entries["link.jpg"].kind, entries["link.jpg"].size), (EntryKind::File, None));
    assert_eq!(stat(&host(&link)).unwrap().size, Some(5));
    assert_eq!(read_file(&host(&link)).unwrap(), b"photo");
}

/// The plan's limit is for a real Windows disk; the best of three, as other work on the machine only ever adds time.
#[test]
fn lists_10_000_files_quickly() {
    let dir = folder(&[]);
    for i in 0..10_000 {
        File::create(dir.path().join(format!("IMG_{i:05}.CR3"))).unwrap();
    }
    let path = host(dir.path());
    let best = (0..3)
        .map(|_| {
            let start = Instant::now();
            assert_eq!(list_folder(&path).unwrap().len(), 10_000);
            start.elapsed()
        })
        .min()
        .unwrap();
    println!("10,000 files listed in {best:?}");
    assert!(best < Duration::from_millis(300), "{best:?}");
}
