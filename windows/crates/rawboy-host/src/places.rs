use std::path::Path;

use windows::core::{Interface, GUID, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, LocalFree, ERROR_SUCCESS, HANDLE, HLOCAL, MAX_PATH};
use windows::Win32::NetworkManagement::WNet::WNetGetConnectionW;
use windows::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
use windows::Win32::System::Com::*;
use windows::Win32::System::Diagnostics::Debug::{SetThreadErrorMode, SEM_FAILCRITICALERRORS};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::System::WindowsProgramming::{
    DRIVE_CDROM, DRIVE_NO_ROOT_DIR, DRIVE_REMOTE, DRIVE_REMOVABLE, DRIVE_UNKNOWN,
};
use windows::Win32::UI::Shell::*;
use windows_registry::{Key, LOCAL_MACHINE};

use crate::{list_folder, stat, EntryKind, HostPath};

/// `PlaceKind` in `FileHost.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlaceKind {
    Home,
    Pictures,
    Desktop,
    Downloads,
    Drive,
    Cloud,
    Network,
}

/// Somewhere to start browsing from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Place {
    pub kind: PlaceKind,
    /// As Windows calls it, in its language.
    pub name: String,
    pub path: String,
}

/// The user's folders, cloud folders, drives and network places, in that order. What can't be found out is left out.
///
/// Asks no server anything, so a network drive that is away doesn't hold it up; it is listed all the same.
pub fn places() -> Vec<Place> {
    // The shell's objects want a thread with a COM apartment of its own kind, whatever the caller's thread is.
    std::thread::spawn(|| {
        let _com = Com::start();
        // A card reader without a card must not bring up "Please insert a disk".
        let _ = unsafe { SetThreadErrorMode(SEM_FAILCRITICALERRORS, None) };
        let mut places = user_folders();
        if let (Ok(roots), Some(user)) = (LOCAL_MACHINE.open(SYNC_ROOTS), user_sid()) {
            places.extend(cloud_folders(&roots, &user));
        }
        places.extend(drives());
        if let Some(shortcuts) = known_folder(&FOLDERID_NetHood).and_then(|p| HostPath::parse(&p).ok()) {
            places.extend(network_shortcuts(&shortcuts));
        }
        places
    })
    .join()
    .unwrap_or_default()
}

struct Com(bool);

impl Com {
    fn start() -> Self {
        Self(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

fn user_folders() -> Vec<Place> {
    [
        (PlaceKind::Home, FOLDERID_Profile),
        (PlaceKind::Pictures, FOLDERID_Pictures),
        (PlaceKind::Desktop, FOLDERID_Desktop),
        (PlaceKind::Downloads, FOLDERID_Downloads),
    ]
    .into_iter()
    .filter_map(|(kind, id)| {
        let path = known_folder(&id)?;
        Some(Place { kind, name: shell_name(&path).unwrap_or_else(|| last_name(&path)), path })
    })
    .collect()
}

/// Where the user's folder is now (they can be moved to another drive, or into a cloud folder); `None` if it is gone.
fn known_folder(id: &GUID) -> Option<String> {
    unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) }.ok().and_then(take_string)
}

/// The name Explorer shows. May ask the disk, so not for network paths.
fn shell_name(path: &str) -> Option<String> {
    let item: IShellItem = unsafe { SHCreateItemFromParsingName(&HSTRING::from(path), None) }.ok()?;
    unsafe { item.GetDisplayName(SIGDN_NORMALDISPLAY) }
        .ok()
        .and_then(take_string)
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
}

fn drives() -> Vec<Place> {
    let present = unsafe { GetLogicalDrives() };
    (0..26u8).filter(|i| present & (1 << i) != 0).filter_map(|i| drive(char::from(b'A' + i))).collect()
}

fn drive(letter: char) -> Option<Place> {
    let path = format!("{letter}:\\");
    let root = HSTRING::from(path.as_str());
    let (kind, name) = match unsafe { GetDriveTypeW(&root) } {
        DRIVE_UNKNOWN | DRIVE_NO_ROOT_DIR => return None,
        DRIVE_REMOTE => (PlaceKind::Network, remote_name(letter).map(|n| share_name(&n, letter))),
        // As Explorer does: a slot shows up when there is a card or disc in it.
        DRIVE_REMOVABLE | DRIVE_CDROM
            if unsafe { GetVolumeInformationW(&root, None, None, None, None, None) }.is_err() =>
        {
            return None;
        }
        _ => (PlaceKind::Drive, shell_name(&path)),
    };
    Some(Place { kind, name: name.unwrap_or_else(|| format!("{letter}:")), path })
}

/// `\\nas\photos` for a drive that stands for it. Windows remembers this, so it works while the server is away.
fn remote_name(letter: char) -> Option<String> {
    let mut name = [0u16; 1024];
    let mut length = name.len() as u32;
    let done = unsafe {
        WNetGetConnectionW(&HSTRING::from(format!("{letter}:")), Some(PWSTR(name.as_mut_ptr())), &mut length)
    };
    (done == ERROR_SUCCESS).then(|| until_nul(&name))
}

/// `photos (\\nas) (Z:)`, as Explorer writes it.
fn share_name(remote: &str, letter: char) -> String {
    match remote.rsplit_once('\\') {
        Some((server, share)) if server.len() > 2 => format!("{share} ({server}) ({letter}:)"),
        _ => format!("{remote} ({letter}:)"),
    }
}

/// Where OneDrive, iCloud, Dropbox and the like register their folders: a key per account, with the folder of each
/// Windows user under `UserSyncRoots`.
const SYNC_ROOTS: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\SyncRootManager";

fn cloud_folders(roots: &Key, user: &str) -> Vec<Place> {
    let mut places: Vec<Place> = Vec::new();
    for id in roots.keys().into_iter().flatten() {
        let Ok(account) = roots.open(&id) else { continue };
        let path = account.open("UserSyncRoots").and_then(|k| k.get_string(user));
        // Checked for, because the entry can outlive the folder; this doesn't list or read it.
        let Some(path) = path.ok().and_then(|p| HostPath::parse(&p).ok()) else { continue };
        if !matches!(stat(&path), Ok(s) if s.kind == EntryKind::Folder) {
            continue;
        }
        let path = path.to_string();
        if places.iter().any(|p| p.path.eq_ignore_ascii_case(&path)) {
            continue;
        }
        let name = account.get_string("DisplayNameResource").ok().and_then(|n| resource_string(&n));
        places.push(Place { kind: PlaceKind::Cloud, name: name.unwrap_or_else(|| last_name(&path)), path });
    }
    places
}

/// [text], or what it names if it is `@file,-id`.
fn resource_string(text: &str) -> Option<String> {
    if !text.starts_with('@') {
        return (!text.is_empty()).then(|| text.to_string());
    }
    let mut found = [0u16; 512];
    unsafe { SHLoadIndirectString(&HSTRING::from(text), &mut found, None) }.ok()?;
    Some(until_nul(&found)).filter(|n| !n.is_empty())
}

/// The user this program runs as, as the registry writes them (`S-1-5-21-…`).
fn user_sid() -> Option<String> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).ok()?;
        let mut length = 0;
        let _ = GetTokenInformation(token, TokenUser, None, 0, &mut length);
        // u64s, for the alignment TOKEN_USER needs.
        let mut buffer = vec![0u64; (length as usize).div_ceil(8)];
        let read = GetTokenInformation(token, TokenUser, Some(buffer.as_mut_ptr().cast()), length, &mut length);
        let _ = CloseHandle(token);
        read.ok()?;
        if buffer.len() * 8 < size_of::<TOKEN_USER>() {
            return None;
        }
        let user = &*buffer.as_ptr().cast::<TOKEN_USER>();
        let mut text = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut text).ok()?;
        let sid = text.to_string().ok();
        LocalFree(Some(HLOCAL(text.0.cast())));
        sid
    }
}

/// The network places the user added in Explorer: folders in [folder], each with a `target.lnk`. Ones that aren't files
/// (FTP, web) have no path and are left out.
fn network_shortcuts(folder: &HostPath) -> Vec<Place> {
    let entries = list_folder(folder).unwrap_or_default();
    entries
        .into_iter()
        .filter(|e| e.kind == EntryKind::Folder && !e.hidden)
        .filter_map(|e| {
            let link = Path::new(&folder.to_string()).join(&e.name).join("target.lnk");
            let path = HostPath::parse(&link_target(&link)?).ok()?.to_string();
            Some(Place { kind: PlaceKind::Network, name: e.name, path })
        })
        .collect()
}

/// Where a shortcut points, as written in it: the target isn't looked for.
fn link_target(link: &Path) -> Option<String> {
    let mut target = [0u16; MAX_PATH as usize];
    unsafe {
        let shortcut: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        shortcut.cast::<IPersistFile>().ok()?.Load(&HSTRING::from(link), STGM_READ).ok()?;
        shortcut.GetPath(&mut target, std::ptr::null_mut(), 0).ok()?;
    }
    Some(until_nul(&target)).filter(|t| !t.is_empty())
}

fn last_name(path: &str) -> String {
    path.trim_end_matches('\\').rsplit('\\').next().unwrap_or(path).to_string()
}

fn until_nul(text: &[u16]) -> String {
    String::from_utf16_lossy(text.split(|&c| c == 0).next().unwrap_or_default())
}

/// Reads a string the shell allocated, and frees it.
fn take_string(text: PWSTR) -> Option<String> {
    let read = unsafe { PCWSTR(text.0).to_string() }.ok();
    unsafe { CoTaskMemFree(Some(text.0.cast())) };
    read
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_registry::CURRENT_USER;

    #[test]
    fn finds_the_users_folders_and_drives() {
        let places = places();
        println!("{places:#?}");
        for place in &places {
            assert!(!place.name.is_empty(), "{place:?}");
            assert_eq!(HostPath::parse(&place.path).unwrap().to_string(), place.path);
        }
        let home = places.iter().find(|p| p.kind == PlaceKind::Home).unwrap();
        assert!(home.path.eq_ignore_ascii_case(&std::env::var("USERPROFILE").unwrap()));
        let drive = places.iter().find(|p| p.path == r"C:\").unwrap();
        assert_eq!(drive.kind, PlaceKind::Drive);
        assert!(drive.name.contains("C:"), "{drive:?}");
    }

    #[test]
    fn writes_network_drives_like_explorer() {
        assert_eq!(share_name(r"\\nas\photos", 'Z'), r"photos (\\nas) (Z:)");
        assert_eq!(share_name("odd", 'Z'), "odd (Z:)");
    }

    #[test]
    fn finds_this_users_cloud_folders() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().to_str().unwrap();
        let test = format!(r"Software\RawBoyHostTest-{}", std::process::id());
        let root = CURRENT_USER.create(&test).unwrap();
        let add = |id: &str, name: Option<&str>, user: &str, path: &str| {
            let account = root.create(id).unwrap();
            if let Some(name) = name {
                account.set_string("DisplayNameResource", name).unwrap();
            }
            account.create("UserSyncRoots").unwrap().set_string(user, path).unwrap();
        };
        add("A!me", Some("Cloud - Personal"), "S-1", path);
        add("B!same folder", Some("Again"), "S-1", &path.to_uppercase());
        add("C!someone else", Some("Theirs"), "S-2", path);
        add("D!gone", Some("Gone"), "S-1", &format!(r"{path}\gone"));
        std::fs::create_dir(folder.path().join("Drive")).unwrap();
        add("E!no name", None, "S-1", &format!(r"{path}\Drive"));

        let found = cloud_folders(&root, "S-1");
        CURRENT_USER.remove_tree(&test).unwrap();
        let cloud = |name: &str, path: String| Place { kind: PlaceKind::Cloud, name: name.into(), path };
        assert_eq!(found, [cloud("Cloud - Personal", path.into()), cloud("Drive", format!(r"{path}\Drive"))]);
    }

    #[test]
    fn knows_the_user() {
        assert!(user_sid().unwrap().starts_with("S-1-5-"));
    }

    #[test]
    fn follows_network_shortcuts() {
        let folder = tempfile::tempdir().unwrap();
        let photos = folder.path().join("photos on nas");
        std::fs::create_dir(&photos).unwrap();
        std::fs::create_dir(folder.path().join("a web site")).unwrap();
        let shortcuts = HostPath::parse(folder.path().to_str().unwrap()).unwrap();
        // A local target: Windows would look for a server.
        let target = std::env::var("SystemRoot").unwrap();
        let found = std::thread::spawn({
            let target = target.clone();
            move || unsafe {
                let _com = Com::start();
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
                link.SetPath(&HSTRING::from(target)).unwrap();
                let file = HSTRING::from(photos.join("target.lnk").as_path());
                link.cast::<IPersistFile>().unwrap().Save(&file, true).unwrap();
                network_shortcuts(&shortcuts)
            }
        });
        let found = found.join().unwrap();
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!((found[0].kind, found[0].name.as_str()), (PlaceKind::Network, "photos on nas"));
        assert!(found[0].path.eq_ignore_ascii_case(&target), "{found:?}");
    }
}
