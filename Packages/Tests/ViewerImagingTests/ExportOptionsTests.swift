import Foundation
import Testing
import ViewerImaging

struct ExportOptionsTests {
    @Test func suffixLosesPathCharacters() {
        #expect(ExportOptions.sanitizedSuffix("_web") == "_web")
        #expect(ExportOptions.sanitizedSuffix("a/b:c\\d\ne") == "abcde")
    }

    @Test func oldSavedOptionsDecodeWithoutTheNewKeys() throws {
        let old = ExportOptions(longEdge: 2048, nameSuffix: "_x", replaceOriginals: true)
        var object = try #require(
            JSONSerialization.jsonObject(with: JSONEncoder().encode(old)) as? [String: Any])
        object["nameSuffix"] = nil
        object["replaceOriginals"] = nil
        let decoded = try JSONDecoder().decode(
            ExportOptions.self, from: JSONSerialization.data(withJSONObject: object))
        #expect(decoded.nameSuffix == "")
        #expect(decoded.replaceOriginals == false)
        #expect(decoded.longEdge == 2048)
    }
}
