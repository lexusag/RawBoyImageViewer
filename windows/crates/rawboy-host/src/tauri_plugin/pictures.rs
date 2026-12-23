//! The commands behind `TauriPictures` in the web package.

use std::sync::{Arc, OnceLock};

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{command, AppHandle, Runtime, State, Webview};

use super::{blocking, cache_path, CacheKind, SharedBytes, SharedRef};
use crate::{Crop, ErrorCode, HostError, HostPath, PictureRequest, PictureSize, Result, ThumbnailCache};

#[derive(serde::Serialize)]
pub struct DecodedPicture {
    bytes: SharedRef,
    #[serde(flatten)]
    size: PictureSize,
}

/// The pixels go to the page in shared memory.
#[command]
pub async fn decode_picture<R: Runtime>(
    webview: Webview<R>,
    path: String,
    request: PictureRequest,
) -> Result<DecodedPicture> {
    blocking(move || {
        let memory = |length| SharedBytes::new(&webview, length);
        let (size, bytes) = crate::decode_picture(&HostPath::parse(&path)?, request, memory)?;
        Ok(DecodedPicture { bytes: bytes.post()?, size })
    })
    .await
}

/// The cache, once something asked for it.
#[derive(Default)]
pub struct Thumbnails(Arc<OnceLock<ThumbnailCache>>);

impl Thumbnails {
    /// Until the page sets another one.
    const LIMIT: u64 = 1_000_000_000;

    /// Runs [work] with the cache, where it may block.
    async fn with<R: Runtime, T: Send + 'static>(
        &self,
        app: &AppHandle<R>,
        work: impl FnOnce(&ThumbnailCache) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let (cache, folder) = (self.0.clone(), cache_path(app, &CacheKind::Thumbnails)?);
        blocking(move || {
            if cache.get().is_none() {
                // Two at once make the same.
                let _ = cache.set(ThumbnailCache::new(&folder, Self::LIMIT)?);
            }
            work(cache.get().expect("just set"))
        })
        .await
    }
}

/// The JPEG kept as [key]; no bytes when there is none.
#[command]
pub async fn cached_thumbnail<R: Runtime>(
    app: AppHandle<R>,
    thumbnails: State<'_, Thumbnails>,
    key: String,
) -> Result<Response> {
    thumbnails.with(&app, move |cache| Ok(Response::new(cache.read(&key)?.unwrap_or_default()))).await
}

/// `ThumbnailRequest` in `Pictures.ts`.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailRequest {
    #[serde(flatten)]
    picture: PictureRequest,
    crop: Option<Crop>,
    /// Windows' own thumbnail of the file, for what the codecs can't open.
    system: bool,
}

/// Makes the thumbnail, keeps it as [key] and gives its JPEG.
#[command]
pub async fn make_thumbnail<R: Runtime>(
    app: AppHandle<R>,
    thumbnails: State<'_, Thumbnails>,
    path: String,
    key: String,
    request: ThumbnailRequest,
) -> Result<Response> {
    const QUALITY: f32 = 0.85;
    let work = move |cache: &ThumbnailCache| {
        let (path, ThumbnailRequest { picture, crop, system }) = (HostPath::parse(&path)?, request);
        let made = if system {
            let edge = picture.max_pixels.ok_or_else(|| HostError::new(ErrorCode::Invalid, "No size"))?;
            crate::system_thumbnail(&path, edge, picture.orientation)?
        } else {
            crate::decode_picture(&path, picture, |length| Ok(vec![0; length]))?
        };
        let (size, pixels) = match crop {
            Some(crop) => crop.of(made),
            None => made,
        };
        let jpeg = crate::encode_jpeg(size, &pixels, QUALITY)?;
        cache.write(&key, &jpeg)?;
        Ok(Response::new(jpeg))
    };
    thumbnails.with(&app, work).await
}

/// Keeps a JPEG the page made. It is the request's body, with its key in a header.
#[command]
pub async fn keep_thumbnail<R: Runtime>(
    app: AppHandle<R>,
    thumbnails: State<'_, Thumbnails>,
    request: Request<'_>,
) -> Result<()> {
    let key = request.headers().get("key").and_then(|k| k.to_str().ok()).map(str::to_string);
    let (InvokeBody::Raw(jpeg), Some(key)) = (request.body(), key) else {
        return Err(HostError::new(ErrorCode::Invalid, "A thumbnail needs its key and its bytes"));
    };
    let jpeg = jpeg.clone();
    thumbnails.with(&app, move |cache| cache.write(&key, &jpeg)).await
}

#[command]
pub async fn thumbnail_cache_size<R: Runtime>(app: AppHandle<R>, thumbnails: State<'_, Thumbnails>) -> Result<u64> {
    thumbnails.with(&app, |cache| Ok(cache.size())).await
}

#[command]
pub async fn limit_thumbnail_cache<R: Runtime>(
    app: AppHandle<R>,
    thumbnails: State<'_, Thumbnails>,
    bytes: u64,
) -> Result<()> {
    let work = move |cache: &ThumbnailCache| {
        cache.set_limit(bytes);
        Ok(())
    };
    thumbnails.with(&app, work).await
}

#[command]
pub async fn clear_thumbnail_cache<R: Runtime>(app: AppHandle<R>, thumbnails: State<'_, Thumbnails>) -> Result<()> {
    let work = |cache: &ThumbnailCache| {
        cache.clear();
        Ok(())
    };
    thumbnails.with(&app, work).await
}
