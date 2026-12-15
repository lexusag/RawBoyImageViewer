import AppKit
import Foundation
import RawBoyBrowseKit
import Testing

@testable import ViewerUI

@MainActor
@Suite(.serialized)
struct SlideshowSettingsTests {
    private func makeModel() throws -> (AppModel, () -> Void) {
        _ = NSApplication.shared
        let suiteName = "app.rawboy.viewer.tests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suiteName))
        let old = ViewerSettings.store
        ViewerSettings.store = UserDefaultsSettings(defaults: defaults, prefix: "slideshow.test.")
        var options = ViewerOptions()
        options.viewerInHostWindow = true
        options.hidesDockAndMenuBar = false
        let app = AppModel(options: options)
        return (
            app,
            {
                ViewerSettings.store = old
                defaults.removePersistentDomain(forName: suiteName)
            }
        )
    }

    private func makeFolder(photos: [String]) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("slideshow-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        for name in photos {
            FileManager.default.createFile(atPath: dir.appendingPathComponent(name).path, contents: Data())
        }
        return dir
    }

    @Test func slideshowSettingsPersistAndClamp() throws {
        let (app, cleanup) = try makeModel()
        defer { cleanup() }

        #expect(app.viewer.model.slideshowSeconds == SlideshowOrder.defaultSeconds)
        #expect(!app.viewer.model.slideshowRandom)

        app.viewer.model.slideshowSeconds = 9
        app.viewer.model.slideshowRandom = true
        #expect(SettingsKeys.slideshow == 9)
        #expect(SettingsKeys.slideshowIsRandom)

        app.viewer.model.slideshowSeconds = 99
        #expect(app.viewer.model.slideshowSeconds == SlideshowOrder.maxSeconds)
        #expect(SettingsKeys.slideshow == SlideshowOrder.maxSeconds)

        app.viewer.model.slideshowSeconds = 0
        #expect(app.viewer.model.slideshowSeconds == SlideshowOrder.defaultSeconds)
    }

    @Test func randomSlideshowTracksStepAndRebuildsOnToggle() throws {
        let (app, cleanup) = try makeModel()
        defer { cleanup() }
        let dir = try makeFolder(photos: ["a.jpg", "b.jpg", "c.jpg", "d.jpg"])
        defer { try? FileManager.default.removeItem(at: dir) }

        app.browser.sort = .name
        app.browser.load(dir)
        app.openViewer(at: "c.jpg")
        defer { app.viewer.close() }

        app.viewer.model.slideshowRandom = true
        app.viewer.startSlideshow()
        defer { app.viewer.stopSlideshow() }

        #expect(app.viewer.model.isSlideshow)
        #expect(app.viewer.model.slideshowStep == 1)
        #expect(app.viewer.model.slideshowTotal == 4)

        app.viewer.handle(.next)
        #expect(app.viewer.model.slideshowStep == 2)
        app.viewer.handle(.previous)
        #expect(app.viewer.model.slideshowStep == 1)
        #expect(app.viewer.model.current?.main == "c.jpg")

        // Switching back to in-order rebuilds the sequence from the current photo (c.jpg -> d.jpg).
        app.viewer.model.slideshowRandom = false
        #expect(app.viewer.model.slideshowStep == 1)
        #expect(app.viewer.model.slideshowTotal == 2)
    }
}
