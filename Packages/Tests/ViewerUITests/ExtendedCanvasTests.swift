import Foundation
import RawBoyBrowseKit
import Testing

@testable import ViewerUI

/// A photo whose canvas RawBoy extended keeps that crop whatever is done to it here.
@MainActor
@Suite(.serialized)
struct ExtendedCanvasTests {
    @Test func ratingAndTurningKeepTheExtendedCanvas() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("extended-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        FileManager.default.createFile(atPath: dir.appendingPathComponent("a.jpg").path, contents: Data())
        let sidecar = dir.appendingPathComponent("a.xmp")
        let extended = CropRect(left: -0.1, top: 0, right: 0.8, bottom: 1.2)
        let json = try #require(DevelopEdits.write(nil, DevelopGeometry(crop: extended)))
        try Data(XmpSidecar.writeDevelop(nil, json).utf8).write(to: sidecar)
        func onDisk() throws -> DevelopGeometry {
            let text = try String(contentsOf: sidecar, encoding: .utf8)
            return try #require(XmpSidecar.readDevelop(text).flatMap(DevelopEdits.geometry))
        }

        let suiteName = "app.rawboy.viewer.tests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suiteName))
        let old = ViewerSettings.store
        ViewerSettings.store = UserDefaultsSettings(defaults: defaults, prefix: "extended.test.")
        defer {
            ViewerSettings.store = old
            defaults.removePersistentDomain(forName: suiteName)
        }
        let app = AppModel()
        app.browser.load(dir)
        for _ in 0..<100 where app.culling.crops.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        #expect(app.culling.crop("a.jpg") == extended.insideFrame)

        // Done in the crop tool without a change writes nothing new.
        app.culling.setCrop("a.jpg", extended.insideFrame)
        #expect(app.culling.crops["a.jpg"] == extended)

        app.culling.setStars(["a.jpg"], 3)
        await app.culling.finishWrites()
        #expect(try onDisk().crop == extended)

        app.culling.rotate(["a.jpg"], clockwise: true)
        await app.culling.finishWrites()
        let turned = try onDisk()
        #expect(turned.rotation == 1)
        #expect(abs(turned.crop.left - -0.2) < 1e-6 && abs(turned.crop.top - -0.1) < 1e-6)
        #expect(abs(turned.crop.right - 1) < 1e-6 && abs(turned.crop.bottom - 0.8) < 1e-6)
    }
}
