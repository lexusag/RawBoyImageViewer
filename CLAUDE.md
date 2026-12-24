# CLAUDE.md

Guidance for working on RawBoy Viewer. The plan, decisions and milestones are in `PLAN.md`; keep it current when a
decision changes.

## What it is

A mouse-first photo viewer and culling tool for macOS (Windows later, touch supported). It belongs to the RawBoy family
(`lexusag/RawBoy`, usually checked out at `../RawBoy`) and must stay consistent with it:

- **Design:** RawBoy's tokens ("The Darkroom Bench", RawBoy's `DESIGN.md`). One amber accent; the photo area stays neutral
  (`#121212`, nothing tinted, blurred or glowing around the photo); edge panels are opaque graphite, not translucent.
  Values live in `Packages/Sources/RawBoyBrowseKit/DesignTokens.swift` and the web package's `src/kit/DesignTokens.ts`
  (a test compares the two); `tools/check-design-tokens.sh` compares both with a RawBoy checkout. Don't add colours,
  fonts or gradients.
- **Behaviour:** keys, sidecars, previews and the `_bin` folder follow RawBoy Browser (`web/src/ui/browser/`,
  `web/src/engine/browse/` in RawBoy). When porting its logic, port its tests and test files too.
- **Voice:** plain, short, factual British English ("colour"), numbers over adjectives.
- Never name other viewer products in code, comments or UI text.

## Layout

- `project.yml`: XcodeGen spec. Run `xcodegen` after adding or removing files; the `.xcodeproj` is git-ignored.
- `App/`: the app shell. Entry point (`RawBoyViewerApp`, one `Window` scene so opening files never spawns windows; it
  sets `ViewerHost` before the first screen), `AppDelegate` (Finder "Open With", Dock drops, a path on the command line,
  the last folder at launch; all held until the browser window is key; the key monitor), `Updater` (Sparkle),
  `AppVersion` (About line), `DesktopHandOff` (`PhotoHandOff`: editor, `rawboy-desktop://auto`).
- Everything below, `Features/` and `Theme/` of old, is the package target `Packages/Sources/ViewerUI` (paths are
  relative to it; no engine code in it). It is embeddable: the host owns an `AppModel(options:)` (no singleton; the shell
  keeps it in `AppState.model`) and passes it to `BrowserRoot(app:)`, `ViewerCommands(app:)`, `ViewerSettingsRoot(app:)`
  and, when the viewer lives in its window, `ViewerView(app:)`. What it takes from the host:
  - `ViewerHost` (set before the first model is made): `PhotoHandOff`, the `RealPreviewProvider` of `ViewerImaging`,
    `AppUpdating`, the version line.
  - `ViewerSettings.store` (`ViewerSettingsStore`; `UserDefaultsSettings(prefix:)` by default). Every setting goes
    through it, views too: `@ViewerSetting` replaces `@AppStorage` (changes reach the views through `SettingChanges`;
    a change made outside the store, e.g. `defaults write`, is not seen until the view next updates).
  - `ViewerOptions` (per model): `hidesDockAndMenuBar` (`NSApp.presentationOptions` while the screen-filling viewer or
    Compare is key; off for a host with its own chrome), `viewerInHostWindow` (no borderless window: `ViewerView` shows
    the viewer, `ViewerModel.canFillScreen` is false, the root view reports its window), `quit` (debug smoke scripts).
  - Keys: the model installs its own monitor (`viewAppeared`/`viewDisappeared`, counted per shown `BrowserRoot` /
    `ViewerView`) and handles only events in its browser window, viewer, Compare and Help windows. "Is the viewer key"
    is the window's own state (`ViewerSession.isKey`: key window, and in a host window the focus inside the viewer).
    Compare is a view in the host's window too (`CompareView`, `AppModel.compareOpen`) under the same option.
  - Options are read each time something opens (`ViewerOptionsBox`; `AppModel.options` is settable,
    `openSelectedInViewer(inHostWindow:)` overrides one opening, `closeOwnWindows()` closes windows of ours when the host
    leaves). `opensOnHostScreen`: open on the host window's display. `PhotoHandOff.openInEditor` returning true closes a
    window of our own viewer (a viewer in the host's window stays). `ScreenWatch`: display changes refit a screen-filling
    window (`screenIndex`, pure, tested), and resign active / quit restore the menu bar and Dock.
  Public API is only what a host uses: `AppModel` (`open`, `openLastFolderIfWanted`, `writePendingNow`,
  `browserWindowIsKey`, `options`), `ViewerCommands`, `BrowserRoot`, `ViewerView`, `ViewerSettingsRoot`, `HelpWindow`,
  `ViewerHost`, `ViewerSettings`, `ViewerOptions`, `PhotoHandOff`, `AppUpdating`. `AppModel` and `Trace` are in it.
- `Browser/`: `MarqueeSelection` (rubber-band: a drag surface behind the cells, rectangle in content coordinates, auto-scroll by timer), `BrowserModel` (folder → `BrowsePhoto`s via `FolderScanner` + `PhotoGroups`, capture dates read
  in the background then one reorder, sort/filter/size/recent/last folder in UserDefaults `browser.*`, selection as in
  RawBoy Browser), `BrowserView` (toolbar, `Segmented`), `PhotoGrid` (LazyVGrid, keys, `ThumbnailStore` at 480 px),
  `GridEntry` (parent / folder / photo tiles: folders only with `showFolders`, off by default), favourites (UserDefaults
  `browser.favourites`, toolbar star or right-click `FolderMenu`), `Sidebar` (favourites, recent, places incl. ~/Library/CloudStorage and volumes, lazy folder tree). The viewer gets the browser's
  order (`AppModel.openViewer`) and hands back the photo it ended on. `Theme/`: tokens as SwiftUI/AppKit colours,
  RawBoy button styles.
- `Viewer/`: `ViewerSession` (open folder, photo list from `PhotoGroups`, every `ViewerCommand`, load +
  prefetch through `ImageStore`, full resolution on zoom), `ViewerModel` (@Observable state the panels show and their
  `send`), `ViewerWindowController` (screen-filling borderless window ↔ titled window; owns `EdgeZones`, feeds it the
  pointer and wakes it at `nextDeadline`; pins saved in UserDefaults `viewer.pinnedEdges`), `ViewerRootView` (flipped,
  y down like `EdgeZones`: the canvas plus the three panels in NSHostingViews, slide/fade, panel frames),
  `ImageCanvasView` (AppKit + one `CALayer`; zoom/pan via `ZoomMath` inside `imageArea` = bounds minus pinned panels;
  bottom band via `BottomBand`, chevron cursors, hold-repeat, counter pill; press-and-hold peek at 1:1 (after
  `peekDelay`, at once on drag; release → fit); the wheel/trackpad don't change photos for `navigationPause` after
  zooming or panning, so zooming out to fit doesn't run on into the next photos; mouse/trackpad/keys → `ViewerCommand`),
  `ViewerKeys` (physical key codes).
- `Culling/`: `FileActions` (AppModel: export sheet, Copy/Move to with recent destinations, clipboard,
  Share, for `actionTargets` = the viewer's photo or the browser's selection), `CullingStore` (orientations
  alongside ratings: rotate, undo, written with them; ratings by photo id, read from sidecars when a folder opens, written 0.4 s
  after a change through one serial chain, undo stack of ratings and file moves, `_bin` and Trash, synced-folder
  Trash notice, `autoAdvance`), `RatingControl` / `RatingBadge`. `AppModel` routes ⌘Z / ⌘⌫ (menus) to the viewer or
  the browser, and the browser's rating keys come through `AppDelegate`'s key monitor by key code.
- `Viewer/CropTool.swift`: `CropToolState` (shared with the toolbar), `CropOverlayView` (AppKit drawing over
  the uncropped photo; `ViewerWindowController.beginCrop/endCrop`), `CropToolbar`. The canvas shows a crop through
  `contentsRect` (layers count from the bottom-left, crops from the top-left).
- `Compare/`: `CompareSession` (2–4 panes; with two, choosing one brings the next challenger in the
  other; zoom shared through `SharedZoom`; rating keys on the chosen pane), `CompareWindowController` (screen-filling
  like the viewer, `ViewerWindow`, panes side by side or 2 × 2). Canvases there have `navigationEnabled = false`.
- `Help/`: `HelpContent` (every key; keep it in step with the controls and README's tables), `AppVersion` (in `App/`: name, version and build from the bundle: the first line of `HelpView` and the disabled "About …" item at the top of the Help menu; the plist follows `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION`, which `tools/release.sh` sets), `HelpView`,
  `HelpWindow` (a floating panel, so it shows over the screen-filling viewer; ⌘/ and ? via `AppDelegate`).
- `Settings/`: `SettingsKeys` (the few personal choices, read where they apply) and `SettingsView`.
- `App/Assets.xcassets`: the icon (made by `swift tools/icons/make-icons.swift` from `branding/viewer.svg`, RawBoy's
  logo in the viewer's colours) and the amber `AccentColor` for native controls.
- `Panels/`: SwiftUI. `PanelCard` (RawBoy card + pin), `InfoPanel` (right; `HistogramView`, a port of
  RawBoy's, clicking it toggles clipping), `ActionMenu` (left),
  `BrowserStrip` (top: breadcrumb + filmstrip from `ThumbnailStore`). Scrolling goes through `PanelScroll`, because
  `ImageRenderer` (debug snapshots) draws nothing inside a ScrollView.
- `Packages/` (one local Swift package):
  - `RawBoyBrowseKit`: pure Swift, **no AppKit/SwiftUI/CoreGraphics/ImageIO** (own `Point2D`/`Size2D`: Foundation's
    `CGPoint` lacks `.zero` and `Equatable` without CoreGraphics). Design tokens, file types, `PhotoGroups` (port of
    RawBoy Browser's `PhotoGroups.ts`: RAW + JPEG = one photo, the raw is main), `ZoomMath`, `PrefetchPlan`,
    `LRUCache`, `ViewerCommand`, `ByteSource`/`FileSource` (block-cached random reads), `EmbeddedPreviews` and
    `CaptureDate` (ports of RawBoy's `EmbeddedPreview.ts` / `CaptureDate.ts`, with its tests; JPEG XL previews not
    ported: ImageIO decodes those DNGs), `PhotoOrder` (port of RawBoy's), `ExifFormat` (shutter, aperture, bias, codes, camera name), `SharedZoom` (zoom over fit + centre as fractions
    of the photo, so another photo shows the same spot), `Rating` / `FlagFilter` and `XmpSidecar` (ports of
    RawBoy Browser's rating rules and `XmpSidecar.ts`, with its tests; plus `tiff:Orientation`), `Orientation` (EXIF
    1-8 as mirror + quarter turns: compose, inverse), `CropMath` (port of RawBoy's: aspects, drag, handles, turning a
    crop, with its tests), `DevelopEdits` (the geometry of RawBoy's `rawboy:Develop` JSON: rotation, flips, crop;
    every other field kept, defaults left out, numbers tidied to 6 decimals), `Histogram` + `ClipWarning` (ports of RawBoy's
    Histogram and its shader's `clipWarning`: 64 bins, a channel at 255 = highlight, all ≤ 1 = shadow; keep in step), `EdgeZones` (which panels show: dwell, grace, close delay, corners, pins, Tab; time
    passed in, so tested without timers), `BottomBand`, `Rect2D` (y down); later the XMP sidecar, embedded-preview parser, capture dates and the edge-zone state
    machine. It is meant to move into the RawBoy repo and serve RawBoy desktop and the Windows port.
  - `ViewerImaging`: `ImageLoader` (screen-size preview: a raw's embedded JPEG from `EmbeddedPreviews` when
    ≥ 2560 px, else ImageIO's embedded one, else decoded;
    full resolution for 1:1; `displayReady` redraws to 8-bit BGRA), `ImageStore` (actor: LRU 1.5 GB, shared in-flight
    decodes, sequential prefetch), `PhotoMetadata` (ImageIO properties → the details panel's fields), `Orienting` (apply an `Orientation`,
    checked against ImageIO for all 8; `delta` from the file's own to a sidecar's), `RawDeveloper` (CIRAWFilter as shot, at a scale; raws only: the filter opens PNGs too), `Exporter`
    (JPEG/HEIC, size,
    sidecar rotation, metadata kept, GPS optional, never overwrites), `ImageAnalysis` (histogram from a 512 px
    nearest-neighbour copy, as RawBoy; clip overlay up to 4096 px), `ThumbnailStore` (actor: memory → `DiskThumbnailCache` in ~/Library/Caches/RawBoy Viewer/Thumbnails, keyed by
    path + size + mtime + pixels, 1 GB → made: a raw's embedded JPEG when ≥ 400 px, else ImageIO), `Thumbnailer`.
  - `ViewerUI`: see above (needs `ViewerHost`/`ViewerSettings` set by the host; `swift build --arch arm64 --arch x86_64`
    keeps the package universal).
  - `ViewerFiles`: `FolderWatcher` (FSEvents on the open folder only: structural vs modified names, hidden files
    left out), `FileMoves` (bin with one suffix per photo, Trash, move back), `SidecarFiles` (read; atomic
    writes into every sidecar a photo has; rating from the first one that has it), `FolderScanner` (photos with size, date and `isOnlineOnly`; sidecar names; subfolders without
    packages or `_bin`), `CloudStatus` (ubiquitous status or `SF_DATALESS`). Scanning reads directory entries only,
    never file contents: photo folders are often cloud sync folders where reading a placeholder downloads it. Nothing
    reads an online-only file except opening it in the viewer (and prefetching its direct neighbours).
- `web/` (npm workspace, MIT; plan: RawBoy's `docs/windows-port.md`): `packages/viewer` = `@rawboy/viewer`, the TypeScript side
  of the Windows port, also for RawBoy's website. It never imports from RawBoy. `src/host/` is what every screen goes
  through instead of a browser or Tauri API, `src/kit/` the photo logic:
  - `FileHost` (list, stat, read, ranges, atomic write, move, copy, recycle, watch, places, caches), `ShellHost` (pickers,
    windows, menu bar, taskbar, open-with, quit guard), `SettingsStore` (twin of `ViewerSettingsStore`). Abilities are
    in `host.can`; the methods of missing ones reject with `unsupported`. Everything rejects with `HostError` (`code`).
  - Paths are the host's own: take them apart only with `host.paths`. Nothing overwrites without `replace: true`. Listing
    and `stat` never read contents (the cloud rule).
  - `BrowserFileHost` (File System Access; picked folders and files become top folders, `/Holiday/IMG_1.CR3`),
    `MemoryFileHost` (tests; `windows: true` for Windows' paths and case rules; `reads` lists what was read).
  - `src/host-tauri/` (`@rawboy/viewer/host-tauri`): `TauriFileHost` and `TauriShellHost`, the Windows app's; each method is one
    command of the Tauri plugin in `windows/crates/rawboy-host` or `rawboy-shell`. Apart from `./host`, so that the website needs no `@tauri-apps/api`.
    `SharedBuffers` takes what an app's own commands leave in shared memory (`SharedBytes`, below).
  - `src/imaging/` (`@rawboy/viewer/imaging`) is `ViewerImaging`: `ImageStore`, `ThumbnailStore`, `WorkGate`, and `ImageLoader`'s rules for raws. The
    decoding is a `PictureHost`'s: `TauriPictures` (Windows' codecs, `picture.rs`), or `BrowserPictures` (tests, pages without a host).
    - Pictures aren't JavaScript's memory: whoever gets a `LoadedImage` from the store has to `release()` it once.
    - Raws never go to Windows' codecs whole: the TIFF one takes many of them for their tiny first picture. They show their embedded JPEG, or
      what a `RawDeveloper` (the app's) gives: `preview` is a picture inside that only the app can decode (JPEG XL), `develop` the raw as shot. Thumbnails
      made that way go to the disk cache through `PictureHost.keepThumbnail`.
    - A camera's JPEG of 1024 to 2559 px stands in for a raw that would have to be developed (`standsIn`; the Mac decodes those, quickly): at fit it
      stays, zooming in develops. Only where the file says the raw's size (`rawSize`: a RAF's EXIF gives its JPEG's). A larger one stays when zoomed in or cropped too (`loadFull`); R develops,
      and so does exporting (`loadFullResolution`).
    - Developing takes seconds and the whole processor: who asks passes a signal and aborts it when the photo is passed, and only the next photo is
      developed ahead.
    - An orientation passed along is always the photo's whole one (a sidecar's, or a raw's own), not a turn on top.
    - `PhotoMetadata` (the panel's fields) and `FullMetadata` (every tag) read the headers themselves (`PhotoHeaders`: JPEG, TIFF and raws, PNG, WebP,
      HEIC/AVIF), never the whole file. Makers' notes are only named.
    - `ThumbnailStore`'s key starts with a number: raise it when how thumbnails are made changes. There are no EXIF thumbnails (Mac trap below): a
      small decode is fast enough.
  - `src/ui/` (`@rawboy/viewer/ui`) is `ViewerUI` in React, as far as it is ported: `AppModel` (the app makes it from its hosts and
    keeps it), `BrowserRoot`, `SettingsPanel` (`sizesItself={false}` in an app with an interface size of its own). The settings' names are the Mac's (`settings.ts`).
    `ViewerHosts.help` are the app's own keys, first in Help.
    - State is in classes that extend `Observable` (`changed()` after a change); components read them with `useObserved`.
    - The styles are a string (`theme/styles.ts`) put into a constructed style sheet: the package is built by `tsc` alone, and the apps' CSPs
      refuse inline style sheets. Every class starts with `rbv-`; colours only from the tokens' variables.
    - Interface size is CSS `zoom`: divide pointer positions by `scale`.
    - The grid and the list make only the cells in view (`CellGrid`, `CellScroller`).
    - `viewer/` is the full-screen viewer. `ViewerSession` (photos, commands, loading, prefetch), `PhotoZoom` (over the Kit's `ZoomMath`),
      `PointerInput` (mouse, touchpad, touch → `ViewerCommand`) and `EdgePanels` (`EdgeZones` with timers, pins) know no DOM and are tested without one.
      - There is no second window: the viewer lies over the browser and the shell makes the window itself fill the display. With
        `viewerInHostWindow` it stays in its host's area; `openTheOtherWay()` is for one opening.
      - `PhotoPainter` (WebGL2) draws. Fit is a Lanczos-3 copy of the preview at exactly the pixels it takes, sharpened in linear light
        (`SHARPNESS`, the twin of `FitScaler.sharpness`). The full photo goes up as 2048 px tiles, one a frame, and shows once all are there.
      - The canvas is empty again after its frame: tests read it in a `requestAnimationFrame` after the viewer's own.
      - Mouse notches are `wheelDelta` in whole 120s, everything else is a touchpad.
      - Panels are plain React over the canvas; `EdgePanel` keeps their content only while they show.
    - `culling/` is `Culling/`. `CullingStore` knows ratings, turns and crops by photo id, writes them 0.4 s after a change through one
      chain, and undoes them together with moves (`FileMoves`: a photo's files move together or not at all, under one suffix). `SidecarFiles`
      reads and writes the XMP: one that isn't valid UTF-8 is never written over.
      - What a read says is taken only when nothing changed the photo since it started (`newest`), and never over what is still unwritten.
      - Finished writes are told of together (`wrote`, 100 ms): drawing after each of 20,000 took 80 s.
      - `isOwnChange` goes by path, for 2 s after each write and move. A new sidecar may be missing in a listing that began before it (`made`).
      - An online-only file isn't read for its orientation: a guess until the photo is turned.
      - Moves to the Recycle Bin go through `AppModel.recycle`, which asks (`question`, shown by `RecycleDialog`; all keys rest meanwhile)
        and tells what couldn't be moved. Where there is no Recycle Bin (`noRecycleBin`) it offers the folder's `_bin` instead.
    - The clipping warning is a shader over the photo's texels (`CLIPPING`), so a single clipped pixel still tints a photo at fit; the histogram is
      counted from the preview (`imageHistogram`).
    - The crop tool (`viewer/CropTool.ts`) and `compare/` know no DOM either. Compare's panes share one zoom (`SharedZoom`); slideshow is the
      viewer's own.
    - `culling/FileActions` is copy, move, paste, drag, rename, new folder, open with and export, for the viewer's photo or the browser's selection.
      - Whatever hands files on takes `finishedPathsOf`: sidecars still to be written are written first, or another program gets old ones.
      - Copies and moves out of the folder (`PlaceFiles`) never overwrite: a photo's files get one " 2" together. Renames and moves are undone by
        Ctrl+Z, exports aren't.
      - `ExportPlan` decides names and folders (pure), `ExportJob` runs it, one photo at a time, and can be stopped between photos.
    - `imaging/Exporter` makes the JPEG on a canvas: turned and cropped as the sidecar says, sRGB, EXIF through `ExifWriter` (copied tag by tag, with
      orientation 1; without GPS if asked). Collages (`collage.ts`) use the same pictures; unlike the Mac's they show a photo's crop.
    - Windows inside the window are `theme/Dialog`, shown by `culling/Dialogs` for `AppModel.dialog`. While `app.isAsking` all other keys and menu
      commands rest.
    - `FileDrops` takes files dragged over the window: a folder tile, a folder in the sidebar or the open folder. Windows always shows its "copy"
      pointer, so the page's own hint says whether it moves. A drag of ours that comes back is known by its paths.
    - `help/HelpContent.ts` is Help (F1, "?", Ctrl+/): `HelpContent.test.ts` fails when a key of `keys.ts` isn't in it. Handing photos to RawBoy Desktop
      is the host's `PhotoHandOff`; without one its menu lines don't exist and `E` asks Windows for a program. The Packer's (`sendToPacker`) can be missing alone.
    - `MenuHost` with `overPage` gives other pages of an app the same right-click menus (RawBoy's Pack tab).
    - Screen readers: the grid keeps the focus and names the current tile (`aria-activedescendant`, `spokenEntry`); the viewer and Compare tell of the
      photo in a hidden `role=status` (`rbv-spoken`). Shift+F10 arrives at whatever has the focus: `forwardMenu` passes it to the photo.
    - Contrast themes: `forced-colors` puts the theme's colours into the tokens, so colours have to come from tokens to follow it.
    - Not there yet: videos (after the Mac's).
  - `story/` (`npm run story`): the screens in any browser over a disk in memory, with a folder of 5,000 photos; `#controls` shows the controls.
  - `app/`: the page of `windows/app`, with its menus, updates (`Updates`), licences and `RawBoyDesktop`. `RAWBOY_VERSION` is the version in it; without
    one it is a test build, which looks for no updates.
  - `contract.ts` (`@rawboy/viewer/host/contract`): the tests every `FileHost` must pass. A new rule for hosts goes there.
  - `src/kit/`: `RawBoyBrowseKit` in TypeScript, module for module (same names; an enum's functions are on a constant of its
    name, `PhotoGroups.group(names)`), with the Swift tests in `test/kit/`. A change to a Swift module needs the same change
    here. Pure: no DOM, Node, React or host (`tsconfig.kit.json`, part of `npm run check`). Tests read the Swift tests'
    `Fixtures` in place; `names.json` pins what Foundation gives the Mac app (name orders, file sizes). `FileLimits` has no
    twin: Windows has no such limit. `Ifd` (reading TIFF tags) has none in Swift, where ImageIO does it.
  - Releases: `release.yml`'s `web` job attaches the built package, `rawboy-viewer-<version>.tgz`, to each `v…` release, with the
    tag's version. RawBoy pins it (`web/viewer-source.sh` there), so a file that is out is never replaced.
- `windows/` (Cargo workspace, MIT): the Rust side of the Windows port. `crates/rawboy-host` does for Windows what `FileHost`
  asks for, with its names and error codes: `list_folder`, `stat`, `read_file`, `read_range`, `places`, `write_file_atomic`,
  `move_to`, `copy`, `make_folder`, `recycle`, `restore`, `watch`. It is empty on other systems.
  - Listing and `stat` open no file (`FindFirstFileExW`, `GetFileAttributesExW`; only a link's target, for its size); online-only comes from the attributes.
  - Every path goes through `HostPath`, which refuses relative and device paths and passes Windows the `\\?\` form (long paths).
  - Feature `tauri`: `init()` is the plugin `rawboy-host` (`src/tauri_plugin.rs`). The app gives its own window `rawboy-host:default`
    and shows no pages from elsewhere: the commands and `rbfile` reach every file the user can. A new command goes in the
    handler, `build.rs` and `permissions/default.toml`. Bytes travel raw both ways (the path of a write is in a header); if the
    CSP lacks `http://ipc.localhost`, Tauri falls back to JSON and writes are refused.
  - `http://rbfile.localhost/<encodeURIComponent path>` is for `<img>` and `fetch`, with ranges. Its answers need
    `Cross-Origin-Resource-Policy: cross-origin`: the pages (`tauri.localhost`) are another origin and demand it (COEP).
  - `SharedBytes` (feature `tauri`) is memory of WebView2's that the app fills and the page reads without a copy, for decoded photos.
    The app lets go of it as it posts it, so only the page has to release it (`SharedBuffers.release`). WebView2's objects stay on
    the UI thread; making and posting wait for it, filling doesn't.
  - `picture.rs` decodes with WIC: RGBA, sRGB, premultiplied, upright, into `SharedBytes`. A JPEG comes out of the codec at about the size that is
    needed (`decode_smaller`). HEIC and AVIF need the Store's extensions (`unsupported` without); their codec turns them itself, unlike all others.
    `thumbnails.rs` keeps JPEGs in `cache\thumbnails`, 1 GB, the oldest out.
  - `crates/rawboy-shell` is `ShellHost`, for both apps: `rawboy_shell::add(builder)` before any other plugin, a window called
    `main`, `rawboy-shell:default`. Rust tells the page things over one channel (`Event`), kept until the page connects.
    - `crash.rs` keeps reports in `%LOCALAPPDATA%\<identifier>\crash`: the page's crashes and errors, panics, the last steps (`note`, `TauriCrashReports`), and
      from Windows' event log what no handler sees (a crash in a DLL). `CrashReport` (ui) tells once and shows the report; nothing is sent.
      Paths lose the user's name (`clean`).
    - `processes.rs`: a page whose process died is loaded again (twice in two minutes at most), a dead WebView2 starts the app again, and a stopped
      graphics process is told as `graphicsStopped`. `CrashBoundary` is for a page that can't be drawn.
    - While `set_progress` has a fraction, the computer stays awake and signing out shows a reason (`work.rs`).
    - `memory.rs` tells `lowMemory` before it is too late; `ImageStore.saveMemory` halves the picture cache.
    - Closing: the page is asked, runs its guards and answers `quit`. A page that doesn't answer `closing` within 5 s hangs, and the
      next try closes the window.
    - The menu's keys are only shown: the page has the keyboard, so accelerators there would never fire. The page handles them.
    - Task dialogs need the common controls' version 6: apps get it from `tauri-build`, the crate's tests from `build.rs`.
    - `apps.rs` opens files with other programs, but never a type that Windows calls dangerous (`AssocIsDangerous`), and only with a program
      that `apps_for` named. Keep both checks: a page could ask for anything.
    - `drag.rs` starts a drag from a message to the window, not from a command: it blocks the thread that owns the window, with its own message loop.
    - Displays: `WM_DISPLAYCHANGE` through a window subclass, then `placement::corrected` (RawBoy's `WindowPlacement`).
  - `app/` is RawBoy Viewer for Windows, not released yet: both plugins and a window for the page of `web/packages/viewer/app`
    (`npm run build:app-page -w packages/viewer` first). `windows-installer.yml` makes the installers: for every release, or by hand for a branch.
      Pull requests build none.
    - `hand_off.rs` starts RawBoy Desktop and nothing else: the program its installer registered for `rawboy-desktop:` links. A command of the app's goes
      in the handler, `build.rs` and `capabilities/default.json`.
    - `installer/hooks.nsh` offers the app for photos (never as the default); `installer.test.ts` compares its types with the Kit's.
    - `tools/`: `smoke.mjs` culls a folder in a debug build over the DevTools protocol, `check-installer.ps1` installs and removes it (both in CI),
      `notices.mjs` writes the licences, `update-manifest.mjs` what installed apps are told. Releasing: docs/releasing.md.
  - `contract/`: a small app whose page (`web/packages/viewer/test/tauri`) checks both plugins in WebView2, `contract.ts` first, with
    `tinyVitest.ts` in Vitest's place: a matcher `contract.ts` starts to use has to be added there.
  - `list_folder` returns everything; what is a photo is the Kit's decision, so there is no list of file types in Rust. Names for
    copies and `_bin` ("one suffix per photo") are the Kit's too.
  - Writes and copies go under a temporary name (`.rawboy-….tmp`) in the same folder, then take the real one in one step. A
    file open elsewhere is tried again for half a second, then `busy` (Windows itself says "access denied" for a rename).
  - `recycle` relies on `PreDeleteItem`'s flags: without `TSF_DELETE_RECYCLE_IF_POSSIBLE` the shell is about to delete for good,
    so the call refuses (`noRecycleBin`). Never drop that check. `restore` moves the `$R…` file back and removes its `$I…`.
  - `watch` (`ReadDirectoryChangesW`, one folder, 200 ms bursts) compares before with after: a file replaced by a careful save is
    `modified`, not `structural`. An overflow tells every name in the folder; two empty sets mean "list it again", or it is gone.

## Testing

- `cd web && npm ci && npm run check && npm run build && npm test`: the web package. `*.browser.test.ts` run in the
  installed Chrome (`CHROME_PATH` names another one).

- `windows/`: `cargo fmt --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings` and `cargo test --workspace
  --all-features` on Windows (CI's `windows` job), then `npm run build:contract-page -w packages/viewer` in `web/` and `cargo run -p
  rawboy-host-contract` in `windows/` (ends with 1 if a test failed). `-p rawboy-host` alone builds without Tauri.
  Elsewhere: clippy with `--target x86_64-pc-windows-msvc` (no linker needed), and the tests with `x86_64-pc-windows-gnu` (MinGW)
  and `CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUNNER=wine`, with `TMPDIR` unset (Wine 9 aborts with it) and `LANG=C.UTF-8`. Wine keeps
  no "offline" attribute and hides links, so `marks_online_only_files` and `follows_links_only_when_asked` fail there; so do
  `turns_as_the_file_says` (its JPEG codec reads no EXIF), `asks_windows` (no event log), `recycles_and_restores`, `renames_to_another_case` and `replaces_a_file_that_allows_it_while_open` (Wine has no real Recycle Bin
  and older renaming), and in `watching.rs` the tests of an overflow, a deleted folder and a replaced file.

- **Two manifests.** `Packages/Package.swift` is the Viewer app's package (the Xcode project and `swift test --package-path
  Packages` use it); `Package.swift` at the repository root declares the same libraries from `Packages/` (`path:`) because
  SwiftPM needs one at the root of a git dependency: RawBoy Desktop depends on this repository by tag (`from: 0.2.1`;
  a tag has to include the root manifest, so v0.2.0 can't be pinned). Change both together: `tools/check-root-package.sh`
  (CI) compares targets, products, dependencies and platforms. A checkout fetched from git gets no `-O` (SwiftPM forbids
  `unsafeFlags` there: the root manifest tests `Context.packageDirectory` for `/checkouts/`); so a consumer's Debug
  build runs the libraries unoptimised (Release is fine; a path dependency keeps `-O`). `swift build` at the root builds what a dependant sees.
- `swift test --package-path Packages`: unit tests (Swift Testing). `ViewerUITests` run `AppModel`s with a prefixed
  store, a fake hand-off and the viewer inside an `NSWindow`; they change `ViewerSettings.store` / `ViewerHost`, so they run serially.
- `xcodebuild -project RawBoyViewer.xcodeproj -scheme RawBoyViewer build`: the app.
- `swift format lint --strict -r App Packages/Sources Packages/Tests Packages/Package.swift Package.swift`: CI runs it;
  `swift format format -i -r …` fixes most of it. **Run `swift format format -i` on every Swift file you change before
  committing** (formatting was most of CI's failures). `git config core.hooksPath tools/hooks` turns on
  `tools/hooks/pre-commit`, which does it for staged files.
- CI (`.github/workflows/ci.yml`, required check "CI passed"): `changes` decides which jobs run (lint, build, android, web,
  windows, workflows: actionlint); add new jobs to `ci-passed`'s `needs`. macOS jobs run on `macos-26` with
  `tools/ci/select-xcode.sh` (a copy of RawBoy's; the `XCODE_VERSION` repo variable pins it, same value in both repos),
  so the Viewer is checked with the Xcode RawBoy Desktop builds it with. Actions are pinned to commit SHAs (Dependabot
  updates them); release secrets go to the steps that use them, never a job's `env`.
  On main only the quick jobs run; the Windows one only when its cache has to be made anew, the Mac ones never.
  Caches: 10 GB for the whole repository, so the Windows job's crates (gigabytes) are saved on main only and the installers' not at all.
  A release builds the DMG and the Windows installers only when something they are made from changed, else it attaches the last ones under their old names
  (`changes` in `release.yml`). That job lists what is left out: when a build starts to read a folder from that list, take it off.
  `rerun-lost-jobs.yml` starts jobs of `CI` and `Release` again that GitHub had no runner for (cancelled without a step): twice at once, then after 30, 60 and 120 minutes.
  GitHub tells it only of `CI`: `Release` is started with GitHub's token, so its last job (`lost`) dispatches it.
- Real raw test files go in `.raw/` (git-ignored), as in RawBoy.

- `tools/smoke.sh <folder> [steps]`: opens a folder in the debug build through LaunchServices, steps through photos
  (`RAWBOY_AUTOPLAY`), zooms to 1:1, quits, and prints the trace (`RAWBOY_TRACE=1`): load times and presentation options
  (10 = menu bar + Dock hidden), and opens each panel. Given a folder it opens the browser, then the viewer on its
  first photo. `SNAPSHOT=<folder>` also draws each panel into
  `<folder>/panel-*.png` (`ImageRenderer`; thumbnails stay empty, they load later) so panels can be looked at without
  screen recording; with clipping on, the overlay too (`clip-overlay.png`); the browser too (`browser.png`, 1280 × 820), and the first four grid cells with their real
  thumbnails (`cells.png`: the grid's own thumbnails load too late for a snapshot). Test folders: `~/_claude/photos` (Pixel DNG + JPEG), `../RawBoy/.raw` (Sony JXL DNGs).

## Traps found

- **Presentation options need the key window, and the key window needs an active app.** Launched straight from a shell
  the app isn't activated (cooperative activation, macOS 14+) and the menu bar/Dock stay; through LaunchServices
  (`open`, Finder) it works. Hence `NSApp.activate()` in `present()` and `open` in `tools/smoke.sh`.
- **Fit is shown from a picture made for exactly that size.** The preview is screen-size, but fit takes fewer device
  pixels, and a CALayer's `.trilinear` filter (once used) blends in a half-size mip level at a non-integer downscale:
  soft. `ImageCanvasView` now makes a Lanczos-3 + light-sharpen copy at the exact pixel size (`FitScaler`, Core Image,
  off the main thread; the preview shows meanwhile), snaps the layer to whole pixels and draws it with `.nearest`.
  Zoomed views still use the layer's `.linear`. `FitScaler.sharpness` is the one knob.
- **Raw previews come back from ImageIO as 16-bit Display P3**; handing those to a `CALayer` cost ~100 ms on the main
  thread per photo. `ImageLoader.displayReady` converts every image to 8-bit BGRA (premultiplied first, 32 little) in its
  own colour space off the main thread. Setting `contents` still costs 0-50 ms in the commit; IOSurface-backed contents
  might remove that but must be checked for colour by eye first.
- Previews are sized to the screen's long edge in pixels, set on the store in the same task as the first load: a
  separate task could clear the cache after prefetching had begun.

- **The browser window steals the key window from a viewer opened at launch** (SwiftUI shows it after
  `applicationDidFinishLaunching`), and with it go the hidden menu bar and Dock. `AppDelegate` waits for it first.
- Checking UI states in snapshots that need preferences: `defaults export app.rawboy.viewer <file>` first, then
  `defaults import` it back **and** `defaults delete` every key you added (import doesn't remove them). The owner's
  own last folder and recent folders live there.
- **Cameras' EXIF thumbnails are 160 × 120, letterboxed for portrait photos.** ImageIO's
  `CreateThumbnailFromImageIfAbsent` returns them as they are, so `Thumbnailer.fits` (size and aspect) decides
  whether an embedded thumbnail may be used. The disk cache key has a version (`v2|`) to drop thumbnails made the
  wrong way: bump it when how thumbnails are made changes.
- Cells stack picture and badges with `.bottomTrailing` alignment: the picture needs its own
  `.frame(maxWidth: .infinity, maxHeight: .infinity)` or portrait thumbnails sit against the right edge.
- A horizontal SwiftUI `ScrollView` ignores a mouse wheel's vertical turn: `ViewerWindowController.filmstripWheel`
  rewrites wheel events over the filmstrip into horizontal ones (axis 1 → axis 2) in a local event monitor.
- `ImageRenderer` draws native text fields as a yellow placeholder: not a bug in the view.
- `RAWBOY_SAMPLES=<folder> swift test --package-path Packages --filter SampleFiles` runs the parsers over real raws.
  The TypeScript ones: `RAWBOY_SAMPLES=<folder> npx vitest run test/kit/samples.test.ts` in `web/packages/viewer`.
  Phone DNGs have no embedded JPEG, Adobe's JPEG XL DNGs only a 256 px one: both fall back to ImageIO.
- **Every ImageIO open of a raw (properties, size, orientation, metadata) goes inside `autoreleasepool`.** The viewer reads
  a photo's metadata and orientation on detached tasks, whose threads never drain a pool, so each raw left temporaries
  behind and a long culling run (1500 photos) grew until it slowed down. `PhotoMetadata.read`, `FullMetadata.read`,
  `ImageLoader.fileOrientation/fullSize` and `ImageAnalysis.histogram` are pooled now; keep new readers pooled.
  `LRUCache` is O(1) per use (stamped queue), since thumbnail caches hold hundreds of entries.
- **Never wait for main-actor work in `applicationShouldTerminate` with `.terminateLater`**: AppKit then spins its
  own loop where main-actor tasks don't run, and quitting hung. Pending sidecars are written synchronously there.
- `CULL=1 tools/smoke.sh <folder of copies> 0` rates three photos, prints the sidecars, moves the reject to `_bin` and
  undoes it. It changes files: only ever on copies. Smoke runs also change the app's last folder: back up and restore
  the preferences around them (see above). `M7=1` toggles real preview, runs one slide and drives Compare (choose,
  step, synced zoom, rate, close), printing each state.
- SwiftUI's `Edge` clashes with ours in the app target: ours is `PanelEdge`.
- A horizontal `ScrollView` takes all the height it's offered: give it a height (the browser strip's breadcrumb hid the
  filmstrip this way).

- **Crops go into RawBoy's `rawboy:Develop`, with RawBoy's rotation**: RawBoy measures a crop in its turned frame
  and doesn't read `tiff:Orientation`, so a cropped photo (or one with RawBoy edits) gets `rotation` / `flipHorizontal`
  written too, and RawBoy's turn wins when reading. Straightened photos are left to RawBoy. `CROP=1 tools/smoke.sh`
  checks the sidecar, renders the canvas against a Core Graphics crop and the tool, turns, exports, undoes.
- **A crop can reach past the photo** (RawBoy's Extend canvas: edges below 0 or above 1), and the geometry is written with
  every rating. Keep the crop as it was read (`CullingStore.crops`), draw and export `insideFrame` (`crop(_:)`), and take
  the crop tool's answer through `CropMath.afterTool`. The same in Swift, Kotlin and TypeScript.
- **A sidecar read can predate a write.** `readSidecars` skips photos changed or written since it started
  (`localChanges` counts both), else a reread put back what the file said before an undo's write.
- **Folder watching sees the app's own work too.** `CullingStore` notes the names it writes or moves
  (`isOwnChange`, 2 s) and never lets a reread overwrite a photo with a write pending (`isBusy`). Foundation's atomic
  writes use a visible temporary file (`NAME.xmp.sb-…`), so `AppModel.folderChanged` only reacts to photos, sidecars
  and folders. `WATCH=1 tools/smoke.sh <copies> 0` checks all of it.
- Rotations never touch the files: `tiff:Orientation` in the sidecar is the photo's whole orientation (as
  Lightroom keeps it), and the image, thumbnail and disk caches are keyed by it.
- The packages build with `-O` even in Debug (`Package.swift`): unoptimised pixel loops made the clipping overlay
  take seconds.

- Updates: Sparkle (SPM). `App/Updater.swift` (Check for Updates…, the Settings switch; Debug builds don't check by
  themselves), feed `appcast.xml` on `main` (GitHub's "latest release" link skips pre-releases, so not a release
  asset), DMGs as release assets. `PUBLISH=1 [PRERELEASE=1] tools/release.sh <version>` does it all.
- `tools/release.sh <version>`: Release archive, Developer ID signing and notarization when `DEVELOPER_ID` /
  `NOTARY_PROFILE` are set (ad hoc otherwise), DMG. See docs/releasing.md.

## Conventions

- Swift 6, strict concurrency, macOS 15+.
- No sandbox (direct download). Signing comes from `Config/RawBoyViewer.xcconfig`: ad hoc, unless the git-ignored
  `Config/Signing.local.xcconfig` names a certificate (the owner's free Personal Team on their Mac). Notarizing needs
  the paid programme: docs/releasing.md.
- MIT licence.
- User-visible changes update `README.md`, and the Help sheet once it exists.
