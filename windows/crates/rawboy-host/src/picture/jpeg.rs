use windows::core::w;
use windows::Win32::Graphics::Imaging::*;
use windows::Win32::System::Com::StructuredStorage::PROPBAG2;
use windows::Win32::System::Com::{STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
use windows::Win32::System::Variant::{VARIANT, VT_R4};
use windows::Win32::UI::Shell::SHCreateMemStream;

use super::{factory, PictureSize};
use crate::{ErrorCode, HostError, Result};

/// [pixels] as [`decode_picture`](crate::decode_picture) gives them, as a JPEG. What is transparent becomes black.
pub fn encode_jpeg(size: PictureSize, pixels: &[u8], quality: f32) -> Result<Vec<u8>> {
    let bgr: Vec<u8> = pixels.as_chunks::<4>().0.iter().flat_map(|&[r, g, b, _]| [b, g, r]).collect();
    unsafe { encode(size, &bgr, quality) }
        .map_err(|e| HostError::new(ErrorCode::Io, format!("The JPEG could not be made: {}", e.message())))
}

unsafe fn encode(size: PictureSize, bgr: &[u8], quality: f32) -> windows::core::Result<Vec<u8>> {
    let factory = factory()?;
    let stream = SHCreateMemStream(None).ok_or_else(windows::core::Error::from_thread)?;
    let encoder = factory.CreateEncoder(&GUID_ContainerFormatJpeg, std::ptr::null())?;
    encoder.Initialize(&stream, WICBitmapEncoderNoCache)?;
    let (mut frame, mut options) = (None, None);
    encoder.CreateNewFrame(&mut frame, &mut options)?;
    let frame = frame.ok_or_else(windows::core::Error::empty)?;
    if let Some(options) = &options {
        let mut name = w!("ImageQuality").as_wide().to_vec();
        name.push(0);
        let option = PROPBAG2 { pstrName: windows::core::PWSTR(name.as_mut_ptr()), ..Default::default() };
        let mut value = VARIANT::default();
        let inner = &mut *value.Anonymous.Anonymous;
        inner.vt = VT_R4;
        inner.Anonymous.fltVal = quality;
        options.Write(1, &option, &value)?;
    }
    frame.Initialize(options.as_ref())?;
    frame.SetSize(size.width, size.height)?;
    let mut format = GUID_WICPixelFormat24bppBGR;
    frame.SetPixelFormat(&mut format)?;
    if format != GUID_WICPixelFormat24bppBGR {
        return Err(windows::Win32::Foundation::WINCODEC_ERR_UNSUPPORTEDPIXELFORMAT.into());
    }
    frame.WritePixels(size.height, size.width * 3, bgr)?;
    frame.Commit()?;
    encoder.Commit()?;

    let mut state = STATSTG::default();
    stream.Stat(&mut state, STATFLAG_NONAME)?;
    let mut bytes = vec![0; state.cbSize as usize];
    stream.Seek(0, STREAM_SEEK_SET, None)?;
    let mut read = 0;
    stream.Read(bytes.as_mut_ptr().cast(), bytes.len() as u32, Some(&mut read)).ok()?;
    bytes.truncate(read as usize);
    Ok(bytes)
}
