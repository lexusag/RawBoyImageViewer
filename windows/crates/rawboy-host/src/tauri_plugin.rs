//! The crate as a Tauri plugin, `rawboy-host`. An app adds [`init`] and gives its window `rawboy-host:default`.
//!
//! Each command takes paths as text, checks them ([`HostPath::parse`]) and does its work on a thread that may block.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::webview::PageLoadEvent;
use tauri::{command, AppHandle, Manager, Runtime, State, Webview};

use crate::{ErrorCode, FileChange, FileStat, FolderEntry, HostError, HostPath, Place, RestoreToken, Result, Watcher};

mod pictures;
mod protocol;
mod shared;

pub use shared::{SharedBytes, SharedRef};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("rawboy-host")
        .invoke_handler(tauri::generate_handler![
            list_folder,
            stat,
            read_file,
            read_range,
            write_file_atomic,
            move_to,
            copy,
            make_folder,
            recycle,
            restore,
            watch,
            unwatch,
            places,
            reveal,
            cache_folder,
            pictures::decode_picture,
            pictures::cached_thumbnail,
            pictures::make_thumbnail,
            pictures::keep_thumbnail,
            pictures::thumbnail_cache_size,
            pictures::limit_thumbnail_cache,
            pictures::clear_thumbnail_cache,
        ])
        .register_asynchronous_uri_scheme_protocol("rbfile", |_, request, responder| {
            tauri::async_runtime::spawn_blocking(move || responder.respond(protocol::answer(&request)));
        })
        .setup(|app, _| {
            app.manage(Watchers::default());
            app.manage(shared::Pages::default());
            app.manage(pictures::Thumbnails::default());
            Ok(())
        })
        .on_page_load(|webview, page| {
            if page.event() == PageLoadEvent::Started {
                webview.state::<shared::Pages>().next(webview.label());
                // A page that is gone can't stop its watchers itself.
                webview.state::<Watchers>().stop(|_, label| label == webview.label());
            }
        })
        .build()
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    let done = tauri::async_runtime::spawn_blocking(work).await;
    done.unwrap_or_else(|e| Err(HostError::new(ErrorCode::Io, e.to_string())))
}

#[command]
async fn list_folder(folder: String) -> Result<Vec<FolderEntry>> {
    blocking(move || crate::list_folder(&HostPath::parse(&folder)?)).await
}

#[command]
async fn stat(path: String) -> Result<FileStat> {
    blocking(move || crate::stat(&HostPath::parse(&path)?)).await
}

/// The bytes go to the page as they are, not as JSON.
#[command]
async fn read_file(path: String) -> Result<Response> {
    blocking(move || crate::read_file(&HostPath::parse(&path)?).map(Response::new)).await
}

#[command]
async fn read_range(path: String, start: u64, length: u64) -> Result<Response> {
    blocking(move || crate::read_range(&HostPath::parse(&path)?, start, length).map(Response::new)).await
}

/// The bytes are the request's body, so the path comes in a header, percent-encoded.
#[command]
async fn write_file_atomic(request: Request<'_>) -> Result<()> {
    let invalid = |message| HostError::new(ErrorCode::Invalid, message);
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(invalid("The bytes have to come as they are: does the page's CSP allow http://ipc.localhost?"));
    };
    let path = request.headers().get("path").and_then(|p| p.to_str().ok()).ok_or_else(|| invalid("No path"))?;
    let (path, bytes) = (decoded(path)?, bytes.clone());
    blocking(move || crate::write_file_atomic(&path, &bytes)).await
}

#[command]
async fn move_to(from: String, to: String, replace: bool) -> Result<()> {
    blocking(move || crate::move_to(&HostPath::parse(&from)?, &HostPath::parse(&to)?, replace)).await
}

#[command]
async fn copy(from: String, to: String, replace: bool) -> Result<()> {
    blocking(move || crate::copy(&HostPath::parse(&from)?, &HostPath::parse(&to)?, replace)).await
}

#[command]
async fn make_folder(path: String) -> Result<()> {
    blocking(move || crate::make_folder(&HostPath::parse(&path)?)).await
}

/// How it went for one path: one of the two.
#[derive(serde::Serialize)]
struct Recycled {
    token: Option<String>,
    error: Option<HostError>,
}

#[command]
async fn recycle(paths: Vec<String>) -> Result<Vec<Recycled>> {
    blocking(move || {
        let parsed: Vec<Result<HostPath>> = paths.iter().map(|p| HostPath::parse(p)).collect();
        let good: Vec<HostPath> = parsed.iter().flatten().cloned().collect();
        let mut results = crate::recycle(&good).into_iter();
        let mut next = || results.next().expect("one result for each path");
        Ok(parsed
            .into_iter()
            .map(|path| match path.and_then(|_| next()) {
                Ok(token) => Recycled { token: Some(token.to_string()), error: None },
                Err(error) => Recycled { token: None, error: Some(error) },
            })
            .collect())
    })
    .await
}

#[command]
async fn restore(token: String, to: Option<String>) -> Result<()> {
    blocking(move || {
        let to = to.map(|p| HostPath::parse(&p)).transpose()?;
        crate::restore(&RestoreToken::parse(&token)?, to.as_ref())
    })
    .await
}

#[derive(Default)]
struct Watchers {
    last: AtomicU32,
    /// By number, with the label of the webview whose page asked.
    open: Mutex<HashMap<u32, (String, Watcher)>>,
}

impl Watchers {
    fn add(&self, label: &str, watcher: Watcher) -> u32 {
        let id = self.last.fetch_add(1, Ordering::Relaxed) + 1;
        self.open.lock().unwrap().insert(id, (label.to_string(), watcher));
        id
    }

    fn stop(&self, which: impl Fn(u32, &str) -> bool) {
        let stopped: Vec<_> = self.open.lock().unwrap().extract_if(|id, (label, _)| which(*id, label)).collect();
        // Stopping one waits for its thread, which may be waiting for this one to send something.
        tauri::async_runtime::spawn_blocking(move || drop(stopped));
    }
}

/// A number for [`unwatch`].
#[command]
async fn watch<R: Runtime>(
    webview: Webview<R>,
    watchers: State<'_, Watchers>,
    folder: String,
    on_change: Channel<FileChange>,
) -> Result<u32> {
    let send = move |change| {
        let _ = on_change.send(change);
    };
    let watcher = blocking(move || crate::watch(&HostPath::parse(&folder)?, send)).await?;
    Ok(watchers.add(webview.label(), watcher))
}

#[command]
fn unwatch<R: Runtime>(webview: Webview<R>, watchers: State<'_, Watchers>, id: u32) {
    watchers.stop(|i, label| i == id && label == webview.label());
}

#[command]
async fn places() -> Result<Vec<Place>> {
    blocking(|| Ok(crate::places())).await
}

#[command]
async fn reveal(path: String) -> Result<()> {
    blocking(move || crate::reveal(&HostPath::parse(&path)?)).await
}

/// `CacheKind` in `FileHost.ts`.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum CacheKind {
    Thumbnails,
    Previews,
    Analysis,
}

/// `%LOCALAPPDATA%\<the app's identifier>\cache\<kind>`, made if needed.
#[command]
async fn cache_folder<R: Runtime>(app: AppHandle<R>, kind: CacheKind) -> Result<String> {
    let folder = cache_path(&app, &kind)?;
    blocking(move || crate::make_folder(&folder).map(|()| folder.to_string())).await
}

fn cache_path<R: Runtime>(app: &AppHandle<R>, kind: &CacheKind) -> Result<HostPath> {
    let local = app.path().app_local_data_dir().map_err(|e| HostError::new(ErrorCode::Io, e.to_string()))?;
    let name = match kind {
        CacheKind::Thumbnails => "thumbnails",
        CacheKind::Previews => "previews",
        CacheKind::Analysis => "analysis",
    };
    HostPath::parse(&local.join("cache").join(name).to_string_lossy())
}

/// A path as `encodeURIComponent` wrote it.
fn decoded(path: &str) -> Result<HostPath> {
    let path = percent_encoding::percent_decode_str(path).decode_utf8();
    HostPath::parse(&path.map_err(|e| HostError::new(ErrorCode::Invalid, e.to_string()))?)
}
