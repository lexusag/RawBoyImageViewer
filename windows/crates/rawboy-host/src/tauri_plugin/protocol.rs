//! `http://rbfile.localhost/<path>` for `<img>`, `<video>` and `fetch`: the file, or the range of it they ask for.
//!
//! WebView2 hands these requests to this process; nothing listens on the network. Every page the app itself shows can read
//! any file this way, so an app with this plugin must not show pages from elsewhere.

use tauri::http::{header, Method, Request, Response, StatusCode};

use super::decoded;
use crate::{read_file, read_range, stat, EntryKind, ErrorCode, HostError, Result};

/// The most of an open-ended range ("from here on") in one answer: a player asks again for the rest.
const MOST: u64 = 16 << 20;

pub(super) fn answer(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let answer = Response::builder()
        // The app's pages have another origin (tauri.localhost), and are cross-origin isolated.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, "application/octet-stream")
        // Photos and sidecars change under the same name.
        .header(header::CACHE_CONTROL, "no-store");
    let answer = match *request.method() {
        Method::GET => match file(request) {
            Ok((bytes, None)) => answer.body(bytes),
            Ok((bytes, Some(range))) => {
                let status =
                    if bytes.is_empty() { StatusCode::RANGE_NOT_SATISFIABLE } else { StatusCode::PARTIAL_CONTENT };
                answer.status(status).header(header::CONTENT_RANGE, range).body(bytes)
            }
            Err(e) => {
                answer.status(status(e.code)).header(header::CONTENT_TYPE, "text/plain").body(e.message.into_bytes())
            }
        },
        Method::OPTIONS => {
            answer.status(StatusCode::NO_CONTENT).header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range").body(Vec::new())
        }
        _ => answer.status(StatusCode::METHOD_NOT_ALLOWED).body(Vec::new()),
    };
    answer.expect("every header is valid")
}

/// The bytes, and what the `Content-Range` header says if only some were asked for.
fn file(request: &Request<Vec<u8>>) -> Result<(Vec<u8>, Option<String>)> {
    let path = decoded(request.uri().path().trim_start_matches('/'))?;
    let range = request.headers().get(header::RANGE).and_then(|r| r.to_str().ok()).and_then(Range::parse);
    let Some(range) = range else {
        return Ok((read_file(&path)?, None));
    };
    let stat = stat(&path)?;
    if stat.kind == EntryKind::Folder {
        return Err(HostError::new(ErrorCode::WrongKind, format!("{path} is a folder")));
    }
    let size = stat.size.unwrap_or(0);
    let (start, length) = range.within(size);
    let bytes = if length == 0 { Vec::new() } else { read_range(&path, start, length)? };
    let told = match bytes.len() as u64 {
        0 => format!("bytes */{size}"),
        n => format!("bytes {start}-{}/{size}", start + n - 1),
    };
    Ok((bytes, Some(told)))
}

/// One range of a `Range` header. Anything else gets the whole file, as HTTP allows.
#[derive(Debug, PartialEq)]
enum Range {
    /// First and last byte.
    Between(u64, u64),
    From(u64),
    Last(u64),
}

impl Range {
    fn parse(header: &str) -> Option<Self> {
        let (first, last) = header.strip_prefix("bytes=")?.split_once('-')?;
        match (first, last) {
            ("", last) => last.parse().ok().map(Self::Last),
            (first, "") => first.parse().ok().map(Self::From),
            (first, last) => {
                let (first, last) = (first.parse().ok()?, last.parse().ok()?);
                (first <= last).then_some(Self::Between(first, last))
            }
        }
    }

    /// Where to start and how much to read; nothing if it lies past the end.
    fn within(&self, size: u64) -> (u64, u64) {
        let (start, length) = match *self {
            Self::Between(first, last) => (first, (last - first).saturating_add(1)),
            Self::From(first) => (first, MOST),
            Self::Last(count) => (size.saturating_sub(count), count),
        };
        (start, length.min(size.saturating_sub(start)))
    }
}

fn status(code: ErrorCode) -> StatusCode {
    match code {
        ErrorCode::NotFound => StatusCode::NOT_FOUND,
        ErrorCode::Denied => StatusCode::FORBIDDEN,
        ErrorCode::Busy => StatusCode::LOCKED,
        ErrorCode::Invalid | ErrorCode::WrongKind => StatusCode::BAD_REQUEST,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_range_headers() {
        assert_eq!(Range::parse("bytes=0-4"), Some(Range::Between(0, 4)));
        assert_eq!(Range::parse("bytes=5-"), Some(Range::From(5)));
        assert_eq!(Range::parse("bytes=-5"), Some(Range::Last(5)));
        for other in ["", "bytes=", "bytes=-", "bytes=4-0", "bytes=0-1,3-4", "items=0-4", "bytes=a-b"] {
            assert_eq!(Range::parse(other), None, "{other}");
        }
        assert_eq!(Range::Between(2, 4).within(10), (2, 3));
        assert_eq!(Range::Between(8, 20).within(10), (8, 2));
        assert_eq!(Range::Between(0, u64::MAX).within(10), (0, 10));
        assert_eq!(Range::From(10).within(10), (10, 0));
        assert_eq!(Range::From(1).within(MOST * 2), (1, MOST));
        assert_eq!(Range::Last(3).within(10), (7, 3));
        assert_eq!(Range::Last(30).within(10), (0, 10));
    }

    #[test]
    fn answers_requests() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Київ #1 100%.jpg");
        std::fs::write(&path, "0123456789").unwrap();
        let get = |path: &str, range: Option<&str>| {
            let path = percent_encoding::utf8_percent_encode(path, percent_encoding::NON_ALPHANUMERIC);
            let mut request = Request::builder().uri(format!("rbfile://localhost/{path}"));
            if let Some(range) = range {
                request = request.header("Range", range);
            }
            let answer = answer(&request.body(Vec::new()).unwrap());
            let told = answer.headers().get("Content-Range").map(|r| r.to_str().unwrap().to_string());
            (answer.status().as_u16(), told, String::from_utf8(answer.into_body()).unwrap())
        };
        let path = path.to_str().unwrap();
        assert_eq!(get(path, None), (200, None, "0123456789".into()));
        assert_eq!(get(path, Some("bytes=2-4")), (206, Some("bytes 2-4/10".into()), "234".into()));
        assert_eq!(get(path, Some("bytes=8-")), (206, Some("bytes 8-9/10".into()), "89".into()));
        assert_eq!(get(path, Some("bytes=10-")), (416, Some("bytes */10".into()), "".into()));
        assert_eq!(get(dir.path().to_str().unwrap(), None).0, 400);
        assert_eq!(get(dir.path().to_str().unwrap(), Some("bytes=0-1")).0, 400);
        assert_eq!(get(&format!("{path}x"), None).0, 404);
        assert_eq!(get(r"..\secret", None).0, 400);
    }
}
