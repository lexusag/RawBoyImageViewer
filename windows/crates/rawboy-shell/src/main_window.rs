use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use rawboy_host::Result;
use tauri::window::{ProgressBarState, ProgressBarStatus};
use tauri::{Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, Window};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::WM_DISPLAYCHANGE;

use crate::{tauri_error, Event, Shell};

mod placement;

use placement::Rect;

/// A window's handle, which is only a number to other threads.
#[derive(Clone, Copy)]
pub struct Handle(isize);

impl Handle {
    pub fn get(self) -> HWND {
        HWND(self.0 as _)
    }
}

pub fn handle<R: Runtime>(window: &Window<R>) -> Result<Handle> {
    window.hwnd().map(|h| Handle(h.0 as isize)).map_err(tauri_error)
}

/// `Display` in `ShellHost.ts`.
#[derive(Clone, PartialEq, serde::Serialize)]
pub struct Display {
    id: String,
    name: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
}

pub fn displays<R: Runtime>(window: &Window<R>) -> Result<Vec<Display>> {
    let monitors = window.available_monitors().map_err(tauri_error)?;
    Ok(monitors.iter().map(display).collect())
}

fn display(monitor: &Monitor) -> Display {
    // `\\.\DISPLAY1`
    let id = monitor.name().cloned().unwrap_or_default();
    let name = id.trim_start_matches(r"\\.\").to_string();
    let (at, size) = (monitor.position(), monitor.size());
    Display { id, name, x: at.x, y: at.y, width: size.width, height: size.height, scale: monitor.scale_factor() }
}

pub fn set_progress<R: Runtime>(window: &Window<R>, fraction: Option<f64>) -> Result<()> {
    let state = match fraction {
        Some(f) => ProgressBarState {
            status: Some(ProgressBarStatus::Normal),
            progress: Some((f.clamp(0.0, 1.0) * 100.0).round() as u64),
        },
        None => ProgressBarState { status: Some(ProgressBarStatus::None), progress: None },
    };
    window.set_progress_bar(state).map_err(tauri_error)
}

pub fn set_full_screen<R: Runtime>(window: &Window<R>, on: bool) -> Result<()> {
    let set = || {
        if window.is_fullscreen()? == on {
            return Ok(());
        }
        if on {
            window.hide_menu()?;
            window.set_fullscreen(true)
        } else {
            window.set_fullscreen(false)?;
            window.show_menu()
        }
    };
    set().map_err(tauri_error)
}

/// Puts the window back in reach, now and whenever a display goes, and tells the page about displays.
pub fn watch_displays<R: Runtime>(window: &Window<R>) {
    let told = window.clone();
    let on_change: OnChange = Box::new(move || {
        // Windows tells it several times, moves windows itself, and needs a moment.
        static LATEST: AtomicU32 = AtomicU32::new(0);
        let this = LATEST.fetch_add(1, Ordering::Relaxed) + 1;
        let window = told.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(500));
            if LATEST.load(Ordering::Relaxed) == this {
                rescue(&window);
                if let Ok(displays) = displays(&window) {
                    window.state::<Shell>().send(Event::Displays { displays });
                }
            }
        });
    });
    on_change();
    // On the window's own thread, which this may not be.
    let hooked = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Ok(handle) = handle(&hooked) {
            // Lives as long as the app: there is one such window.
            let data = Box::into_raw(Box::new(on_change)) as usize;
            unsafe {
                let _ = SetWindowSubclass(handle.get(), Some(hear_display_changes), 1, data);
            }
            crate::drag::listen(handle.get());
            crate::work::listen(handle.get());
        }
    });
}

type OnChange = Box<dyn Fn() + Send>;

/// # Safety
/// [on_change] comes from `watch_displays`.
unsafe extern "system" fn hear_display_changes(
    window: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    on_change: usize,
) -> LRESULT {
    if message == WM_DISPLAYCHANGE {
        (*(on_change as *const OnChange))();
    }
    DefSubclassProc(window, message, w, l)
}

/// Moves the window onto a display when too little of it is on any.
fn rescue<R: Runtime>(window: &Window<R>) {
    let rescue = || {
        // Windows takes care of maximised windows itself, and a minimised one is far away on purpose.
        if window.is_minimized()? || window.is_maximized()? {
            return Ok(());
        }
        if window.is_fullscreen()? {
            // Its display may be another one now, or have another size.
            if let Some(display) = window.current_monitor()? {
                window.set_position(*display.position())?;
                window.set_size(*display.size())?;
            }
            return Ok(());
        }
        let (at, size) = (window.outer_position()?, window.outer_size()?);
        let frame = Rect { x: at.x, y: at.y, width: size.width as i32, height: size.height as i32 };
        let area = |m: &Monitor| {
            let area = m.work_area();
            Rect {
                x: area.position.x,
                y: area.position.y,
                width: area.size.width as i32,
                height: area.size.height as i32,
            }
        };
        let screens: Vec<Rect> = window.available_monitors()?.iter().map(area).collect();
        let main = window.primary_monitor()?.as_ref().map(area);
        if let Some(to) = placement::corrected(frame, &screens, main, window.scale_factor()?) {
            // The size is that of the inside; the frame around it stays as thick as it is.
            let inner = window.inner_size()?;
            let border = (size.width.saturating_sub(inner.width), size.height.saturating_sub(inner.height));
            let inside = PhysicalSize::new(
                (to.width as u32).saturating_sub(border.0),
                (to.height as u32).saturating_sub(border.1),
            );
            window.set_position(PhysicalPosition::new(to.x, to.y))?;
            window.set_size(inside)?;
        }
        tauri::Result::Ok(())
    };
    let _ = rescue();
}
