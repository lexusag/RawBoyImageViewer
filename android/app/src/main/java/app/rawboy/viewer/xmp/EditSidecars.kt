package app.rawboy.viewer.xmp

import app.rawboy.viewer.core.CropRect
import app.rawboy.viewer.core.DevelopEdits
import app.rawboy.viewer.core.DevelopGeometry
import app.rawboy.viewer.core.Orientation
import app.rawboy.viewer.core.PhotoGroup
import app.rawboy.viewer.core.PhotoGroups
import app.rawboy.viewer.core.XmpSidecar
import app.rawboy.viewer.data.EditDao
import app.rawboy.viewer.data.EditEntity
import app.rawboy.viewer.data.PhotoDao
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.sources.PhotoSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Turns and crops in the photo's XMP sidecars, as the Mac app keeps them: `tiff:Orientation` is the photo's whole
 * orientation (as Lightroom keeps it), and a crop (or a sidecar that already holds RawBoy's edits) also gets RawBoy's
 * `rawboy:Develop` geometry with its turn, so RawBoy opens the photo the same way. Unlike ratings, these are written at
 * once: they are edits, not culling, and the Mac app writes them as they are made.
 */
class EditSidecars(
    private val photoDao: PhotoDao,
    private val editDao: EditDao,
) {
    private fun sidecarKey(parentDir: String, name: String) = "${parentDir.lowercase()}/${name.lowercase()}"

    private fun group(p: PhotoWithCull) = PhotoGroup(
        stem = PhotoGroups.stem(p.fileName),
        main = p.fileName,
        companions = p.companionNames.split('\n').filter { it.isNotEmpty() },
        sidecars = p.sidecarNames.split('\n').filter { it.isNotEmpty() },
    )

    /**
     * Saves [turn] (on top of the file's own [fileOrientation]) and [crop] for [photo] in the database, then in its
     * sidecars where the folder can be written. Returns whether the sidecars were written (false in the media library,
     * where the edit stays in the app).
     */
    suspend fun save(
        source: PhotoSource,
        photo: PhotoWithCull,
        turn: Orientation,
        crop: CropRect?,
        fileOrientation: suspend () -> Int,
    ): Boolean = withContext(Dispatchers.IO) {
        val c = crop?.takeUnless { it.isFull }
        if (turn == Orientation.UP && c == null) editDao.delete(photo.id)
        else editDao.upsert(EditEntity(photoId = photo.id, orientation = turn.exif, crop = c?.encode()))
        if (!source.canEdit) return@withContext false

        val files = source.listFiles().filter { !it.isDirectory && PhotoGroups.isSidecar(it.name) }
            .associateBy { sidecarKey(it.parentDir, it.name) }
        val whole = Orientation.fromExif(fileOrientation()).then(turn).exif
        val existing = photo.sidecarNames.split('\n').filter { it.isNotEmpty() }.toMutableSet()
        var ok = true
        for (name in PhotoGroups.sidecarNamesToWrite(group(photo))) {
            val entry = files[sidecarKey(photo.folderPath, name)]
            val old = entry?.let { source.readText(it.docId) }
            // Nothing to record and no sidecar yet: don't make one.
            if (old == null && turn == Orientation.UP && c == null) continue
            val text = runCatching {
                var t = XmpSidecar.writeOrientation(old, if (turn == Orientation.UP) null else whole)
                val develop = old?.let { XmpSidecar.readDevelop(it) }
                if (c != null || develop != null) {
                    val before = develop?.let { DevelopEdits.geometry(it) } ?: DevelopGeometry()
                    // RawBoy straightened it: its frame isn't the plain turned photo, so its crop stays RawBoy's.
                    val geometry = before.copy(
                        rotation = turn.quarterTurns,
                        mirrored = turn.mirrored,
                        crop = if (before.isStraightened) before.crop else c ?: CropRect.FULL,
                    )
                    t = XmpSidecar.writeDevelop(t, DevelopEdits.write(develop, geometry))
                }
                t
            }.getOrNull()
            if (text == null) {
                ok = false
                continue
            }
            if (text == old) continue
            if (source.writeText(name, entry?.docId, text, parentDir = photo.folderPath) == null) ok = false
            else existing.add(name)
        }
        if (existing.joinToString("\n") != photo.sidecarNames) {
            photoDao.updateSidecarNames(photo.id, existing.sorted().joinToString("\n"))
        }
        ok
    }

    /**
     * Reads turns and crops from the sidecars of [photos] that have none in the app yet (a folder's first open, or the
     * first since turns came to the app): RawBoy's geometry when there is one, else `tiff:Orientation` against the
     * file's own. Returns how many photos got one.
     */
    suspend fun seed(
        source: PhotoSource,
        photos: List<PhotoWithCull>,
        fileOrientation: suspend (PhotoWithCull) -> Int,
    ): Int = withContext(Dispatchers.IO) {
        val candidates = photos.filter { it.editOrientation == null && it.sidecarNames.isNotEmpty() }
        if (candidates.isEmpty()) return@withContext 0
        val files = source.listFiles().filter { !it.isDirectory && PhotoGroups.isSidecar(it.name) }
            .associateBy { sidecarKey(it.parentDir, it.name) }
        var seeded = 0
        for (p in candidates) {
            for (name in p.sidecarNames.split('\n').filter { it.isNotEmpty() }) {
                val entry = files[sidecarKey(p.folderPath, name)] ?: continue
                val text = source.readText(entry.docId) ?: continue
                val geometry = XmpSidecar.readDevelop(text)?.let { DevelopEdits.geometry(it) }
                val sidecarOrientation = XmpSidecar.readOrientation(text)
                val (turn, crop) = when {
                    geometry != null -> geometry.orientation to geometry.crop.takeUnless { geometry.isStraightened || it.isFull }
                    sidecarOrientation != null -> Orientation.delta(fileOrientation(p), sidecarOrientation) to null
                    else -> continue
                }
                if (turn != Orientation.UP || crop != null) {
                    editDao.upsert(EditEntity(photoId = p.id, orientation = turn.exif, crop = crop?.encode()))
                    seeded++
                }
                break
            }
        }
        seeded
    }
}
