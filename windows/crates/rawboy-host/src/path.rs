use std::fmt;

use windows::core::HSTRING;
use windows::Win32::Globalization::{CompareStringOrdinal, CSTR_EQUAL};

use crate::{ErrorCode, HostError, Result};

/// An absolute path on a drive (`C:\Photos`) or a network share (`\\server\share\Photos`), checked and tidied.
///
/// Windows gets it with the `\\?\` prefix, which lifts the 260 character limit and switches off its own tidying: a name
/// such as `CON` or one ending in a dot then means just that file. So `.` and `..` have to be refused here, as are device
/// paths, wildcards and a file's alternate streams (`name:stream`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostPath {
    /// `C:` or `\\server\share`.
    top: String,
    names: Vec<String>,
}

impl HostPath {
    pub fn parse(path: &str) -> Result<Self> {
        let invalid =
            || HostError::new(ErrorCode::Invalid, format!("Not an absolute path to a file or folder: {path}"));
        let path = path.replace('/', "\\");
        let (rest, network) = if let Some(share) = path.strip_prefix(r"\\?\UNC\") {
            (share, true)
        } else if let Some(rest) = path.strip_prefix(r"\\?\") {
            (rest, false)
        } else if let Some(share) = path.strip_prefix(r"\\") {
            (share, true)
        } else {
            (path.as_str(), false)
        };

        let (top, rest) = if network {
            let mut parts = rest.splitn(3, '\\');
            let (server, share) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
            if !is_name(server) || !is_name(share) {
                return Err(invalid());
            }
            (format!(r"\\{server}\{share}"), parts.next().unwrap_or(""))
        } else {
            // `C:name` is relative to wherever the process last was on C:, so the separator is needed.
            let b = rest.as_bytes();
            if b.len() < 3 || !b[0].is_ascii_alphabetic() || &b[1..3] != br":\" {
                return Err(invalid());
            }
            (rest[..2].to_string(), &rest[3..])
        };
        let names: Vec<String> = rest.split('\\').filter(|n| !n.is_empty()).map(str::to_string).collect();
        if !names.iter().all(|n| is_name(n)) {
            return Err(invalid());
        }
        Ok(Self { top, names })
    }

    /// Whether this is `C:\` or `\\server\share`, which nothing contains.
    pub fn is_top(&self) -> bool {
        self.names.is_empty()
    }

    /// The file or folder's own name; `None` for a top.
    pub(crate) fn name(&self) -> Option<&str> {
        self.names.last().map(String::as_str)
    }

    /// [name] in the same folder. Only for a path that isn't a top.
    pub(crate) fn beside(&self, name: &str) -> Self {
        let mut names = self.names.clone();
        names.pop();
        names.push(name.to_string());
        Self { top: self.top.clone(), names }
    }

    pub(crate) fn child(&self, name: &str) -> Self {
        let mut names = self.names.clone();
        names.push(name.to_string());
        Self { top: self.top.clone(), names }
    }

    /// The top's name without a drive's separator, then each folder's and the file's own.
    pub(crate) fn parts(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.top.as_str()).chain(self.names.iter().map(String::as_str))
    }

    /// Whether this is [other], written in the same or another case.
    pub(crate) fn is_same(&self, other: &Self) -> bool {
        self.names.len() == other.names.len() && self.is_within(other)
    }

    /// Whether this is [folder] or anything below it.
    pub(crate) fn is_within(&self, folder: &Self) -> bool {
        self.names.len() >= folder.names.len() && self.parts().zip(folder.parts()).all(|(a, b)| same_name(a, b))
    }

    /// For Windows' own functions.
    pub(crate) fn verbatim(&self) -> HSTRING {
        let top = match self.top.strip_prefix(r"\\") {
            Some(share) => format!(r"\\?\UNC\{share}"),
            None => format!(r"\\?\{}", self.top),
        };
        HSTRING::from(format!(r"{top}\{}", self.names.join(r"\")))
    }

    /// Everything directly in this folder, for `FindFirstFileExW`.
    pub(crate) fn verbatim_children(&self) -> HSTRING {
        let folder = self.verbatim().to_string_lossy();
        HSTRING::from(format!(r"{}\*", folder.trim_end_matches('\\')))
    }
}

/// `C:\` keeps its separator, `\\server\share` has none, as `windowsPaths` in `paths.ts` writes them.
impl fmt::Display for HostPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.top)?;
        if self.is_top() && !self.top.starts_with('\\') {
            f.write_str("\\")?;
        }
        self.names.iter().try_for_each(|n| write!(f, "\\{n}"))
    }
}

/// As the file system compares names: by its own table of capitals, not a language's.
pub(crate) fn same_name(a: &str, b: &str) -> bool {
    let wide = |s: &str| s.encode_utf16().collect::<Vec<u16>>();
    unsafe { CompareStringOrdinal(&wide(a), &wide(b), true) == CSTR_EQUAL }
}

fn is_name(name: &str) -> bool {
    !matches!(name, "" | "." | "..") && !name.contains(|c: char| c < ' ' || r#"<>:"|?*"#.contains(c))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_drives_and_shares() {
        for (path, shown, verbatim) in [
            (r"C:\", r"C:\", r"\\?\C:\"),
            (r"C:\Photos\2026\", r"C:\Photos\2026", r"\\?\C:\Photos\2026"),
            ("d:/Photos//a b#.jpg", r"d:\Photos\a b#.jpg", r"\\?\d:\Photos\a b#.jpg"),
            (r"\\nas\photos", r"\\nas\photos", r"\\?\UNC\nas\photos\"),
            (r"\\nas\photos\Київ", r"\\nas\photos\Київ", r"\\?\UNC\nas\photos\Київ"),
            (r"\\?\C:\Photos", r"C:\Photos", r"\\?\C:\Photos"),
            (r"\\?\UNC\nas\photos\a", r"\\nas\photos\a", r"\\?\UNC\nas\photos\a"),
            (r"C:\CON\ends with a dot.", r"C:\CON\ends with a dot.", r"\\?\C:\CON\ends with a dot."),
        ] {
            let parsed = HostPath::parse(path).unwrap();
            assert_eq!(parsed.to_string(), shown);
            assert_eq!(parsed.verbatim().to_string_lossy(), verbatim);
            assert_eq!(parsed.is_top(), shown == r"C:\" || shown == r"\\nas\photos");
        }
        let children = |p| HostPath::parse(p).unwrap().verbatim_children().to_string_lossy();
        assert_eq!(children(r"C:\"), r"\\?\C:\*");
        assert_eq!(children(r"C:\Photos"), r"\\?\C:\Photos\*");
    }

    #[test]
    fn compares_paths_as_windows_does() {
        let path = |p| HostPath::parse(p).unwrap();
        assert!(path(r"C:\Фото\É.jpg").is_same(&path(r"c:\фото\é.JPG")));
        assert!(!path(r"C:\a").is_same(&path(r"D:\a")));
        assert!(!path(r"C:\a\b").is_same(&path(r"C:\a")));
        assert!(path(r"C:\a\b").is_within(&path(r"C:\A")) && path(r"C:\a").is_within(&path(r"C:\")));
        assert!(!path(r"C:\ab").is_within(&path(r"C:\a")) && !path(r"C:\a").is_within(&path(r"C:\a\b")));
    }

    #[test]
    fn refuses_everything_else() {
        for path in [
            "",
            "Photos",
            r"\Photos",
            "C:",
            "C:Photos",
            r"C:\Photos\..\Windows",
            r"C:\.\Photos",
            r"\\.\PhysicalDrive0",
            r"\\.\C:\Photos",
            r"\\?\GLOBALROOT\Device\Null",
            r"\\?\Volume{0}\a",
            r"\\nas",
            r"\\nas\",
            r"\\..\share\a",
            r"C:\Photos\*",
            r"C:\Photos\a?.jpg",
            r"C:\Photos\a.jpg:stream",
            "C:\\Photos\\a\0.jpg",
            r"é:\Photos",
        ] {
            assert_eq!(HostPath::parse(path).map_err(|e| e.code), Err(ErrorCode::Invalid), "{path}");
        }
    }
}
