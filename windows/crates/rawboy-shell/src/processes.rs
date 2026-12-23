//! The page runs in processes of WebView2's, which can crash without the app: it gets its page back.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::webview::PlatformWebview;
use tauri::{AppHandle, Manager, Runtime, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::ProcessFailedEventHandler;
use webview2_core::Interface;

use crate::{crash, dialogs, Event, Shell};

pub fn watch<R: Runtime>(webview: &Webview<R>) {
    let page = webview.clone();
    let restarts = Mutex::new(Restarts::default());
    let _ = webview.with_webview(move |platform| {
        let watched = on_failure(&platform, move |failure| handle(&page, &restarts, failure));
        if let Err(e) = watched {
            eprintln!("[rawboy-shell] WebView2 isn't watched: {e}");
        }
    });
}

struct Failure {
    kind: COREWEBVIEW2_PROCESS_FAILED_KIND,
    /// `COREWEBVIEW2_PROCESS_FAILED_REASON`
    reason: i32,
    exit_code: i32,
}

fn on_failure(platform: &PlatformWebview, failed: impl Fn(Failure) + 'static) -> webview2_core::Result<()> {
    let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        unsafe { args.ProcessFailedKind(&mut kind)? };
        let mut reason = COREWEBVIEW2_PROCESS_FAILED_REASON::default();
        let mut exit_code = 0;
        // Not told for every kind.
        if let Ok(args) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
            let _ = unsafe { args.Reason(&mut reason) };
            let _ = unsafe { args.ExitCode(&mut exit_code) };
        }
        failed(Failure { kind, reason: reason.0, exit_code });
        Ok(())
    }));
    let mut token = 0;
    unsafe { platform.controller().CoreWebView2()?.add_ProcessFailed(&handler, &mut token) }
}

fn handle<R: Runtime>(page: &Webview<R>, restarts: &Mutex<Restarts>, failure: Failure) {
    let app = page.app_handle();
    let Failure { kind, reason, exit_code } = failure;
    let why = format!("{}, exit code {exit_code:#x}", reason_name(reason));
    match kind {
        COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED => {
            crash::error(app, "The graphics stopped", &why);
            app.state::<Shell>().send(Event::GraphicsStopped { reason, exit_code });
        }
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => {
            // Told again and again while it lasts. It may come back; closing the window works meanwhile.
            crash::note(app, &format!("The page doesn't answer: {why}"));
        }
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => {
            crash::crash(app, "The page stopped", &why);
            if !restarts.lock().unwrap().may_restart(Instant::now()) {
                return give_up(app);
            }
            let page = page.clone();
            // Not from inside WebView2's own call.
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(200));
                let _ = page.reload();
            });
        }
        COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => {
            crash::crash(app, "WebView2 stopped", &why);
            // Its window is gone for good, so the app has to start again; not if that is what it just did.
            if crash::uptime(app) < Duration::from_secs(60) {
                give_up(app);
            } else {
                app.request_restart();
            }
        }
        // WebView2 starts its other helpers again by itself.
        _ => crash::note(app, &format!("A process of WebView2 stopped (kind {}): {why}", kind.0)),
    }
}

fn reason_name(reason: i32) -> String {
    match COREWEBVIEW2_PROCESS_FAILED_REASON(reason) {
        COREWEBVIEW2_PROCESS_FAILED_REASON_UNRESPONSIVE => "it took too long".into(),
        COREWEBVIEW2_PROCESS_FAILED_REASON_TERMINATED => "it was ended".into(),
        COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED => "it crashed".into(),
        COREWEBVIEW2_PROCESS_FAILED_REASON_LAUNCH_FAILED => "it didn't start".into(),
        COREWEBVIEW2_PROCESS_FAILED_REASON_OUT_OF_MEMORY => "out of memory".into(),
        _ => format!("reason {reason}"),
    }
}

fn give_up<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        let name = &app.package_info().name;
        dialogs::tell(
            name,
            &format!("{name} keeps stopping"),
            "The part of Windows that shows its window, WebView2, stopped several times. Restarting the computer may help, or \
             installing its updates. The next start offers a crash report.",
        );
        app.exit(1);
    });
}

/// When the page was started again, to stop doing that when it doesn't help.
#[derive(Default)]
struct Restarts(Vec<Instant>);

impl Restarts {
    fn may_restart(&mut self, now: Instant) -> bool {
        self.0.retain(|at| now.duration_since(*at) < Duration::from_secs(120));
        self.0.push(now);
        self.0.len() <= 2
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_restarting_a_page_that_keeps_crashing() {
        let mut restarts = Restarts::default();
        let start = Instant::now();
        let mut at = |seconds| restarts.may_restart(start + Duration::from_secs(seconds));
        assert_eq!([at(0), at(100), at(150), at(160)], [true, true, true, false]);
        assert!(at(400));
    }
}
