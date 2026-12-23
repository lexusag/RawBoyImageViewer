//! Decoding with Windows' codecs, and the thumbnails on the disk.
#![cfg(windows)]

use std::fs;
use std::path::Path;
use std::time::{Duration, Instant, SystemTime};

use rawboy_host::*;

fn host(path: &Path) -> HostPath {
    HostPath::parse(path.to_str().unwrap()).unwrap()
}

/// Four quarters: red, green, blue and white from the top left.
fn quarters(width: u32, height: u32) -> (PictureSize, Vec<u8>) {
    let pixels = (0..height)
        .flat_map(|y| {
            (0..width).flat_map(move |x| match (x < width / 2, y < height / 2) {
                (true, true) => [255, 0, 0, 255],
                (false, true) => [0, 255, 0, 255],
                (true, false) => [0, 0, 255, 255],
                (false, false) => [255, 255, 255, 255],
            })
        })
        .collect();
    (PictureSize { width, height, full_width: width, full_height: height }, pixels)
}

fn jpeg(width: u32, height: u32) -> Vec<u8> {
    let (size, pixels) = quarters(width, height);
    encode_jpeg(size, &pixels, 0.95).unwrap()
}

/// [jpeg] with an EXIF orientation.
fn tagged(jpeg: &[u8], orientation: u8) -> Vec<u8> {
    let mut app1 = b"\xff\xe1\x00\x22Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0".to_vec();
    app1.extend([orientation, 0, 0, 0, 0, 0, 0]);
    [&jpeg[..2], &app1, &jpeg[2..]].concat()
}

fn decode(path: &Path, request: PictureRequest) -> Result<(PictureSize, Vec<u8>)> {
    decode_picture(&host(path), request, |length| Ok(vec![0; length]))
}

/// The colour in the middle of each quarter, from the top left, by its first letter.
fn corners((size, pixels): &(PictureSize, Vec<u8>)) -> String {
    assert_eq!(pixels.len(), (size.width * size.height * 4) as usize);
    let at = |x: u32, y: u32| {
        let at = ((y * size.height / 4) * size.width + x * size.width / 4) as usize * 4;
        match pixels[at..at + 4].iter().map(|&v| v > 128).collect::<Vec<_>>()[..] {
            [true, false, false, true] => 'r',
            [false, true, false, true] => 'g',
            [false, false, true, true] => 'b',
            [true, true, true, true] => 'w',
            _ => '?',
        }
    };
    [(1, 1), (3, 1), (1, 3), (3, 3)].map(|(x, y)| at(x, y)).iter().collect()
}

#[test]
fn decodes_at_the_size_that_is_needed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Київ 1.jpg");
    fs::write(&path, jpeg(1200, 800)).unwrap();
    let whole = decode(&path, PictureRequest::default()).unwrap();
    assert_eq!(whole.0, PictureSize { width: 1200, height: 800, full_width: 1200, full_height: 800 });
    assert_eq!(corners(&whole), "rgbw");
    for edge in [1199, 700, 600, 599, 301, 150, 40] {
        let small = decode(&path, PictureRequest { max_pixels: Some(edge), ..Default::default() }).unwrap();
        assert_eq!((small.0.width, small.0.full_width, small.0.full_height), (edge, 1200, 800));
        assert_eq!(corners(&small), "rgbw", "{edge}");
    }
    let never_larger = decode(&path, PictureRequest { max_pixels: Some(4000), ..Default::default() }).unwrap();
    assert_eq!(never_larger.0, whole.0);
}

#[test]
fn turns_as_the_file_says() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.jpg");
    fs::write(&path, tagged(&jpeg(400, 200), 6)).unwrap();
    let max_pixels = Some(100);
    let own = decode(&path, PictureRequest { max_pixels, ..Default::default() }).unwrap();
    assert_eq!(own.0, PictureSize { width: 50, height: 100, full_width: 200, full_height: 400 });
    assert_eq!(corners(&own), "brwg");
}

#[test]
fn turns_as_the_sidecar_says() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.jpg");
    // The sidecar's is the whole orientation, not one on top.
    fs::write(&path, tagged(&jpeg(400, 200), 6)).unwrap();
    let max_pixels = Some(100);
    for (orientation, expected) in [(1, "rgbw"), (3, "wbgr"), (6, "brwg"), (8, "gwrb"), (2, "grwb")] {
        let request = PictureRequest { max_pixels, orientation: Some(orientation), ..Default::default() };
        assert_eq!(corners(&decode(&path, request).unwrap()), expected, "{orientation}");
    }
}

#[test]
fn decodes_a_part_of_a_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.raf");
    let jpeg = jpeg(64, 48);
    fs::write(&path, [b"FUJIFILM".as_slice(), &jpeg, b"sensor data"].concat()).unwrap();
    let part = Some(Part { offset: 8, length: jpeg.len() as u64 });
    assert_eq!(corners(&decode(&path, PictureRequest { part, ..Default::default() }).unwrap()), "rgbw");
}

#[test]
fn says_what_it_cannot_open() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.jpg");
    let code = |path: &Path| decode(path, PictureRequest::default()).unwrap_err().code;
    assert_eq!(code(&path), ErrorCode::NotFound);
    for not_a_picture in [b"not a picture".as_slice(), b""] {
        fs::write(&path, not_a_picture).unwrap();
        assert_eq!(code(&path), ErrorCode::Unsupported);
    }
    fs::write(&path, &jpeg(64, 48)[..200]).unwrap();
    assert!(decode(&path, PictureRequest::default()).is_err());
    assert_eq!(
        system_thumbnail(&host(&dir.path().join("none.mp4")), 480, None).unwrap_err().code,
        ErrorCode::Unsupported
    );
}

/// Prints how long a 24 MP photo takes at the sizes the screens ask for.
#[test]
fn large_photos_decode_fast_when_small() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("large.jpg");
    fs::write(&path, jpeg(6000, 4000)).unwrap();
    for max_pixels in [Some(480), Some(2560), None] {
        let start = Instant::now();
        decode(&path, PictureRequest { max_pixels, ..Default::default() }).unwrap();
        println!("6000 x 4000 at {max_pixels:?}: {:.0?}", start.elapsed());
    }
}

#[test]
fn keeps_thumbnails_and_drops_the_oldest() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("cache").join("thumbnails");
    let cache = ThumbnailCache::new(&host(&folder), 1000).unwrap();
    let key = |i: u32| format!("{i:032x}");
    assert_eq!(cache.read(&key(1)).unwrap(), None);
    for i in 1..=4 {
        cache.write(&key(i), &[i as u8; 300]).unwrap();
        let written = SystemTime::now() - Duration::from_secs(u64::from(100 - i));
        fs::File::options().write(true).open(folder.join(key(i) + ".jpg")).unwrap().set_modified(written).unwrap();
    }
    assert_eq!(cache.read(&key(1)).unwrap(), Some(vec![1; 300]));
    assert_eq!(cache.size(), 1200);
    cache.trim();
    let left = || (1..=4).filter(|&i| cache.read(&key(i)).unwrap().is_some()).collect::<Vec<_>>();
    assert_eq!(left(), [2, 3, 4]);
    cache.set_limit(400);
    assert_eq!(left(), [4]);
    cache.clear();
    assert_eq!(cache.size(), 0);
    // Another start finds what was kept.
    cache.write(&key(9), b"jpeg").unwrap();
    assert_eq!(ThumbnailCache::new(&host(&folder), 1000).unwrap().read(&key(9)).unwrap(), Some(b"jpeg".to_vec()));
    for bad in ["", "../../secret0000000", "0123456789ABCDEF", "0123456789abcdef.jpg"] {
        assert_eq!(cache.read(bad).unwrap_err().code, ErrorCode::Invalid, "{bad}");
    }
}
