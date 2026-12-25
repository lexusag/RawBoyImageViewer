# RawBoy Viewer

A fast photo viewer and culling tool for macOS, Windows and Android, from the RawBoy family. Downloads for all three are on the
[releases page](https://github.com/lexusag/RawBoyImageViewer/releases). On the Mac and on Windows it is also the Browse mode of
[RawBoy Desktop](https://github.com/lexusag/RawBoy).

Most of this page covers the Mac app; [Windows](#windows) and [Android](#android) have their own sections below. The photo fills the
screen; the controls wait at its edges:

- **Right edge:** photo details, EXIF and histogram; *All metadata* lists every tag the file holds (EXIF, GPS, makers'
  notes, DNG, XMP, custom ones too) in groups you can fold and search, and copy
- **Left edge:** actions: rate, pick, reject, rotate, export, open elsewhere
- **Top edge:** the folder's filmstrip
- **Bottom of the photo:** previous (left half) and next (right half)

Ratings go into XMP sidecars that RawBoy Browser, Lightroom, Capture One and darktable read. Originals are never changed.

## Using it

The browser opens on the last folder you looked at. Pick a folder on the left (recent folders (with up to three parent folders shown; right-click › Pin to Recent keeps a folder at the top; the pin beside Recent (and Favourites) keeps that list in view while the rest scrolls), then Pictures, Desktop,
cloud storage and other drives, each opening into its subfolders), drop one on the window, or press ⌘O. Photos show
in the order they were shot, or by name (the sort control in the toolbar: Shoot date or Name), from the cameras' own previews, so a folder of raws appears in seconds; a
RAW + JPEG pair is one photo. Videos (MP4, MOV, M4V, MKV, AVI, WebM, MTS) show in the grid with a still from about a second in and a VIDEO badge; they open in your default player, and the viewer and Compare step over them. RawBoy Video's raw takes (`.rbraw`) show with a RAW VIDEO badge and no still; opening one sends it to RawBoy Desktop's Video mode, and its sound, motion and summary files are copied, moved and renamed with it. Files that are only in the cloud show a cloud and aren't downloaded until opened.

| In the browser | |
|---|---|
| Click, ⌘-click, Shift-click | Select one, add one, select a range |
| Drag on empty space | Select what the rectangle touches (Shift adds, ⌘ toggles); a click on empty space clears |
| Arrows | Move |
| Double-click, Enter, Space | Open the viewer (a video opens in your default player instead) |
| ⌘A, Esc | Select all, clear |
| ⌘C, ⌘V | Copy the selected photos (with their JPEGs and sidecars) and folders as files, so Finder and other apps can paste them; paste files or folders from Finder or from here into the open folder as copies. A name already taken gets a number ("IMG_1 2.CR2", a photo's files together), nothing is overwritten. ⌘Z puts the pasted copies in the Trash. Text fields keep their own copy and paste |
| ⌘F | Search names |
| ⌘R | Reload the folder |
| 1–5, 0 | Stars on the selection (the same number again clears them); no stars |
| P, X, U | Pick, Reject (the same key again unflags), Unflag |
| ⌘Z | Undo the last rating, rotation, rename, paste, or move to `_bin`, a folder or the Trash |
| ⌘⌫, ⌦ | Move to the Trash after asking (a photo with its JPEG and sidecars, a selected folder with its contents); ⌦ is Fn-⌫ on a laptop |
| [ / ], ⌘[ / ⌘] | Rotate left / right: lossless, kept in the sidecar (`tiff:Orientation`, as Lightroom does) |
| F2 | Rename the selection. One photo: type its new name (extension kept), Return confirms; "Use keywords and numbers…" switches to templates. Several photos: one name template, as RawBoy Auto's export names: `{name}` `{date}` `{time}` `{camera}` `{lens}` `{iso}` `{folder}` `{year}` `{month}` `{day}` `{hour}` `{minute}` `{second}` and `#` counters (`#` = 1, `##` = 01, `###` = 001, numbered from a chosen start in the order shown). A live list shows each old and new name; a name already taken, or given to two photos, blocks the rename. The extension stays, and a photo's JPEG and sidecars are renamed with it. Find and replace (plain text or a regex, `$1` for groups, optional match case) works on the original name, before the template, or on the new name; it also works on a single typed name. A bad regex is flagged and blocks the rename. Templates and their find and replace can be saved as presets; ⌘Z puts the names back. Also in the Photo menu, the toolbar's pencil and right-click |
| ⇧⌘E | Export (the selected photos and/or whole folders, subfolders included: each photo goes to its own folder, or to the one folder you choose; a folder's own crops and turns are not applied) as JPEG or HEIC, full size or 5000 / 4000 / 3000 / 2000 / 1080 px long edge or a custom one (64–20000 px, typed in the sheet; the last custom value is remembered), or a 1440 px short edge, with optional Instagram crop (3:4 by default with the Instagram button, or 4:5, 1:1, 1.91:1, 9:16; the Instagram button also sets sRGB JPEG, and photos are never enlarged), location kept or left out; with optional text added to every file name (`_web`: IMG_1.jpg → IMG_1_web.jpg; the selection is resized in one go with the same settings); optionally replacing same-named files (in the photos' own folder too with Replace same-named files in the photos' folder: a JPEG is overwritten by its resized version after a confirmation, the old file goes to the Trash; a RAW is never replaced; the old ones go to the Trash); saved to the same folder, one of its subfolders, a new subfolder or anywhere; named presets keep size, crop, format, quality and subfolder. Folders are searched in the background; photos only in the cloud (not downloaded) are left out and counted. The export runs in the background: the browser bar shows its progress with Stop, then Show in Finder (the folder written to; up to eight folders are selected in Finder, more open the folder that holds them all) |
| ⇧⌘K | Collage of the selected photos (2–12), also in the Photo menu and the right-click menu: tiled to start with, then drag each photo and resize it by its handles (edges snap to the canvas and to the other photos), hold ⌥ and drag to move the picture inside its frame (Centre picture resets it); output size 1080 × 1080, 1080 × 1350 (4:5), 1440 (3:4), 1620 (2:3), 1920 (9:16), and 1440 × 1080 (4:3), 1620 × 1080 (3:2), 1080 × 566 (1.91:1) or any width × height; gap, frame colour (swatches or any colour) and JPEG quality (with estimated file size); saved as an sRGB JPEG in a `_collages` subfolder of the open folder, named Collage, Collage-1… |
| ⌘C (viewer) | Copy the picture on screen to the clipboard as an image, to paste into a document, chat or editor |
| ⌥⌘C | Copy the photo (its file) |
| Photo menu, right-click | Right-clicking an unselected photo or folder selects it first; right-clicking a selected one keeps the whole selection. Send to RawBoy Pro (opens the first selected photo in the editor) and Send to RawBoy Auto (Looks, Film or As is) at the top, for raws, JPEG, HEIC, PNG and TIFF; Copy to / Move to a folder (recent ones remembered; moves undo), Share, Send to RawBoy Auto in the menu bar (⇧⌘A, adds the selection to RawBoy Desktop's Auto batch as Looks, Film or As is: asked each time, the last choice first), Send to RawBoy Video (videos, raw takes and folders, in the right-click menus of videos and folders and in the Photo menu: adds them as clips to the end of RawBoy Desktop's Video timeline, taking the videos and takes in a folder and its subfolders), Send to RawBoy Packer (raws and folders, in the right-click menus of photos and folders and in the Photo menu: adds them to RawBoy Desktop's Packer, which takes the raws in a folder and its subfolders; several selected folders go together), Send to ▸ right under the RawBoy entries (Reblum when installed, others added in Settings › Files; on a folder it sends the photos directly inside it, and lists RawBoy Auto too) |
| Right-click › Reset Sidecars… | Moves the selected photos' XMP sidecars to the Trash after asking, clearing ratings, rotations and crops; ⌘Z puts them back |
| Drag photos or folders onto a folder in the sidebar | Moves the selection there (with JPEGs and sidecars; undoes). Copies instead with Option held, or across drives |
| Drag photos or folders onto a folder tile or row in the browser (or "Up a folder") | Same as the sidebar: moves the selection into that folder, Option copies. A folder can't go into itself. Files dragged in from Finder are copied in |
| ⌘↑, ⌫ | Up a folder |
| S | Slideshow from the selection |
| Status line (bottom) | How many photos are selected and their total size, plus folders when any are: "3 files, 1 folder selected · 48.2 MB" |
| Folder button | Show subfolders as tiles in the grid (off at first) |
| Drag photos or folders out of the grid or list | Into Finder, Mail, a browser's upload area or another app: carries the whole selection |
| Drop files or folders from Finder onto the browser | Copies them into the open folder (never overwriting; ⌘Z puts the copies in the Trash). Opens the folder when none is open |
| Drop a folder from Finder onto Favourites | Adds it to the favourites |
| List button | Show the folder as a list (thumbnail, name, shoot date, kind, size, rating) instead of thumbnails; drag the lines between column titles to resize them |
| Preview button | A pane on the right with the selected photo, large (off at first); drag its edge to resize it, and the sidebar's edge too |
| Settings › Browser | "Show what is inside folder tiles": folder tiles show up to four of their photos (off at first; needs the Folder button on) |
| Right-click empty space, or a folder (grid, list, Places) › New Folder… | Makes a folder in the folder shown (or in the one clicked), asks for a name, selects it; ⌘Z removes it while it is empty |
| Star button, right-click a folder | Add to / remove from Favourites (top of the sidebar). Right-click a folder also offers Rename… (not undoable with ⌘Z) |
| Right-click Places (its heading, or a folder in it) › Refresh Places | Rereads the tree, so folders made outside the app (Finder, a sync) show up; folders open and watched by the app refresh themselves |
| Esc with a menu open | Closes the menu only; Esc keeps its other jobs (clear the selection, back to the browser) once no menu is open |
| Right-click a folder (grid, list, Places) › Export… | Exports the photos in it and its subfolders, as ⇧⌘E does. In the grid and list, a selected folder exports the whole selection (photos and folders); in Places, just that folder, with Same folder and subfolders offered from it |
| Right-click a folder (grid, list, Places) › Copy Folder Name / Copy Folder Path | Puts the folder's name, or its full path, on the clipboard as plain text |
| Double-click the top bar (toolbar, or the strip above Places) | Expands the window to fit the screen; again puts it back (the system's Zoom, as the title bar's; honours System Settings › Desktop & Dock › double-click a title bar to). Drag the bar to move the window |

The bar under the grid rates the selection, filters by Picks / Unflagged / Rejects (each with its count for the folder) and stars, and moves the rejects
(with their sidecars and JPEGs) into the folder's `_bin` subfolder: nothing is deleted, and **Bin** brings them back.
Ratings are saved as you go in XMP sidecars next to the photos (`NAME.xmp`, or the ones a photo already has), in the
format RawBoy Browser, Lightroom, Capture One and darktable read; other apps' settings in them are left as they are.

**Compare** shows two to four photos side by side, zoomed and panned together. With two, click the better one: the
next photo of the folder takes the other place (← → step through them instead), and the rating keys rate the one
you chose. Esc, G or Return go back to the browser on it.

**Crops** are kept in the sidecar the way RawBoy keeps them (`rawboy:Develop`), with RawBoy's own turn: RawBoy opens
the photo cropped the same way when its "Edits in sidecars" is on. Thumbnails and exports are cropped too.
Where RawBoy extended the canvas past the photo, only the photo itself is shown and exported; RawBoy keeps its extension.

The open folder is watched: photos added or removed by other apps, and ratings changed in darktable or RawBoy Web,
show up by themselves (⌘R reloads by hand).

Opening a photo from Finder goes straight to the viewer, which fills the screen.

**⌘/ or ?** (or the ? button in the browser toolbar) shows every key, with the app's version and build on top (also a disabled line at the top of the Help menu; the standard About panel is in the app menu). **Settings** (⌘,): open the last folder at launch, interface size (85-150%, browser window), what the mouse wheel does, slideshow
interval (1–30 s) and random order, real preview, next photo after rating, the external editor, the export folder, the thumbnail cache (its size limit, 250 MB to 10 GB, 1 GB at first; trimmed at launch and as it grows; Clear).

Move the pointer to an edge and rest it there for a moment: the **left** edge shows actions, the **right** edge the
photo's details (its histogram, exposure, camera and lens, file, colour profile, location, credits), the **top** edge the folder's filmstrip (the mouse wheel scrolls it sideways). A panel goes away when the pointer leaves it; its pin keeps
it showing, and the photo then fits beside it. Along the **bottom** of the photo, the left half goes to the previous
photo and the right half to the next (hold to keep going).

| Keys / mouse | |
|---|---|
| → ↓ Space, wheel down, swipe left, bottom right | Next photo |
| ← ↑ ⌫, wheel up, swipe right, bottom left | Previous photo |
| Home / End | First / last photo |
| Z, smart zoom | Fit ↔ 1:1 at the pointer |
| + / −, numpad + / − | Zoom in / out around the centre |
| Double-click | Back to the browser (Compare and the crop tool keep the zoom toggle) |
| Right-click | Send to RawBoy Pro (the editor) or RawBoy Auto (Looks, Film, As is), any file type; Send to ▸ (apps), Rotate, Export…, Show in Finder, Back to Browser, Move to Trash… |
| Press and hold | 1:1 at the pointer while held; drag to look around, release to fit again |
| Pinch, wheel (zoomed in) | Zoom (once zoomed back out to fit, the wheel waits for a pause before changing photos) |
| Drag, two-finger scroll (zoomed in) | Pan |
| F | Screen-filling ↔ window |
| 1–5, 0, P, X, U | Rate, as in the browser; then on to the next photo (Photo › Go to the Next Photo After Rating) |
| ⌘Z, ⌘⌫ · ⌦ | Undo, Move to the Trash (asks first) |
| [ / ] | Rotate left / right |
| C | Crop: drag corners and edges (RawBoy's aspect ratios), rotate left / right with the buttons or [ / ] (the crop turns with the photo; Done keeps the turn, Cancel drops it), Return applies, Esc cancels, "Save copy" applies and saves the cropped photo next to the original as NAME_crop, "Save as…" lets you choose |
| R | Raws developed by macOS instead of the camera's embedded JPEG ("real preview"; not RawBoy's look) |
| S | Slideshow from this photo (crossfading; move the pointer for interval and random order; S or Esc stops) |
| Photo menu › Compare | Compare this photo with the next (no key) |
| I / M / B | Details / actions / filmstrip panel |
| J, click the histogram | Show clipped highlights red and crushed shadows blue, as RawBoy does |
| Tab | Hide every panel, pinned ones too (again: bring the pinned back) |
| E | Open in RawBoy Desktop (else darktable, else the photo's default app) |
| Esc | Close the panels; with none showing, back to the browser |
| G, Return | Back to the browser |

A RAW + JPEG pair is one photo, shown from the raw.

The plan and the decisions behind it are in [PLAN.md](PLAN.md).

## Windows

RawBoy Viewer for Windows 11 does nearly the same with the keys Windows uses (Ctrl for ⌘; F1 shows them all). Download
`RawBoy-Viewer-<version>-x64-setup.exe` from the [releases](https://github.com/lexusag/RawBoyImageViewer/releases) (`arm64` for a PC with an
ARM processor). It isn't signed, so Windows warns: **More info**, then **Run anyway**. It installs for your user only.

What differs from the Mac:

- HEIC and AVIF need Microsoft's extensions from its Store.
- Videos aren't shown yet, and exports are JPEG only.
- Raws show the camera's embedded preview. Developing them (`R`) needs RawBoy Desktop, whose Browse mode is this viewer; a raw with no
  preview inside, such as a Pixel's, opens only there.
- Photos go to the Recycle Bin. A network drive has none: there the app offers the folder's `_bin` instead.

## Android

RawBoy Viewer for Android (package `app.rawboy.viewer`) brings the same culling to phones and tablets. Folders are picked
through the system file picker (internal storage, SD cards, card readers). It has:

- a fast photo grid and full-screen viewer from the cameras' embedded previews, with RAW + JPEG grouping, sort by date or
  name in either direction, a fast-scroll thumb, pinch and double-tap zoom, swipe down to close, and EXIF details with a histogram
- ratings (stars, Pick, Reject), filters, undo and `_bin`, written to the same XMP sidecars as the Mac app
- swipe culling (right = Pick, left = Reject, up = skip, down = undo), with Best of N for bursts and a full-resolution preview
- Send to RawBoy (Pro, one photo) and RawBoy Auto (a batch), and Share to any app (raws go as JPEG unless you choose otherwise)
- collage, slideshow, Compare, rotate and crop, export (including the Instagram preset), copy and move to, rename, and all metadata

The full list, build steps and signing are in [android/README.md](android/README.md); publishing to Google Play is in
[docs/google-play.md](docs/google-play.md).

## Releasing

`tools/release.sh <version>` makes a DMG; signing and notarizing need a Developer ID: see
[docs/releasing.md](docs/releasing.md). A pull request merged with a `release:patch`, `release:minor` or `release:major` label starts the Create release workflow, which
publishes the Mac DMG, the Windows installers and the Android APK; Google Play uploads are a separate, manual workflow ([docs/google-play.md](docs/google-play.md)).

## Building

Needs Xcode 16 or later and [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`).

```sh
xcodegen                                  # creates RawBoyViewer.xcodeproj
open RawBoyViewer.xcodeproj               # or build from the command line:
xcodebuild -scheme RawBoyViewer build
swift test --package-path Packages        # unit tests
```

Requires macOS 15 or later.

The Windows app is a Tauri 2 shell (`windows/`, Rust) around a page in TypeScript and React (`web/packages/viewer`). On Windows 11, with
Node.js 22 or later, Rust and the Visual Studio Build Tools:

```sh
cd web
npm ci
npm run build:app-page -w packages/viewer
cd ../windows
cargo run -p rawboy-viewer
```

The Android app is built from `android/` (see [android/README.md](android/README.md)).

## Repository structure

| Path | What it holds |
| --- | --- |
| `App/`, `Config/`, `project.yml` | The Mac app's shell and its XcodeGen project |
| `Packages/` | The Swift packages behind it: the photo logic (`RawBoyBrowseKit`), decoding, files and the screens. RawBoy Desktop for the Mac uses them too |
| `web/` | `@rawboy/viewer`: the same logic and screens in TypeScript, for the Windows app and RawBoy Desktop for Windows |
| `windows/` | The Windows app and the Rust crates that give a page files, pictures and a window |
| `android/` | The Android app |
| `docs/`, `tools/`, `branding/` | [Releasing](docs/releasing.md), [file types](docs/file-associations.md) and [Google Play](docs/google-play.md); scripts; the logo |

## Licence

MIT: see [LICENSE](LICENSE).
