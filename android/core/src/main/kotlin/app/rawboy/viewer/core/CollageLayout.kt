package app.rawboy.viewer.core

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min

/** A rectangle, y down. A port of RawBoyBrowseKit's `Rect2D`. */
data class Rect2D(val x: Double, val y: Double, val width: Double, val height: Double) {
    val maxX: Double get() = x + width
    val maxY: Double get() = y + height

    fun contains(p: Point2D): Boolean = p.x >= x && p.x <= maxX && p.y >= y && p.y <= maxY

    /** Grown by [d] on every side (shrunk when negative). */
    fun expanded(d: Double): Rect2D = Rect2D(x - d, y - d, width + 2 * d, height + 2 * d)
}

/** The output size of a collage, in pixels (clamped to [MIN_SIDE]..[MAX_SIDE]). */
class CollageCanvas(width: Int, height: Int) {
    val width: Int = width.coerceIn(MIN_SIDE, MAX_SIDE)
    val height: Int = height.coerceIn(MIN_SIDE, MAX_SIDE)

    val size: Size2D get() = Size2D(width.toDouble(), height.toDouble())
    val aspect: Double get() = width.toDouble() / height

    /** The preset's name for this size, or null for a custom one. */
    val presetName: String? get() = PRESETS.firstOrNull { it.second == this }?.first

    override fun equals(other: Any?): Boolean = other is CollageCanvas && other.width == width && other.height == height
    override fun hashCode(): Int = width * 31 + height
    override fun toString(): String = "CollageCanvas($width × $height)"

    companion object {
        const val MIN_SIDE = 200
        const val MAX_SIDE = 8000

        /** What the size menu offers besides Custom. */
        val PRESETS: List<Pair<String, CollageCanvas>> = listOf(
            "Square 1:1" to CollageCanvas(1080, 1080),
            "Portrait 4:5" to CollageCanvas(1080, 1350),
            "Portrait 3:4" to CollageCanvas(1440, 1920),
            "Portrait 2:3" to CollageCanvas(1080, 1620),
            "Story 9:16" to CollageCanvas(1080, 1920),
            "Landscape 4:3" to CollageCanvas(1440, 1080),
            "Landscape 3:2" to CollageCanvas(1620, 1080),
            "Landscape 1.91:1" to CollageCanvas(1080, 566),
        )
    }
}

/**
 * One photo on the collage: [frame] is in canvas pixels, y down. The photo fills the frame (cropped at the edges,
 * never stretched). [focus] says which part shows when it overflows: 0..1 on each axis, (0.5, 0.5) = centred.
 */
data class CollageItem(val id: String, val frame: Rect2D, val focus: Point2D = CENTRED) {
    companion object {
        val CENTRED = Point2D(0.5, 0.5)
    }
}

/** The eight resize handles of a frame. */
enum class CollageHandle {
    TOP_LEFT, TOP, TOP_RIGHT, RIGHT, BOTTOM_RIGHT, BOTTOM, BOTTOM_LEFT, LEFT;

    val movesLeft: Boolean get() = this == TOP_LEFT || this == LEFT || this == BOTTOM_LEFT
    val movesRight: Boolean get() = this == TOP_RIGHT || this == RIGHT || this == BOTTOM_RIGHT
    val movesTop: Boolean get() = this == TOP_LEFT || this == TOP || this == TOP_RIGHT
    val movesBottom: Boolean get() = this == BOTTOM_LEFT || this == BOTTOM || this == BOTTOM_RIGHT

    /** The handle's position on [r]. */
    fun point(r: Rect2D): Point2D {
        val x = if (movesLeft) r.x else if (movesRight) r.maxX else r.x + r.width / 2
        val y = if (movesTop) r.y else if (movesBottom) r.maxY else r.y + r.height / 2
        return Point2D(x, y)
    }
}

/** Where a press on the collage lands. */
sealed interface CollageHit {
    data class Body(val id: String) : CollageHit
    data class Handle(val id: String, val handle: CollageHandle) : CollageHit
}

/**
 * A collage: photos placed on a canvas of a chosen size over a background colour. Items are in drawing order (the
 * last one is on top). Pure value logic, a port of RawBoyBrowseKit's `CollageLayout.swift` (keep the two in step).
 *
 * [gap] is the space between photos in canvas pixels: every photo is drawn this much smaller (half on each side), so
 * photos that touch are one gap apart and the canvas edge gets half a gap. [background] is 0xRRGGBB.
 */
data class CollageLayout(
    val canvas: CollageCanvas,
    val items: List<CollageItem> = emptyList(),
    val gap: Double = 24.0,
    val background: Int = 0xFFFFFF,
) {
    /** Tiles the photos in rows of near-equal counts, choosing the row count whose cells are closest to the photos'
     *  own shapes (so little is cropped). Order is kept; frames are replaced. */
    fun arranged(aspects: List<Double>): CollageLayout {
        val n = items.size
        if (n == 0) return this
        val w = canvas.size.width
        val h = canvas.size.height
        val mean = if (aspects.isEmpty()) 1.0 else aspects.sum() / aspects.size
        var bestRows = 1
        var bestScore = Double.POSITIVE_INFINITY
        for (rows in 1..n) {
            val cols = ceil(n.toDouble() / rows).toInt()
            val cellAspect = (w / cols) / (h / rows)
            val score = abs(ln(cellAspect / max(0.05, mean)))
            if (score < bestScore - 1e-9) {
                bestScore = score
                bestRows = rows
            }
        }
        // Rows hold n / rows photos, the first n % rows rows one more; each row's cells share its width.
        val base = n / bestRows
        val extra = n % bestRows
        val rowHeight = h / bestRows
        val out = ArrayList<CollageItem>(n)
        var index = 0
        for (row in 0 until bestRows) {
            val count = base + if (row < extra) 1 else 0
            val cellWidth = w / count
            for (col in 0 until count) {
                out.add(items[index].copy(frame = Rect2D(col * cellWidth, row * rowHeight, cellWidth, rowHeight)))
                index++
            }
        }
        return copy(items = out)
    }

    /** The frame a photo is drawn in: its frame shrunk by half the gap. */
    fun drawnFrame(frame: Rect2D): Rect2D {
        val inset = min(gap / 2, min(frame.width, frame.height) / 4)
        return frame.expanded(-inset)
    }

    /** The same layout on another canvas: frames keep their place and size relative to it. */
    fun retargeted(to: CollageCanvas): CollageLayout {
        if (to == canvas) return this
        val sx = to.width.toDouble() / canvas.width
        val sy = to.height.toDouble() / canvas.height
        return copy(
            canvas = to,
            items = items.map { it.copy(frame = Rect2D(it.frame.x * sx, it.frame.y * sy, it.frame.width * sx, it.frame.height * sy)) },
        )
    }

    fun item(id: String): CollageItem? = items.firstOrNull { it.id == id }

    /** Takes a photo out of the collage. */
    fun removed(id: String): CollageLayout = copy(items = items.filter { it.id != id })

    /** Puts [id] on top of the others. */
    fun broughtToFront(id: String): CollageLayout {
        val i = items.indexOfFirst { it.id == id }
        if (i < 0 || i == items.size - 1) return this
        return copy(items = items.filterIndexed { j, _ -> j != i } + items[i])
    }

    /** [id] with its frame or focus replaced. */
    fun with(id: String, frame: Rect2D? = null, focus: Point2D? = null): CollageLayout =
        copy(items = items.map { if (it.id == id) it.copy(frame = frame ?: it.frame, focus = focus ?: it.focus) else it })

    // Pointer

    /** What a press at [point] (canvas pixels) lands on: a handle of [selected] first (within [handleRadius]), then
     *  the topmost frame under it. */
    fun hit(point: Point2D, selected: String?, handleRadius: Double): CollageHit? {
        if (selected != null) {
            item(selected)?.let { item ->
                for (handle in CollageHandle.entries) {
                    val p = handle.point(item.frame)
                    if (abs(p.x - point.x) <= handleRadius && abs(p.y - point.y) <= handleRadius) {
                        return CollageHit.Handle(selected, handle)
                    }
                }
            }
        }
        for (item in items.asReversed()) if (item.frame.contains(point)) return CollageHit.Body(item.id)
        return null
    }

    // Editing

    /** [start] moved by [dx], [dy], kept inside the canvas and snapped to the canvas edges and centre and to the
     *  other photos' edges. */
    fun moved(start: Rect2D, dx: Double, dy: Double, excluding: String): Rect2D {
        val others = items.filter { it.id != excluding }.map { it.frame }
        val w = canvas.size.width
        val h = canvas.size.height
        var x = min(max(0.0, start.x + dx), max(0.0, w - start.width))
        var y = min(max(0.0, start.y + dy), max(0.0, h - start.height))
        val xTargets = listOf(0.0, w / 2, w) + others.flatMap { listOf(it.x, it.maxX, it.x + it.width / 2) }
        val yTargets = listOf(0.0, h / 2, h) + others.flatMap { listOf(it.y, it.maxY, it.y + it.height / 2) }
        x += snapOffset(listOf(x, x + start.width / 2, x + start.width), xTargets)
        y += snapOffset(listOf(y, y + start.height / 2, y + start.height), yTargets)
        x = min(max(0.0, x), max(0.0, w - start.width))
        y = min(max(0.0, y), max(0.0, h - start.height))
        return Rect2D(x, y, start.width, start.height)
    }

    /** [start] with [handle] dragged by [dx], [dy]: the opposite edges stay, the frame stays inside the canvas, at
     *  least [MIN_FRAME] across, and the dragged edges snap like a move's. */
    fun resized(start: Rect2D, handle: CollageHandle, dx: Double, dy: Double, excluding: String): Rect2D {
        val others = items.filter { it.id != excluding }.map { it.frame }
        val w = canvas.size.width
        val h = canvas.size.height
        var left = start.x
        var right = start.maxX
        var top = start.y
        var bottom = start.maxY
        if (handle.movesLeft) {
            val targets = listOf(0.0) + others.flatMap { listOf(it.x, it.maxX) }
            left += dx
            left += snapOffset(listOf(left), targets)
            left = min(max(0.0, left), right - MIN_FRAME)
        }
        if (handle.movesRight) {
            val targets = listOf(w) + others.flatMap { listOf(it.x, it.maxX) }
            right += dx
            right += snapOffset(listOf(right), targets)
            right = max(min(w, right), left + MIN_FRAME)
        }
        if (handle.movesTop) {
            val targets = listOf(0.0) + others.flatMap { listOf(it.y, it.maxY) }
            top += dy
            top += snapOffset(listOf(top), targets)
            top = min(max(0.0, top), bottom - MIN_FRAME)
        }
        if (handle.movesBottom) {
            val targets = listOf(h) + others.flatMap { listOf(it.y, it.maxY) }
            bottom += dy
            bottom += snapOffset(listOf(bottom), targets)
            bottom = max(min(h, bottom), top + MIN_FRAME)
        }
        return Rect2D(left, top, right - left, bottom - top)
    }

    companion object {
        /** Smallest width or height a frame can be dragged to, in canvas pixels. */
        const val MIN_FRAME = 60.0

        /** Nearest edge or centre line a drag snaps to, in canvas pixels. */
        const val SNAP_DISTANCE = 12.0

        /** A layout of [ids] (their pixel aspects, width / height, in [aspects]) tiled over [canvas]. */
        fun arranged(ids: List<String>, aspects: List<Double>, canvas: CollageCanvas, gap: Double = 24.0): CollageLayout =
            CollageLayout(canvas, ids.map { CollageItem(it, Rect2D(0.0, 0.0, 1.0, 1.0)) }, gap).arranged(aspects)

        /** How far to shift so the nearest of [values] lands on one of [targets], within [SNAP_DISTANCE]; 0 when
         *  none is close enough. */
        internal fun snapOffset(values: List<Double>, targets: List<Double>): Double {
            var best: Double? = null
            for (v in values) for (t in targets) {
                val d = t - v
                if (abs(d) <= SNAP_DISTANCE && (best == null || abs(d) < abs(best))) best = d
            }
            return best ?: 0.0
        }

        /** [focus] after the photo of [image] size inside [frame] is dragged by [dx], [dy] canvas pixels (the picture
         *  follows the finger; an axis with no overflow stays put). */
        fun panned(focus: Point2D, image: Size2D, frame: Rect2D, dx: Double, dy: Double): Point2D {
            val cover = coverRect(image, frame)
            val overflowX = cover.width - frame.width
            val overflowY = cover.height - frame.height
            val x = if (overflowX > 1e-9) focus.x - dx / overflowX else focus.x
            val y = if (overflowY > 1e-9) focus.y - dy / overflowY else focus.y
            return Point2D(x.coerceIn(0.0, 1.0), y.coerceIn(0.0, 1.0))
        }

        /** Where a photo of [image] size is drawn so it fills [frame] (the overflow cropped; [focus] picks which part
         *  shows, centred by default). */
        fun coverRect(image: Size2D, frame: Rect2D, focus: Point2D = CollageItem.CENTRED): Rect2D {
            if (image.width <= 0 || image.height <= 0) return frame
            val scale = max(frame.width / image.width, frame.height / image.height)
            val w = image.width * scale
            val h = image.height * scale
            return Rect2D(frame.x + (frame.width - w) * focus.x, frame.y + (frame.height - h) * focus.y, w, h)
        }
    }
}

/** Where and under which name a collage is saved, as the Mac app does: `_collages`, Collage.jpg, Collage-1.jpg… */
object CollageFiles {
    const val DIR_NAME = "_collages"
    const val STEM = "Collage"

    /** The first of "[stem].jpg", "[stem]-1.jpg", "[stem]-2.jpg"… not in [taken] (compared ignoring case). */
    fun freeName(taken: Collection<String>, stem: String = STEM): String {
        val lower = taken.mapTo(HashSet()) { it.lowercase() }
        var name = "$stem.jpg"
        var k = 1
        while (name.lowercase() in lower) name = "$stem-${k++}.jpg"
        return name
    }
}
