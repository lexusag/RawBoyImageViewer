import RawBoyBrowseKit
import SwiftUI

/// Floating controls at the bottom of the viewer while a slideshow is running: timeout, random order and Stop.
/// Appears when the pointer moves and fades out once the pointer rests away from it.
struct SlideshowBar: View {
    let model: ViewerModel
    let onChangeSeconds: (Double) -> Void
    let onToggleRandom: () -> Void
    let onStop: () -> Void

    var body: some View {
        HStack(spacing: DesignTokens.Spacing.md) {
            if model.slideshowTotal > 0 {
                Text("\(model.slideshowStep) / \(model.slideshowTotal)")
                    .font(Theme.label.monospacedDigit())
                    .foregroundStyle(Theme.ashMuted)
            }
            HStack(spacing: DesignTokens.Spacing.xs) {
                Button {
                    onChangeSeconds(model.slideshowSeconds - 1)
                } label: {
                    Image(systemName: "minus").frame(width: 18, height: 18)
                }
                .buttonStyle(.rawBoy)
                .disabled(model.slideshowSeconds <= SlideshowOrder.minSeconds)
                .help("Shorter interval")
                .accessibilityLabel("Shorter interval")

                Text("\(Int(model.slideshowSeconds)) s")
                    .font(Theme.body.monospacedDigit())
                    .foregroundStyle(Theme.paperWhite)
                    .frame(minWidth: 36)
                    .multilineTextAlignment(.center)
                    .help("Seconds per photo")

                Button {
                    onChangeSeconds(model.slideshowSeconds + 1)
                } label: {
                    Image(systemName: "plus").frame(width: 18, height: 18)
                }
                .buttonStyle(.rawBoy)
                .disabled(model.slideshowSeconds >= SlideshowOrder.maxSeconds)
                .help("Longer interval")
                .accessibilityLabel("Longer interval")
            }
            Button {
                onToggleRandom()
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "shuffle")
                    Text("Random")
                }
            }
            .buttonStyle(RawBoyButtonStyle(primary: model.slideshowRandom))
            .help(model.slideshowRandom ? "Random order: switch to in order" : "In order: switch to random")

            Button("Stop") { onStop() }
                .buttonStyle(.rawBoy)
                .help("Stop slideshow (S or Esc)")
        }
        .padding(.horizontal, DesignTokens.Spacing.md)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: DesignTokens.Radius.card).fill(Theme.graphiteSurface))
        .overlay(RoundedRectangle(cornerRadius: DesignTokens.Radius.card).strokeBorder(Theme.hairline))
        .shadow(color: .black.opacity(0.5), radius: 12, y: 4)
        .fixedSize()
    }
}
