import Foundation
import RawBoyBrowseKit
import Testing

/// `Fixtures/names.json`, shared with the web package (`web/packages/viewer/test/kit/names.test.ts`): name orders and
/// file sizes come from Foundation here and are written out by hand there, so both have to give the same.
struct NamesFixtureTests {
    struct Fixture: Decodable {
        var compareNames: [String]
        var naturalOrder: [String]
        var fileSizes: [String: String]
    }

    static func load() throws -> Fixture {
        let tests = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let data = try Data(contentsOf: tests.appendingPathComponent("Fixtures/names.json"))
        return try JSONDecoder().decode(Fixture.self, from: data)
    }

    @Test func namesCompareAsInTheFixture() throws {
        let names = try Self.load().compareNames
        #expect(names.reversed().sorted { PhotoOrder.compareNames($0, $1) == .orderedAscending } == names)
    }

    @Test func groupsAreInTheFixturesOrder() throws {
        let names = try Self.load().naturalOrder
        #expect(PhotoGroups.group(names.reversed()).map(\.main) == names)
    }

    @Test func sizesReadAsInTheFixture() throws {
        for (bytes, text) in try Self.load().fileSizes {
            let size = try #require(Int64(bytes))
            #expect(SelectionSummary.text(files: 1, folders: 0, bytes: size) == "1 file selected · \(text)")
        }
    }
}
