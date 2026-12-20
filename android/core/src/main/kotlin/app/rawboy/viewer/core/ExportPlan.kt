package app.rawboy.viewer.core

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** A fixed aspect ratio (width : height) applied on export, centred on the photo (or on its crop), as on the Mac. */
enum class ExportCrop(val label: String, val ratio: Double) {
    THREE_FOUR("3:4", 3.0 / 4.0),
    FOUR_FIVE("4:5", 4.0 / 5.0),
    SQUARE("1:1", 1.0),
    LANDSCAPE("1.91:1", 1.91),
    NINE_SIXTEEN("9:16", 9.0 / 16.0),
}

/**
 * How photos are exported: a port of the Mac app's `ExportOptions` (JPEG only on Android). [longEdge] null keeps the
 * full size; [shortEdge] (1440 for Instagram) caps the short side too; photos are never enlarged.
 */
data class ExportOptions(
    val longEdge: Int? = 3000,
    val shortEdge: Int? = null,
    val crop: ExportCrop? = null,
    /** 50..100. */
    val quality: Int = 90,
    val removeLocation: Boolean = false,
    /** The last custom long edge typed in the sheet; kept while a preset size is chosen. */
    val customLongEdge: Int? = null,
) {
    val isInstagram: Boolean get() = longEdge == null && shortEdge == INSTAGRAM_SHORT_EDGE && crop != null

    companion object {
        /** The sizes the export sheet offers (null = full size). */
        val SIZES: List<Int?> = listOf(null, 5000, 4000, 3000, 2000, 1080)
        val CUSTOM_RANGE = 64..20_000
        const val INSTAGRAM_SHORT_EDGE = 1440
        const val FOLDER_NAME = "_export"

        fun parseLongEdge(text: String): Int? = text.trim().toIntOrNull()?.takeIf { it in CUSTOM_RANGE }

        /** The one-tap Instagram settings, keeping [base]'s quality and location choice (and its crop, else 3:4). */
        fun instagram(base: ExportOptions = ExportOptions()): ExportOptions =
            base.copy(longEdge = null, shortEdge = INSTAGRAM_SHORT_EDGE, crop = base.crop ?: ExportCrop.THREE_FOUR)
    }
}

object ExportPlan {
    /** [crop] (or the whole frame) fitted to [aspect] around its centre, inside the frame of [width] × [height]. */
    fun effectiveCrop(crop: CropRect?, aspect: ExportCrop?, width: Double, height: Double): CropRect {
        val r = crop ?: CropRect.FULL
        val ratio = aspect?.ratio ?: return r
        if (width <= 0 || height <= 0) return r
        val cw = r.width * width
        val ch = r.height * height
        val w = min(cw, ch * ratio)
        val h = w / ratio
        val cx = (r.left + r.right) / 2 * width
        val cy = (r.top + r.bottom) / 2 * height
        return CropRect((cx - w / 2) / width, (cy - h / 2) / height, (cx + w / 2) / width, (cy + h / 2) / height)
    }

    /**
     * The output size in whole pixels for a photo whose (turned) frame is [width] × [height] cropped to [crop]. A
     * fixed ratio comes out exact (Instagram resizes anything else): the short side is rounded, the long side follows.
     */
    fun outputSize(width: Int, height: Int, crop: CropRect, options: ExportOptions): Pair<Int, Int> {
        val cw = width * crop.width
        val ch = height * crop.height
        val long = max(cw, ch)
        val short = min(cw, ch)
        val scale = minOf(
            1.0,
            (options.longEdge ?: max(width, height)).toDouble() / long,
            options.shortEdge?.let { it / short } ?: 1.0,
        )
        val ratio = options.crop?.ratio
        if (ratio != null) {
            val s = max(1, (short * scale).roundToInt())
            return if (ratio >= 1) Pair(max(1, (s * ratio).roundToInt()), s) else Pair(s, max(1, (s / ratio).roundToInt()))
        }
        return Pair(max(1, (cw * scale).roundToInt()), max(1, (ch * scale).roundToInt()))
    }

    /** "[stem].jpg", or "[stem]-1.jpg"… when the name is in [taken] (ignoring case), as the Mac numbers them. */
    fun freeName(stem: String, taken: Collection<String>): String = CollageFiles.freeName(taken, stem)
}
