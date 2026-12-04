package app.rawboy.viewer.core

/**
 * An EXIF orientation as what it does to the stored pixels: mirror left-right first (when [mirrored]), then turn
 * [quarterTurns] × 90° clockwise. Composing and inverting them is how a rotation is added on top of a photo's own
 * orientation. A port of RawBoyBrowseKit's `Orientation.swift`: keep the two in step.
 */
class Orientation(val mirrored: Boolean = false, quarterTurns: Int = 0) {
    /** 0..3, clockwise. */
    val quarterTurns: Int = ((quarterTurns % 4) + 4) % 4

    val exif: Int
        get() = when {
            !mirrored && quarterTurns == 0 -> 1
            mirrored && quarterTurns == 0 -> 2
            !mirrored && quarterTurns == 2 -> 3
            mirrored && quarterTurns == 2 -> 4
            mirrored && quarterTurns == 3 -> 5
            !mirrored && quarterTurns == 1 -> 6
            mirrored && quarterTurns == 1 -> 7
            else -> 8
        }

    /** The photo's width and height swap. */
    val isQuarterTurned: Boolean get() = quarterTurns % 2 == 1

    /** This, then [next]. */
    fun then(next: Orientation): Orientation = Orientation(
        mirrored = mirrored != next.mirrored,
        quarterTurns = if (next.mirrored) next.quarterTurns - quarterTurns else next.quarterTurns + quarterTurns,
    )

    val inverse: Orientation get() = if (mirrored) this else Orientation(quarterTurns = -quarterTurns)

    override fun equals(other: Any?): Boolean =
        other is Orientation && other.mirrored == mirrored && other.quarterTurns == quarterTurns

    override fun hashCode(): Int = quarterTurns * 2 + if (mirrored) 1 else 0
    override fun toString(): String = "Orientation(exif=$exif)"

    companion object {
        val UP = Orientation()
        val CLOCKWISE = Orientation(quarterTurns = 1)
        val ANTICLOCKWISE = Orientation(quarterTurns = 3)

        /** EXIF/TIFF Orientation 1..8 (anything else: up). */
        fun fromExif(exif: Int): Orientation = when (exif) {
            2 -> Orientation(mirrored = true)
            3 -> Orientation(quarterTurns = 2)
            4 -> Orientation(mirrored = true, quarterTurns = 2)
            5 -> Orientation(mirrored = true, quarterTurns = 3)
            6 -> Orientation(quarterTurns = 1)
            7 -> Orientation(mirrored = true, quarterTurns = 1)
            8 -> Orientation(quarterTurns = 3)
            else -> UP
        }

        /** What turns a photo stored at [from] into [to]: `from.then(delta) == to`. */
        fun delta(from: Int, to: Int): Orientation = fromExif(from).inverse.then(fromExif(to))
    }
}
