import AppKit
import RawBoyBrowseKit
import SwiftUI

/// A window that can be key without a title bar.
final class ViewerWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

/// The viewer's window and its edge panels. Screen-filling by default: a borderless window over the whole screen,
/// with the menu bar and Dock hidden while it is the key window. Native macOS full screen isn't used, because there
/// the menu bar comes down when the pointer reaches the top edge and the Dock comes up at the bottom, where the
/// viewer's own edge controls are (PLAN.md §2).
final class ViewerWindowController: NSWindowController, NSWindowDelegate {
    let root: ViewerRootView
    var canvas: ImageCanvasView { root.canvas }
    var onClose: (() -> Void)?
    private let model: ViewerModel
    private let options: ViewerOptions
    private(set) var isScreenFilling: Bool
    /// The root view is in the host's window (`ViewerOptions.viewerInHostWindow`): there is no window of ours.
    let isEmbedded: Bool
    private var keyObservers: [NSObjectProtocol] = []
    private var observers: [NSObjectProtocol] = []
    private var windowedFrame: NSRect?

    private var zones: EdgeZones
    private var pointer: Point2D?
    private var deadline: DispatchWorkItem?
    private var moveMonitor: Any?
    private var cropOverlay: CropOverlayView?
    private var cropToolbar: NSView?
    private var slideshowBar: NSView?
    private var slideshowBarHide: DispatchWorkItem?
    private var wheelMonitor: Any?

    private static let pinnedKey = "viewer.pinnedEdges"

    init(screen: NSScreen, model: ViewerModel, options: ViewerOptions) {
        self.model = model
        self.options = options
        isEmbedded = options.viewerInHostWindow
        isScreenFilling = !options.viewerInHostWindow
        let pinned = Set((ViewerSettings.current.stringArray(forKey: Self.pinnedKey) ?? []).compactMap(PanelEdge.init))
        zones = EdgeZones(pinned: pinned)
        root = ViewerRootView(model: model)
        if options.viewerInHostWindow {
            super.init(window: nil)
        } else {
            let window = ViewerWindow(
                contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false, screen: screen)
            window.backgroundColor = NSColor(hex: DesignTokens.Colour.inkBlack)
            window.isReleasedWhenClosed = false
            window.collectionBehavior = [.fullScreenNone, .managed]
            window.acceptsMouseMovedEvents = true
            window.contentView = root
            window.title = "RawBoy Viewer"
            super.init(window: window)
            window.delegate = self
            window.setFrame(screen.frame, display: false)
            observers = ScreenWatch.observe(window: window, hidesDock: options.hidesDockAndMenuBar) { [weak self] in
                self?.refit()
            }
        }
        root.onPointer = { [weak self] in self?.pointerMoved($0) }
        root.onWindowChange = { [weak self] in self?.rootMovedToWindow($0) }
        // Drags (mouse button down) don't reach mouseMoved; edges must still respond while dragging a photo.
        moveMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDragged]) { [weak self] event in
            if event.window === self?.window { self?.root.report(event) }
            return event
        }
        // A mouse wheel turns vertically, the filmstrip scrolls sideways: over the filmstrip, up/down becomes
        // left/right (a trackpad already scrolls it sideways).
        wheelMonitor = NSEvent.addLocalMonitorForEvents(matching: [.scrollWheel]) { [weak self] event in
            self?.filmstripWheel(event) ?? event
        }
        model.pinned = zones.pinned
        applyZones()
    }

    /// How far one wheel step moves the filmstrip, in its own lines (about a third of a thumbnail each).
    private static let filmstripWheelFactor = 4.0

    private func filmstripWheel(_ event: NSEvent) -> NSEvent {
        guard event.window === window, !event.hasPreciseScrollingDeltas, event.scrollingDeltaY != 0,
            event.scrollingDeltaX == 0, let strip = root.panels[.top], !strip.isHidden,
            strip.frame.contains(root.convert(event.locationInWindow, from: nil)),
            let cg = event.cgEvent?.copy()
        else { return event }
        let f = Self.filmstripWheelFactor
        let fields: [(CGEventField, CGEventField)] = [
            (.scrollWheelEventDeltaAxis1, .scrollWheelEventDeltaAxis2),
            (.scrollWheelEventPointDeltaAxis1, .scrollWheelEventPointDeltaAxis2),
            (.scrollWheelEventFixedPtDeltaAxis1, .scrollWheelEventFixedPtDeltaAxis2),
        ]
        for (vertical, horizontal) in fields {
            let value = cg.getDoubleValueField(vertical)
            cg.setDoubleValueField(horizontal, value: value * f)
            cg.setDoubleValueField(vertical, value: 0)
        }
        return NSEvent(cgEvent: cg) ?? event
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    /// Our own window, or the host's window the root view is in.
    override var window: NSWindow? {
        get { super.window ?? (isEmbedded ? root.window : nil) }
        set { super.window = newValue }
    }

    /// The root view is in a window of the host's: it takes the keyboard, and hears when that window loses it.
    func rootMovedToWindow(_ window: NSWindow?) {
        keyObservers.forEach(NotificationCenter.default.removeObserver)
        keyObservers = []
        guard isEmbedded, let window else { return }
        keyObservers = [
            NotificationCenter.default.addObserver(
                forName: NSWindow.didResignKeyNotification, object: window, queue: .main
            ) { [weak self] _ in MainActor.assumeIsolated { self?.pointerMoved(nil) } }
        ]
        focusCanvas()
    }

    override func close() {
        guard isEmbedded else { return super.close() }
        windowWillClose(Notification(name: NSWindow.willCloseNotification))
    }

    func present() {
        if isEmbedded {
            focusCanvas()
            return
        }
        // Opened from Finder or a shell, the app may not be frontmost yet; the viewer must be the key window.
        NSApp.activate()
        showWindow(nil)
        window?.makeKeyAndOrderFront(nil)
        window?.makeFirstResponder(canvas)
        updatePresentation()
    }

    // MARK: PanelEdge panels

    private func pointerMoved(_ p: Point2D?) {
        // While cropping the edges show nothing.
        guard cropOverlay == nil else { return }
        pointer = p
        updateZones()
        updateSlideshowBar(pointer: p)
    }

    private func updateZones() {
        let size = Size2D(width: root.bounds.width, height: root.bounds.height)
        zones.update(pointer: pointer, size: size, panels: root.panelRects, now: ProcessInfo.processInfo.systemUptime)
        applyZones()
    }

    private func applyZones() {
        root.apply(visible: zones.visible, reserved: zones.reservedEdges)
        if model.pinned != zones.pinned {
            model.pinned = zones.pinned
            ViewerSettings.current.set(zones.pinned.map(\.rawValue).sorted(), forKey: Self.pinnedKey)
        }
        // Wake up when a dwell or close delay ends, even if the pointer rests.
        deadline?.cancel()
        if let at = zones.nextDeadline {
            let work = DispatchWorkItem { [weak self] in self?.updateZones() }
            deadline = work
            let delay = max(at - ProcessInfo.processInfo.systemUptime, 0) + 0.005
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
        }
    }

    func togglePanel(_ edge: PanelEdge) {
        zones.toggle(edge)
        applyZones()
    }

    func togglePin(_ edge: PanelEdge) {
        zones.togglePin(edge)
        applyZones()
        focusCanvas()
    }

    func toggleChrome() {
        zones.toggleChrome()
        applyZones()
    }

    /// Esc: closes showing panels; returns false when there were none (then Esc closes the viewer).
    func closePanels() -> Bool {
        let closed = zones.closeUnpinned()
        applyZones()
        return closed
    }

    /// Keys go to the canvas, also after a click in a panel.
    func focusCanvas() {
        window?.makeFirstResponder(canvas)
    }

    // MARK: Crop tool

    var isCropping: Bool { cropOverlay != nil }
    /// The crop tool's state while it is open.
    var cropState: CropToolState? { cropOverlay?.state }

    /// The photo under the crop tool was shown again (turned): the frame is drawn over its new place.
    func cropImageChanged() {
        guard let overlay = cropOverlay else { return }
        overlay.needsDisplay = true
        window?.invalidateCursorRects(for: overlay)
    }

    /// Shows the crop tool over the whole photo (the canvas shows it uncropped meanwhile).
    func beginCrop(_ state: CropToolState) {
        endCrop()
        _ = closePanels()
        let overlay = CropOverlayView(state: state)
        overlay.imageRect = { [weak self, weak overlay] in
            guard let self, let overlay else { return .zero }
            return overlay.convert(canvas.imageFrame, from: canvas)
        }
        overlay.frame = root.bounds
        overlay.autoresizingMask = [.width, .height]
        root.addSubview(overlay)
        let toolbar = NSHostingView(rootView: CropToolbar(state: state).preferredColorScheme(.dark))
        toolbar.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(toolbar)
        NSLayoutConstraint.activate([
            toolbar.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            toolbar.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -DesignTokens.Spacing.lg),
        ])
        cropOverlay = overlay
        cropToolbar = toolbar
        window?.makeFirstResponder(overlay)
    }

    func endCrop() {
        cropOverlay?.removeFromSuperview()
        cropToolbar?.removeFromSuperview()
        cropOverlay = nil
        cropToolbar = nil
        focusCanvas()
    }

    // MARK: Slideshow

    /// Floating controls at the bottom while a slideshow is running; fades out once the pointer rests away from it.
    func beginSlideshow(
        onChangeSeconds: @escaping (Double) -> Void,
        onToggleRandom: @escaping () -> Void,
        onStop: @escaping () -> Void
    ) {
        endSlideshow()
        canvas.hideCounter = true
        let bar = NSHostingView(
            rootView: SlideshowBar(
                model: model,
                onChangeSeconds: { [weak self] seconds in
                    onChangeSeconds(seconds)
                    self?.focusCanvas()
                },
                onToggleRandom: { [weak self] in
                    onToggleRandom()
                    self?.focusCanvas()
                },
                onStop: onStop
            ).preferredColorScheme(.dark))
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.alphaValue = 0
        root.addSubview(bar)
        NSLayoutConstraint.activate([
            bar.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            bar.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -DesignTokens.Spacing.lg),
        ])
        slideshowBar = bar
        showSlideshowBar(autoHideAfter: 3.0)
    }

    func endSlideshow() {
        slideshowBarHide?.cancel()
        slideshowBarHide = nil
        slideshowBar?.removeFromSuperview()
        slideshowBar = nil
        canvas.hideCounter = false
    }

    private func updateSlideshowBar(pointer: Point2D?) {
        guard let bar = slideshowBar else { return }
        if let pointer, bar.frame.contains(CGPoint(x: pointer.x, y: pointer.y)) {
            showSlideshowBar(autoHideAfter: nil)
        } else if pointer != nil {
            showSlideshowBar(autoHideAfter: 2.5)
        } else {
            scheduleSlideshowBarHide(after: 1.0)
        }
    }

    private func showSlideshowBar(autoHideAfter delay: Double?) {
        slideshowBarHide?.cancel()
        slideshowBarHide = nil
        guard let bar = slideshowBar else { return }
        bar.isHidden = false
        if bar.alphaValue < 1 {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.15
                bar.animator().alphaValue = 1
            }
        }
        if let delay { scheduleSlideshowBarHide(after: delay) }
    }

    private func scheduleSlideshowBarHide(after delay: Double) {
        slideshowBarHide?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.hideSlideshowBar() }
        slideshowBarHide = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private func hideSlideshowBar() {
        guard let bar = slideshowBar else { return }
        if let pointer, bar.frame.contains(CGPoint(x: pointer.x, y: pointer.y)) { return }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.25
            bar.animator().alphaValue = 0
        } completionHandler: { [weak self] in
            MainActor.assumeIsolated {
                if let bar = self?.slideshowBar, bar.alphaValue == 0 {
                    bar.isHidden = true
                }
            }
        }
    }

    // MARK: Window

    /// Screen-filling ↔ an ordinary titled window.
    func toggleScreenFilling() {
        guard !isEmbedded, let window, let screen = window.screen ?? NSScreen.main else { return }
        isScreenFilling.toggle()
        model.isScreenFilling = isScreenFilling
        if isScreenFilling {
            windowedFrame = window.frame
            window.styleMask = [.borderless]
            window.setFrame(screen.frame, display: true)
        } else {
            window.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
            window.titlebarAppearsTransparent = true
            window.titleVisibility = .visible
            window.setFrame(windowedFrame ?? screen.visibleFrame.insetBy(dx: 80, dy: 60), display: true)
        }
        focusCanvas()
        updatePresentation()
    }

    func setTitle(_ title: String) {
        window?.title = title
    }

    /// The menu bar and Dock stay away only while a screen-filling viewer is the key window, so switching to another
    /// app brings them back.
    private func updatePresentation() {
        guard options.hidesDockAndMenuBar, !isEmbedded else { return }
        let hide = isScreenFilling && (window?.isKeyWindow ?? false)
        let asked: NSApplication.PresentationOptions = hide ? [.hideDock, .hideMenuBar] : []
        if NSApp.presentationOptions != asked {
            NSApp.presentationOptions = asked
        }
        Trace.log(
            "presentation options: \(NSApp.currentSystemPresentationOptions.rawValue) (asked \(asked.rawValue))")
    }

    func windowDidBecomeKey(_ notification: Notification) {
        Trace.log("viewer became key")
        updatePresentation()
    }

    func windowDidResignKey(_ notification: Notification) {
        Trace.log("viewer resigned key to \(NSApp.keyWindow.map { String(describing: type(of: $0)) } ?? "none")")
        updatePresentation()
        pointerMoved(nil)
    }

    /// A display was unplugged or changed: the window goes back onto one that exists, and fills it again.
    private func refit() {
        guard !isEmbedded, let window else { return }
        if ScreenWatch.refit(window, filling: isScreenFilling, windowedFrame: &windowedFrame) { updatePresentation() }
    }

    func windowDidChangeScreen(_ notification: Notification) {
        guard isScreenFilling, let window, let screen = window.screen else { return }
        window.setFrame(screen.frame, display: true)
    }

    func windowWillClose(_ notification: Notification) {
        deadline?.cancel()
        slideshowBarHide?.cancel()
        slideshowBarHide = nil
        if let moveMonitor { NSEvent.removeMonitor(moveMonitor) }
        if let wheelMonitor { NSEvent.removeMonitor(wheelMonitor) }
        moveMonitor = nil
        wheelMonitor = nil
        keyObservers.forEach(NotificationCenter.default.removeObserver)
        keyObservers = []
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        if options.hidesDockAndMenuBar && !isEmbedded { NSApp.presentationOptions = [] }
        onClose?()
    }
}
