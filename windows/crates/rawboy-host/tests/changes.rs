//! Writing, moving, copying and recycling real files.
#![cfg(windows)]

use std::fs::{self, File, OpenOptions};
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, UNIX_EPOCH};

use rawboy_host::*;
use tempfile::TempDir;
use windows::core::HSTRING;
use windows::Win32::Storage::FileSystem::*;

/// A folder to change, with the helpers the tests share.
struct Dir(TempDir);

impl Dir {
    fn new(files: &[(&str, &str)]) -> Self {
        let dir = Self(tempfile::tempdir().unwrap());
        for (name, text) in files {
            fs::create_dir_all(dir.path(name).parent().unwrap()).unwrap();
            fs::write(dir.path(name), text).unwrap();
        }
        dir
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.path().join(name)
    }

    fn host(&self, name: &str) -> HostPath {
        HostPath::parse(self.path(name).to_str().unwrap()).unwrap()
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.path(name)).unwrap()
    }

    /// Every name, so also what a failure left behind.
    fn names(&self) -> Vec<String> {
        let entries = list_folder(&HostPath::parse(self.0.path().to_str().unwrap()).unwrap()).unwrap();
        let mut names: Vec<_> = entries.into_iter().map(|e| e.name).collect();
        names.sort();
        names
    }

    fn set_attributes(&self, name: &str, attributes: FILE_FLAGS_AND_ATTRIBUTES) {
        unsafe { SetFileAttributesW(&HSTRING::from(self.path(name).as_path()), attributes) }.unwrap();
    }
}

/// Opens [path] as programs do that let others read it at most.
fn hold(path: &Path) -> File {
    OpenOptions::new().read(true).share_mode(FILE_SHARE_READ.0).open(path).unwrap()
}

fn code<T>(result: Result<T>) -> ErrorCode {
    result.err().expect("should have failed").code
}

#[test]
fn writes_and_replaces_files() {
    let dir = Dir::new(&[]);
    for text in ["one, and longer", "two", ""] {
        write_file_atomic(&dir.host("Київ (1).xmp"), text.as_bytes()).unwrap();
        assert_eq!(dir.read("Київ (1).xmp"), text);
    }
    assert_eq!(dir.names(), ["Київ (1).xmp"]);
}

#[test]
fn keeps_a_hidden_file_hidden() {
    let dir = Dir::new(&[("a.xmp", "old")]);
    dir.set_attributes("a.xmp", FILE_ATTRIBUTE_HIDDEN);
    write_file_atomic(&dir.host("a.xmp"), b"new").unwrap();
    assert_eq!(dir.read("a.xmp"), "new");
    assert_ne!(fs::metadata(dir.path("a.xmp")).unwrap().file_attributes() & FILE_ATTRIBUTE_HIDDEN.0, 0);
}

#[test]
fn leaves_the_old_file_when_it_cannot_write() {
    let dir = Dir::new(&[("locked.xmp", "old"), ("sub/a", "")]);
    dir.set_attributes("locked.xmp", FILE_ATTRIBUTE_READONLY);
    assert_eq!(code(write_file_atomic(&dir.host("locked.xmp"), b"new")), ErrorCode::Denied);
    assert_eq!(code(write_file_atomic(&dir.host("sub"), b"new")), ErrorCode::WrongKind);
    assert_eq!(code(write_file_atomic(&dir.host(r"none\a.xmp"), b"new")), ErrorCode::NotFound);
    assert_eq!(dir.read("locked.xmp"), "old");
    assert_eq!(dir.names(), ["locked.xmp", "sub"]);
    dir.set_attributes("locked.xmp", FILE_ATTRIBUTE_NORMAL);
}

#[test]
fn says_when_a_file_is_open_elsewhere() {
    let dir = Dir::new(&[("a.xmp", "old"), ("b.xmp", "b")]);
    let held = hold(&dir.path("a.xmp"));
    let start = Instant::now();
    assert_eq!(code(write_file_atomic(&dir.host("a.xmp"), b"new")), ErrorCode::Busy);
    assert!(start.elapsed() >= Duration::from_millis(500));
    assert_eq!(code(move_to(&dir.host("a.xmp"), &dir.host("c.xmp"), false)), ErrorCode::Busy);
    assert_eq!(code(move_to(&dir.host("b.xmp"), &dir.host("a.xmp"), true)), ErrorCode::Busy);
    assert_eq!(dir.names(), ["a.xmp", "b.xmp"]);
    drop(held);
    assert_eq!(dir.read("a.xmp"), "old");
}

#[test]
fn waits_for_a_file_that_is_open_for_a_moment() {
    let dir = Dir::new(&[("a.xmp", "old")]);
    let held = hold(&dir.path("a.xmp"));
    let closing = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(150));
        drop(held);
    });
    write_file_atomic(&dir.host("a.xmp"), b"new").unwrap();
    closing.join().unwrap();
    assert_eq!(dir.read("a.xmp"), "new");
}

/// Our own reads, and those of programs that are as careful.
#[test]
fn replaces_a_file_that_allows_it_while_open() {
    let dir = Dir::new(&[("a.xmp", "old")]);
    let _reader = File::open(dir.path("a.xmp")).unwrap();
    write_file_atomic(&dir.host("a.xmp"), b"new").unwrap();
    assert_eq!(dir.read("a.xmp"), "new");
}

#[test]
fn moves_without_overwriting() {
    let dir = Dir::new(&[("a", "a"), ("b", "b"), ("_bin/x", "")]);
    assert_eq!(code(move_to(&dir.host("a"), &dir.host("b"), false)), ErrorCode::Exists);
    assert_eq!(code(move_to(&dir.host("a"), &dir.host("_bin"), true)), ErrorCode::Exists);
    assert_eq!(code(move_to(&dir.host("none"), &dir.host("c"), false)), ErrorCode::NotFound);
    assert_eq!(code(move_to(&dir.host("a"), &dir.host(r"none\a"), false)), ErrorCode::NotFound);
    move_to(&dir.host("a"), &dir.host(r"_bin\a-1"), false).unwrap();
    assert_eq!(dir.names(), ["_bin", "b"]);
    move_to(&dir.host("b"), &dir.host(r"_bin\a-1"), true).unwrap();
    assert_eq!(dir.read(r"_bin\a-1"), "b");
    assert_eq!(dir.names(), ["_bin"]);
}

#[test]
fn renames_to_another_case() {
    let dir = Dir::new(&[("IMG_É.JPG", "x")]);
    move_to(&dir.host("IMG_É.JPG"), &dir.host("img_é.jpg"), false).unwrap();
    assert_eq!(dir.names(), ["img_é.jpg"]);
    move_to(&dir.host("img_é.jpg"), &dir.host("img_é.jpg"), true).unwrap();
    assert_eq!(dir.read("img_é.jpg"), "x");
}

#[test]
fn moves_folders_but_not_into_themselves() {
    let dir = Dir::new(&[("one/deep/file", "x"), ("other/file", "")]);
    assert_eq!(code(move_to(&dir.host("one"), &dir.host(r"ONE\deep\one"), false)), ErrorCode::Invalid);
    assert_eq!(code(move_to(&dir.host("one"), &dir.host("other"), true)), ErrorCode::Exists);
    move_to(&dir.host("one"), &dir.host("two"), false).unwrap();
    assert_eq!(dir.read(r"two\deep\file"), "x");
    assert_eq!(dir.names(), ["other", "two"]);
}

/// CI's machines have a second drive; elsewhere there is nothing to test.
#[test]
fn moves_files_to_another_drive() {
    let Ok(other) = tempfile::tempdir_in(r"D:\") else {
        println!("no other drive here");
        return;
    };
    let dir = Dir::new(&[("a.jpg", "photo"), ("held.jpg", "held"), ("folder/file", "x")]);
    let taken = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
    File::options().write(true).open(dir.path("a.jpg")).unwrap().set_modified(taken).unwrap();
    let there = |name: &str| HostPath::parse(other.path().join(name).to_str().unwrap()).unwrap();

    move_to(&dir.host("a.jpg"), &there("a.jpg"), false).unwrap();
    assert_eq!(read_file(&there("a.jpg")).unwrap(), b"photo");
    assert_eq!(stat(&there("a.jpg")).unwrap().modified, Some(1_700_000_000_000));

    // Can be copied but not removed, so it stays where it was, and only there.
    let _held = hold(&dir.path("held.jpg"));
    assert_eq!(code(move_to(&dir.host("held.jpg"), &there("held.jpg"), false)), ErrorCode::Busy);
    assert_eq!(code(move_to(&dir.host("folder"), &there("folder"), false)), ErrorCode::Unsupported);
    assert_eq!(dir.names(), ["folder", "held.jpg"]);
    assert_eq!(fs::read_dir(other.path()).unwrap().count(), 1);
}

#[test]
fn copies_files_and_folders() {
    let dir = Dir::new(&[("one/deep/file", "x"), ("b", "b")]);
    copy(&dir.host("b"), &dir.host("b 2"), false).unwrap();
    assert_eq!((dir.read("b"), dir.read("b 2")), ("b".into(), "b".into()));
    assert_eq!(code(copy(&dir.host(r"one\deep\file"), &dir.host("b"), false)), ErrorCode::Exists);
    assert_eq!(code(copy(&dir.host("b"), &dir.host("B"), true)), ErrorCode::Exists);
    copy(&dir.host(r"one\deep\file"), &dir.host("b"), true).unwrap();
    assert_eq!(dir.read("b"), "x");

    assert_eq!(code(copy(&dir.host("one"), &dir.host(r"one\deep\one"), false)), ErrorCode::Invalid);
    copy(&dir.host("one"), &dir.host("two"), false).unwrap();
    assert_eq!((dir.read(r"one\deep\file"), dir.read(r"two\deep\file")), ("x".into(), "x".into()));
    assert_eq!(code(copy(&dir.host("one"), &dir.host("two"), true)), ErrorCode::Exists);
    assert_eq!(dir.names(), ["b", "b 2", "one", "two"]);
}

#[test]
fn cleans_up_after_half_a_copy() {
    let dir = Dir::new(&[("one/a", "a"), ("one/b", "b")]);
    dir.set_attributes(r"one\a", FILE_ATTRIBUTE_READONLY);
    let _held = OpenOptions::new().read(true).share_mode(0).open(dir.path(r"one\b")).unwrap();
    assert_eq!(code(copy(&dir.host("one"), &dir.host("two"), false)), ErrorCode::Busy);
    assert_eq!(dir.names(), ["one"]);
    dir.set_attributes(r"one\a", FILE_ATTRIBUTE_NORMAL);
}

#[test]
fn makes_folders() {
    let dir = Dir::new(&[("file", "")]);
    make_folder(&dir.host(r"a\b\c")).unwrap();
    make_folder(&dir.host(r"a\b\c")).unwrap();
    assert!(dir.path(r"a\b\c").is_dir());
    assert_eq!(code(make_folder(&dir.host("file"))), ErrorCode::WrongKind);
}

#[test]
fn recycles_and_restores() {
    let dir = Dir::new(&[("a.jpg", "a"), ("b.jpg", "b"), ("folder/c.jpg", "c"), ("held.jpg", "held")]);
    let held = hold(&dir.path("held.jpg"));
    let paths = ["a.jpg", "none.jpg", "held.jpg", "folder", "b.jpg"].map(|n| dir.host(n));
    let results = recycle(&paths);
    println!("{results:#?}");
    assert_eq!(results[1].as_ref().unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(results[2].as_ref().unwrap_err().code, ErrorCode::Busy);
    assert_eq!(dir.names(), ["held.jpg"]);
    drop(held);

    // As the page hands it back.
    let token = |i: usize| RestoreToken::parse(&results[i].as_ref().unwrap().to_string()).unwrap();
    restore(&token(0), None).unwrap();
    restore(&token(3), None).unwrap();
    assert_eq!((dir.read("a.jpg"), dir.read(r"folder\c.jpg")), ("a".into(), "c".into()));

    fs::write(dir.path("b.jpg"), "a new b").unwrap();
    assert_eq!(code(restore(&token(4), None)), ErrorCode::Exists);
    restore(&token(4), Some(&dir.host("b-1.jpg"))).unwrap();
    assert_eq!((dir.read("b.jpg"), dir.read("b-1.jpg")), ("a new b".into(), "b".into()));
    assert_eq!(code(restore(&token(4), Some(&dir.host("b-2.jpg")))), ErrorCode::NotFound);
}

/// Through the network, the same disk has no bin. The file has to stay.
#[test]
fn never_deletes_where_there_is_no_bin() {
    let dir = Dir::new(&[("a.jpg", "a"), ("b.jpg", "b")]);
    let local = dir.host("a.jpg").to_string();
    let share = |name: &str| {
        let path = dir.host(name).to_string();
        HostPath::parse(&format!(r"\\localhost\{}${}", &path[..1], &path[2..])).unwrap()
    };
    if let Err(e) = stat(&share("a.jpg")) {
        println!("no share for {local} here: {e}");
        return;
    }
    let results = recycle(&[share("a.jpg"), share("b.jpg")]);
    println!("{results:#?}");
    assert_eq!((dir.read("a.jpg"), dir.read("b.jpg")), ("a".into(), "b".into()));
    for result in results {
        assert_eq!(code(result), ErrorCode::NoRecycleBin);
    }
}
