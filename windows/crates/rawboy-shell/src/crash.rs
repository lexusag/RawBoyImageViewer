//! What is known when something stops by itself: reports in `%LOCALAPPDATA%\<app>\crash`, which stay on the computer until the
//! user hands one on. As `CrashLog` in RawBoy for Android.
//!
//! - Crashes of the page and panics are written down here as they happen; so are errors the app survived.
//! - What no handler of ours sees (a crash in a decoder, a window that hung) Windows keeps in its event log.
//! - The last steps ([`note`]) go to a file at once, for they are wanted most when the app is gone.

use std::collections::VecDeque;
use std::fmt::Write as _;
use std::fs;
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rawboy_host::{ErrorCode, HostError, Result};
use tauri::{command, AppHandle, Manager, Runtime, State};
use windows::Win32::System::SystemInformation::GetSystemTime;

use crate::memory::Memory;

mod event_log;

/// Reports of each kind that are kept.
const KEEP: usize = 5;
const STEPS: usize = 60;
/// Far more than any stack is long: some errors carry whole files.
const LONGEST: usize = 20_000;

#[derive(Clone)]
pub struct CrashLog(Arc<Log>);

struct Log {
    folder: PathBuf,
    /// "RawBoy Desktop 1.0.0"
    app: String,
    /// The program's file name, which the event log has.
    program: String,
    started: Instant,
    steps: Mutex<VecDeque<String>>,
}

/// Whether the app went on.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Crash,
    Error,
}

impl Kind {
    fn prefix(self) -> &'static str {
        match self {
            Self::Crash => "crash-",
            Self::Error => "error-",
        }
    }
}

/// First of all in the app: from now on panics are written down.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let folder = app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("RawBoy")).join("crash");
    let info = app.package_info();
    let program = std::env::current_exe().ok().and_then(|p| Some(p.file_name()?.to_string_lossy().into_owned()));
    let log = CrashLog::new(folder, format!("{} {}", info.name, info.version), program.unwrap_or_default());
    let panics = log.clone();
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        // Tauri catches those of other threads; the page is told that its call failed.
        let is_main = std::thread::current().name() == Some("main");
        let kind = if is_main { Kind::Crash } else { Kind::Error };
        let stack = std::backtrace::Backtrace::force_capture();
        panics.write(kind, "The app panicked", &format!("{panic}\n{stack}"));
        before(panic);
    }));
    app.manage(log);
}

/// The app or its page is gone.
pub fn crash<R: Runtime>(app: &AppHandle<R>, what: &str, detail: &str) {
    app.state::<CrashLog>().write(Kind::Crash, what, detail);
}

/// Something failed that the app gets over.
pub fn error<R: Runtime>(app: &AppHandle<R>, what: &str, detail: &str) {
    app.state::<CrashLog>().write(Kind::Error, what, detail);
}

/// Remembers a step for the next report.
pub fn note<R: Runtime>(app: &AppHandle<R>, text: &str) {
    app.state::<CrashLog>().note(text);
}

pub fn uptime<R: Runtime>(app: &AppHandle<R>) -> Duration {
    app.state::<CrashLog>().0.started.elapsed()
}

impl CrashLog {
    fn new(folder: PathBuf, app: String, program: String) -> Self {
        let _ = fs::create_dir_all(&folder);
        let log = Self(Arc::new(Log { folder, app, program, started: Instant::now(), steps: Mutex::default() }));
        let _ = fs::rename(log.file("steps.txt"), log.file("steps-before.txt"));
        // On the first start nothing is news, whatever Windows remembers of a version before.
        if !log.file("seen").exists() {
            log.mark_seen();
        }
        log
    }

    fn file(&self, name: &str) -> PathBuf {
        self.0.folder.join(name)
    }

    fn note(&self, text: &str) {
        let line = format!("{} {}", shown(&stamp()), clean(text).replace(['\r', '\n'], " "));
        let mut steps = self.0.steps.lock().unwrap();
        steps.push_back(line.clone());
        if steps.len() > STEPS {
            steps.pop_front();
        }
        let _ = if steps.len() < STEPS {
            fs::File::options()
                .create(true)
                .append(true)
                .open(self.file("steps.txt"))
                .and_then(|mut file| writeln!(file, "{line}"))
        } else {
            fs::write(self.file("steps.txt"), lines(&steps))
        };
    }

    fn write(&self, kind: Kind, what: &str, detail: &str) {
        let stamp = stamp();
        let steps = self.0.steps.lock().map(|s| lines(&s)).unwrap_or_default();
        let text = format!("{what}\n{} in {}\n{}\n\nSteps before:\n{steps}", shown(&stamp), self.0.app, clean(detail));
        // Several can come within a millisecond.
        for n in 0..10 {
            let file = self.file(&format!("{}{stamp}-{n}.txt", kind.prefix()));
            if let Ok(mut file) = fs::File::create_new(file) {
                let _ = file.write_all(text.as_bytes());
                break;
            }
        }
        for old in self.saved(kind).into_iter().skip(KEEP) {
            let _ = fs::remove_file(self.file(&old));
        }
    }

    /// The names of the reports of one kind, the newest first.
    fn saved(&self, kind: Kind) -> Vec<String> {
        let files = fs::read_dir(&self.0.folder).into_iter().flatten().flatten();
        let mut names: Vec<String> = files
            .filter_map(|f| f.file_name().into_string().ok())
            .filter(|name| name.starts_with(kind.prefix()))
            .collect();
        names.sort_by(|a, b| b.cmp(a));
        names
    }

    /// What stopped last, if the user hasn't been told: one line.
    fn unseen(&self) -> Option<String> {
        let seen = fs::read_to_string(self.file("seen")).unwrap_or_default();
        let ours = self.saved(Kind::Crash).into_iter().next().and_then(|name| {
            let stamp = name.strip_prefix(Kind::Crash.prefix())?.split('-').next()?.to_string();
            let text = fs::read_to_string(self.file(&name)).ok()?;
            Some((stamp, text.lines().next().unwrap_or_default().to_string()))
        });
        let windows = event_log::of(&self.0.program).into_iter().next().map(|e| (e.stamp, e.what));
        ours.into_iter().chain(windows).filter(|(at, _)| *at > seen).max().map(|(_, what)| what)
    }

    fn mark_seen(&self) {
        let _ = fs::write(self.file("seen"), stamp());
    }

    /// Everything that is known, as text.
    fn text(&self) -> String {
        let mut text = format!("{} crash report, {}\n{}\n", self.0.app, shown(&stamp()), computer());
        for (title, kind) in [("Crashes", Kind::Crash), ("Errors the app survived", Kind::Error)] {
            let saved = self.saved(kind);
            let _ = write!(text, "\n== {title} ({}) ==\n", saved.len());
            for name in saved {
                let _ = writeln!(text, "\n{}", fs::read_to_string(self.file(&name)).unwrap_or_default().trim_end());
            }
        }
        let events = event_log::of(&self.0.program);
        let _ = write!(text, "\n== What Windows wrote down ({}) ==\n", events.len());
        for event in events {
            let _ = writeln!(text, "{}: {}", shown(&event.stamp), event.what);
        }
        for (title, file) in [("The session before", "steps-before.txt"), ("This session", "steps.txt")] {
            let steps = fs::read_to_string(self.file(file)).unwrap_or_default();
            let _ = write!(text, "\n== {title} ==\n{steps}");
        }
        text
    }
}

fn lines(steps: &VecDeque<String>) -> String {
    steps.iter().map(|s| format!("{s}\n")).collect()
}

/// Without the name of the user, which paths have in them, and not endless.
fn clean(text: &str) -> String {
    let home = std::env::var("USERPROFILE").unwrap_or_default();
    clean_of(text, &home)
}

fn clean_of(text: &str, home: &str) -> String {
    let mut text: String = text.chars().take(LONGEST).collect();
    // As paths are written in Windows, in JSON or in Rust's messages, and in addresses.
    for home in [home.to_string(), home.replace('\\', r"\\"), home.replace('\\', "/")] {
        if home.len() > 3 {
            text = text.replace(&home, "%USERPROFILE%");
        }
    }
    text
}

/// Now in UTC as 20261223201405123: sorts as text.
fn stamp() -> String {
    let t = unsafe { GetSystemTime() };
    format!(
        "{:04}{:02}{:02}{:02}{:02}{:02}{:03}",
        t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds
    )
}

/// `2026-12-23 20:14:05 UTC`
fn shown(stamp: &str) -> String {
    let part = |from: usize, to: usize| stamp.get(from..to).unwrap_or("?");
    format!("{}-{}-{} {}:{}:{} UTC", part(0, 4), part(4, 6), part(6, 8), part(8, 10), part(10, 12), part(12, 14))
}

fn computer() -> String {
    let windows = windows_registry::LOCAL_MACHINE.open(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
    let value = |name: &str| windows.as_ref().ok().and_then(|key| key.get_string(name).ok()).unwrap_or_default();
    let webview = tauri::webview_version().unwrap_or_else(|_| "?".into());
    let cores = std::thread::available_parallelism().map_or(0, |n| n.get());
    let memory = Memory::now().map_or_else(String::new, |m| {
        let gb = |bytes: u64| bytes as f64 / (1u64 << 30) as f64;
        format!(", {:.1} GB of memory ({:.1} free)", gb(m.total), gb(m.free))
    });
    format!(
        "Windows {} (build {}), {}, WebView2 {webview}, {cores} cores{memory}",
        value("DisplayVersion"),
        value("CurrentBuildNumber"),
        std::env::consts::ARCH,
    )
}

#[command]
pub async fn crash_note(log: State<'_, CrashLog>, text: String) -> Result<()> {
    log.note(&text);
    Ok(())
}

/// An error in the page that nothing caught.
#[command]
pub async fn crash_error(log: State<'_, CrashLog>, what: String, detail: String) -> Result<()> {
    log.write(Kind::Error, &what, &detail);
    Ok(())
}

/// What stopped last time, unless the user has seen that.
#[command]
pub async fn crash_summary(log: State<'_, CrashLog>) -> Result<Option<String>> {
    let log = log.inner().clone();
    crate::blocking(move || Ok(log.unseen())).await
}

#[derive(serde::Serialize)]
pub struct Report {
    path: String,
    text: String,
}

/// The whole report, also as a file to send.
#[command]
pub async fn crash_report(log: State<'_, CrashLog>) -> Result<Report> {
    let log = log.inner().clone();
    crate::blocking(move || {
        let text = log.text();
        let path = log.file(&format!("{} crash report.txt", log.0.app));
        // Editors take the mark for UTF-8.
        fs::write(&path, format!("\u{feff}{}", text.replace('\n', "\r\n")))
            .map_err(|e| HostError::new(ErrorCode::Io, format!("The report can't be written: {e}")))?;
        Ok(Report { path: path.to_string_lossy().into_owned(), text })
    })
    .await
}

#[command]
pub async fn crash_seen(log: State<'_, CrashLog>) -> Result<()> {
    log.mark_seen();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn log(folder: &tempfile::TempDir) -> CrashLog {
        CrashLog::new(folder.path().join("crash"), "RawBoy 1.0.0".into(), "no-such-program.exe".into())
    }

    #[test]
    fn tells_of_a_crash_once_and_keeps_the_newest() {
        let folder = tempfile::tempdir().unwrap();
        let first = log(&folder);
        assert_eq!(first.unseen(), None);
        first.note("Opened IMG_1.CR3");
        first.write(Kind::Error, "Not that bad", "");
        assert_eq!(first.unseen(), None);
        std::thread::sleep(Duration::from_millis(5));
        for i in 0..8 {
            first.write(Kind::Crash, &format!("The page stopped {i}"), "it crashed, exit code 0xc0000005");
        }
        assert_eq!(first.saved(Kind::Crash).len(), KEEP);

        // The next start knows, with the steps of the one before.
        let next = log(&folder);
        assert_eq!(next.unseen().as_deref(), Some("The page stopped 7"));
        let text = next.text();
        for part in ["Opened IMG_1.CR3", "0xc0000005", "Not that bad", "== Crashes (5) ==", "== The session before =="]
        {
            assert!(text.contains(part), "{part} in {text}");
        }
        std::thread::sleep(Duration::from_millis(5));
        next.mark_seen();
        assert_eq!(next.unseen(), None);
    }

    #[test]
    fn keeps_the_last_steps_only() {
        let folder = tempfile::tempdir().unwrap();
        let log = log(&folder);
        for i in 0..STEPS * 3 {
            log.note(&format!("step {i}."));
        }
        let steps = fs::read_to_string(log.file("steps.txt")).unwrap();
        assert_eq!(steps.lines().count(), STEPS);
        assert!(steps.trim_end().ends_with(&format!("step {}.", STEPS * 3 - 1)));
    }

    #[test]
    fn leaves_the_users_name_out() {
        let home = r"C:\Users\Київ";
        assert_eq!(clean_of(r"C:\Users\Київ\a.jpg is in use", home), r"%USERPROFILE%\a.jpg is in use");
        assert_eq!(clean_of(r#""C:\\Users\\Київ\\a.jpg""#, home), r#""%USERPROFILE%\\a.jpg""#);
        assert_eq!(clean_of("a", ""), "a");
        assert_eq!(clean_of(&"é".repeat(LONGEST * 2), home).chars().count(), LONGEST);
        assert_eq!(shown("20261223201405123"), "2026-12-23 20:14:05 UTC");
    }
}
