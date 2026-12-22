package app.rawboy.viewer.imaging

import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import android.util.Log
import android.os.SystemClock
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import androidx.exifinterface.media.ExifInterface
import app.rawboy.viewer.core.EmbeddedPreviews
import app.rawboy.viewer.core.ExifFormat
import app.rawboy.viewer.core.Histogram
import app.rawboy.viewer.core.LRUCache
import app.rawboy.viewer.core.Orientation
import app.rawboy.viewer.core.PhotoFileType
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.sources.PhotoSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import kotlin.math.roundToInt

data class PhotoDetails(
    val camera: String?,
    val lens: String?,
    val exposure: String?,
    val focalLength: String?,
    val date: String?,
    val dimensions: String?,
    val fileSize: String,
    val histogram: Histogram?,
)

/**
 * Loads grid thumbnails (cached on disk) and viewer previews (cached in a device-sized memory LRU).
 * Uses `EmbeddedPreviews.find` first for raws so folders of 1,000+ 50 MP raws open smoothly without OOM.
 */
class ImageRepository(private val context: Context) {
    private val thumbDir = File(context.cacheDir, "thumbnails").apply { mkdirs() }

    private val thumbCache = LRUCache<String, Bitmap>(budget = minOf(memoryBudgetBytes(context) / 3, 16 * 1024 * 1024))
    private val viewerCache = LRUCache<String, Bitmap>(budget = minOf(memoryBudgetBytes(context), 48 * 1024 * 1024))

    private val thumbGate = Semaphore(permits = Runtime.getRuntime().availableProcessors().coerceIn(2, 4))
    private val viewerGate = Semaphore(permits = 2)
    private val prefetchGate = Semaphore(permits = 1)

    // Culling keeps its own screen-sized pictures, so its deeper look-ahead never evicts the viewer's.
    private val cullCache = LRUCache<String, Bitmap>(budget = minOf(memoryBudgetBytes(context) * 4 / 3, 96 * 1024 * 1024))

    // Raws with no embedded picture are decoded in full by the system: seconds each, hundreds of MB while it runs.
    // Two at a time, the photo on screen first, so look-ahead and grid thumbnails can't starve it or exhaust memory.
    private val slowDecodes = DecodeScheduler(permits = 2)
    private val fastGate = Semaphore(permits = 3)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val cullDir = File(context.cacheDir, "cull").apply { mkdirs() }

    private class CullJob(val ticket: DecodeScheduler.Ticket, val result: Deferred<Bitmap?>) {
        var waiters = 1
    }

    // One decode per photo: the screen asking for what look-ahead already started joins it instead of starting again.
    private val cullJobs = HashMap<String, CullJob>()

    // Disk space the grid thumbnails may take (Settings); the culling pictures keep their own fixed share.
    @Volatile private var thumbLimitBytes = 300L * 1024 * 1024
    private val thumbWrites = java.util.concurrent.atomic.AtomicInteger()

    init {
        scope.launch { trimCullDir() }
    }

    /** Sets how much disk the thumbnails may take and trims them to it now, oldest used first. */
    fun setThumbnailLimit(megabytes: Int) {
        thumbLimitBytes = megabytes.toLong() * 1024 * 1024
        scope.launch { trimThumbDir() }
    }

    /** Bytes the thumbnails take on disk. */
    fun thumbnailCacheBytes(): Long = thumbDir.listFiles()?.sumOf { it.length() } ?: 0L

    /** Deletes every thumbnail on disk (they are made again as needed). */
    fun clearThumbnails() {
        thumbCache.removeAll()
        scope.launch { thumbDir.listFiles()?.forEach { it.delete() } }
    }

    private fun trimThumbDir() {
        val files = thumbDir.listFiles() ?: return
        var total = files.sumOf { it.length() }
        if (total <= thumbLimitBytes) return
        // Down to 90 % of the limit, so a full cache isn't trimmed again by the next few thumbnails.
        val target = thumbLimitBytes * 9 / 10
        for (f in files.sortedBy { it.lastModified() }) {
            if (total <= target) break
            total -= f.length()
            f.delete()
        }
    }

    /** Instant (0 ms) check for an already-cached grid thumbnail to show while full-res decodes. */
    suspend fun peekThumbnail(source: PhotoSource, photo: PhotoWithCull): Bitmap? {
        val key = cacheKey(source.rootUri, photo)
        thumbCache.value(key)?.let { return it }
        return withContext(Dispatchers.IO) {
            val diskFile = File(thumbDir, "$key.jpg")
            if (!diskFile.exists()) return@withContext null
            diskFile.setLastModified(System.currentTimeMillis())
            val opts = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.RGB_565 }
            runCatching { BitmapFactory.decodeFile(diskFile.absolutePath, opts) }.getOrNull()?.also { bmp ->
                thumbCache.insert(bmp, key, bmp.allocationByteCount)
            }
        }
    }

    suspend fun loadThumbnail(
        source: PhotoSource,
        photo: PhotoWithCull,
        maxPx: Int = 360,
        priority: DecodePriority = DecodePriority.GRID,
    ): Bitmap? =
        withContext(Dispatchers.IO) {
            val key = cacheKey(source.rootUri, photo)
            thumbCache.value(key)?.let { return@withContext it }

            val diskFile = File(thumbDir, "$key.jpg")
            if (diskFile.exists()) {
                diskFile.setLastModified(System.currentTimeMillis())
                val opts = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.RGB_565 }
                runCatching { BitmapFactory.decodeFile(diskFile.absolutePath, opts) }.getOrNull()?.let { bmp ->
                    thumbCache.insert(bmp, key, bmp.allocationByteCount)
                    return@withContext bmp
                }
            }

            suspend fun make(): Bitmap? {
                thumbCache.value(key)?.let { return it }
                // #2 Fast OS-cached thumbnail (MediaStore Pictures & DCIM returns oriented thumbnails in 2-10ms).
                val osThumb = safeDecode { source.loadOsThumbnail(photo.docId, maxPx)?.let { applyEdits(it, photo) } }
                val bmp = osThumb ?: safeDecode {
                    decodePhoto(
                        source, photo, targetMaxPx = maxPx, minPreviewPx = 240, rgb565 = true,
                        ticket = DecodeScheduler.Ticket(priority),
                    )
                } ?: return null
                thumbCache.insert(bmp, key, bmp.allocationByteCount)
                writeJpeg(bmp, diskFile, 82)
                return bmp
            }
            // The photo on screen doesn't queue behind the grid's thumbnails for a place.
            if (priority == DecodePriority.GRID) thumbGate.withPermit { make() } else make()
        }

    /** Gives a photo decoded for the screen its grid thumbnail too, so the grid never decodes it again. */
    private fun storeThumbnailFrom(key: String, bmp: Bitmap) {
        val file = File(thumbDir, "$key.jpg")
        if (file.exists()) return
        runCatching {
            val scale = 360f / maxOf(bmp.width, bmp.height)
            val small = if (scale < 1f) {
                Bitmap.createScaledBitmap(bmp, maxOf(1, (bmp.width * scale).toInt()), maxOf(1, (bmp.height * scale).toInt()), true)
            } else {
                bmp
            }
            writeJpeg(small, file, 82)
            if (small !== bmp) small.recycle()
        }
    }

    private fun writeJpeg(bmp: Bitmap, file: File, quality: Int) {
        runCatching {
            val tmp = File(file.parentFile, file.name + ".tmp")
            FileOutputStream(tmp).use { out -> bmp.compress(Bitmap.CompressFormat.JPEG, quality, out) }
            if (!tmp.renameTo(file)) tmp.delete()
        }
        if (file.parentFile == thumbDir && thumbWrites.incrementAndGet() % 100 == 0) scope.launch { trimThumbDir() }
    }

    suspend fun loadViewerBitmap(
        source: PhotoSource,
        photo: PhotoWithCull,
        targetMaxPx: Int = 2048,
        isPrefetch: Boolean = false,
    ): Bitmap? = withContext(Dispatchers.IO) {
        val key = "${cacheKey(source.rootUri, photo)}@$targetMaxPx"
        viewerCache.value(key)?.let { return@withContext it }
        val gate = if (isPrefetch) prefetchGate else viewerGate
        gate.withPermit {
            viewerCache.value(key)?.let { return@withPermit it }
            val bmp = safeDecode {
                decodePhoto(
                    source, photo, targetMaxPx = targetMaxPx, minPreviewPx = 1200, rgb565 = false,
                    ticket = DecodeScheduler.Ticket(if (isPrefetch) DecodePriority.PREFETCH else DecodePriority.SCREEN),
                )
            } ?: return@withPermit null
            viewerCache.insert(bmp, key, bmp.allocationByteCount)
            bmp
        }
    }

    /**
     * The culling screen's picture: decoded as for the viewer, then scaled to fit the screen exactly (a landscape photo
     * on a portrait phone needs ~1080 × 720, 3 MB, not the 2048-3000 px the viewer keeps). Prefetches run two at a time.
     */
    suspend fun loadCullBitmap(
        source: PhotoSource,
        photo: PhotoWithCull,
        isPrefetch: Boolean = false,
    ): Bitmap? {
        val key = cullKey(source, photo)
        cullCache.value(key)?.let { return it }
        val priority = if (isPrefetch) DecodePriority.PREFETCH else DecodePriority.SCREEN
        val job = synchronized(cullJobs) {
            val existing = cullJobs[key]?.takeIf { it.result.isActive }
            if (existing != null) {
                existing.waiters++
                slowDecodes.raise(existing.ticket, priority)
                existing
            } else {
                val ticket = DecodeScheduler.Ticket(priority)
                val created = CullJob(ticket, scope.async { decodeCull(source, photo, key, ticket) })
                cullJobs[key] = created
                created.result.invokeOnCompletion {
                    synchronized(cullJobs) { if (cullJobs[key] === created) cullJobs.remove(key) }
                }
                created
            }
        }
        try {
            return job.result.await()
        } finally {
            synchronized(cullJobs) {
                // Nobody wants it any more: drop it if it still waits for a place, let a running decode finish into the cache.
                if (--job.waiters == 0 && !job.ticket.started) job.result.cancel()
            }
        }
    }

    private suspend fun decodeCull(source: PhotoSource, photo: PhotoWithCull, key: String, ticket: DecodeScheduler.Ticket): Bitmap? {
        cullCache.value(key)?.let { return it }
        val metrics = context.resources.displayMetrics
        val boxW = metrics.widthPixels.coerceAtLeast(320)
        val boxH = metrics.heightPixels.coerceAtLeast(320)
        val diskFile = File(cullDir, "$key.jpg")
        if (diskFile.exists()) {
            val cached = safeDecode { BitmapFactory.decodeFile(diskFile.absolutePath) }
            if (cached != null) {
                diskFile.setLastModified(System.currentTimeMillis())
                cullCache.insert(cached, key, cached.allocationByteCount)
                return cached
            }
        }
        val started = SystemClock.elapsedRealtime()
        val decoded = safeDecode {
            decodePhoto(source, photo, targetMaxPx = maxOf(boxW, boxH), minPreviewPx = 1200, rgb565 = false, ticket = ticket)
        } ?: return null
        val bmp = safeDecode { fitInto(decoded, boxW, boxH) } ?: decoded
        cullCache.insert(bmp, key, bmp.allocationByteCount)
        val took = SystemClock.elapsedRealtime() - started
        // Only what was slow to make is worth keeping on disk (embedded previews decode in tens of ms).
        if (took > 250) writeJpeg(bmp, diskFile, 90)
        storeThumbnailFrom(cacheKey(source.rootUri, photo), bmp)
        Log.d("RawBoyCull", "${photo.fileName}: ${bmp.width}x${bmp.height} in $took ms${if (ticket.priority == DecodePriority.PREFETCH) " (prefetch)" else ""}")
        return bmp
    }

    private fun cullKey(source: PhotoSource, photo: PhotoWithCull): String {
        val metrics = context.resources.displayMetrics
        return "${cacheKey(source.rootUri, photo)}@cull${metrics.widthPixels.coerceAtLeast(320)}x${metrics.heightPixels.coerceAtLeast(320)}"
    }

    /** Keeps the disk copies of slow culling pictures under ~300 MB, oldest used first. */
    private fun trimCullDir() {
        val files = cullDir.listFiles() ?: return
        var total = files.sumOf { it.length() }
        if (total <= 300L * 1024 * 1024) return
        for (f in files.sortedBy { it.lastModified() }) {
            if (total <= 200L * 1024 * 1024) break
            total -= f.length()
            f.delete()
        }
    }

    /** True when the culling picture for [photo] is already in memory (for the timing log). */
    fun hasCullBitmap(source: PhotoSource, photo: PhotoWithCull): Boolean =
        cullCache.value(cullKey(source, photo)) != null

    private fun fitInto(bitmap: Bitmap, boxW: Int, boxH: Int): Bitmap {
        val scale = minOf(boxW.toFloat() / bitmap.width, boxH.toFloat() / bitmap.height)
        if (scale >= 0.9f) return bitmap
        val w = (bitmap.width * scale).toInt().coerceAtLeast(1)
        val h = (bitmap.height * scale).toInt().coerceAtLeast(1)
        val scaled = Bitmap.createScaledBitmap(bitmap, w, h, true)
        if (scaled !== bitmap) bitmap.recycle()
        return scaled
    }

    /**
     * Decodes a sharp high-resolution bitmap (up to 4096 px, safe for Android's GPU texture limit)
     * on demand when the user zooms in. Not stored in the shared LRU so it doesn't evict neighbours.
     */
    suspend fun loadFullResBitmap(
        source: PhotoSource,
        photo: PhotoWithCull,
        maxPx: Int = 4096,
    ): Bitmap? = withContext(Dispatchers.IO) {
        viewerGate.withPermit {
            safeDecode {
                decodePhoto(
                    source, photo, targetMaxPx = maxPx, minPreviewPx = 2560, rgb565 = false,
                    ticket = DecodeScheduler.Ticket(DecodePriority.SCREEN),
                )
            }
        }
    }

    suspend fun loadDetails(source: PhotoSource, photo: PhotoWithCull, previewBitmap: Bitmap?): PhotoDetails =
        withContext(Dispatchers.IO) {
            val exif = readExif(source, photo)
            val camera = ExifFormat.camera(
                exif?.getAttribute(ExifInterface.TAG_MAKE),
                exif?.getAttribute(ExifInterface.TAG_MODEL),
            )
            val lens = exif?.getAttribute(ExifInterface.TAG_LENS_MODEL)?.trim()?.ifEmpty { null }
            val shutter = exif?.getAttributeDouble(ExifInterface.TAG_EXPOSURE_TIME, 0.0)
                ?.takeIf { it > 0 }?.let { ExifFormat.shutter(it) }
            val aperture = exif?.getAttributeDouble(ExifInterface.TAG_F_NUMBER, 0.0)
                ?.takeIf { it > 0 }?.let { ExifFormat.aperture(it) }
            val iso = exif?.getAttributeInt(ExifInterface.TAG_PHOTOGRAPHIC_SENSITIVITY, 0)
                ?.takeIf { it > 0 }?.let { ExifFormat.iso(it) }
            val exposure = listOfNotNull(shutter, aperture, iso).joinToString(" · ").ifEmpty { null }

            val focal = exif?.getAttributeDouble(ExifInterface.TAG_FOCAL_LENGTH, 0.0)?.takeIf { it > 0 }
            val focal35 = exif?.getAttributeInt(ExifInterface.TAG_FOCAL_LENGTH_IN_35MM_FILM, 0)
                ?.takeIf { it > 0 }?.toDouble()
            val focalStr = ExifFormat.focalLength(focal, focal35)

            val date = photo.captureDate
                ?: exif?.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)
                ?: exif?.getAttribute(ExifInterface.TAG_DATETIME)

            val w = exif?.getAttributeInt(ExifInterface.TAG_IMAGE_WIDTH, 0)?.takeIf { it > 0 } ?: previewBitmap?.width
            val h = exif?.getAttributeInt(ExifInterface.TAG_IMAGE_LENGTH, 0)?.takeIf { it > 0 } ?: previewBitmap?.height
            val dims = if (w != null && h != null) "$w × $h" else null

            val hist = previewBitmap?.let { runCatching { computeHistogram(it) }.getOrNull() }
            PhotoDetails(
                camera = camera,
                lens = lens,
                exposure = exposure,
                focalLength = focalStr,
                date = date,
                dimensions = dims,
                fileSize = ExifFormat.fileSize(photo.size),
                histogram = hist,
            )
        }

    fun clearMemory() {
        thumbCache.removeAll()
        viewerCache.removeAll()
        cullCache.removeAll()
    }

    private inline fun safeDecode(block: () -> Bitmap?): Bitmap? =
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (_: OutOfMemoryError) {
            clearMemory()
            null
        } catch (_: Throwable) {
            null
        }

    private fun pairedDisplayDocId(photo: PhotoWithCull): String? {
        if (photo.companionDocIds.isEmpty()) return null
        val names = photo.companionNames.split('\n')
        val ids = photo.companionDocIds.split('\n')
        for (i in ids.indices) {
            val id = ids[i]
            val name = names.getOrNull(i) ?: continue
            if (id.isNotEmpty() && PhotoFileType.of(name) == PhotoFileType.DISPLAY) return id
        }
        return null
    }

    /** The photo as the app shows it: decoded, then turned and cropped as its edits say. */
    private suspend fun decodePhoto(
        source: PhotoSource,
        photo: PhotoWithCull,
        targetMaxPx: Int,
        minPreviewPx: Int,
        rgb565: Boolean,
        ticket: DecodeScheduler.Ticket,
    ): Bitmap? = decodeUnedited(source, photo, targetMaxPx, minPreviewPx, rgb565, ticket)?.let { applyEdits(it, photo) }

    /** [bitmap] turned by [photo]'s turn on top of its own orientation, then cropped. Recycles [bitmap] when replaced. */
    fun applyEdits(bitmap: Bitmap, photo: PhotoWithCull): Bitmap {
        if (!photo.hasEdits) return bitmap
        val turn = photo.turn
        var out = if (turn != Orientation.UP) applyOrientation(bitmap, turn.exif) else bitmap
        val c = photo.crop?.insideFrame ?: return out
        val x = (c.left * out.width).roundToInt().coerceIn(0, out.width - 1)
        val y = (c.top * out.height).roundToInt().coerceIn(0, out.height - 1)
        val w = (c.width * out.width).roundToInt().coerceIn(1, out.width - x)
        val h = (c.height * out.height).roundToInt().coerceIn(1, out.height - y)
        if (x == 0 && y == 0 && w == out.width && h == out.height) return out
        val cropped = Bitmap.createBitmap(out, x, y, w, h)
        if (cropped !== out) out.recycle()
        out = cropped
        return out
    }

    /**
     * The photo turned as its edits say but not cropped: what the crop tool draws its frame on. Not cached (it is
     * made once each time the tool opens).
     */
    suspend fun loadUncroppedBitmap(source: PhotoSource, photo: PhotoWithCull, maxPx: Int = 2048): Bitmap? =
        withContext(Dispatchers.IO) {
            viewerGate.withPermit {
                safeDecode {
                    decodePhoto(
                        source, photo.copy(editCrop = null), targetMaxPx = maxPx, minPreviewPx = 1200, rgb565 = false,
                        ticket = DecodeScheduler.Ticket(DecodePriority.SCREEN),
                    )
                }
            }
        }

    /** The orientation the file itself records (EXIF 1..8): a raw's own, not its embedded preview's. */
    suspend fun fileOrientation(source: PhotoSource, photo: PhotoWithCull): Int = withContext(Dispatchers.IO) {
        if (PhotoFileType.of(photo.fileName) == PhotoFileType.RAW) {
            val raw = runCatching {
                source.openByteSource(photo.docId, photo.size)?.use { EmbeddedPreviews.rawOrientation(it) }
            }.getOrNull()
            if (raw != null && raw in 1..8) return@withContext raw
        }
        readExif(source, photo)?.getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)?.takeIf { it in 1..8 } ?: 1
    }

    /** All the EXIF tags ImageIO's Android counterpart can read from [photo], as (group, name, value), for the
     *  All metadata list. */
    suspend fun allMetadata(source: PhotoSource, photo: PhotoWithCull): List<MetadataTag> = withContext(Dispatchers.IO) {
        val exif = readExif(source, photo) ?: return@withContext emptyList()
        MetadataTags.read(exif)
    }

    /** Camera, lens and ISO of [photo] for rename templates. */
    data class RenameFacts(val camera: String?, val lens: String?, val iso: Int?)

    suspend fun renameFacts(source: PhotoSource, photo: PhotoWithCull): RenameFacts = withContext(Dispatchers.IO) {
        val exif = readExif(source, photo)
        RenameFacts(
            camera = ExifFormat.camera(exif?.getAttribute(ExifInterface.TAG_MAKE), exif?.getAttribute(ExifInterface.TAG_MODEL)),
            lens = exif?.getAttribute(ExifInterface.TAG_LENS_MODEL)?.trim()?.ifEmpty { null },
            iso = exif?.getAttributeInt(ExifInterface.TAG_PHOTOGRAPHIC_SENSITIVITY, 0)?.takeIf { it > 0 },
        )
    }

    private suspend fun decodeUnedited(
        source: PhotoSource,
        photo: PhotoWithCull,
        targetMaxPx: Int,
        minPreviewPx: Int,
        rgb565: Boolean,
        ticket: DecodeScheduler.Ticket,
    ): Bitmap? {
        val type = PhotoFileType.of(photo.fileName)
        if (type == PhotoFileType.VIDEO) {
            return decodeVideoFrame(source, photo.docId, targetMaxPx)
        }
        if (type == PhotoFileType.RAW) {
            // #3 If RAW + JPEG pair exists, decode the paired JPEG for preview (20x faster than demosaicing).
            pairedDisplayDocId(photo)?.let { jpegDocId ->
                fastGate.withPermit { decodeViaImageDecoder(source, jpegDocId, targetMaxPx) }?.let { return it }
            }

            var smallFallback: Pair<ByteArray, Int>? = null
            var rawRgbThumb: app.rawboy.viewer.core.RawRgbThumbnail? = null
            var rawOrientation = 0
            fastGate.withPermit { source.openByteSource(photo.docId, photo.size)?.use { bs ->
                val preview = EmbeddedPreviews.find(bs)
                if (preview != null) {
                    rawOrientation = preview.rawOrientation
                    val effectiveOrientation = effectivePreviewOrientation(preview)
                    if (maxOf(preview.width, preview.height) >= minPreviewPx) {
                        return decodeJpegBytes(preview.jpeg(bs), targetMaxPx, rgb565, effectiveOrientation)
                    } else if (maxOf(preview.width, preview.height) >= 160) {
                        smallFallback = preview.jpeg(bs) to effectiveOrientation
                    }
                } else {
                    // #1 Fast uncompressed TIFF/DNG IFD0 RGB thumbnail (~2 ms) for grid thumbnails.
                    if (rgb565) {
                        rawRgbThumb = EmbeddedPreviews.findUncompressedRgbThumbnail(bs)
                    }
                    rawOrientation = rawRgbThumb?.orientation ?: EmbeddedPreviews.rawOrientation(bs)
                }
                Unit
            } }
            if (rawRgbThumb != null && rgb565) {
                decodeRawRgbThumbnail(rawRgbThumb!!)?.let { return it }
            }
            if (smallFallback != null && rgb565) {
                return decodeJpegBytes(smallFallback!!.first, targetMaxPx, rgb565 = true, smallFallback!!.second)
            }
            // Fallback for phone DNGs without a large embedded JPEG: Android ImageDecoder
            // Note: Android's ImageDecoder/SkRawCodec does NOT apply TIFF IFD0 Orientation to DNGs.
            val decoded = slowDecodes.run(ticket) { decodeViaImageDecoder(source, photo.docId, targetMaxPx) }
            if (decoded != null) {
                val ori = if (rawOrientation > 1) {
                    rawOrientation
                } else {
                    readExif(source, photo)?.getAttributeInt(
                        ExifInterface.TAG_ORIENTATION,
                        ExifInterface.ORIENTATION_NORMAL,
                    ) ?: ExifInterface.ORIENTATION_NORMAL
                }
                return if (ori > 1) applyOrientation(decoded, ori) else decoded
            }
            return smallFallback?.let { decodeJpegBytes(it.first, targetMaxPx, rgb565, it.second) }
        }
        return decodeViaImageDecoder(source, photo.docId, targetMaxPx)
    }

    private fun decodeRawRgbThumbnail(thumb: app.rawboy.viewer.core.RawRgbThumbnail): Bitmap? {
        val count = thumb.width * thumb.height
        val pixels = IntArray(count)
        val src = thumb.rgbBytes
        var s = 0
        for (i in 0 until count) {
            val r = src[s].toInt() and 0xFF
            val g = src[s + 1].toInt() and 0xFF
            val b = src[s + 2].toInt() and 0xFF
            pixels[i] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
            s += 3
        }
        val bmp = Bitmap.createBitmap(pixels, thumb.width, thumb.height, Bitmap.Config.ARGB_8888)
        return if (thumb.orientation > 1) applyOrientation(bmp, thumb.orientation) else bmp
    }

    private fun decodeVideoFrame(source: PhotoSource, docId: String, targetMaxPx: Int): Bitmap? {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(context, source.uriForShare(docId))
            retriever.getScaledFrameAtTime(
                1_000_000L,
                MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                targetMaxPx,
                targetMaxPx,
            ) ?: retriever.getScaledFrameAtTime(
                0L,
                MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                targetMaxPx,
                targetMaxPx,
            )
        } catch (_: Throwable) {
            null
        } finally {
            runCatching { retriever.release() }
        }
    }

    /**
     * Many cameras (Sony ARW, Nikon NEF, Canon CR2/CR3, DNG) store Orientation=1 (Normal) inside the
     * embedded JPEG while placing the actual portrait rotation (6/8) in the RAW's IFD0/CMT1.
     * Prefer the JPEG's orientation only when it actually rotates (> 1); otherwise use rawOrientation.
     */
    private fun effectivePreviewOrientation(preview: app.rawboy.viewer.core.EmbeddedPreview): Int = when {
        preview.jpegOrientation > 1 -> preview.jpegOrientation
        preview.rawOrientation > 1 -> preview.rawOrientation
        else -> 0
    }

    private fun decodeJpegBytes(
        jpeg: ByteArray,
        targetMaxPx: Int,
        rgb565: Boolean,
        knownOrientation: Int = 0,
    ): Bitmap? {
        val orientation = if (knownOrientation > 1) {
            knownOrientation
        } else {
            runCatching {
                ExifInterface(ByteArrayInputStream(jpeg)).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL,
                )
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        }

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, bounds)
        val longest = maxOf(bounds.outWidth, bounds.outHeight)
        var sample = 1
        while (longest / (sample * 2) >= targetMaxPx) sample *= 2

        val opts = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = if (rgb565) Bitmap.Config.RGB_565 else Bitmap.Config.ARGB_8888
        }
        val raw = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, opts) ?: return null
        return applyOrientation(raw, orientation)
    }

    private fun decodeViaImageDecoder(source: PhotoSource, docId: String, targetMaxPx: Int): Bitmap? =
        runCatching {
            val src = ImageDecoder.createSource(context.contentResolver, source.uriForShare(docId))
            ImageDecoder.decodeBitmap(src) { decoder, info, _ ->
                val longest = maxOf(info.size.width, info.size.height)
                if (longest > targetMaxPx && longest > 0) {
                    val scale = targetMaxPx.toFloat() / longest.toFloat()
                    decoder.setTargetSize(
                        maxOf(1, (info.size.width * scale).toInt()),
                        maxOf(1, (info.size.height * scale).toInt()),
                    )
                }
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }.getOrNull()

    private fun readExif(source: PhotoSource, photo: PhotoWithCull): ExifInterface? =
        runCatching {
            source.openInputStream(photo.docId)?.use { ExifInterface(it) }
        }.getOrNull()

    private fun computeHistogram(bitmap: Bitmap): Histogram {
        val maxSide = 256
        val longest = maxOf(bitmap.width, bitmap.height)
        val scaled = if (longest > maxSide) {
            val s = maxSide.toFloat() / longest
            Bitmap.createScaledBitmap(bitmap, maxOf(1, (bitmap.width * s).toInt()), maxOf(1, (bitmap.height * s).toInt()), false)
        } else {
            bitmap
        }
        val pixels = IntArray(scaled.width * scaled.height)
        scaled.getPixels(pixels, 0, scaled.width, 0, 0, scaled.width, scaled.height)
        if (scaled !== bitmap) scaled.recycle()
        return Histogram.fromArgb(pixels)
    }

    private fun applyOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> {
                matrix.setRotate(180f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.setRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.setRotate(-90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
            else -> return bitmap
        }
        val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        if (rotated !== bitmap) bitmap.recycle()
        return rotated
    }

    private fun cacheKey(rootUri: String, photo: PhotoWithCull): String {
        val raw = "v3|$rootUri|${photo.relPath}|${photo.size}|${photo.mtime}${photo.editKey}"
        val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray())
        return digest.take(12).joinToString("") { "%02x".format(it) }
    }

    companion object {
        private fun memoryBudgetBytes(context: Context): Int {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val classMb = am.memoryClass.coerceAtLeast(64)
            return (classMb * 1024 * 1024) / 4
        }
    }
}
