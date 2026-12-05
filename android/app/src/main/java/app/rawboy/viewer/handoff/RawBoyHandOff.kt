package app.rawboy.viewer.handoff

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import androidx.core.content.FileProvider
import app.rawboy.viewer.imaging.ImageRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import app.rawboy.viewer.core.PhotoFileType
import app.rawboy.viewer.core.ShareChoice
import app.rawboy.viewer.core.ShareChooser
import app.rawboy.viewer.data.BatchDao
import app.rawboy.viewer.data.BatchEntity
import app.rawboy.viewer.data.BatchItemEntity
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.sources.PhotoSource

enum class AutoImportMode(val raw: String, val label: String) {
    LOOKS("looks", "Looks"),
    FILM("film", "Film"),
    AS_IS("asis", "As is");

    companion object {
        fun fromRaw(raw: String): AutoImportMode = entries.firstOrNull { it.raw == raw } ?: LOOKS
    }
}

/**
 * Hand-off to the real Android RawBoy apps (`lexusag/RawBoy`):
 * - RawBoy Pro (`app.rawboy`): accepts `ACTION_VIEW` / `ACTION_SEND` for one photo.
 * - RawBoy Auto (`app.rawboy.auto`): accepts `ACTION_SEND` and `ACTION_SEND_MULTIPLE` with `EXTRA_STREAM`
 *   for a batch of raws, JPEGs, HEICs, PNGs, TIFFs.
 *
 * Uses `ClipData` + `FLAG_GRANT_READ_URI_PERMISSION` so RawBoy reads SAF URIs directly without copying.
 */
class RawBoyHandOff(
    private val context: Context,
    private val batchDao: BatchDao,
) {
    fun isRawBoyInstalled(): Boolean = isInstalled(PKG_RAWBOY)
    fun isRawBoyAutoInstalled(): Boolean = isInstalled(PKG_RAWBOY_AUTO)

    /** Collects URIs to send: raws by default, plus paired JPEGs when [includeJpegs] is true. */
    fun collectUris(source: PhotoSource, photos: List<PhotoWithCull>, includeJpegs: Boolean): List<Pair<Uri, String>> {
        val out = ArrayList<Pair<Uri, String>>(photos.size)
        for (p in photos) {
            out.add(source.uriForShare(p.docId) to PhotoFileType.mimeTypeFor(p.relPath))
            if (includeJpegs && p.companionDocIds.isNotEmpty()) {
                val names = p.companionNames.split('\n')
                val ids = p.companionDocIds.split('\n')
                for (i in ids.indices) {
                    val id = ids[i]
                    val name = names.getOrNull(i) ?: continue
                    if (id.isNotEmpty() && PhotoFileType.of(name) == PhotoFileType.DISPLAY) {
                        out.add(source.uriForShare(id) to PhotoFileType.mimeTypeFor(name))
                    }
                }
            }
        }
        return out
    }

    /** Sends the first photo to RawBoy Pro (`app.rawboy`), matching Mac's Send to RawBoy Pro behaviour. */
    suspend fun sendToRawBoy(source: PhotoSource, photos: List<PhotoWithCull>): Boolean {
        val first = photos.firstOrNull() ?: return false
        val uri = source.uriForShare(first.docId)
        val mime = PhotoFileType.mimeTypeFor(first.relPath)
        val intent = Intent(Intent.ACTION_SEND).apply {
            setPackage(PKG_RAWBOY)
            type = mime
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri("photo", uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val launched = launchIntent(intent)
        if (launched) recordBatch("rawboy", "edit", listOf(first))
        return launched
    }

    /** Sends [photos] as a batch to RawBoy Auto (`app.rawboy.auto`). */
    suspend fun sendToRawBoyAuto(
        source: PhotoSource,
        photos: List<PhotoWithCull>,
        mode: AutoImportMode,
        includeJpegs: Boolean,
    ): Boolean {
        val items = collectUris(source, photos, includeJpegs)
        if (items.isEmpty()) return false
        val uris = ArrayList<Uri>(items.map { it.first })
        val mime = if (items.map { it.second }.distinct().size == 1) items[0].second else "image/*"

        val intent = if (uris.size == 1) {
            Intent(Intent.ACTION_SEND).apply {
                setPackage(PKG_RAWBOY_AUTO)
                type = mime
                putExtra(Intent.EXTRA_STREAM, uris[0])
                putExtra(EXTRA_IMPORT_MODE, mode.raw)
                clipData = ClipData.newRawUri("photo", uris[0])
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        } else {
            Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                setPackage(PKG_RAWBOY_AUTO)
                type = mime
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                putExtra(EXTRA_IMPORT_MODE, mode.raw)
                clipData = buildClipData(uris)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        }
        val launched = launchIntent(intent)
        if (launched) recordBatch("rawboy_auto", mode.raw, photos)
        return launched
    }

    /**
     * The system Share sheet. A raw goes as the JPEG beside it, or as a JPEG rendered from its preview, unless
     * [rawOriginals] asks for the raw file itself (see [ShareChooser]).
     */
    suspend fun shareSystem(
        source: PhotoSource,
        photos: List<PhotoWithCull>,
        rawOriginals: Boolean,
        images: ImageRepository,
    ): Boolean {
        val items = withContext(Dispatchers.IO) { shareItems(source, photos, rawOriginals, images) }
        if (items.isEmpty()) return false
        val uris = ArrayList<Uri>(items.map { it.first })
        val base = if (uris.size == 1) {
            Intent(Intent.ACTION_SEND).apply {
                type = items[0].second
                putExtra(Intent.EXTRA_STREAM, uris[0])
                clipData = ClipData.newRawUri("photo", uris[0])
            }
        } else {
            Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                type = if (items.map { it.second }.distinct().size == 1) items[0].second else "*/*"
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                clipData = buildClipData(uris)
            }
        }.apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(base, "Share photos").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val launched = launchIntent(chooser)
        if (launched) recordBatch("share", "share", photos)
        return launched
    }

    /** The Share sheet for JPEGs made in the app (exports), from copies in the cache. */
    suspend fun shareJpegs(jpegs: List<Pair<String, ByteArray>>): Boolean {
        val uris = withContext(Dispatchers.IO) {
            val dir = File(context.cacheDir, "share")
            dir.deleteRecursively()
            dir.mkdirs()
            jpegs.mapNotNull { (name, bytes) ->
                runCatching {
                    val f = File(dir, name)
                    f.writeBytes(bytes)
                    FileProvider.getUriForFile(context, "${context.packageName}.share", f)
                }.getOrNull()
            }
        }
        if (uris.isEmpty()) return false
        val base = if (uris.size == 1) {
            Intent(Intent.ACTION_SEND).apply {
                type = "image/jpeg"
                putExtra(Intent.EXTRA_STREAM, uris[0])
                clipData = ClipData.newRawUri("photo", uris[0])
            }
        } else {
            Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                type = "image/jpeg"
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
                clipData = buildClipData(uris)
            }
        }.apply { addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        return launchIntent(Intent.createChooser(base, "Share photos").apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) })
    }

    private suspend fun shareItems(
        source: PhotoSource,
        photos: List<PhotoWithCull>,
        rawOriginals: Boolean,
        images: ImageRepository,
    ): List<Pair<Uri, String>> {
        val dir = File(context.cacheDir, "share")
        dir.deleteRecursively()
        val used = HashSet<String>()
        val out = ArrayList<Pair<Uri, String>>(photos.size)
        for (p in photos) {
            when (val c = ShareChooser.choose(p.fileName, p.companionDocIds, p.companionNames, rawOriginals)) {
                ShareChoice.Original -> out.add(source.uriForShare(p.docId) to PhotoFileType.mimeTypeFor(p.relPath))
                is ShareChoice.PairedPicture -> out.add(source.uriForShare(c.docId) to PhotoFileType.mimeTypeFor(c.name))
                ShareChoice.RenderedJpeg -> {
                    val bmp = images.loadViewerBitmap(source, p, RENDER_MAX_PX)
                    val file = bmp?.let { renderJpeg(it, dir, p.fileName, used) }
                    if (file != null) {
                        out.add(FileProvider.getUriForFile(context, "${context.packageName}.share", file) to "image/jpeg")
                    } else {
                        // Nothing to render from: send the raw rather than nothing.
                        out.add(source.uriForShare(p.docId) to PhotoFileType.mimeTypeFor(p.relPath))
                    }
                }
            }
        }
        return out
    }

    private fun renderJpeg(bmp: Bitmap, dir: File, fileName: String, used: MutableSet<String>): File? =
        runCatching {
            dir.mkdirs()
            val stem = fileName.substringBeforeLast('.')
            var name = "$stem.jpg"
            var n = 2
            while (!used.add(name.lowercase())) name = "$stem-${n++}.jpg"
            val f = File(dir, name)
            FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it) }
            f
        }.getOrNull()

    private fun buildClipData(uris: List<Uri>): ClipData {
        val clip = ClipData.newRawUri("photos", uris.first())
        for (i in 1 until uris.size) clip.addItem(ClipData.Item(uris[i]))
        return clip
    }

    private fun launchIntent(intent: Intent): Boolean =
        runCatching {
            context.startActivity(intent)
            true
        }.getOrDefault(false)

    @Suppress("DEPRECATION")
    private fun isInstalled(pkg: String): Boolean =
        runCatching {
            if (android.os.Build.VERSION.SDK_INT >= 33) {
                context.packageManager.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
            } else {
                context.packageManager.getPackageInfo(pkg, 0)
            }
            true
        }.getOrDefault(false)

    private suspend fun recordBatch(target: String, mode: String, photos: List<PhotoWithCull>) {
        val batchId = batchDao.insertBatch(BatchEntity(target = target, mode = mode))
        batchDao.insertItems(photos.map { BatchItemEntity(batchId = batchId, photoId = it.id) })
    }

    companion object {
        /** Long edge of a JPEG rendered from a raw for sharing (the viewer's large preview). */
        private const val RENDER_MAX_PX = 3000
        private const val JPEG_QUALITY = 92
        const val PKG_RAWBOY = "app.rawboy"
        const val PKG_RAWBOY_AUTO = "app.rawboy.auto"
        const val EXTRA_IMPORT_MODE = "app.rawboy.extra.IMPORT_MODE"
    }
}
