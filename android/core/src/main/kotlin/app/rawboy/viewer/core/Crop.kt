package app.rawboy.viewer.core

import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * A crop as RawBoy keeps it: edges as fractions (0..1) of the rotated frame. RawBoy's Extend canvas puts edges outside
 * the photo (below 0, above 1): kept as they are, shown as [insideFrame]. A port of RawBoyBrowseKit's
 * `CropMath.swift` (itself RawBoy's `CropMath.ts`): keep them in step.
 */
data class CropRect(val left: Double, val top: Double, val right: Double, val bottom: Double) {
    /** Exactly the photo: a crop reaching past it is an edit too. */
    val isFull: Boolean get() = left == 0.0 && top == 0.0 && right == 1.0 && bottom == 1.0

    /** The part of the crop on the photo, which is all a viewer can show. */
    val insideFrame: CropRect
        get() = CropRect(max(left, 0.0), max(top, 0.0), min(right, 1.0), min(bottom, 1.0))
            .takeIf { it.width > 0 && it.height > 0 } ?: FULL
    val width: Double get() = right - left
    val height: Double get() = bottom - top

    /** "l,t,r,b", as the app's database keeps it. */
    fun encode(): String = listOf(left, top, right, bottom).joinToString(",") { DevelopEdits.tidy(it) }

    companion object {
        val FULL = CropRect(0.0, 0.0, 1.0, 1.0)

        fun decode(text: String?): CropRect? {
            val v = text?.split(',')?.mapNotNull { it.toDoubleOrNull() } ?: return null
            if (v.size != 4) return null
            return CropRect(v[0], v[1], v[2], v[3]).takeUnless { it.isFull }
        }
    }
}

enum class CropHandle { MOVE, LEFT, TOP, RIGHT, BOTTOM, TOP_LEFT, TOP_RIGHT, BOTTOM_LEFT, BOTTOM_RIGHT }

/** The crop tool's aspect ratios (RawBoy's list), long side : short side; the orientation is chosen separately. */
enum class CropAspect(val raw: String) {
    FREE("free"), ORIGINAL("original"), SQUARE("1:1"), FIVE_FOUR("5:4"), FOUR_THREE("4:3"), THREE_TWO("3:2"),
    SIXTEEN_NINE("16:9"), TWO_ONE("2:1"), SCOPE("2.39:1");

    fun label(portrait: Boolean): String = when (this) {
        FREE -> "Free"
        ORIGINAL -> "Original"
        SQUARE -> raw
        else -> raw.split(':').let { if (portrait) "${it[1]}:${it[0]}" else raw }
    }

    /** Width / height in pixels, or null for free. */
    fun ratio(frameWidth: Double, frameHeight: Double, portrait: Boolean): Double? = when (this) {
        FREE -> null
        ORIGINAL -> (frameWidth / frameHeight).let { r -> if (portrait) min(r, 1 / r) else max(r, 1 / r) }
        else -> raw.split(':').map { it.toDouble() }.let { if (portrait) it[1] / it[0] else it[0] / it[1] }
    }
}

object CropMath {
    /** Smallest crop side in frame pixels. */
    const val MIN_PIXELS = 64.0

    private fun clamp(v: Double, lo: Double, hi: Double) = min(hi, max(lo, v))

    private fun fromPixels(l: Double, t: Double, r: Double, b: Double, fw: Double, fh: Double) =
        CropRect(clamp(l / fw, 0.0, 1.0), clamp(t / fh, 0.0, 1.0), clamp(r / fw, 0.0, 1.0), clamp(b / fh, 0.0, 1.0))

    /** The crop after turning the picture by [quarterTurns] clockwise quarter turns. */
    fun rotate(r: CropRect, quarterTurns: Int): CropRect {
        var c = r
        repeat(((quarterTurns % 4) + 4) % 4) {
            // Clockwise: frame point (x, y) moves to (1 - y, x).
            c = CropRect(1 - c.bottom, c.left, 1 - c.top, c.right)
        }
        return c
    }

    /** The crop after mirroring the picture left-right. */
    fun mirror(r: CropRect): CropRect = CropRect(1 - r.right, r.top, 1 - r.left, r.bottom)

    /** The crop to keep when the crop tool, which shows [stored] inside the frame, ends with [crop] after turning the
     *  photo by [quarterTurns]: [stored] turned along when the tool left it alone, so an extended canvas survives. */
    fun afterTool(crop: CropRect, stored: CropRect, quarterTurns: Int = 0): CropRect {
        val turned = rotate(stored, quarterTurns)
        val shown = turned.insideFrame
        fun same(a: Double, b: Double) = abs(a - b) < 1e-6
        val untouched = same(crop.left, shown.left) && same(crop.top, shown.top) &&
            same(crop.right, shown.right) && same(crop.bottom, shown.bottom)
        return if (untouched) turned else crop
    }

    /** [r] reshaped to [ratio] (width / height in pixels) with about the same area, around the same centre, inside
     *  the frame. Null ratio = free: [r] unchanged. */
    fun withAspect(r: CropRect, ratio: Double?, frameWidth: Double, frameHeight: Double): CropRect {
        ratio ?: return r
        val fw = frameWidth
        val fh = frameHeight
        val area = r.width * fw * r.height * fh
        var w = sqrt(area * ratio)
        var h = w / ratio
        val fit = minOf(1.0, fw / w, fh / h)
        w *= fit
        h *= fit
        val cx = clamp((r.left + r.right) / 2 * fw, w / 2, fw - w / 2)
        val cy = clamp((r.top + r.bottom) / 2 * fh, h / 2, fh - h / 2)
        return fromPixels(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, fw, fh)
    }

    /** [start] after dragging [handle] by ([dx], [dy]) in frame fractions, kept inside the frame, at least
     *  [MIN_PIXELS] wide and high, and at [ratio] (width / height in pixels) when not null. */
    fun drag(
        start: CropRect, handle: CropHandle, dx: Double, dy: Double, ratio: Double?,
        frameWidth: Double, frameHeight: Double,
    ): CropRect {
        val fw = frameWidth
        val fh = frameHeight
        val minW = min(MIN_PIXELS, fw)
        val minH = min(MIN_PIXELS, fh)
        val l = start.left * fw
        val t = start.top * fh
        val r = start.right * fw
        val b = start.bottom * fh
        val mx = dx * fw
        val my = dy * fh

        if (handle == CropHandle.MOVE) {
            val ox = clamp(mx, -l, fw - r)
            val oy = clamp(my, -t, fh - b)
            return fromPixels(l + ox, t + oy, r + ox, b + oy, fw, fh)
        }
        val movesLeft = handle in setOf(CropHandle.LEFT, CropHandle.TOP_LEFT, CropHandle.BOTTOM_LEFT)
        val movesRight = handle in setOf(CropHandle.RIGHT, CropHandle.TOP_RIGHT, CropHandle.BOTTOM_RIGHT)
        val movesTop = handle in setOf(CropHandle.TOP, CropHandle.TOP_LEFT, CropHandle.TOP_RIGHT)
        val movesBottom = handle in setOf(CropHandle.BOTTOM, CropHandle.BOTTOM_LEFT, CropHandle.BOTTOM_RIGHT)

        if (ratio == null) {
            val nl = if (movesLeft) clamp(l + mx, 0.0, r - minW) else l
            val nr = if (movesRight) clamp(r + mx, l + minW, fw) else r
            val nt = if (movesTop) clamp(t + my, 0.0, b - minH) else t
            val nb = if (movesBottom) clamp(b + my, t + minH, fh) else b
            return fromPixels(nl, nt, nr, nb, fw, fh)
        }
        val horizontal = movesLeft || movesRight
        val vertical = movesTop || movesBottom
        // Anchor: the opposite edge (or corner); a single edge keeps the other axis centred.
        val ax = if (movesLeft) r else if (movesRight) l else (l + r) / 2
        val ay = if (movesTop) b else if (movesBottom) t else (t + b) / 2
        val wantW = if (horizontal) abs((if (movesLeft) l + mx else r + mx) - ax) else 0.0
        val wantH = if (vertical) abs((if (movesTop) t + my else b + my) - ay) else 0.0
        var w = max(wantW, wantH * ratio)
        // Room around the anchor, per axis (both halves when that axis stays centred).
        val roomW = if (movesLeft) ax else if (movesRight) fw - ax else 2 * min(ax, fw - ax)
        val roomH = if (movesTop) ay else if (movesBottom) fh - ay else 2 * min(ay, fh - ay)
        val room = min(roomW, roomH * ratio)
        w = min(maxOf(min(w, room), minW, minH * ratio), room)
        val h = w / ratio
        val nl = if (movesLeft) ax - w else if (movesRight) ax else ax - w / 2
        val nt = if (movesTop) ay - h else if (movesBottom) ay else ay - h / 2
        return fromPixels(nl, nt, nl + w, nt + h, fw, fh)
    }

    /** The handle under frame point ([x], [y]) (fractions), with grab distances [tolX], [tolY] in fractions:
     *  corners first, then edges, then inside = move. Null outside the crop. */
    fun handle(r: CropRect, x: Double, y: Double, tolX: Double, tolY: Double): CropHandle? {
        val nearL = abs(x - r.left) <= tolX
        val nearR = abs(x - r.right) <= tolX
        val nearT = abs(y - r.top) <= tolY
        val nearB = abs(y - r.bottom) <= tolY
        val inX = x >= r.left - tolX && x <= r.right + tolX
        val inY = y >= r.top - tolY && y <= r.bottom + tolY
        if (!inX || !inY) return null
        return when {
            nearT && nearL -> CropHandle.TOP_LEFT
            nearT && nearR -> CropHandle.TOP_RIGHT
            nearB && nearL -> CropHandle.BOTTOM_LEFT
            nearB && nearR -> CropHandle.BOTTOM_RIGHT
            nearL -> CropHandle.LEFT
            nearR -> CropHandle.RIGHT
            nearT -> CropHandle.TOP
            nearB -> CropHandle.BOTTOM
            else -> CropHandle.MOVE
        }
    }
}

/**
 * The geometry part of RawBoy's edits JSON (`rawboy:Develop`): what a viewer reads and writes so RawBoy opens the
 * photo turned and cropped the same way. [rotation] is clockwise quarter turns on top of the file's own orientation.
 */
class DevelopGeometry(
    rotation: Int = 0,
    val mirrored: Boolean = false,
    val crop: CropRect = CropRect.FULL,
    /** RawBoy straightened or corrected the perspective: cropping it is left to RawBoy. */
    val isStraightened: Boolean = false,
) {
    val rotation: Int = ((rotation % 4) + 4) % 4

    /** The turn and mirror as an orientation on top of the file's. */
    val orientation: Orientation get() = Orientation(mirrored, rotation)

    fun copy(rotation: Int = this.rotation, mirrored: Boolean = this.mirrored, crop: CropRect = this.crop) =
        DevelopGeometry(rotation, mirrored, crop, isStraightened)

    override fun equals(other: Any?): Boolean = other is DevelopGeometry && other.rotation == rotation &&
        other.mirrored == mirrored && other.crop == crop && other.isStraightened == isStraightened

    override fun hashCode(): Int = rotation * 31 + crop.hashCode()
}

/** Reads and edits RawBoy's edits JSON; a port of RawBoyBrowseKit's `DevelopEdits.swift`. */
object DevelopEdits {
    const val FORMAT = "rawboy-edit"
    const val VERSION = 1

    /** The geometry in RawBoy's edits JSON [json], or null when it isn't RawBoy's. */
    fun geometry(json: String): DevelopGeometry? {
        val values = values(json) ?: return null
        fun number(key: String) = values[key]?.toDoubleOrNull()
        fun flag(key: String) = values[key] == "true"
        val flipV = flag("flipVertical")
        val rotation = Math.round(number("rotation") ?: 0.0).toInt() + if (flipV) 2 else 0
        val crop = CropRect(
            number("cropLeft") ?: 0.0, number("cropTop") ?: 0.0, number("cropRight") ?: 1.0, number("cropBottom") ?: 1.0,
        )
        val straightened = (number("straighten") ?: 0.0) != 0.0 || (number("perspectiveVertical") ?: 0.0) != 0.0 ||
            (number("perspectiveHorizontal") ?: 0.0) != 0.0
        return DevelopGeometry(rotation, flag("flipHorizontal") != flipV, crop, straightened)
    }

    /** [json] (null: none yet) with [geometry]'s turn, mirror and crop; null when no edits are left. Only the geometry
     *  keys are edited, in the text: every other key keeps its bytes, order and number formatting. */
    fun write(json: String?, geometry: DevelopGeometry): String? {
        val c = geometry.crop
        fun edge(v: Double, unset: String) = tidy(v).takeUnless { it == unset }
        val wanted: List<Pair<String, String?>> = listOf(
            "rotation" to if (geometry.rotation == 0) null else geometry.rotation.toString(),
            "flipHorizontal" to if (geometry.mirrored) "true" else null,
            "flipVertical" to null,
            "cropLeft" to edge(c.left, "0"),
            "cropTop" to edge(c.top, "0"),
            "cropRight" to edge(c.right, "1"),
            "cropBottom" to edge(c.bottom, "1"),
        )
        if (json == null || values(json) == null) return fresh(wanted)
        var text: String = json
        for ((key, raw) in wanted) {
            text = JsonMembers.set(text, "values", key, raw) ?: return fresh(wanted)
        }
        return if (JsonMembers.isEmpty(text, "values") == true) null else text
    }

    private fun fresh(wanted: List<Pair<String, String?>>): String? {
        val members = wanted.mapNotNull { (k, v) -> v?.let { "\"$k\":$it" } }
        if (members.isEmpty()) return null
        return "{\"format\":\"$FORMAT\",\"version\":$VERSION,\"values\":{" + members.joinToString(",") + "}}"
    }

    /** [v] to 6 decimals, written as such ("0.65", not "0.65000000000000002"). */
    fun tidy(v: Double): String {
        var s = String.format(Locale.ROOT, "%.6f", v)
        while (s.endsWith("0")) s = s.dropLast(1)
        if (s.endsWith(".")) s = s.dropLast(1)
        return if (s == "-0") "0" else s
    }

    /** The raw JSON values of the "values" object (strings unquoted), or null when [json] isn't RawBoy's edits. */
    internal fun values(json: String): Map<String, String>? {
        val top = JsonMembers.topMembers(json) ?: return null
        val format = top.firstOrNull { it.key == "format" } ?: return null
        if (json.substring(format.valueStart, format.valueEnd) != "\"$FORMAT\"") return null
        val box = top.firstOrNull { it.key == "values" } ?: return emptyMap()
        val inner = JsonMembers.members(json, box.valueStart) ?: return emptyMap()
        return inner.second.associate { m ->
            val raw = json.substring(m.valueStart, m.valueEnd)
            m.key to (if (raw.startsWith("\"") && raw.length >= 2) raw.substring(1, raw.length - 1) else raw)
        }
    }
}

/** Edits of one member of a JSON object nested in the top-level object, made in the text so nothing else changes. */
internal object JsonMembers {
    data class Member(val key: String, val start: Int, val valueStart: Int, val valueEnd: Int)

    fun set(text: String, container: String, key: String, raw: String?): String? {
        val top = topMembers(text) ?: return null
        val box = top.firstOrNull { it.key == container } ?: return null
        if (text[box.valueStart] != '{') return null
        val (open, inner) = members(text, box.valueStart) ?: return null
        val at = inner.indexOfFirst { it.key == key }
        return when {
            at < 0 && raw == null -> text
            at >= 0 && raw != null -> {
                val m = inner[at]
                val old = text.substring(m.valueStart, m.valueEnd)
                if (old == raw || sameNumber(old, raw)) text
                else text.replaceRange(m.valueStart, m.valueEnd, raw)
            }
            at >= 0 -> {
                val m = inner[at]
                when {
                    at + 1 < inner.size -> text.removeRange(m.start, inner[at + 1].start)
                    at > 0 -> text.removeRange(inner[at - 1].valueEnd, m.valueEnd)
                    else -> text.removeRange(m.start, m.valueEnd)
                }
            }
            else -> {
                val member = "\"$key\":$raw"
                val last = inner.lastOrNull()
                if (last != null) text.substring(0, last.valueEnd) + "," + member + text.substring(last.valueEnd)
                else text.substring(0, open + 1) + member + text.substring(open + 1)
            }
        }
    }

    fun isEmpty(text: String, container: String): Boolean? {
        val top = topMembers(text) ?: return null
        val box = top.firstOrNull { it.key == container } ?: return null
        if (text[box.valueStart] != '{') return null
        return members(text, box.valueStart)?.second?.isEmpty()
    }

    fun topMembers(text: String): List<Member>? = members(text, skipSpace(text, 0))?.second

    private fun sameNumber(a: String, b: String): Boolean {
        val x = a.toDoubleOrNull() ?: return false
        val y = b.toDoubleOrNull() ?: return false
        return x == y
    }

    private fun skipSpace(b: String, from: Int): Int {
        var i = from
        while (i < b.length && (b[i] == ' ' || b[i] == '\n' || b[i] == '\r' || b[i] == '\t')) i++
        return i
    }

    private fun stringEnd(b: String, from: Int): Int? {
        var i = from + 1
        while (i < b.length) {
            if (b[i] == '\\') { i += 2; continue }
            if (b[i] == '"') return i + 1
            i++
        }
        return null
    }

    private fun valueEnd(b: String, from: Int): Int? {
        if (from >= b.length) return null
        return when (b[from]) {
            '"' -> stringEnd(b, from)
            '{', '[' -> {
                var depth = 0
                var i = from
                while (i < b.length) {
                    when (b[i]) {
                        '"' -> { i = stringEnd(b, i) ?: return null; continue }
                        '{', '[' -> depth++
                        '}', ']' -> { depth--; if (depth == 0) return i + 1 }
                    }
                    i++
                }
                null
            }
            else -> {
                var i = from
                while (i < b.length && b[i] !in ",}] \n\r\t") i++
                if (i > from) i else null
            }
        }
    }

    /** The members of the object whose `{` is at [open]. */
    fun members(b: String, open: Int): Pair<Int, List<Member>>? {
        if (open >= b.length || b[open] != '{') return null
        val out = ArrayList<Member>()
        var i = skipSpace(b, open + 1)
        if (i < b.length && b[i] == '}') return open to out
        while (i < b.length && b[i] == '"') {
            val keyEnd = stringEnd(b, i) ?: return null
            val key = b.substring(i + 1, keyEnd - 1)
            var j = skipSpace(b, keyEnd)
            if (j >= b.length || b[j] != ':') return null
            j = skipSpace(b, j + 1)
            val end = valueEnd(b, j) ?: return null
            out.add(Member(key, i, j, end))
            i = skipSpace(b, end)
            if (i >= b.length) return null
            if (b[i] == '}') return open to out
            if (b[i] != ',') return null
            i = skipSpace(b, i + 1)
        }
        return null
    }
}
