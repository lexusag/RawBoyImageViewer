package app.rawboy.viewer.core

import kotlin.math.max
import kotlin.math.min
import kotlin.random.Random

/** How a slideshow shows a photo whose shape differs from the screen's. */
enum class SlideFraming(val raw: String, val label: String, val help: String) {
    /** The whole photo, with bars where it doesn't reach the edges. */
    FIT("fit", "Whole photo", "Every photo whole, with bars where it doesn't fill the screen"),

    /** Fills the screen when the photo is the screen's way round; turned the other way, shown whole. */
    FILL_SAME("fill_same", "Fill if same way", "Fills the screen when the photo is upright like the screen, else whole"),

    /** Always fills the screen, cropping what overflows: a landscape photo on an upright screen keeps its middle. */
    FILL("fill", "Fill screen", "Always fills the screen: landscape on an upright screen (and the other way) is cropped");

    companion object {
        fun fromRaw(raw: String?): SlideFraming = entries.firstOrNull { it.raw == raw } ?: FIT
    }
}

/** The order and timing of a slideshow. Pure, so the order is tested without a screen. */
object Slideshow {
    const val MIN_SECONDS = 1
    const val MAX_SECONDS = 30
    const val DEFAULT_SECONDS = 4

    /**
     * The order the photos play in, as indices into a list of [count]: in order from [start] (wrapping round), or
     * shuffled with [start] first so the photo on screen stays where the show begins.
     */
    fun order(count: Int, start: Int, shuffle: Boolean, random: Random = Random.Default): List<Int> {
        if (count <= 0) return emptyList()
        val first = start.coerceIn(0, count - 1)
        if (!shuffle) return List(count) { (first + it) % count }
        val rest = (0 until count).filter { it != first }.shuffled(random)
        return listOf(first) + rest
    }

    /**
     * The scale to draw a [imageW] × [imageH] photo at on a [screenW] × [screenH] screen under [framing]: covering the
     * screen (cropping) or fitting inside it. Same-way-round means both landscape or both portrait (square counts as
     * either).
     */
    fun scale(imageW: Double, imageH: Double, screenW: Double, screenH: Double, framing: SlideFraming): Double {
        if (imageW <= 0 || imageH <= 0 || screenW <= 0 || screenH <= 0) return 1.0
        val fit = min(screenW / imageW, screenH / imageH)
        val cover = max(screenW / imageW, screenH / imageH)
        return when (framing) {
            SlideFraming.FIT -> fit
            SlideFraming.FILL -> cover
            SlideFraming.FILL_SAME -> if (sameWay(imageW, imageH, screenW, screenH)) cover else fit
        }
    }

    fun sameWay(imageW: Double, imageH: Double, screenW: Double, screenH: Double): Boolean {
        val imageLandscape = imageW >= imageH
        val screenLandscape = screenW >= screenH
        return imageW == imageH || screenW == screenH || imageLandscape == screenLandscape
    }
}
