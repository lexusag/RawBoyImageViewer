//! Turning and mirroring, and cutting: `Orientation` and `CropRect` of the Kit, for pixels.

use super::PictureSize;

/// An EXIF orientation as what it does to the stored pixels: mirror left-right first, then quarter turns clockwise.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Turn {
    mirrored: bool,
    quarter_turns: u8,
}

impl Turn {
    /// 1 to 8; anything else is upright.
    pub fn from_exif(orientation: u16) -> Self {
        let (mirrored, quarter_turns) = match orientation {
            2 => (true, 0),
            3 => (false, 2),
            4 => (true, 2),
            5 => (true, 3),
            6 => (false, 1),
            7 => (true, 1),
            8 => (false, 3),
            _ => (false, 0),
        };
        Self { mirrored, quarter_turns }
    }

    pub fn inverse(self) -> Self {
        if self.mirrored {
            self
        } else {
            Self { mirrored: false, quarter_turns: (4 - self.quarter_turns) % 4 }
        }
    }

    /// This, and [next] after it.
    pub fn then(self, next: Self) -> Self {
        let own = if next.mirrored { 4 - self.quarter_turns } else { self.quarter_turns };
        Self { mirrored: self.mirrored != next.mirrored, quarter_turns: (own + next.quarter_turns) % 4 }
    }

    /// What a [size] becomes.
    pub fn size(self, (width, height): (u32, u32)) -> (u32, u32) {
        if self.quarter_turns % 2 == 1 {
            (height, width)
        } else {
            (width, height)
        }
    }

    /// Puts BGRA [rows] of a picture of [size], the first of which is its row [top], where they belong in the turned RGBA
    /// picture [out].
    pub fn place(self, rows: &[u8], top: u32, size: (u32, u32), out: &mut [u8]) {
        let (width, height) = (size.0 as isize, size.1 as isize);
        // Where a pixel goes: the first pixel's place, and what a step to the right and one down add to it.
        let (first, right, down) = match self.quarter_turns {
            0 => (0, 1, width),
            1 => (height - 1, height, -1),
            2 => (width * height - 1, -1, -width),
            _ => ((width - 1) * height, -height, 1),
        };
        let (first, right) = if self.mirrored { (first + (width - 1) * right, -right) } else { (first, right) };
        let (out, _) = out.as_chunks_mut::<4>();
        for (y, row) in rows.chunks_exact(size.0 as usize * 4).enumerate() {
            let start = first + (top as isize + y as isize) * down;
            let (row, _) = row.as_chunks::<4>();
            if right == 1 {
                let start = start as usize;
                for (to, &[b, g, r, a]) in out[start..start + row.len()].iter_mut().zip(row) {
                    *to = [r, g, b, a];
                }
            } else {
                let mut at = start;
                for &[b, g, r, a] in row {
                    out[at as usize] = [r, g, b, a];
                    at += right;
                }
            }
        }
    }
}

/// The part of a picture to keep, in fractions of it from the top left.
#[derive(Clone, Copy, Debug)]
#[cfg_attr(feature = "tauri", derive(serde::Deserialize))]
pub struct Crop {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

impl Crop {
    /// Cuts it out of [pixels], 4 bytes each.
    pub fn of(self, (size, pixels): (PictureSize, Vec<u8>)) -> (PictureSize, Vec<u8>) {
        let range = |from: f64, to: f64, length: u32| {
            let whole = f64::from(length);
            let at = |fraction: f64| (fraction.clamp(0.0, 1.0) * whole).round() as u32;
            let from = at(from).min(length - 1);
            (from as usize, at(to).max(from + 1) as usize)
        };
        let (left, right) = range(self.left, self.right, size.width);
        let (top, bottom) = range(self.top, self.bottom, size.height);
        let rows = pixels.chunks_exact(size.width as usize * 4).skip(top).take(bottom - top);
        let cut = rows.flat_map(|row| &row[left * 4..right * 4]).copied().collect();
        (PictureSize { width: (right - left) as u32, height: (bottom - top) as u32, ..size }, cut)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 3 × 2 pixels told apart by their red, turned as [exif] says, a row at a time.
    fn turned(turn: Turn) -> Vec<u8> {
        let mut out = vec![0; 24];
        for (top, row) in [[1, 2, 3], [4, 5, 6]].iter().enumerate() {
            let bgra: Vec<u8> = row.iter().flat_map(|&r| [0, 0, r, 255]).collect();
            turn.place(&bgra, top as u32, (3, 2), &mut out);
        }
        assert!(out.chunks(4).all(|p| p[3] == 255));
        out.chunks(4).map(|p| p[0]).collect()
    }

    #[test]
    fn turns_as_exif_says() {
        for (exif, expected) in [
            (1, [1, 2, 3, 4, 5, 6]),
            (2, [3, 2, 1, 6, 5, 4]),
            (3, [6, 5, 4, 3, 2, 1]),
            (4, [4, 5, 6, 1, 2, 3]),
            (5, [1, 4, 2, 5, 3, 6]),
            (6, [4, 1, 5, 2, 6, 3]),
            (7, [6, 3, 5, 2, 4, 1]),
            (8, [3, 6, 2, 5, 1, 4]),
        ] {
            assert_eq!(turned(Turn::from_exif(exif)), expected, "{exif}");
        }
        assert_eq!(Turn::from_exif(0), Turn::from_exif(1));
        assert_eq!(Turn::from_exif(6).size((3, 2)), (2, 3));
        assert_eq!(Turn::from_exif(4).size((3, 2)), (3, 2));
    }

    #[test]
    fn undoes_and_combines() {
        let all: Vec<Turn> = (1..=8).map(Turn::from_exif).collect();
        for &a in &all {
            assert_eq!(a.then(a.inverse()), all[0]);
            for &b in &all {
                assert!(all.contains(&a.then(b)));
            }
        }
        assert_eq!(all[5].then(all[5]), all[2]);
        // Mirrored, then turned right: 7. Turned right, then mirrored: 5.
        assert_eq!(all[1].then(all[5]), all[6]);
        assert_eq!(all[5].then(all[1]), all[4]);
    }

    #[test]
    fn cuts() {
        let size = PictureSize { width: 4, height: 2, full_width: 40, full_height: 20 };
        let pixels: Vec<u8> = (0..8).flat_map(|i| [i; 4]).collect();
        let cut = |left, top, right, bottom| {
            let (size, pixels) = Crop { left, top, right, bottom }.of((size, pixels.clone()));
            (size.width, size.height, pixels.chunks(4).map(|p| p[0]).collect::<Vec<_>>())
        };
        assert_eq!(cut(0.25, 0.5, 0.75, 1.0), (2, 1, vec![5, 6]));
        // Past the picture, and nothing at all.
        assert_eq!(cut(-1.0, -1.0, 2.0, 2.0).2.len(), 8);
        assert_eq!(cut(1.0, 1.0, 1.0, 1.0), (1, 1, vec![7]));
    }
}
