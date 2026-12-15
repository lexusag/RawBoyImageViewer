/// The order and timing of a slideshow. Pure, so both can be tested without AppKit.
public enum SlideshowOrder: Sendable {
    public static let minSeconds: Double = 1
    public static let maxSeconds: Double = 30
    public static let defaultSeconds: Double = 4

    /// Clamps a stored or chosen interval to [minSeconds]...[maxSeconds]; values below [minSeconds] (such as an unset
    /// 0 from `UserDefaults`) fall back to [defaultSeconds].
    public static func clampedSeconds(_ value: Double) -> Double {
        guard value.isFinite, value >= minSeconds else { return defaultSeconds }
        return min(value.rounded(), maxSeconds)
    }

    /// Indices into a list of [count] photos, starting from [start]. In order: from [start] to the end. Random:
    /// [start] first so the photo on screen stays where the show begins, then every other photo once in a random order.
    public static func sequence(count: Int, start: Int, random: Bool) -> [Int] {
        var generator = SystemRandomNumberGenerator()
        return sequence(count: count, start: start, random: random, using: &generator)
    }

    public static func sequence<G: RandomNumberGenerator>(
        count: Int, start: Int, random: Bool, using generator: inout G
    ) -> [Int] {
        guard count > 0 else { return [] }
        let first = min(max(start, 0), count - 1)
        if !random { return Array(first..<count) }
        var rest = Array(0..<count)
        rest.remove(at: first)
        rest.shuffle(using: &generator)
        return [first] + rest
    }
}
