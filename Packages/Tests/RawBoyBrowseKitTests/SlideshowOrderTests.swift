import RawBoyBrowseKit
import Testing

struct SlideshowOrderTests {
    /// Deterministic generator so random order tests are repeatable.
    private struct SeededRNG: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return state
        }
    }

    @Test func sequentialRunsFromStartToEnd() {
        #expect(SlideshowOrder.sequence(count: 5, start: 2, random: false) == [2, 3, 4])
        #expect(SlideshowOrder.sequence(count: 5, start: 0, random: false) == [0, 1, 2, 3, 4])
        #expect(SlideshowOrder.sequence(count: 5, start: 4, random: false) == [4])
        #expect(SlideshowOrder.sequence(count: 0, start: 0, random: false) == [])
    }

    @Test func randomStartsAtCurrentAndVisitsEveryPhotoOnce() {
        var rng = SeededRNG(state: 42)
        let order = SlideshowOrder.sequence(count: 10, start: 7, random: true, using: &rng)
        #expect(order.count == 10)
        #expect(order.first == 7)
        #expect(Set(order) == Set(0..<10))
        #expect(order != [7, 0, 1, 2, 3, 4, 5, 6, 8, 9])
    }

    @Test func clampsStartAndHandlesSinglePhoto() {
        var rng = SeededRNG(state: 1)
        #expect(SlideshowOrder.sequence(count: 3, start: 99, random: false) == [2])
        #expect(SlideshowOrder.sequence(count: 3, start: -5, random: false) == [0, 1, 2])
        #expect(SlideshowOrder.sequence(count: 1, start: 0, random: true, using: &rng) == [0])
        #expect(SlideshowOrder.sequence(count: 0, start: 0, random: true, using: &rng) == [])
    }

    @Test func clampsTimeoutSeconds() {
        #expect(SlideshowOrder.clampedSeconds(0) == SlideshowOrder.defaultSeconds)
        #expect(SlideshowOrder.clampedSeconds(-3) == SlideshowOrder.defaultSeconds)
        #expect(SlideshowOrder.clampedSeconds(.nan) == SlideshowOrder.defaultSeconds)
        #expect(SlideshowOrder.clampedSeconds(1) == 1)
        #expect(SlideshowOrder.clampedSeconds(5.4) == 5)
        #expect(SlideshowOrder.clampedSeconds(30) == 30)
        #expect(SlideshowOrder.clampedSeconds(99) == SlideshowOrder.maxSeconds)
    }
}
