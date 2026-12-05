package app.rawboy.viewer.imaging

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import app.rawboy.viewer.core.CollageItem
import app.rawboy.viewer.core.CollageLayout
import app.rawboy.viewer.core.Size2D
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/** Draws a [CollageLayout] into one sRGB picture and encodes it as a JPEG (the Mac app's `CollageRenderer`). */
object CollageRenderer {
    /**
     * The collage at [scale] × its canvas size: the background colour, then each photo filling its frame (cropped at
     * the edges) in drawing order. [image] gives each photo's picture, given the long side it is drawn at; one that
     * returns null leaves its frame as background. Pictures are asked for one at a time, so a full-size render never
     * holds more than one large picture besides the canvas.
     */
    suspend fun render(
        layout: CollageLayout,
        scale: Double = 1.0,
        image: suspend (item: CollageItem, drawnLongSide: Int) -> Bitmap?,
    ): Bitmap {
        val w = max(1, (layout.canvas.width * scale).roundToInt())
        val h = max(1, (layout.canvas.height * scale).roundToInt())
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawColor(0xFF000000.toInt() or layout.background)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
        for (item in layout.items) {
            val frame = layout.drawnFrame(item.frame)
            // The long side the picture covers at most (its frame's, stretched to the photo's shape): ask for that.
            val longSide = (max(frame.width, frame.height) * scale * 1.5).roundToInt().coerceIn(64, 8000)
            val bmp = image(item, longSide) ?: continue
            val cover = CollageLayout.coverRect(Size2D(bmp.width.toDouble(), bmp.height.toDouble()), frame, item.focus)
            canvas.save()
            canvas.clipRect(
                (frame.x * scale).toFloat(), (frame.y * scale).toFloat(),
                (frame.maxX * scale).toFloat(), (frame.maxY * scale).toFloat(),
            )
            canvas.drawBitmap(
                bmp, null,
                RectF(
                    (cover.x * scale).toFloat(), (cover.y * scale).toFloat(),
                    (cover.maxX * scale).toFloat(), (cover.maxY * scale).toFloat(),
                ),
                paint,
            )
            canvas.restore()
        }
        return out
    }

    /** [bitmap] as JPEG bytes at [quality] (50..100). */
    fun jpeg(bitmap: Bitmap, quality: Int): ByteArray =
        ByteArrayOutputStream(1 shl 20).also { bitmap.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()

    /** How many bytes [bitmap] takes as a JPEG at [quality], without keeping them. */
    fun jpegSize(bitmap: Bitmap, quality: Int): Long {
        val counter = object : OutputStream() {
            var count = 0L
            override fun write(b: Int) { count++ }
            override fun write(b: ByteArray, off: Int, len: Int) { count += len }
        }
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, counter)
        return counter.count
    }
}
