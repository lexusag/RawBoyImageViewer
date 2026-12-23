//! Memory the page and the app both see, for what is too large to send: a decoded photo is hundreds of MB.
//!
//! A command makes [`SharedBytes`], fills them on its own thread and returns what [`SharedBytes::post`] gives; the page
//! takes them by that (`SharedBuffers` in the web package). From then on they are the page's alone, so there is nothing
//! to tell the app when the page is done with them, or gone.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Mutex};

use tauri::webview::PlatformWebview;
use tauri::{Manager, Runtime, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_core::{Interface, HSTRING};

use crate::{ErrorCode, HostError, Result};

thread_local! {
    /// The buffers that are being filled. WebView2's objects belong to the UI thread, so they never leave it.
    static FILLING: RefCell<HashMap<u32, ICoreWebView2SharedBuffer>> = RefCell::default();
}

/// How many pages each webview has loaded, by its label.
#[derive(Default)]
pub struct Pages(Mutex<HashMap<String, u32>>);

impl Pages {
    pub fn next(&self, label: &str) {
        *self.0.lock().unwrap().entry(label.to_string()).or_default() += 1;
    }

    fn current(&self, label: &str) -> u32 {
        self.0.lock().unwrap().get(label).copied().unwrap_or_default()
    }
}

/// Memory for the page of one webview, zeroed. Dropped without [`SharedBytes::post`], it is freed.
pub struct SharedBytes<R: Runtime> {
    webview: Webview<R>,
    page: u32,
    id: u32,
    address: *mut u8,
    length: usize,
}

// The memory is this value's alone until it is posted, whichever thread that is on.
unsafe impl<R: Runtime> Send for SharedBytes<R> {}

/// What the page takes the bytes by: `SharedRef` in `SharedBuffers.ts`.
#[derive(Clone, Copy, Debug, serde::Serialize)]
pub struct SharedRef {
    pub id: u32,
    pub length: usize,
}

impl<R: Runtime> SharedBytes<R> {
    /// For the page [webview] shows now. Waits for the UI thread.
    pub fn new(webview: &Webview<R>, length: usize) -> Result<Self> {
        static LAST: AtomicU32 = AtomicU32::new(0);
        if length == 0 {
            return Err(HostError::new(ErrorCode::Invalid, "Shared memory can't be empty"));
        }
        let page = webview.state::<Pages>().current(webview.label());
        let id = LAST.fetch_add(1, Ordering::Relaxed) + 1;
        let address = on_ui_thread(webview, move |platform| unsafe {
            let environment: ICoreWebView2Environment12 = platform.environment().cast()?;
            let buffer = environment.CreateSharedBuffer(length as u64)?;
            let mut address = std::ptr::null_mut();
            buffer.Buffer(&mut address)?;
            FILLING.with_borrow_mut(|all| all.insert(id, buffer));
            Ok(address as usize)
        })?;
        Ok(Self { webview: webview.clone(), page, id, address: address as *mut u8, length })
    }

    pub fn bytes_mut(&mut self) -> &mut [u8] {
        // The mapping stays until `post` or `drop`, and both take the value.
        unsafe { std::slice::from_raw_parts_mut(self.address, self.length) }
    }

    /// The same memory as 16-bit numbers, which half floats are to Rust; an odd last byte is left out.
    pub fn u16s_mut(&mut self) -> &mut [u16] {
        // A mapping starts at a page of memory, so it is aligned.
        unsafe { std::slice::from_raw_parts_mut(self.address.cast(), self.length / 2) }
    }

    /// Hands the memory to the page, without a copy. It is refused if the page that asked is gone: the next one knows
    /// nothing of it. Post last, when nothing else can fail: only the answer of the command tells the page to take it.
    pub fn post(self) -> Result<SharedRef> {
        let (id, page, length) = (self.id, self.page, self.length);
        let webview = self.webview.clone();
        on_ui_thread(&self.webview, move |platform| unsafe {
            let Some(buffer) = FILLING.with_borrow_mut(|all| all.remove(&id)) else { return Ok(false) };
            let same = webview.state::<Pages>().current(webview.label()) == page;
            let posted = if same {
                let view: ICoreWebView2_17 = platform.controller().CoreWebView2()?.cast()?;
                let label = HSTRING::from(format!(r#"{{"rawboyShared":{id}}}"#));
                // Writable, though the page mostly reads: writing to read-only memory would crash it.
                view.PostSharedBufferToScript(&buffer, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE, &label)
            } else {
                Ok(())
            };
            // Only this side of it: the page has its own.
            let closed = buffer.Close();
            posted.and(closed).map(|()| same)
        })?
        .then_some(SharedRef { id, length })
        .ok_or_else(|| HostError::new(ErrorCode::Io, "The page is gone"))
    }
}

impl<R: Runtime> AsMut<[u8]> for SharedBytes<R> {
    fn as_mut(&mut self) -> &mut [u8] {
        self.bytes_mut()
    }
}

impl<R: Runtime> Drop for SharedBytes<R> {
    fn drop(&mut self) {
        let id = self.id;
        let _ = self.webview.with_webview(move |_| {
            // Not there if it was posted.
            if let Some(buffer) = FILLING.with_borrow_mut(|all| all.remove(&id)) {
                let _ = unsafe { buffer.Close() };
            }
        });
    }
}

fn on_ui_thread<R: Runtime, T: Send + 'static>(
    webview: &Webview<R>,
    work: impl FnOnce(PlatformWebview) -> webview2_core::Result<T> + Send + 'static,
) -> Result<T> {
    let failed = |message: String| HostError::new(ErrorCode::Io, format!("Shared memory: {message}"));
    let (tell, result) = mpsc::channel();
    let asked = webview.with_webview(move |platform| {
        let _ = tell.send(work(platform));
    });
    asked.map_err(|e| failed(e.to_string()))?;
    let done = result.recv().map_err(|_| failed("the window is gone".into()))?;
    done.map_err(|e| failed(e.message()))
}
