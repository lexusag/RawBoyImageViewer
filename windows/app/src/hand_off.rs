//! Hands photos to RawBoy Desktop, when it is installed. Only that program is ever started from here.

use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use rawboy_host::{stat, EntryKind, ErrorCode, HostError, HostPath, Result};
use windows_registry::CURRENT_USER;

/// Where RawBoy Desktop's installer says how its links open.
const LINK_COMMAND: &str = r"Software\Classes\rawboy-desktop\shell\open\command";
const EXE: &str = "rawboy-desktop.exe";
/// Windows takes 32,767 characters for a whole command line.
const LONGEST: usize = 32_000;

/// The program in [command], `"C:\…\rawboy-desktop.exe" --link "%1"`.
fn program(command: &str) -> Option<PathBuf> {
    let path = Path::new(command.strip_prefix('"')?.split('"').next()?);
    let is_it = path.is_absolute() && path.file_name()?.eq_ignore_ascii_case(EXE);
    is_it.then(|| path.to_path_buf())
}

fn rawboy() -> Option<PathBuf> {
    let command = CURRENT_USER.open(LINK_COMMAND).ok()?.get_string("").ok()?;
    program(&command).filter(|exe| exe.is_file())
}

/// [path], checked and there.
fn existing(path: &str) -> Result<(String, EntryKind)> {
    let path = HostPath::parse(path)?;
    let kind = stat(&path)?.kind;
    Ok((path.to_string(), kind))
}

/// The arguments that add [paths] to Auto's batch.
fn auto_args(paths: Vec<String>, how: &str) -> Result<Vec<String>> {
    let invalid = |message: &str| Err(HostError::new(ErrorCode::Invalid, message));
    if paths.is_empty() || !["looks", "film", "plain"].contains(&how) {
        return invalid("Nothing to send");
    }
    let args = [vec!["--auto".into()], paths, vec!["--import-as".into(), how.into()]].concat();
    // Each may get quotes and has a space behind it.
    if args.iter().map(|arg: &String| arg.encode_utf16().count() + 3).sum::<usize>() > LONGEST {
        return invalid("too many photos at once. Select fewer, or send their folder");
    }
    Ok(args)
}

fn start(args: &[String]) -> Result<()> {
    const DETACHED_PROCESS: u32 = 8;
    let exe = rawboy().ok_or_else(|| HostError::new(ErrorCode::NotFound, "it isn’t installed"))?;
    let started = Command::new(exe).args(args).creation_flags(DETACHED_PROCESS).spawn();
    started.map(drop).map_err(|e| HostError::new(ErrorCode::Io, e.to_string()))
}

#[tauri::command]
pub fn has_rawboy() -> bool {
    rawboy().is_some()
}

#[tauri::command(async)]
pub fn open_in_rawboy(path: String) -> Result<()> {
    let (path, kind) = existing(&path)?;
    if kind != EntryKind::File {
        return Err(HostError::new(ErrorCode::WrongKind, format!("{path} is not a photo")));
    }
    start(&["--open".into(), path])
}

#[tauri::command(async)]
pub fn send_to_auto(paths: Vec<String>, how: String) -> Result<()> {
    let paths = paths.iter().map(|path| Ok(existing(path)?.0)).collect::<Result<_>>()?;
    start(&auto_args(paths, &how)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_program_in_its_command() {
        let exe = r"C:\Users\A B\RawBoy Desktop\rawboy-desktop.exe";
        assert_eq!(program(&format!(r#""{exe}" --link "%1""#)), Some(exe.into()));
        for other in ["", exe, r#""rawboy-desktop.exe" "%1""#, r#""C:\Windows\System32\cmd.exe" /c "%1""#, "\""] {
            assert_eq!(program(other), None, "{other}");
        }
    }

    #[test]
    fn sends_photos_and_folders_in_one_command_line() {
        let args = auto_args(vec![r"C:\Київ 1.raf".into(), r"C:\Trip".into()], "film").unwrap();
        assert_eq!(args, ["--auto", r"C:\Київ 1.raf", r"C:\Trip", "--import-as", "film"]);
        assert!(auto_args(vec![], "film").is_err());
        assert!(auto_args(vec![r"C:\a.raf".into()], "--link").is_err());
        assert!(auto_args(vec![format!(r"C:\{}.raf", "a".repeat(200)); 200], "looks").is_err());
    }

    #[test]
    fn takes_only_what_is_there() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().to_string_lossy().into_owned();
        assert_eq!(existing(&path).unwrap().1, EntryKind::Folder);
        assert!(existing(&format!(r"{path}\none.raf")).is_err());
        assert!(existing("--link").is_err());
        assert!(open_in_rawboy(path).is_err());
    }
}
