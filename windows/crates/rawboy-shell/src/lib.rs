//! What is around the photos in a Windows app: one window that comes back where it was, one instance of the app, what it is
//! asked to open, dialogs, the menu bar, the taskbar, and asking before it closes. `TauriShellHost` in the web package is
//! the other end.
//!
//! An app calls [`add`] first of all, names its window `main` and gives it `rawboy-shell:default`.
#![cfg(windows)]

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rawboy_host::{ErrorCode, HostError, Result};
use tauri::ipc::Channel;
use tauri::plugin::TauriPlugin;
use tauri::webview::PageLoadEvent;
use tauri::{
    command, AppHandle, Builder, DragDropEvent, Manager, PhysicalPosition, RunEvent, Runtime, State, Url, Window,
    WindowEvent,
};
use tauri_plugin_window_state::StateFlags;

mod apps;
mod clipboard;
mod crash;
mod dialogs;
mod drag;
mod main_window;
mod memory;
mod menu;
mod notify;
mod open;
mod processes;
mod work;

pub use crash::note;
use open::Open;

/// The window all of this is about.
const MAIN: &str = "main";

/// Adds the plugin and the two it works with to an app. Before any others: a second start of the app ends in the first of
/// them, having handed its arguments over.
pub fn add<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    let state = StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED;
    builder
        .plugin(tauri_plugin_single_instance::init(|app, args, folder| {
            if let Some(window) = app.get_webview_window(MAIN) {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            let opened = open::from_args(args.get(1..).unwrap_or_default(), folder.as_ref());
            app.state::<Shell>().open(opened);
        }))
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(state).build())
        .plugin(init())
}

fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("rawboy-shell")
        .invoke_handler(tauri::generate_handler![
            connect,
            pick,
            open_external,
            copy_files,
            files_on_clipboard,
            open_files,
            apps_for,
            open_files_with,
            drag_files,
            set_progress,
            notify,
            displays,
            set_full_screen,
            is_full_screen,
            set_menu,
            update_menu,
            closing,
            ask_quit,
            quit,
            crash::crash_note,
            crash::crash_error,
            crash::crash_summary,
            crash::crash_report,
            crash::crash_seen,
        ])
        .setup(|app, _| {
            crash::start(app);
            let shell = Shell::default();
            let args: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
            shell.open(open::from_args(&args, &std::env::current_dir().unwrap_or_default()));
            app.manage(shell);
            app.manage(menu::Items::<R>::default());
            app.on_menu_event(|app, chosen| {
                app.state::<Shell>().send(Event::Menu { id: chosen.id().0.clone() });
            });
            let told = app.clone();
            memory::watch(move || {
                told.state::<Shell>().send(Event::LowMemory);
            });
            Ok(())
        })
        .on_window_ready(|window| {
            if window.label() == MAIN {
                main_window::watch_displays(&window);
            }
        })
        .on_webview_ready(|webview| {
            if webview.label() == MAIN {
                processes::watch(&webview);
            }
        })
        .on_event(|app, event| {
            if let RunEvent::WindowEvent { label, event, .. } = event {
                if label == MAIN {
                    on_window_event(&app.state::<Shell>(), event);
                }
            }
        })
        .on_page_load(|webview, page| {
            if webview.label() == MAIN && page.event() == PageLoadEvent::Started {
                webview.state::<Shell>().disconnect();
                // What the page before this one was doing ended with it.
                let _ = set_progress(webview.window(), None);
            }
        })
        .build()
}

fn on_window_event(shell: &Shell, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } if shell.ask_page_to_close() => api.prevent_close(),
        WindowEvent::DragDrop(drag) => {
            let texts = |paths: &[PathBuf]| paths.iter().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>();
            let copies = drag::copies();
            let over = |paths, at: &PhysicalPosition<f64>, dropped| {
                Event::Drag(Drag::Over { paths, x: at.x, y: at.y, copies, dropped })
            };
            match drag {
                DragDropEvent::Enter { paths, position } => shell.send(over(Some(texts(paths)), position, false)),
                DragDropEvent::Over { position } => shell.send(over(None, position, false)),
                DragDropEvent::Drop { paths, position } => {
                    let paths = texts(paths);
                    let heard = shell.send(over(Some(paths.clone()), position, true));
                    if !heard {
                        shell.open(Open { paths, ..Default::default() });
                    }
                    heard
                }
                _ => shell.send(Event::Drag(Drag::Leave)),
            };
        }
        _ => {}
    }
}

/// What the page is told. `ShellEvent` in `TauriShellHost.ts`.
#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Event {
    Open(Open),
    Menu {
        id: String,
    },
    Displays {
        displays: Vec<main_window::Display>,
    },
    /// Files are dragged over the window.
    Drag(Drag),
    /// Little memory is left on the computer.
    LowMemory,
    /// WebView2's graphics process ended, for its [reason]. It starts another one; the page draws again.
    #[serde(rename_all = "camelCase")]
    GraphicsStopped {
        reason: i32,
        exit_code: i32,
    },
    /// The user closes the window: the page answers with [`closing`], then perhaps [`quit`].
    Closing,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
enum Drag {
    /// At [x] and [y] in the page, in physical pixels. The paths come with the first of these, and when they are dropped.
    Over {
        paths: Option<Vec<String>>,
        x: f64,
        y: f64,
        /// Ctrl is held.
        copies: bool,
        dropped: bool,
    },
    Leave,
}

#[derive(Default)]
struct Shell(Mutex<Connection>);

#[derive(Default)]
struct Connection {
    page: Option<Channel<Event>>,
    /// What came before the page was there.
    waiting: Vec<Open>,
    /// When the page was told that the window closes, until it answers.
    closing: Option<Instant>,
}

impl Shell {
    fn connect(&self, page: Channel<Event>) {
        let mut connection = self.0.lock().unwrap();
        for open in connection.waiting.drain(..) {
            let _ = page.send(Event::Open(open));
        }
        connection.page = Some(page);
    }

    fn disconnect(&self) {
        let mut connection = self.0.lock().unwrap();
        connection.page = None;
        connection.closing = None;
    }

    /// Whether there was a page to hear it.
    fn send(&self, event: Event) -> bool {
        self.0.lock().unwrap().page.as_ref().is_some_and(|page| page.send(event).is_ok())
    }

    fn open(&self, open: Open) {
        if !open.is_empty() && !self.send(Event::Open(open.clone())) {
            self.0.lock().unwrap().waiting.push(open);
        }
    }

    /// False if the window may just close: no page is there to ask, or it hangs.
    fn ask_page_to_close(&self) -> bool {
        const PATIENCE: Duration = Duration::from_secs(5);
        if self.0.lock().unwrap().closing.is_some_and(|asked| asked.elapsed() > PATIENCE) {
            return false;
        }
        if !self.send(Event::Closing) {
            return false;
        }
        self.0.lock().unwrap().closing.get_or_insert_with(Instant::now);
        true
    }
}

fn tauri_error(error: tauri::Error) -> HostError {
    HostError::new(ErrorCode::Io, error.to_string())
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    let done = tauri::async_runtime::spawn_blocking(work).await;
    done.unwrap_or_else(|e| Err(HostError::new(ErrorCode::Io, e.to_string())))
}

/// From here on [page] hears of everything, beginning with what the app was started with.
#[command]
fn connect(shell: State<'_, Shell>, page: Channel<Event>) {
    shell.connect(page);
}

#[command]
async fn pick<R: Runtime>(window: Window<R>, picker: dialogs::Picker) -> Result<Vec<String>> {
    let owner = main_window::handle(&window)?;
    blocking(move || dialogs::pick(owner, picker)).await
}

#[command]
async fn open_external(url: String) -> Result<()> {
    let url = Url::parse(&url).ok().filter(|u| u.scheme() == "https");
    let url = url.ok_or_else(|| HostError::new(ErrorCode::Invalid, "Only https addresses can be opened"))?;
    blocking(move || dialogs::open_in_browser(url.as_str())).await
}

#[command]
async fn copy_files(paths: Vec<String>) -> Result<()> {
    blocking(move || clipboard::copy_files(&paths)).await
}

#[command]
async fn files_on_clipboard() -> Result<Vec<String>> {
    blocking(clipboard::files).await
}

#[command]
async fn open_files(paths: Vec<String>) -> Result<()> {
    blocking(move || apps::open(&paths)).await
}

#[command]
async fn apps_for(path: String) -> Result<Vec<apps::App>> {
    blocking(move || apps::for_file(&path)).await
}

/// With [app], or the one the user chooses.
#[command]
async fn open_files_with<R: Runtime>(window: Window<R>, paths: Vec<String>, app: Option<String>) -> Result<()> {
    let owner = main_window::handle(&window)?;
    blocking(move || match (app, paths.first()) {
        (None, Some(path)) => apps::choose(owner, path),
        (app, _) => apps::open_with(&paths, app.unwrap_or_default()),
    })
    .await
}

#[command]
async fn drag_files<R: Runtime>(window: Window<R>, paths: Vec<String>) -> Result<()> {
    let window = main_window::handle(&window)?;
    blocking(move || drag::start(window, &paths)).await
}

/// While there is progress, the computer stays awake, and signing out waits for the user to insist.
#[command]
fn set_progress<R: Runtime>(window: Window<R>, fraction: Option<f64>) -> Result<()> {
    work::set(&window, fraction.is_some());
    main_window::set_progress(&window, fraction)
}

#[command]
async fn notify<R: Runtime>(app: AppHandle<R>, title: String, body: String) -> Result<()> {
    let id = app.config().identifier.clone();
    let name = app.config().product_name.clone().unwrap_or_else(|| app.package_info().name.clone());
    blocking(move || notify::show(&id, &name, &title, &body)).await
}

#[command]
async fn displays<R: Runtime>(window: Window<R>) -> Result<Vec<main_window::Display>> {
    main_window::displays(&window)
}

#[command]
async fn set_full_screen<R: Runtime>(window: Window<R>, on: bool) -> Result<()> {
    main_window::set_full_screen(&window, on)
}

#[command]
async fn is_full_screen<R: Runtime>(window: Window<R>) -> Result<bool> {
    window.is_fullscreen().map_err(tauri_error)
}

#[command]
async fn set_menu<R: Runtime>(
    window: Window<R>,
    items: State<'_, menu::Items<R>>,
    menu: Vec<menu::Entry>,
) -> Result<()> {
    menu::set(&window, &items, &menu).map_err(tauri_error)
}

#[command]
async fn update_menu<R: Runtime>(_: Window<R>, items: State<'_, menu::Items<R>>, changes: menu::Changes) -> Result<()> {
    items.update(&changes).map_err(tauri_error)
}

/// The page heard that the window closes, so it isn't hanging.
#[command]
fn closing(shell: State<'_, Shell>) {
    shell.0.lock().unwrap().closing = None;
}

/// Whether to quit all the same.
#[command]
async fn ask_quit<R: Runtime>(window: Window<R>, message: String, confirm_label: String) -> Result<bool> {
    let owner = main_window::handle(&window)?;
    let title = window.title().map_err(tauri_error)?;
    blocking(move || dialogs::ask_quit(owner, &title, &message, &confirm_label)).await
}

/// Closes the window without asking.
#[command]
async fn quit<R: Runtime>(window: Window<R>) -> Result<()> {
    // Or its size there would be remembered as the window's.
    main_window::set_full_screen(&window, false)?;
    window.destroy().map_err(tauri_error)
}
