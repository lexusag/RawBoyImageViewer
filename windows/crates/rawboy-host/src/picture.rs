//! Decoding photos with Windows' own codecs (WIC): JPEG, PNG, TIFF, WebP and, with the extensions of the Microsoft Store,
//! HEIC, AVIF and JPEG XL. A JPEG is decoded straight to about the size that is needed, which is much faster.
//!
//! Which part of a raw file is its JPEG is for the page to find (`EmbeddedPreviews` in the Kit); raws themselves are
//! never given to WIC, whose TIFF codec takes many of them for their tiny first picture.

use std::sync::OnceLock;

use windows::core::{w, Interface, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::{DeleteObject, HBITMAP, HPALETTE};
use windows::Win32::Graphics::Imaging::*;
use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT};
use windows::Win32::System::Com::{CoCreateInstance, CoIncrementMTAUsage, CLSCTX_INPROC_SERVER};
use windows::Win32::System::Variant::{VT_UI1, VT_UI2};

use crate::{read_range, ErrorCode, HostError, HostPath, Result};

mod jpeg;
mod shell;
mod turn;

pub use jpeg::encode_jpeg;
pub use turn::Crop;
use turn::Turn;

/// What to decode, and how: `PictureRequest` in `Pictures.ts`.
#[derive(Clone, Copy, Debug, Default)]
#[cfg_attr(feature = "tauri", derive(serde::Deserialize), serde(rename_all = "camelCase"))]
pub struct PictureRequest {
    /// Where the picture is in the file, when it isn't all of it.
    pub part: Option<Part>,
    /// The longest edge the result may have; the picture is never enlarged.
    pub max_pixels: Option<u32>,
    /// The EXIF orientation to show it in, 1 to 8; `None` for the file's own.
    pub orientation: Option<u16>,
}

#[derive(Clone, Copy, Debug)]
#[cfg_attr(feature = "tauri", derive(serde::Deserialize), serde(rename_all = "camelCase"))]
pub struct Part {
    pub offset: u64,
    pub length: u64,
}

/// A decoded picture, upright: RGBA, 8 bits each, sRGB, premultiplied, without gaps between the rows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "tauri", derive(serde::Serialize), serde(rename_all = "camelCase"))]
pub struct PictureSize {
    pub width: u32,
    pub height: u32,
    /// The size of the whole picture as stored in the file, upright too.
    pub full_width: u32,
    pub full_height: u32,
}

/// Decodes [path] into the memory that [memory] makes for as many bytes as it is told. Downloads an online-only file.
///
/// `Unsupported` when Windows has no codec for it (HEIC without the extension from the Store).
pub fn decode_picture<M: AsMut<[u8]>>(
    path: &HostPath,
    request: PictureRequest,
    memory: impl FnOnce(usize) -> Result<M>,
) -> Result<(PictureSize, M)> {
    let Part { offset, length } = request.part.unwrap_or(Part { offset: 0, length: u64::MAX });
    // All of it at once, so that the file isn't held open while it is decoded.
    let bytes = read_range(path, offset, length)?;
    let failed = |e: windows::core::Error| failure(&e, path);
    let factory = factory().map_err(failed)?;
    let decoded = unsafe { Decoded::open(&factory, &bytes, request) }.map_err(failed)?;
    let (size, length) = decoded.size(path)?;
    let mut memory = memory(length)?;
    unsafe { decoded.copy_into(memory.as_mut()) }.map_err(failed)?;
    Ok((size, memory))
}

/// The picture Windows itself shows for [path] in Explorer, at most [max_pixels] long, turned by [orientation]: a frame of
/// a video, or a raw that Windows has a codec for.
pub fn system_thumbnail(path: &HostPath, max_pixels: u32, orientation: Option<u16>) -> Result<(PictureSize, Vec<u8>)> {
    let bitmap = shell::thumbnail(path, max_pixels)?;
    let failed = |e: windows::core::Error| failure(&e, path);
    let factory = factory().map_err(failed)?;
    let turn = Turn::from_exif(orientation.unwrap_or(1));
    let decoded = unsafe {
        factory
            .CreateBitmapFromHBITMAP(bitmap.0, HPALETTE::default(), WICBitmapIgnoreAlpha)
            .and_then(|b| Decoded::prepare(&factory, &b.cast()?, None, turn, Some(max_pixels)))
    };
    let decoded = decoded.map_err(failed)?;
    let (size, length) = decoded.size(path)?;
    let mut pixels = vec![0; length];
    unsafe { decoded.copy_into(&mut pixels) }.map_err(failed)?;
    Ok((size, pixels))
}

struct OwnedBitmap(HBITMAP);

// A GDI bitmap that is selected nowhere belongs to no thread.
unsafe impl Send for OwnedBitmap {}

impl Drop for OwnedBitmap {
    fn drop(&mut self) {
        let _ = unsafe { DeleteObject(self.0.into()) };
    }
}

fn failure(error: &windows::core::Error, path: &HostPath) -> HostError {
    match error.code() {
        WINCODEC_ERR_COMPONENTNOTFOUND
        | WINCODEC_ERR_COMPONENTINITIALIZEFAILURE
        | WINCODEC_ERR_UNKNOWNIMAGEFORMAT
        | WINCODEC_ERR_UNSUPPORTEDOPERATION
        | WINCODEC_ERR_UNSUPPORTEDPIXELFORMAT
        | WINCODEC_ERR_UNSUPPORTEDVERSION => {
            HostError::new(ErrorCode::Unsupported, format!("Windows has no codec that opens {path}"))
        }
        _ => HostError::windows(error, path),
    }
}

/// WIC on whichever thread this is. Its objects may be used on any thread of the process's multithreaded apartment, where
/// every thread is that hasn't started COM itself.
fn factory() -> windows::core::Result<IWICImagingFactory> {
    static APARTMENT: OnceLock<bool> = OnceLock::new();
    APARTMENT.get_or_init(|| unsafe { CoIncrementMTAUsage() }.is_ok());
    unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }
}

/// A picture that is ready to be copied out; most of the decoding happens then.
struct Decoded {
    /// 32bppPBGRA in sRGB, at its final size, as stored.
    source: IWICBitmapSource,
    width: u32,
    height: u32,
    full: (u32, u32),
    turn: Turn,
}

impl Decoded {
    /// [bytes] have to outlive the result: WIC reads them in place.
    unsafe fn open(factory: &IWICImagingFactory, bytes: &[u8], request: PictureRequest) -> windows::core::Result<Self> {
        let stream = factory.CreateStream()?;
        stream.InitializeFromMemory(bytes)?;
        let decoder = factory.CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)?;
        let frame = decoder.GetFrame(0)?;
        let own = orientation(&frame).unwrap_or(1);
        // WIC gives pictures as they are stored, but the HEIF codec (HEIC, AVIF) turns them as their container says, and
        // the EXIF orientation only repeats that.
        let upright = decoder.GetContainerFormat()? == GUID_ContainerFormatHeif;
        let turn = match (request.orientation, upright) {
            (None, true) => Turn::from_exif(1),
            (None, false) => Turn::from_exif(own),
            (Some(wanted), true) => Turn::from_exif(own).inverse().then(Turn::from_exif(wanted)),
            (Some(wanted), false) => Turn::from_exif(wanted),
        };
        let profile = profile(factory, &frame);
        Self::prepare(factory, &frame.cast()?, profile.as_ref(), turn, request.max_pixels)
    }

    unsafe fn prepare(
        factory: &IWICImagingFactory,
        picture: &IWICBitmapSource,
        profile: Option<&IWICColorContext>,
        turn: Turn,
        max_pixels: Option<u32>,
    ) -> windows::core::Result<Self> {
        let full = size_of_source(picture)?;
        let (width, height) = within(full, max_pixels);
        let mut source = picture.clone();
        if (width, height) != full {
            if let Some(smaller) = decode_smaller(factory, picture, full, (width, height)) {
                source = smaller;
            }
            let scaler = factory.CreateBitmapScaler()?;
            scaler.Initialize(&source, width, height, WICBitmapInterpolationModeHighQualityCubic)?;
            source = scaler.cast()?;
        }
        if let Some(converted) = profile.and_then(|p| to_srgb(factory, &source, p).ok()) {
            source = converted;
        }
        let converter = factory.CreateFormatConverter()?;
        converter.Initialize(
            &source,
            &GUID_WICPixelFormat32bppPBGRA,
            WICBitmapDitherTypeNone,
            None,
            0.0,
            WICBitmapPaletteTypeCustom,
        )?;
        Ok(Self { source: converter.cast()?, width, height, full, turn })
    }

    /// The size it will have, and how many bytes that is.
    fn size(&self, path: &HostPath) -> Result<(PictureSize, usize)> {
        let (width, height) = self.turn.size((self.width, self.height));
        let (full_width, full_height) = self.turn.size(self.full);
        let length = usize::try_from(u64::from(width) * u64::from(height) * 4)
            .map_err(|_| HostError::new(ErrorCode::Io, format!("{path} is too big")))?;
        Ok((PictureSize { width, height, full_width, full_height }, length))
    }

    unsafe fn copy_into(&self, out: &mut [u8]) -> windows::core::Result<()> {
        /// Rows at a time: codecs decode from the top, and this much fits into the processor's cache.
        const ROWS: u32 = 64;
        let stride = self.width * 4;
        let mut rows = vec![0; (stride * ROWS.min(self.height)) as usize];
        for top in (0..self.height).step_by(ROWS as usize) {
            let count = ROWS.min(self.height - top);
            let area = WICRect { X: 0, Y: top as i32, Width: self.width as i32, Height: count as i32 };
            let rows = &mut rows[..(stride * count) as usize];
            self.source.CopyPixels(&area, stride, rows)?;
            self.turn.place(rows, top, (self.width, self.height), out);
        }
        Ok(())
    }
}

unsafe fn size_of_source(source: &IWICBitmapSource) -> windows::core::Result<(u32, u32)> {
    let (mut width, mut height) = (0, 0);
    source.GetSize(&mut width, &mut height)?;
    if width == 0 || height == 0 {
        return Err(WINCODEC_ERR_UNKNOWNIMAGEFORMAT.into());
    }
    Ok((width, height))
}

/// [full] scaled down until its longest edge is at most [most].
fn within(full: (u32, u32), most: Option<u32>) -> (u32, u32) {
    let longest = full.0.max(full.1);
    let most = most.unwrap_or(longest).max(1);
    if longest <= most {
        return full;
    }
    let scaled = |edge: u32| ((f64::from(edge) * f64::from(most) / f64::from(longest)).round() as u32).max(1);
    (scaled(full.0), scaled(full.1))
}

/// Has the codec itself decode [picture] smaller, but not below [target]; `None` when it can't. The JPEG codec does an
/// eighth, a quarter or a half and leaves out most of the work.
unsafe fn decode_smaller(
    factory: &IWICImagingFactory,
    picture: &IWICBitmapSource,
    full: (u32, u32),
    target: (u32, u32),
) -> Option<IWICBitmapSource> {
    let codec: IWICBitmapSourceTransform = picture.cast().ok()?;
    let mut format = picture.GetPixelFormat().ok()?;
    codec.GetClosestPixelFormat(&mut format).ok()?;
    let known = [
        (GUID_WICPixelFormat8bppGray, 1),
        (GUID_WICPixelFormat24bppBGR, 3),
        (GUID_WICPixelFormat32bppBGR, 4),
        (GUID_WICPixelFormat32bppBGRA, 4),
    ];
    let (_, bytes_per_pixel) = known.into_iter().find(|(f, _)| *f == format)?;
    // "Closest" may be the size below.
    let (width, height) = [1, 2].into_iter().find_map(|times| {
        let (mut width, mut height) = (target.0.saturating_mul(times), target.1.saturating_mul(times));
        codec.GetClosestSize(&mut width, &mut height).ok()?;
        (width >= target.0 && height >= target.1 && width < full.0 && height < full.1).then_some((width, height))
    })?;
    let stride = (width * bytes_per_pixel).next_multiple_of(4);
    let mut pixels = vec![0; stride as usize * height as usize];
    codec.CopyPixels(std::ptr::null(), width, height, &format, WICBitmapTransformRotate0, stride, &mut pixels).ok()?;
    factory.CreateBitmapFromMemory(width, height, &format, stride, &pixels).ok()?.cast().ok()
}

/// What [frame]'s colours mean, when that isn't sRGB for certain.
unsafe fn profile(factory: &IWICImagingFactory, frame: &IWICBitmapFrameDecode) -> Option<IWICColorContext> {
    const ADOBE_RGB: u32 = 2;
    let mut count = 0;
    frame.GetColorContexts(&mut [], &mut count).ok()?;
    let mut contexts: Vec<Option<IWICColorContext>> =
        (0..count).map(|_| factory.CreateColorContext().map(Some)).collect::<windows::core::Result<_>>().ok()?;
    frame.GetColorContexts(&mut contexts, &mut count).ok()?;
    let is = |c: &IWICColorContext, wanted| c.GetType().is_ok_and(|t| t == wanted);
    let profile = contexts.iter().flatten().find(|c| is(c, WICColorContextProfile));
    let named = || {
        let mut named = contexts.iter().flatten().filter(|c| is(c, WICColorContextExifColorSpace));
        named.find(|c| c.GetExifColorSpace().is_ok_and(|s| s == ADOBE_RGB))
    };
    profile.or_else(named).cloned()
}

unsafe fn to_srgb(
    factory: &IWICImagingFactory,
    source: &IWICBitmapSource,
    from: &IWICColorContext,
) -> windows::core::Result<IWICBitmapSource> {
    const SRGB: u32 = 1;
    let srgb = factory.CreateColorContext()?;
    srgb.InitializeFromExifColorSpace(SRGB)?;
    let transform = factory.CreateColorTransformer()?;
    transform.Initialize(source, from, &srgb, &GUID_WICPixelFormat32bppBGRA)?;
    transform.cast()
}

/// The EXIF orientation [frame] has, if any.
unsafe fn orientation(frame: &IWICBitmapFrameDecode) -> Option<u16> {
    let metadata = frame.GetMetadataQueryReader().ok()?;
    [w!("System.Photo.Orientation"), w!("/app1/ifd/{ushort=274}"), w!("/ifd/{ushort=274}")]
        .into_iter()
        .find_map(|name| number(&metadata, name))
        .filter(|o| (1..=8).contains(o))
}

unsafe fn number(metadata: &IWICMetadataQueryReader, name: PCWSTR) -> Option<u16> {
    let mut value = PROPVARIANT::default();
    metadata.GetMetadataByName(name, &mut value).ok()?;
    let inner = &value.Anonymous.Anonymous;
    let number = match inner.vt {
        VT_UI2 => Some(inner.Anonymous.uiVal),
        VT_UI1 => Some(u16::from(inner.Anonymous.bVal)),
        _ => None,
    };
    let _ = PropVariantClear(&mut value);
    number
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fits_into_the_longest_edge() {
        assert_eq!(within((6000, 4000), Some(480)), (480, 320));
        assert_eq!(within((4000, 6000), Some(2560)), (1707, 2560));
        assert_eq!(within((300, 200), Some(480)), (300, 200));
        assert_eq!(within((300, 200), None), (300, 200));
        assert_eq!(within((30000, 10), Some(100)), (100, 1));
    }
}
