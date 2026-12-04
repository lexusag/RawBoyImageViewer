package app.rawboy.viewer.imaging

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import androidx.exifinterface.media.ExifInterface
import app.rawboy.viewer.core.ExportOptions
import app.rawboy.viewer.core.ExportPlan
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.sources.PhotoSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import kotlin.math.roundToInt

/**
 * Makes the JPEG of one photo for Export, as the Mac app's `Exporter`: turned and cropped as its edits say, cropped
 * further to a fixed ratio when asked (centred), resized (never enlarged), EXIF kept with the orientation reset and the
 * location only when wanted. Raws are made from their largest embedded preview (or the system's decode), not developed.
 */
class ExportWriter(private val context: Context, private val images: ImageRepository) {
    /** The largest picture asked of a photo: a full-size export of a 60 MP raw would need 240 MB of pixels. */
    private val maxDecodePx = 6000

    suspend fun jpeg(source: PhotoSource, photo: PhotoWithCull, options: ExportOptions): ByteArray? =
        withContext(Dispatchers.IO) {
            val want = options.longEdge?.let { (it * 1.3).roundToInt() } ?: maxDecodePx
            val picture = images.loadFullResBitmap(source, photo, maxPx = want.coerceIn(256, maxDecodePx))
                ?: return@withContext null
            val crop = ExportPlan.effectiveCrop(null, options.crop, picture.width.toDouble(), picture.height.toDouble())
            val (outW, outH) = ExportPlan.outputSize(picture.width, picture.height, crop, options)
            val out = try {
                Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
            } catch (e: OutOfMemoryError) {
                picture.recycle()
                return@withContext null
            }
            val src = Rect(
                (crop.left * picture.width).roundToInt(), (crop.top * picture.height).roundToInt(),
                (crop.right * picture.width).roundToInt(), (crop.bottom * picture.height).roundToInt(),
            )
            Canvas(out).drawBitmap(
                picture, src, RectF(0f, 0f, outW.toFloat(), outH.toFloat()),
                Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG),
            )
            picture.recycle()
            val tmp = File(context.cacheDir, "export-${System.nanoTime()}.jpg")
            try {
                FileOutputStream(tmp).use { out.compress(Bitmap.CompressFormat.JPEG, options.quality, it) }
                out.recycle()
                copyExif(source, photo, tmp, outW, outH, options.removeLocation)
                tmp.readBytes()
            } finally {
                tmp.delete()
            }
        }

    private fun copyExif(source: PhotoSource, photo: PhotoWithCull, file: File, w: Int, h: Int, removeLocation: Boolean) {
        runCatching {
            val from = source.openInputStream(photo.docId)?.use { ExifInterface(it) } ?: return
            val to = ExifInterface(file.absolutePath)
            for (tag in KEPT_TAGS + if (removeLocation) emptyList() else GPS_TAGS) {
                from.getAttribute(tag)?.let { to.setAttribute(tag, it) }
            }
            to.setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL.toString())
            to.setAttribute(ExifInterface.TAG_PIXEL_X_DIMENSION, w.toString())
            to.setAttribute(ExifInterface.TAG_PIXEL_Y_DIMENSION, h.toString())
            to.setAttribute(ExifInterface.TAG_SOFTWARE, "RawBoy Viewer")
            to.saveAttributes()
        }
    }

    companion object {
        private val KEPT_TAGS = listOf(
            ExifInterface.TAG_MAKE, ExifInterface.TAG_MODEL, ExifInterface.TAG_LENS_MAKE, ExifInterface.TAG_LENS_MODEL,
            ExifInterface.TAG_DATETIME, ExifInterface.TAG_DATETIME_ORIGINAL, ExifInterface.TAG_DATETIME_DIGITIZED,
            ExifInterface.TAG_OFFSET_TIME, ExifInterface.TAG_OFFSET_TIME_ORIGINAL, ExifInterface.TAG_OFFSET_TIME_DIGITIZED,
            ExifInterface.TAG_SUBSEC_TIME_ORIGINAL, ExifInterface.TAG_EXPOSURE_TIME, ExifInterface.TAG_F_NUMBER,
            ExifInterface.TAG_PHOTOGRAPHIC_SENSITIVITY, ExifInterface.TAG_EXPOSURE_BIAS_VALUE,
            ExifInterface.TAG_EXPOSURE_PROGRAM, ExifInterface.TAG_METERING_MODE, ExifInterface.TAG_FLASH,
            ExifInterface.TAG_FOCAL_LENGTH, ExifInterface.TAG_FOCAL_LENGTH_IN_35MM_FILM, ExifInterface.TAG_WHITE_BALANCE,
            ExifInterface.TAG_ARTIST, ExifInterface.TAG_COPYRIGHT, ExifInterface.TAG_IMAGE_DESCRIPTION,
            ExifInterface.TAG_BODY_SERIAL_NUMBER, ExifInterface.TAG_LENS_SPECIFICATION,
        )
        private val GPS_TAGS = listOf(
            ExifInterface.TAG_GPS_LATITUDE, ExifInterface.TAG_GPS_LATITUDE_REF, ExifInterface.TAG_GPS_LONGITUDE,
            ExifInterface.TAG_GPS_LONGITUDE_REF, ExifInterface.TAG_GPS_ALTITUDE, ExifInterface.TAG_GPS_ALTITUDE_REF,
            ExifInterface.TAG_GPS_TIMESTAMP, ExifInterface.TAG_GPS_DATESTAMP, ExifInterface.TAG_GPS_IMG_DIRECTION,
            ExifInterface.TAG_GPS_IMG_DIRECTION_REF,
        )
    }
}
