# RawBoy Viewer for Android

Android prototype of RawBoy Viewer for phones and tablets, using RawBoy's Darkroom Bench design tokens.

## What's included

- **Local folders via SAF:** pick any folder on internal storage, an SD card or a USB-C card reader. Listed with a single `DocumentsContract` query; raw embedded previews are read via random-access `FileChannel` without loading the whole file. Designed behind a `PhotoSource` interface so Google Drive can plug in later.
- **Fast grid & full-screen viewer:** embedded camera previews (`EmbeddedPreviews`, ported from `RawBoyBrowseKit`), disk thumbnail cache (size set in Settings, 100 MB to 2 GB, 300 MB at first; oldest used go first), device-sized memory LRU, RAW + JPEG grouping, sort by capture date or name in either direction, pinch and double-tap zoom, swipe down to close, EXIF details + RGB histogram (bottom sheet on phones, pinned right pane + top filmstrip + keyboard shortcuts on tablets).
- **Local database for culling (Room):** stars 0–5, Pick / Reject, auto-advance, undo, instant SQL filters (All / Picks / Unflagged / Rejects / minimum stars), optional `_bin` move and restore.
- **Swipe culling:** the swipe icon in the top bar culls the folder's unflagged photos, all of them, or the picks, one at a time: swipe right = Pick, left = Reject, up = Skip, down = Undo; 1–5 stars under the photo. Haptics, a progress line and counts; a swipe or star sets the rating rather than toggling it. The list is fixed when you start, so flagged photos don't drop out under your finger, and a pass resumes where it was left (From start begins again). Press and hold for a close look; double-tap or pinch to zoom (swipes pause while zoomed; zooming loads the full-resolution preview). **Full** in the top bar (F) shows each photo from its full-resolution preview until switched off. Bursts (shot within a second) offer Best of N: tap the better of two until one is left, which is picked and the rest rejected; Compare does it with the next photo. Volume up / down pick / reject (Settings). Pictures are made at screen size into their own cache, 6 ahead, two at a time (`RawBoyCull` in logcat times them). At the end: move rejects to `_bin`, write XMP, review the rejects, give the picks stars. With several folders, the cull menu asks for one folder or all of them (a pass over one folder resumes on its own). Logic in `core/CullSession.kt` (tested).
- **Write ratings to XMP on demand:** seeds the local DB from existing sidecars on first open of a folder, tracks unsynced ratings with a dot and count, and writes `xmp:Rating` + `rawboy:Pick` in place (preserving everything else byte for byte, tested against the Mac app's `Fixtures/Xmp/expected.json`). On conflicts where a sidecar was rated elsewhere, XMP wins by default (phone loses), with an option in the dialog to override.
- **Batch Send to RawBoy & RawBoy Auto:** targets `app.rawboy` (RawBoy Pro, single photo) and `app.rawboy.auto` (RawBoy Auto, batch via `ACTION_SEND_MULTIPLE` + `ClipData` + `FLAG_GRANT_READ_URI_PERMISSION`). With several folders, the menu entry asks which folder to send (or all). Sends raws by default with a toggle to include paired JPEGs, and falls back to the system Share sheet if RawBoy isn't installed.
- **Share to any app:** the Share button (full-screen viewer, and the grid's selection bar) opens the system Share sheet for one photo or many. A raw goes as the JPEG shot beside it, or as a full-size JPEG rendered from its preview when there is none (many apps can't open a raw); Settings › "Share raw files" sends the raw itself. Pictures and videos go as they are. Files are read through their SAF / MediaStore URIs with a read grant; rendered JPEGs live in `cache/share` (FileProvider `<applicationId>.share`) and are replaced on the next share. Choice logic in `core/ShareChoice.kt` (tested).

## Build & test

```bash
cd android
./gradlew :core:test          # runs the shared Mac XMP fixtures + core unit tests
./gradlew :app:assembleDebug  # outputs android/app/build/outputs/apk/debug/app-debug.apk
```

For a signed release APK, place a `keystore.properties` file in `android/` (git-ignored) with `storeFile`, `storePassword`, `keyAlias`, and `keyPassword`, then run `./gradlew :app:assembleRelease -PversionName=0.4.2 -PversionCode=60`. GitHub Releases set `versionName` from the tag and `versionCode` from the commit count automatically (configure the `ANDROID_KEYSTORE_*` repository secrets so releases share one signing key and update in place).
