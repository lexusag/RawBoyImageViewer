import Foundation
import Testing

@testable import ViewerUI

struct ExportRevealTests {
    private func url(_ path: String) -> URL { URL(fileURLWithPath: path) }

    @Test func oneFolderOpensIt() {
        #expect(ExportJob.revealPlan([url("/a/b")]) == .open(url("/a/b")))
    }

    @Test func aFewFoldersAreSelected() {
        let places = [url("/p/2024/01"), url("/p/2025/03")]
        #expect(ExportJob.revealPlan(places) == .select(places))
    }

    @Test func manyFoldersOpenTheirCommonFolder() {
        let places = (1...12).map { url("/Users/me/Pictures/2024/\($0)/Export") }
        #expect(ExportJob.revealPlan(places) == .open(url("/Users/me/Pictures/2024")))
    }

    @Test func commonFolderOfNestedFolders() {
        #expect(ExportJob.commonFolder([url("/a/b"), url("/a/b/c")]).path == "/a/b")
        #expect(ExportJob.commonFolder([url("/a/b"), url("/x/y")]).path == "/")
        #expect(ExportJob.commonFolder([url("/a/bc"), url("/a/bd")]).path == "/a")
    }

    @Test func folderScanFindsMainPhotosInSubfolders() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("export-scan-\(UUID().uuidString)")
        let sub = root.appendingPathComponent("day")
        try FileManager.default.createDirectory(at: sub, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        for name in ["A.ARW", "A.JPG", "B.JPG"] {
            FileManager.default.createFile(atPath: root.appendingPathComponent(name).path, contents: Data([0]))
        }
        FileManager.default.createFile(atPath: sub.appendingPathComponent("C.DNG").path, contents: Data([0]))
        let found = AppModel.photos(inTrees: [root])
        #expect(found.onlineOnly == 0)
        // Keyed by folder name: directory listings can add a trailing slash to the folder URLs.
        let names = Dictionary(
            found.homes.map { ($0.key.lastPathComponent, $0.value.map(\.lastPathComponent).sorted()) },
            uniquingKeysWith: { a, _ in a })
        #expect(names[root.lastPathComponent] == ["A.ARW", "B.JPG"])
        #expect(names["day"] == ["C.DNG"])
    }
}
