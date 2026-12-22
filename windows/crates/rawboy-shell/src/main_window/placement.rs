//! Where a window may sit: one put back onto a display that is gone, or left behind by one, must not end up out of reach.
//! `WindowPlacement` of RawBoy Desktop on the Mac, in the displays' shared physical pixels, y down.

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// How much of the window, at least, must be on one screen: most of a title bar's width and height, at 100%.
const REACHABLE: (f64, f64) = (160.0, 80.0);

fn reachable(frame: Rect, screens: &[Rect], scale: f64) -> bool {
    let needed = |size: i32, reachable: f64| size.min((reachable * scale) as i32);
    screens.iter().any(|screen| {
        let width = (screen.x + screen.width).min(frame.x + frame.width) - screen.x.max(frame.x);
        let height = (screen.y + screen.height).min(frame.y + frame.height) - screen.y.max(frame.y);
        width >= needed(frame.width, REACHABLE.0) && height >= needed(frame.height, REACHABLE.1)
    })
}

/// None when [frame] is fine where it is, or no screen is known. Otherwise the same size, cut down to fit [preferred] (else
/// the first screen), in its middle.
pub fn corrected(frame: Rect, screens: &[Rect], preferred: Option<Rect>, scale: f64) -> Option<Rect> {
    let target = preferred.or(screens.first().copied())?;
    if reachable(frame, screens, scale) {
        return None;
    }
    let (width, height) = (frame.width.min(target.width), frame.height.min(target.height));
    let (x, y) = (target.x + (target.width - width) / 2, target.y + (target.height - height) / 2);
    Some(Rect { x, y, width, height })
}

/// RawBoy's `WindowPlacementTests.swift`.
#[cfg(test)]
mod tests {
    use super::*;

    const fn rect(x: i32, y: i32, width: i32, height: i32) -> Rect {
        Rect { x, y, width, height }
    }
    const MAIN: Rect = rect(0, 0, 3440, 1410);
    const RIGHT: Rect = rect(3440, 0, 1920, 1055);

    #[test]
    fn a_window_on_a_screen_stays_where_it_is() {
        assert_eq!(corrected(rect(100, 100, 1280, 860), &[MAIN], None, 1.0), None);
        assert_eq!(corrected(rect(3500, 50, 1000, 700), &[MAIN, RIGHT], None, 1.0), None);
        assert_eq!(corrected(rect(3000, 50, 1000, 700), &[MAIN, RIGHT], None, 1.0), None);
        // 240 px of it on the screen, then 140: too little.
        assert_eq!(corrected(rect(3200, 100, 1280, 860), &[MAIN], None, 1.0), None);
        assert_ne!(corrected(rect(3300, 100, 1280, 860), &[MAIN], None, 1.0), None);
        // On a display at 200% that takes twice the pixels.
        assert_ne!(corrected(rect(3200, 100, 1280, 860), &[MAIN], None, 2.0), None);
    }

    #[test]
    fn a_window_on_a_missing_display_moves_to_the_main_screen() {
        assert_eq!(corrected(rect(3600, 100, 1280, 860), &[MAIN], None, 1.0), Some(rect(1080, 275, 1280, 860)));
        assert_ne!(corrected(rect(-5000, 100, 800, 600), &[MAIN], None, 1.0), None);
        assert_ne!(corrected(rect(100, -3000, 800, 600), &[MAIN], None, 1.0), None);
    }

    #[test]
    fn it_is_cut_down_to_a_smaller_screen_and_prefers_the_given_one() {
        let (small, big) = (rect(0, 25, 1440, 875), rect(6000, 0, 2000, 1200));
        assert_eq!(corrected(rect(9000, 0, 1800, 1100), &[big, small], Some(small), 1.0), Some(small));
        assert_eq!(corrected(rect(100, 100, 1280, 860), &[], None, 1.0), None);
    }

    #[test]
    fn a_small_window_only_needs_its_own_size_on_the_screen() {
        assert_eq!(corrected(rect(3300, 100, 100, 60), &[MAIN], None, 1.0), None);
        assert_ne!(corrected(rect(3400, 100, 100, 60), &[MAIN], None, 1.0), None);
    }
}
