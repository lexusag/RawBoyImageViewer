import RawBoyBrowseKit
import Testing

@testable import ViewerUI

@MainActor
struct CropTurnTests {
    @Test func turningSwapsTheFrameAndTurnsTheCropWithThePhoto() {
        let state = CropToolState(crop: .full, frameSize: Size2D(width: 6000, height: 4000))
        state.aspect = .threeTwo
        state.crop = CropRect(left: 0.1, top: 0.2, right: 0.55, bottom: 0.65)
        let before = state.crop
        var turns: [Bool] = []
        state.onTurn = { turns.append($0) }

        state.turn(clockwise: true)

        #expect(turns == [true])
        #expect(state.frameSize == Size2D(width: 4000, height: 6000))
        #expect(state.crop == CropMath.rotate(before, quarterTurns: 1))
        #expect(state.portrait)
        // Still 3:2 in pixels, now upright: the same part of the photo, not reshaped.
        let ratio = state.crop.width * state.frameSize.width / (state.crop.height * state.frameSize.height)
        #expect(abs(ratio - 2.0 / 3.0) < 1e-9)

        state.turn(clockwise: false)

        #expect(turns == [true, false])
        #expect(state.frameSize == Size2D(width: 6000, height: 4000))
        #expect(!state.portrait)
        #expect(abs(state.crop.left - before.left) < 1e-12 && abs(state.crop.bottom - before.bottom) < 1e-12)
    }

    @Test func turningAFreeCropKeepsItFree() {
        let state = CropToolState(
            crop: CropRect(left: 0, top: 0, right: 0.5, bottom: 1), frameSize: Size2D(width: 300, height: 200))
        #expect(state.aspect == .free)
        state.turn(clockwise: false)
        #expect(state.aspect == .free)
        // The left half, turned anticlockwise, is the bottom half.
        #expect(state.crop == CropRect(left: 0, top: 0.5, right: 1, bottom: 1))
    }
}
