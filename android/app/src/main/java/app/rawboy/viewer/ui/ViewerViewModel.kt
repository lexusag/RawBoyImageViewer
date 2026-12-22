package app.rawboy.viewer.ui

import android.Manifest
import android.app.Application
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.rawboy.viewer.core.CaptureDate
import app.rawboy.viewer.core.CropMath
import app.rawboy.viewer.core.CropRect
import app.rawboy.viewer.core.ExportOptions
import app.rawboy.viewer.core.Orientation
import app.rawboy.viewer.core.PhotoGroup
import app.rawboy.viewer.core.RenameContext
import app.rawboy.viewer.core.RenameItem
import app.rawboy.viewer.core.RenamePlan
import app.rawboy.viewer.core.RenameReplace
import app.rawboy.viewer.core.SlideFraming
import app.rawboy.viewer.core.Bursts
import app.rawboy.viewer.core.CullDecision
import app.rawboy.viewer.core.CullMark
import app.rawboy.viewer.core.CullScope
import app.rawboy.viewer.core.CullSession
import app.rawboy.viewer.core.after
import app.rawboy.viewer.core.Flag
import app.rawboy.viewer.core.FlagFilter
import app.rawboy.viewer.core.NaturalOrder
import app.rawboy.viewer.core.PhotoFileType
import app.rawboy.viewer.core.PhotoGroups
import app.rawboy.viewer.core.PhotoOrder
import app.rawboy.viewer.core.PhotoSort
import app.rawboy.viewer.core.PrefetchPlan
import app.rawboy.viewer.core.Rating
import app.rawboy.viewer.data.CullEntity
import app.rawboy.viewer.data.PhotoEntity
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.data.SourceEntity
import app.rawboy.viewer.data.StartupMode
import app.rawboy.viewer.data.ViewerDatabase
import app.rawboy.viewer.data.ViewerPrefs
import app.rawboy.viewer.data.ViewerSettings
import app.rawboy.viewer.handoff.AutoImportMode
import app.rawboy.viewer.handoff.RawBoyHandOff
import app.rawboy.viewer.imaging.ExportWriter
import app.rawboy.viewer.imaging.ImageRepository
import app.rawboy.viewer.imaging.MetadataTag
import app.rawboy.viewer.imaging.MetadataTags
import app.rawboy.viewer.sources.FileTransfer
import app.rawboy.viewer.sources.LocalSafSource
import app.rawboy.viewer.sources.MediaStoreSource
import app.rawboy.viewer.sources.PhotoSource
import app.rawboy.viewer.xmp.ConflictResolution
import app.rawboy.viewer.xmp.EditSidecars
import app.rawboy.viewer.xmp.XmpConflict
import app.rawboy.viewer.xmp.XmpSyncResult
import app.rawboy.viewer.xmp.XmpSyncService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class UndoEntry(val before: List<CullEntity>)

/** A culling session as the screen shows it: a snapshot of photo ids, where it is, and what was decided. */
data class CullUiState(
    val scope: CullScope,
    /** The subfolder (relative path, "" = the top) this pass is limited to; null = every folder. */
    val folder: String? = null,
    val ids: List<Long>,
    val index: Int,
    val picks: Int = 0,
    val rejects: Int = 0,
    val skipped: Int = 0,
    val rated: Int = 0,
    val canUndo: Boolean = false,
    /** Bumped on every undo, so the screen can bring the photo back in. */
    val undoCount: Int = 0,
    /** Where a resumed pass picked up (0 = from the start). */
    val resumedAt: Int = 0,
    /** Runs of photos shot within a second of each other, as index ranges into [ids]. */
    val bursts: List<IntRange> = emptyList(),
) {
    val total: Int get() = ids.size
    val isFinished: Boolean get() = index >= ids.size
    val currentId: Long? get() = ids.getOrNull(index)
    val nextId: Long? get() = ids.getOrNull(index + 1)

    /** The rest of the current photo's burst, from it on (two or more photos), or null. */
    val burstAhead: List<Long>?
        get() {
            val run = Bursts.at(bursts, index) ?: return null
            return if (run.last > index) ids.subList(index, run.last + 1) else null
        }
}

data class ViewerUiState(
    val sources: List<SourceEntity> = emptyList(),
    val activeSource: SourceEntity? = null,
    val allPhotos: List<PhotoWithCull> = emptyList(),
    val visiblePhotos: List<PhotoWithCull> = emptyList(),
    val filter: FlagFilter = FlagFilter.ALL,
    val minStars: Int = 0,
    val filterCounts: Map<FlagFilter, Int> = emptyMap(),
    val unsyncedXmpCount: Int = 0,
    val binnedCount: Int = 0,
    val selectedIds: Set<Long> = emptySet(),
    val collapsedFolders: Set<String> = emptySet(),
    val viewerPhotoId: Long? = null,
    val isScanning: Boolean = false,
    val statusMessage: String? = null,
    val canUndo: Boolean = false,
    val prefsLoaded: Boolean = false,
    val prefs: ViewerPrefs = ViewerPrefs(),
    val rawBoyInstalled: Boolean = false,
    val rawBoyAutoInstalled: Boolean = false,
    val pendingConflicts: List<XmpConflict>? = null,
    val pendingConflictTargets: List<PhotoWithCull> = emptyList(),
    val xmpResult: XmpSyncResult? = null,
    val showAutoSendSheet: Boolean = false,
    val autoSendTargets: List<PhotoWithCull> = emptyList(),
    val showSettings: Boolean = false,
    val showHelp: Boolean = false,
    val pendingDeleteTargets: List<PhotoWithCull> = emptyList(),
    val pendingMediaStoreDeleteUris: List<Uri>? = null,
    val cull: CullUiState? = null,
    /** The photos of the collage being made (empty = the collage editor is closed). */
    val collageTargets: List<PhotoWithCull> = emptyList(),
    /** The slideshow playing (null = none). */
    val slideshow: SlideshowRequest? = null,
    /** The photos side by side in Compare (empty = closed). */
    val compareIds: List<Long> = emptyList(),
    /** Photos waiting for the export sheet, rename dialog, or copy / move sheet (empty = closed). */
    val exportTargets: List<PhotoWithCull> = emptyList(),
    val renameTargets: List<PhotoWithCull> = emptyList(),
    val transferTargets: List<PhotoWithCull> = emptyList(),
    /** Whether the copy / move sheet opened on Move. */
    val transferMove: Boolean = false,
    /** The photo in the crop tool (null = closed). */
    val cropPhotoId: Long? = null,
    /** The photo whose All metadata list is open (null = closed). */
    val metadataPhotoId: Long? = null,
    /** A long job's progress line ("Exporting 3 of 10"), or null. */
    val progress: String? = null,
)

/** A slideshow of [photos] starting at [start]. */
data class SlideshowRequest(val photos: List<PhotoWithCull>, val start: Int)

class ViewerViewModel(application: Application) : AndroidViewModel(application) {
    private val db = ViewerDatabase.get(application)
    private val sourceDao = db.sourceDao()
    private val photoDao = db.photoDao()
    private val cullDao = db.cullDao()
    private val settings = ViewerSettings(application)
    val images = ImageRepository(application)
    val handOff = RawBoyHandOff(application, db.batchDao())
    private val xmpSync = XmpSyncService(photoDao, cullDao)
    private val editSidecars = EditSidecars(photoDao, db.editDao())
    private val exportWriter = ExportWriter(application, images)
    private val transfer = FileTransfer(application)

    private val _state = MutableStateFlow(
        ViewerUiState(
            rawBoyInstalled = handOff.isRawBoyInstalled(),
            rawBoyAutoInstalled = handOff.isRawBoyAutoInstalled(),
        )
    )
    val state: StateFlow<ViewerUiState> = _state.asStateFlow()

    private val _activePhotoSource = MutableStateFlow<PhotoSource?>(null)
    val activePhotoSource: StateFlow<PhotoSource?> = _activePhotoSource.asStateFlow()

    private val undoStack = ArrayDeque<UndoEntry>()
    private var observeJob: Job? = null
    private var scanJob: Job? = null
    private var prefetchJob: Job? = null

    // Culling: the session moves at once (the screen must never wait for the database); its writes and undos run
    // one after another on [cullOps], each pushing or popping the rows of the photos it changed as they were before.
    private var cullSession: CullSession<Unit>? = null
    private val cullOps = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private val cullBefore = ArrayDeque<List<CullEntity>>()
    private val _cullRequests = MutableSharedFlow<CullDecision>(extraBufferCapacity = 8)

    /** Decisions asked for by keys (volume, keyboard) outside the culling screen's own gestures. */
    val cullRequests: SharedFlow<CullDecision> = _cullRequests.asSharedFlow()

    init {
        viewModelScope.launch(Dispatchers.IO) {
            for (op in cullOps) runCatching { op() }
        }
        viewModelScope.launch {
            sourceDao.observeAll().collect { sources ->
                _state.update { it.copy(sources = sources) }
            }
        }
        viewModelScope.launch {
            settings.prefs.collect { prefs ->
                _state.update { s ->
                    val sorted = sortAndFilter(s.allPhotos, s.filter, s.minStars, prefs.sort, prefs.groupBySubfolders, prefs.sortDescending)
                    s.copy(prefs = prefs, visiblePhotos = sorted)
                }
            }
        }
        viewModelScope.launch {
            val prefs = settings.prefs.first()
            images.setThumbnailLimit(prefs.thumbnailCacheMb)
            _state.update { it.copy(prefs = prefs, prefsLoaded = true) }
            when (prefs.startupMode) {
                StartupMode.CUSTOM -> {
                    val uri = prefs.defaultFolderUri ?: prefs.lastFolderUri
                    if (uri != null) openUri(uri) else if (hasMediaPermission()) openPicturesGallery()
                }
                StartupMode.PICTURES -> {
                    if (hasMediaPermission()) openPicturesGallery()
                    else prefs.lastFolderUri?.let { openUri(it) }
                }
                StartupMode.LAST -> {
                    val uri = prefs.lastFolderUri
                    if (uri != null) openUri(uri) else if (hasMediaPermission()) openPicturesGallery()
                }
            }
        }
    }

    fun hasMediaPermission(): Boolean {
        val app = getApplication<Application>()
        return if (Build.VERSION.SDK_INT >= 33) {
            ContextCompat.checkSelfPermission(app, Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(app, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        }
    }

    fun openSource(source: SourceEntity) {
        if (source.rootUri == MediaStoreSource.ROOT_URI) {
            openPicturesGallery()
        } else {
            openFolder(Uri.parse(source.rootUri), persistPermission = false)
        }
    }

    private fun openUri(uriStr: String) {
        if (uriStr == MediaStoreSource.ROOT_URI) {
            if (hasMediaPermission()) openPicturesGallery()
        } else {
            runCatching { openFolder(Uri.parse(uriStr), persistPermission = false) }
        }
    }

    fun openPicturesGallery() {
        scanJob?.cancel()
        scanJob = viewModelScope.launch {
            val app = getApplication<Application>()
            val mediaSource = MediaStoreSource(app)
            _activePhotoSource.value = mediaSource
            settings.setLastFolder(MediaStoreSource.ROOT_URI)

            val existing = sourceDao.findByUri(MediaStoreSource.ROOT_URI)
            val sourceId = if (existing != null) {
                sourceDao.touch(existing.id, mediaSource.label)
                existing.id
            } else {
                sourceDao.upsert(
                    SourceEntity(
                        kind = "mediastore",
                        rootUri = MediaStoreSource.ROOT_URI,
                        label = mediaSource.label,
                        canWrite = false,
                    )
                )
            }
            val sourceEntity = sourceDao.findById(sourceId) ?: return@launch
            _state.update {
                it.copy(
                    activeSource = sourceEntity,
                    selectedIds = emptySet(),
                    collapsedFolders = emptySet(),
                    viewerPhotoId = null,
                    isScanning = true,
                    rawBoyInstalled = handOff.isRawBoyInstalled(),
                    rawBoyAutoInstalled = handOff.isRawBoyAutoInstalled(),
                )
            }
            observeSource(sourceId)
            scanSource(sourceEntity, mediaSource)
        }
    }

    fun openFolder(treeUri: Uri, persistPermission: Boolean = true) {
        scanJob?.cancel()
        scanJob = viewModelScope.launch {
            val app = getApplication<Application>()
            if (persistPermission) {
                val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                runCatching { app.contentResolver.takePersistableUriPermission(treeUri, flags) }
                    .onFailure {
                        runCatching {
                            app.contentResolver.takePersistableUriPermission(
                                treeUri,
                                Intent.FLAG_GRANT_READ_URI_PERMISSION,
                            )
                        }
                    }
            }

            val saf = LocalSafSource(app, treeUri)
            _activePhotoSource.value = saf
            settings.setLastFolder(treeUri.toString())

            val existing = sourceDao.findByUri(treeUri.toString())
            val sourceId = if (existing != null) {
                sourceDao.touch(existing.id, saf.label)
                existing.id
            } else {
                sourceDao.upsert(SourceEntity(kind = "local_saf", rootUri = treeUri.toString(), label = saf.label))
            }
            val sourceEntity = sourceDao.findById(sourceId) ?: return@launch
            _state.update {
                it.copy(
                    activeSource = sourceEntity,
                    selectedIds = emptySet(),
                    collapsedFolders = emptySet(),
                    viewerPhotoId = null,
                    isScanning = true,
                    rawBoyInstalled = handOff.isRawBoyInstalled(),
                    rawBoyAutoInstalled = handOff.isRawBoyAutoInstalled(),
                )
            }

            observeSource(sourceId)
            scanSource(sourceEntity, saf)
        }
    }

    private fun observeSource(sourceId: Long) {
        observeJob?.cancel()
        closeCull()
        observeJob = viewModelScope.launch {
            photoDao.observeActiveForSource(sourceId).collect { photos ->
                val ratings = photos.map { Rating(it.effectiveStars, Flag.fromDb(it.effectiveFlag)) }
                val counts = FlagFilter.counts(ratings)
                val unsynced = photos.count { it.needsXmpWrite }
                val binned = withContext(Dispatchers.IO) { photoDao.countBinnedForSource(sourceId) }
                _state.update { s ->
                    val visible = sortAndFilter(photos, s.filter, s.minStars, s.prefs.sort, descending = s.prefs.sortDescending)
                    s.copy(
                        allPhotos = photos,
                        visiblePhotos = visible,
                        filterCounts = counts,
                        unsyncedXmpCount = unsynced,
                        binnedCount = binned,
                    )
                }
            }
        }
    }

    private suspend fun scanSource(sourceEntity: SourceEntity, saf: PhotoSource) {
        withContext(Dispatchers.IO) {
            val entries = saf.listFiles().filter { !it.isDirectory }
            val byDir = entries.groupBy { it.parentDir }

            val existingRows = photoDao.getAllForSource(sourceEntity.id)
            val existingByRel = existingRows.associateBy { it.relPath.lowercase() }
            val existingByFingerprint = existingRows.groupBy { it.size to it.mtime }
            val matchedIds = HashSet<Long>(entries.size)
            val toUpsert = ArrayList<PhotoEntity>(entries.size)

            for ((parentDir, dirEntries) in byDir) {
                val byLower = dirEntries.associateBy { it.name.lowercase() }
                val groups = PhotoGroups.group(dirEntries.map { it.name })

                for (g in groups) {
                    val mainEntry = byLower[g.main.lowercase()] ?: continue
                    val relPath = if (parentDir.isEmpty()) g.main else "$parentDir/${g.main}"
                    val compIds = g.companions.mapNotNull { byLower[it.lowercase()]?.docId }
                    val prev = existingByRel[relPath.lowercase()]
                        ?: existingByFingerprint[mainEntry.size to mainEntry.mtime]
                            ?.singleOrNull { it.id !in matchedIds }

                    if (prev != null) matchedIds.add(prev.id)
                    toUpsert.add(
                        PhotoEntity(
                            id = prev?.id ?: 0L,
                            sourceId = sourceEntity.id,
                            relPath = relPath,
                            docId = mainEntry.docId,
                            companionNames = g.companions.joinToString("\n"),
                            companionDocIds = compIds.joinToString("\n"),
                            sidecarNames = g.sidecars.joinToString("\n"),
                            size = mainEntry.size,
                            mtime = mainEntry.mtime,
                            captureDate = prev?.captureDate ?: PhotoOrder.fileDate(mainEntry.mtime),
                            groupKey = if (parentDir.isEmpty()) g.stem.lowercase() else "${parentDir.lowercase()}/${g.stem.lowercase()}",
                            inBin = false,
                            orphanedAt = null,
                        )
                    )
                }
            }

            // Single batched transaction instead of N individual upserts (avoids 1,000x Room Flow storms).
            toUpsert.chunked(400).forEach { chunk ->
                val ids = photoDao.upsertAll(chunk)
                matchedIds.addAll(ids)
            }

            // Chunk IN(:ids) to stay well below SQLite's 999 bind-parameter limit.
            val now = System.currentTimeMillis()
            val missingIds = existingRows
                .filter { it.id !in matchedIds && !it.inBin && it.orphanedAt == null }
                .map { it.id }
            missingIds.chunked(400).forEach { chunk ->
                photoDao.markOrphaned(chunk, now)
            }
            // Photos we binned whose file is no longer in _bin (folder or files deleted by hand) are gone.
            val binNames = saf.listBinNames()
            if (binNames != null) {
                existingRows
                    .filter { it.inBin && it.orphanedAt == null && it.id !in matchedIds }
                    .filter { it.relPath.substringAfterLast('/').lowercase() !in binNames }
                    .map { it.id }
                    .chunked(400)
                    .forEach { photoDao.markOrphaned(it, now) }
            }
            photoDao.purgeOldOrphans(now - 30L * 86_400_000L)

            // Seed ratings from existing XMP sidecars on first open of this folder
            if (!sourceEntity.seededFromXmp) {
                val currentPhotos = photoDao.observeActiveForSource(sourceEntity.id).first()
                xmpSync.seedFromExistingSidecars(saf, currentPhotos)
                sourceDao.markSeeded(sourceEntity.id)
            }
            // Turns and crops from the sidecars, once per folder (the Mac app keeps them there).
            if (!settings.editsSeeded(sourceEntity.id)) {
                val currentPhotos = photoDao.observeActiveForSource(sourceEntity.id).first()
                runCatching { editSidecars.seed(saf, currentPhotos) { images.fileOrientation(saf, it) } }
                settings.setEditsSeeded(sourceEntity.id)
            }

            _state.update { it.copy(isScanning = false) }

            // Backfill exact EXIF capture dates in batches off the main thread
            val allEntities = photoDao.getAllForSource(sourceEntity.id).filter { !it.inBin && it.orphanedAt == null }
            val dateUpdates = ArrayList<PhotoEntity>(64)
            for (p in allEntities) {
                val date = runCatching {
                    saf.openByteSource(p.docId, p.size)?.use { bs -> CaptureDate.find(bs) }
                }.getOrNull()
                if (date != null && date != p.captureDate) {
                    dateUpdates.add(p.copy(captureDate = date))
                    if (dateUpdates.size >= 100) {
                        photoDao.upsertAll(dateUpdates)
                        dateUpdates.clear()
                    }
                }
            }
            if (dateUpdates.isNotEmpty()) {
                photoDao.upsertAll(dateUpdates)
            }
        }
    }

    fun refreshFolder() {
        val src = _state.value.activeSource ?: return
        val saf = _activePhotoSource.value ?: return
        scanJob?.cancel()
        scanJob = viewModelScope.launch {
            _state.update { it.copy(isScanning = true) }
            scanSource(src, saf)
        }
    }

    fun setFilter(filter: FlagFilter) {
        _state.update { s ->
            s.copy(filter = filter, visiblePhotos = sortAndFilter(s.allPhotos, filter, s.minStars, s.prefs.sort, descending = s.prefs.sortDescending))
        }
    }

    fun setMinStars(minStars: Int) {
        val next = if (_state.value.minStars == minStars) 0 else minStars
        _state.update { s ->
            s.copy(minStars = next, visiblePhotos = sortAndFilter(s.allPhotos, s.filter, next, s.prefs.sort, descending = s.prefs.sortDescending))
        }
    }

    fun setSortOrder(sort: PhotoSort, descending: Boolean) {
        viewModelScope.launch { settings.setSortOrder(sort, descending) }
    }

    fun openViewer(photoId: Long) {
        _state.update { it.copy(viewerPhotoId = photoId) }
    }

    fun closeViewer() {
        _state.update { it.copy(viewerPhotoId = null) }
    }

    fun toggleSelect(photoId: Long) {
        _state.update { s ->
            val next = if (photoId in s.selectedIds) s.selectedIds - photoId else s.selectedIds + photoId
            s.copy(selectedIds = next)
        }
    }

    fun selectAllVisible() {
        _state.update { s -> s.copy(selectedIds = s.visiblePhotos.map { it.id }.toSet()) }
    }

    fun clearSelection() {
        _state.update { it.copy(selectedIds = emptySet()) }
    }

    fun toggleFolderCollapsed(folder: String) {
        _state.update { s ->
            val next = if (folder in s.collapsedFolders) s.collapsedFolders - folder else s.collapsedFolders + folder
            s.copy(collapsedFolders = next)
        }
    }

    fun setAllFoldersCollapsed(collapsed: Boolean) {
        _state.update { s ->
            val next = if (collapsed) s.visiblePhotos.map { it.folderPath }.toSet() else emptySet()
            s.copy(collapsedFolders = next)
        }
    }

    fun toggleSelectFolder(folder: String) {
        _state.update { s ->
            val ids = s.visiblePhotos.filter { it.folderPath == folder }.map { it.id }.toSet()
            if (ids.isEmpty()) return@update s
            val allSelected = ids.all { it in s.selectedIds }
            val next = if (allSelected) s.selectedIds - ids else s.selectedIds + ids
            s.copy(selectedIds = next)
        }
    }

    fun ratePhotos(photoIds: List<Long>, stars: Int) {
        if (photoIds.isEmpty()) return
        viewModelScope.launch(Dispatchers.IO) {
            val before = photoIds.map { id -> cullDao.get(id) ?: CullEntity(photoId = id) }
            val currentRatings = before.map { Rating(it.stars, Flag.fromDb(it.flag)) }
            val updatedRatings = Rating.withStars(currentRatings, stars)
            val now = System.currentTimeMillis()
            val after = before.zip(updatedRatings) { prev, r ->
                prev.copy(stars = r.stars, flag = r.flag?.dbValue ?: 0, updatedAt = now)
            }
            pushUndo(before)
            cullDao.upsertAll(after)
        }
    }

    fun flagPhotos(photoIds: List<Long>, flag: Flag?) {
        if (photoIds.isEmpty()) return
        viewModelScope.launch(Dispatchers.IO) {
            val before = photoIds.map { id -> cullDao.get(id) ?: CullEntity(photoId = id) }
            val now = System.currentTimeMillis()
            val after = if (flag == null) {
                before.map { it.copy(flag = 0, updatedAt = now) }
            } else {
                val currentRatings = before.map { Rating(it.stars, Flag.fromDb(it.flag)) }
                val updatedRatings = Rating.withFlag(currentRatings, flag)
                before.zip(updatedRatings) { prev, r ->
                    prev.copy(stars = r.stars, flag = r.flag?.dbValue ?: 0, updatedAt = now)
                }
            }
            pushUndo(before)
            cullDao.upsertAll(after)
        }
    }

    fun undo() {
        val entry = undoStack.removeLastOrNull() ?: return
        _state.update { it.copy(canUndo = undoStack.isNotEmpty()) }
        viewModelScope.launch(Dispatchers.IO) {
            cullDao.upsertAll(entry.before)
        }
    }

    private fun pushUndo(before: List<CullEntity>) {
        if (undoStack.size >= 50) undoStack.removeFirst()
        undoStack.addLast(UndoEntry(before))
        _state.update { it.copy(canUndo = true) }
    }

    fun prefetchAround(index: Int, forward: Boolean = true) {
        val saf = _activePhotoSource.value ?: return
        val list = _state.value.visiblePhotos
        val order = PrefetchPlan.order(index, list.size, forward, ahead = 3, behind = 1)
        prefetchJob?.cancel()
        prefetchJob = viewModelScope.launch(Dispatchers.IO) {
            for (i in order) {
                val p = list.getOrNull(i) ?: continue
                if (PhotoFileType.of(p.fileName) == PhotoFileType.VIDEO) continue
                images.loadViewerBitmap(saf, p, isPrefetch = true)
            }
        }
    }

    // --- Culling ---

    /** Photos a culling session over [scope] would go through, in the grid's order (videos left out). */
    fun cullCandidates(scope: CullScope, s: ViewerUiState = _state.value, folder: String? = null): List<PhotoWithCull> =
        sortAndFilter(s.allPhotos, FlagFilter.ALL, 0, s.prefs.sort, descending = s.prefs.sortDescending)
            .filter { PhotoFileType.of(it.fileName) != PhotoFileType.VIDEO }
            .filter { folder == null || it.folderPath == folder }
            .filter { scope.includes(Rating(it.effectiveStars, Flag.fromDb(it.effectiveFlag))) }

    /** The folders with photos to cull in [scope], with their counts, in the grid's folder order. */
    fun cullFolders(scope: CullScope, s: ViewerUiState = _state.value): List<Pair<String, Int>> =
        cullCandidates(scope, s).groupingBy { it.folderPath }.eachCount().toList()

    /** Resume key part: a pass over one folder resumes separately from the pass over all of them. */
    private fun resumeKey(scope: CullScope, folder: String?) = if (folder == null) scope.name else "${scope.name}|$folder"

    /**
     * Starts a culling pass over [scope], limited to [folder] (a relative path, "" = the top; null = every folder). It resumes at the photo the last pass over this scope and folder was left on,
     * unless [fromStart]: for Unflagged, decided photos are gone anyway, so this skips the ones skipped before.
     */
    fun startCull(scope: CullScope, fromStart: Boolean = false, folder: String? = null) {
        val candidates = cullCandidates(scope, folder = folder)
        if (candidates.isEmpty()) {
            showStatus("No ${scope.label.lowercase()} photos to cull")
            return
        }
        val ids = candidates.map { it.id }
        val bursts = Bursts.runs(candidates.map { it.captureDate })
        val sourceId = _state.value.activeSource?.id
        viewModelScope.launch {
            val resumeId = if (fromStart || sourceId == null) null else settings.cullResume(sourceId, resumeKey(scope, folder))
            val start = resumeId?.let { ids.indexOf(it) }?.takeIf { it > 0 } ?: 0
            val session = CullSession<Unit>(ids, start)
            cullSession = session
            cullOps.trySend { cullBefore.clear() }
            _state.update {
                it.copy(
                    cull = CullUiState(scope = scope, folder = folder, ids = ids, index = start, resumedAt = start, bursts = bursts),
                    viewerPhotoId = null,
                )
            }
            prefetchCull()
        }
    }

    /** Starts the open pass again from its first photo (decisions made stay). */
    fun restartCull() {
        val session = cullSession ?: return
        session.restart()
        cullOps.trySend { cullBefore.clear() }
        _state.update { s -> s.copy(cull = s.cull?.copy(resumedAt = 0)) }
        publishCull(session)
        prefetchCull()
    }

    fun closeCull() {
        cullSession = null
        _state.update { it.copy(cull = null) }
    }

    /** Asks the culling screen to make [decision] with its animation (volume keys). */
    fun requestCullDecision(decision: CullDecision) {
        _cullRequests.tryEmit(decision)
    }

    /** Records [decision] for the photo on screen and moves on. Swipes set the flag, never toggle it. */
    fun cullDecide(decision: CullDecision, stars: Int = 0) {
        val session = cullSession ?: return
        val step = session.decide(decision, Unit, stars) ?: return
        afterCullStep(session, step.marks)
    }

    /** Records a run of decisions at once (a burst's best picked, the others rejected or kept). */
    fun cullDecideRun(marks: List<CullMark>) {
        val session = cullSession ?: return
        val step = session.decideRun(marks, Unit) ?: return
        afterCullStep(session, step.marks)
    }

    private fun afterCullStep(session: CullSession<Unit>, marks: List<CullMark>) {
        publishCull(session)
        prefetchCull()
        cullOps.trySend {
            val before = ArrayList<CullEntity>()
            val now = System.currentTimeMillis()
            for (m in marks) {
                if (m.decision == CullDecision.SKIP) continue
                val prev = cullDao.get(m.photoId) ?: CullEntity(photoId = m.photoId, updatedAt = 0L)
                before.add(prev)
                val r = Rating(prev.stars, Flag.fromDb(prev.flag)).after(m.decision, m.stars)
                val flag = r.flag?.dbValue ?: 0
                if (flag != prev.flag || r.stars != prev.stars) {
                    cullDao.upsert(prev.copy(stars = r.stars, flag = flag, updatedAt = now))
                }
            }
            cullBefore.addLast(before)
        }
    }

    /** Takes the last culling step back: its photos return with the ratings they had. */
    fun cullUndo() {
        val session = cullSession ?: return
        session.undo() ?: return
        publishCull(session, undone = true)
        prefetchCull()
        cullOps.trySend {
            val before = cullBefore.removeLastOrNull()
            if (!before.isNullOrEmpty()) cullDao.upsertAll(before)
        }
    }

    private fun publishCull(session: CullSession<Unit>, undone: Boolean = false) {
        _state.update { s ->
            val c = s.cull ?: return@update s
            s.copy(
                cull = c.copy(
                    index = session.index,
                    picks = session.picks,
                    rejects = session.rejects,
                    skipped = session.skipped,
                    rated = session.rated,
                    canUndo = session.canUndo,
                    undoCount = if (undone) c.undoCount + 1 else c.undoCount,
                ),
            )
        }
        // Remember where the pass is, so leaving and coming back carries on there.
        val sourceId = _state.value.activeSource?.id ?: return
        val cull = _state.value.cull ?: return
        val at = session.current
        viewModelScope.launch { settings.setCullResume(sourceId, resumeKey(cull.scope, cull.folder), at) }
    }

    /** Loads the next 6 photos (and the one before) at screen size, two at a time, nearest first. */
    private fun prefetchCull() {
        val saf = _activePhotoSource.value ?: return
        val session = cullSession ?: return
        val byId = _state.value.allPhotos.associateBy { it.id }
        val order = PrefetchPlan.order(session.index, session.total, forward = true, ahead = 6, behind = 1)
        val current = session.current?.let { byId[it] }
        prefetchJob?.cancel()
        prefetchJob = viewModelScope.launch(Dispatchers.IO) {
            coroutineScope {
                // The photo on screen and its neighbours at once: the decoder serves the nearest first.
                current?.let { launch { images.loadCullBitmap(saf, it) } }
                order.mapNotNull { i -> byId[session.ids[i]] }
                    .map { p -> async { images.loadCullBitmap(saf, p, isPrefetch = true) } }
                    .awaitAll()
            }
        }
    }

    /** Moves every reject of the folder to `_bin` and ends the session (its undo can't follow files). */
    fun finishCullMovingRejects() {
        closeCull()
        moveRejectsToBin()
    }

    // --- XMP on-demand write (default conflict resolution: KEEP_XMP / phone loses) ---

    fun requestWriteXmp(selectionOnly: Boolean = false) {
        val saf = _activePhotoSource.value ?: return
        val s = _state.value
        val targets = if (selectionOnly && s.selectedIds.isNotEmpty()) {
            s.allPhotos.filter { it.id in s.selectedIds && it.needsXmpWrite }
        } else {
            s.allPhotos.filter { it.needsXmpWrite }
        }
        if (targets.isEmpty()) {
            showStatus("All ratings are already in XMP")
            return
        }
        viewModelScope.launch {
            val conflicts = xmpSync.findConflicts(saf, targets)
            if (conflicts.isNotEmpty()) {
                _state.update { it.copy(pendingConflicts = conflicts, pendingConflictTargets = targets) }
            } else {
                val res = xmpSync.writeRatings(saf, targets, ConflictResolution.KEEP_XMP)
                _state.update { it.copy(xmpResult = res) }
            }
        }
    }

    fun resolveXmpConflicts(resolution: ConflictResolution) {
        val saf = _activePhotoSource.value ?: return
        val targets = _state.value.pendingConflictTargets
        _state.update { it.copy(pendingConflicts = null, pendingConflictTargets = emptyList()) }
        viewModelScope.launch {
            val res = xmpSync.writeRatings(saf, targets, resolution)
            _state.update { it.copy(xmpResult = res) }
        }
    }

    fun dismissXmpDialogs() {
        _state.update { it.copy(pendingConflicts = null, pendingConflictTargets = emptyList(), xmpResult = null) }
    }

    // --- Send to RawBoy / RawBoy Auto ---

    fun sendToRawBoy(targets: List<PhotoWithCull>) {
        val saf = _activePhotoSource.value ?: return
        if (targets.isEmpty()) return
        viewModelScope.launch {
            if (_state.value.prefs.writeXmpBeforeSend) {
                xmpSync.writeRatings(saf, targets, ConflictResolution.KEEP_XMP)
            }
            val ok = handOff.sendToRawBoy(saf, targets)
            if (!ok) {
                handOff.shareSystem(saf, targets, _state.value.prefs.shareRawOriginals, images)
            }
        }
    }

    fun openAutoSendSheet(targets: List<PhotoWithCull>) {
        if (targets.isEmpty()) return
        _state.update { it.copy(showAutoSendSheet = true, autoSendTargets = targets) }
    }

    fun dismissAutoSendSheet() {
        _state.update { it.copy(showAutoSendSheet = false, autoSendTargets = emptyList()) }
    }

    fun sendToRawBoyAuto(mode: AutoImportMode, includeJpegs: Boolean) {
        val saf = _activePhotoSource.value ?: return
        val targets = _state.value.autoSendTargets
        dismissAutoSendSheet()
        if (targets.isEmpty()) return
        viewModelScope.launch {
            settings.setLastAutoMode(mode.raw)
            settings.setIncludeJpegsInBatch(includeJpegs)
            if (_state.value.prefs.writeXmpBeforeSend) {
                xmpSync.writeRatings(saf, targets, ConflictResolution.KEEP_XMP)
            }
            val ok = handOff.sendToRawBoyAuto(saf, targets, mode, includeJpegs)
            if (!ok) {
                handOff.shareSystem(saf, targets, _state.value.prefs.shareRawOriginals, images)
            }
        }
    }

    fun shareTargets(targets: List<PhotoWithCull>) {
        val saf = _activePhotoSource.value ?: return
        if (targets.isEmpty()) return
        viewModelScope.launch {
            handOff.shareSystem(saf, targets, _state.value.prefs.shareRawOriginals, images)
        }
    }

    // --- Collage ---

    /** Opens the collage editor on [targets] (2 to [COLLAGE_MAX_PHOTOS] pictures; videos are left out). */
    fun openCollage(targets: List<PhotoWithCull>) {
        val pictures = targets.filter { PhotoFileType.of(it.fileName) != PhotoFileType.VIDEO }
        if (pictures.size < 2) {
            showStatus("Select two or more photos to make a collage")
            return
        }
        if (pictures.size > COLLAGE_MAX_PHOTOS) showStatus("A collage takes up to $COLLAGE_MAX_PHOTOS photos: using the first $COLLAGE_MAX_PHOTOS")
        _state.update { it.copy(collageTargets = pictures.take(COLLAGE_MAX_PHOTOS)) }
    }

    fun closeCollage() = _state.update { it.copy(collageTargets = emptyList()) }

    /** Saves a rendered collage into `_collages`; returns where it went, or null. */
    suspend fun saveCollage(jpeg: ByteArray): String? {
        val src = _activePhotoSource.value ?: return null
        val near = _state.value.collageTargets.firstOrNull()?.folderPath ?: ""
        val saved = src.saveCollage(jpeg, near) ?: return null
        showStatus("Saved collage $saved")
        refreshFolder()
        return saved
    }

    /** Runs a More-menu [action] on [targets] (the viewer's photo, or the grid's selection). */
    fun photoAction(action: PhotoAction, targets: List<PhotoWithCull>) {
        when (action) {
            PhotoAction.SLIDESHOW ->
                if (targets.size > 1) startSlideshow(targets) else startSlideshow(_state.value.visiblePhotos, targets.firstOrNull()?.id)
            PhotoAction.COMPARE -> openCompare(targets)
            PhotoAction.ROTATE_LEFT -> rotate(targets, clockwise = false)
            PhotoAction.ROTATE_RIGHT -> rotate(targets, clockwise = true)
            PhotoAction.CROP -> targets.firstOrNull()?.let { openCrop(it) }
            PhotoAction.EXPORT -> openExport(targets)
            PhotoAction.COPY_TO -> openTransfer(targets, move = false)
            PhotoAction.MOVE_TO -> openTransfer(targets, move = true)
            PhotoAction.RENAME -> openRename(targets)
            PhotoAction.METADATA -> _state.update { it.copy(metadataPhotoId = targets.firstOrNull()?.id) }
        }
    }

    fun closeMetadata() = _state.update { it.copy(metadataPhotoId = null) }

    /** The photo with [id] as the database has it now (edits included). */
    fun photoById(id: Long?): PhotoWithCull? = id?.let { i -> _state.value.allPhotos.firstOrNull { it.id == i } }

    // --- Slideshow ---

    /** Plays [photos] (videos left out) from [startId], or from the first. */
    fun startSlideshow(photos: List<PhotoWithCull>, startId: Long? = null) {
        val pictures = photos.filter { PhotoFileType.of(it.fileName) != PhotoFileType.VIDEO }
        if (pictures.isEmpty()) {
            showStatus("No photos to show")
            return
        }
        val start = pictures.indexOfFirst { it.id == startId }.coerceAtLeast(0)
        _state.update { it.copy(slideshow = SlideshowRequest(pictures, start)) }
    }

    fun closeSlideshow() = _state.update { it.copy(slideshow = null) }

    fun setSlideshowOptions(seconds: Int, shuffle: Boolean, framing: SlideFraming, loop: Boolean) =
        viewModelScope.launch { settings.setSlideshow(seconds, shuffle, framing, loop) }

    // --- Compare ---

    /** Compares 2-4 photos; one photo is compared with the next in the grid. */
    fun openCompare(targets: List<PhotoWithCull>) {
        val pictures = targets.filter { PhotoFileType.of(it.fileName) != PhotoFileType.VIDEO }
        val visible = _state.value.visiblePhotos.filter { PhotoFileType.of(it.fileName) != PhotoFileType.VIDEO }
        val ids = when {
            pictures.size >= 2 -> pictures.take(4).map { it.id }
            pictures.size == 1 -> {
                val i = visible.indexOfFirst { it.id == pictures[0].id }
                listOfNotNull(pictures[0].id, visible.getOrNull(i + 1)?.id)
            }
            else -> emptyList()
        }
        if (ids.size < 2) {
            showStatus("Compare needs two photos")
            return
        }
        if (pictures.size > 4) showStatus("Compare shows up to 4 photos: using the first 4")
        _state.update { it.copy(compareIds = ids) }
    }

    fun setCompareIds(ids: List<Long>) = _state.update { it.copy(compareIds = ids) }
    fun closeCompare() = _state.update { it.copy(compareIds = emptyList()) }

    // --- Turn and crop ---

    /** Turns [targets] a quarter clockwise (or anticlockwise), their crops with them; kept in their sidecars. */
    fun rotate(targets: List<PhotoWithCull>, clockwise: Boolean) {
        val src = _activePhotoSource.value ?: return
        val pictures = targets.filter { PhotoFileType.of(it.fileName) != PhotoFileType.VIDEO }
        if (pictures.isEmpty()) return
        viewModelScope.launch {
            var local = 0
            for (p in pictures) {
                val step = if (clockwise) Orientation.CLOCKWISE else Orientation.ANTICLOCKWISE
                val crop = p.crop?.let { CropMath.rotate(it, if (clockwise) 1 else 3) }
                val wrote = editSidecars.save(src, p, p.turn.then(step), crop) { images.fileOrientation(src, p) }
                if (!wrote) local++
            }
            if (local > 0 && !src.canEdit) showStatus("Turned in the app only: the media library's sidecars can't be written")
        }
    }

    fun openCrop(photo: PhotoWithCull) {
        if (PhotoFileType.of(photo.fileName) == PhotoFileType.VIDEO) return
        _state.update { it.copy(cropPhotoId = photo.id) }
    }

    fun closeCrop() = _state.update { it.copy(cropPhotoId = null) }

    /** Saves [photo]'s turn and crop (null = whole photo) from the crop tool. */
    fun saveCrop(photo: PhotoWithCull, turn: Orientation, crop: CropRect?) {
        val src = _activePhotoSource.value ?: return
        _state.update { it.copy(cropPhotoId = null) }
        val turns = photo.turn.inverse.then(turn).quarterTurns
        val kept = CropMath.afterTool(crop ?: CropRect.FULL, stored = photo.crop ?: CropRect.FULL, quarterTurns = turns)
        viewModelScope.launch {
            val wrote = editSidecars.save(src, photo, turn, kept) { images.fileOrientation(src, photo) }
            if (!wrote && !src.canEdit) showStatus("Cropped in the app only: the media library's sidecars can't be written")
        }
    }

    // --- Export ---

    fun openExport(targets: List<PhotoWithCull>) {
        val pictures = targets.filter { PhotoFileType.of(it.fileName) != PhotoFileType.VIDEO }
        if (pictures.isEmpty()) {
            showStatus("Select photos to export")
            return
        }
        _state.update { it.copy(exportTargets = pictures) }
    }

    fun dismissExport() = _state.update { it.copy(exportTargets = emptyList()) }

    /** Exports the export sheet's photos as JPEGs into `_export`; [share] then opens the Share sheet on them. */
    fun export(options: ExportOptions, share: Boolean) {
        val src = _activePhotoSource.value ?: return
        val targets = _state.value.exportTargets
        _state.update { it.copy(exportTargets = emptyList()) }
        viewModelScope.launch {
            settings.setExport(options)
            var done = 0
            val failed = ArrayList<String>()
            val shared = ArrayList<Pair<String, ByteArray>>()
            for ((i, p) in targets.withIndex()) {
                _state.update { it.copy(progress = "Exporting ${i + 1} of ${targets.size}") }
                val jpeg = exportWriter.jpeg(src, p, options)
                val saved = jpeg?.let {
                    src.saveJpeg(it, ExportOptions.FOLDER_NAME, PhotoGroups.stem(p.fileName), p.folderPath)
                }
                if (saved == null) failed.add(p.fileName) else {
                    done++
                    if (share && jpeg != null) shared.add(saved.substringAfterLast('/') to jpeg)
                }
            }
            _state.update { it.copy(progress = null) }
            showStatus(
                if (failed.isEmpty()) "Exported $done photo${if (done == 1) "" else "s"} to ${ExportOptions.FOLDER_NAME}"
                else "Exported $done; could not export ${failed.joinToString(", ")}",
            )
            if (done > 0) refreshFolder()
            if (shared.isNotEmpty()) handOff.shareJpegs(shared)
        }
    }

    // --- Rename ---

    fun openRename(targets: List<PhotoWithCull>) {
        val src = _activePhotoSource.value ?: return
        if (!src.canEdit) {
            showStatus("Renaming works in a picked folder, not in Pictures & DCIM")
            return
        }
        if (targets.isEmpty()) return
        _state.update { it.copy(renameTargets = targets) }
    }

    fun dismissRename() = _state.update { it.copy(renameTargets = emptyList()) }

    /** What [template] would do to the rename dialog's photos (for its preview), with each photo's context. */
    suspend fun renamePlan(
        template: String,
        start: Int,
        literal: Boolean,
        replace: RenameReplace,
    ): List<RenameItem> = withContext(Dispatchers.IO) {
        val targets = _state.value.renameTargets
        val all = _state.value.allPhotos
        val photos = targets.map { p ->
            val group = PhotoGroup(
                stem = PhotoGroups.stem(p.fileName),
                main = p.fileName,
                companions = p.companionNames.split('\n').filter { it.isNotEmpty() },
                sidecars = p.sidecarNames.split('\n').filter { it.isNotEmpty() },
            )
            group to renameContext(p)
        }
        // Every file name in the photos' folders: what a new name must not take.
        val folders = targets.map { it.folderPath }.toSet()
        val existing = all.filter { it.folderPath in folders }.flatMap { p ->
            listOf(p.fileName) + p.companionNames.split('\n') + p.sidecarNames.split('\n')
        }.filter { it.isNotEmpty() }
        RenamePlan.make(photos, template, start, existing, literal, replace)
    }

    private val renameContexts = HashMap<Long, RenameContext>()

    private suspend fun renameContext(p: PhotoWithCull): RenameContext = renameContexts.getOrPut(p.id) {
        val d = _activePhotoSource.value?.let { images.renameFacts(it, p) }
        RenameContext(
            fileName = p.fileName,
            camera = d?.camera,
            lens = d?.lens,
            iso = d?.iso,
            date = p.captureDate,
            folder = p.folderPath.substringAfterLast('/').ifEmpty { _state.value.activeSource?.label },
        )
    }

    fun rename(template: String, start: Int, literal: Boolean, replace: RenameReplace) {
        val src = _activePhotoSource.value ?: return
        viewModelScope.launch {
            val items = renamePlan(template, start, literal, replace)
            if (!RenamePlan.canApply(items)) return@launch
            val targets = _state.value.renameTargets
            _state.update { it.copy(renameTargets = emptyList(), progress = "Renaming…") }
            val sidecars = withContext(Dispatchers.IO) {
                src.listFiles().filter { !it.isDirectory && PhotoGroups.isSidecar(it.name) }
                    .associateBy { "${it.parentDir.lowercase()}/${it.name.lowercase()}" }
            }
            var done = 0
            val failed = ArrayList<String>()
            for ((item, p) in items.zip(targets)) {
                if (item.status != RenameItem.Status.Ok) continue
                val compIds = p.companionDocIds.split('\n')
                val compNames = p.companionNames.split('\n')
                var ok = true
                for ((old, new) in item.files) {
                    if (old == new) continue
                    val docId = when {
                        old == p.fileName -> p.docId
                        old in compNames -> compIds.getOrNull(compNames.indexOf(old))
                        else -> sidecars["${p.folderPath.lowercase()}/${old.lowercase()}"]?.docId
                    } ?: continue
                    if (src.renameDocument(docId, new) == null) ok = false
                }
                if (ok) done++ else failed.add(p.fileName)
            }
            renameContexts.clear()
            _state.update { it.copy(progress = null) }
            showStatus(if (failed.isEmpty()) "Renamed $done photo${if (done == 1) "" else "s"}" else "Renamed $done; could not rename ${failed.joinToString(", ")}")
            refreshFolder()
        }
    }

    // --- Copy / Move to ---

    fun openTransfer(targets: List<PhotoWithCull>, move: Boolean = false) {
        if (targets.isEmpty()) return
        _state.update { it.copy(transferTargets = targets, transferMove = move) }
    }

    fun dismissTransfer() = _state.update { it.copy(transferTargets = emptyList()) }

    fun destinationLabel(uri: String): String = runCatching { transfer.label(Uri.parse(uri)) }.getOrDefault(uri)

    /** Copies (or moves) the transfer sheet's photos into the folder [treeUri] (from the system picker or the recents). */
    fun transferTo(treeUri: Uri, move: Boolean, persist: Boolean) {
        val src = _activePhotoSource.value ?: return
        val targets = _state.value.transferTargets
        _state.update { it.copy(transferTargets = emptyList()) }
        if (targets.isEmpty()) return
        viewModelScope.launch {
            if (persist) {
                runCatching {
                    getApplication<Application>().contentResolver.takePersistableUriPermission(
                        treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                    )
                }
            }
            settings.addRecentDestination(treeUri.toString())
            val doMove = move && src.canEdit
            val verb = if (doMove) "Moving" else "Copying"
            val result = runCatching {
                transfer.run(src, targets, treeUri, doMove) { i ->
                    _state.update { it.copy(progress = "$verb ${i + 1} of ${targets.size}") }
                }
            }.getOrNull()
            _state.update { it.copy(progress = null) }
            val where = destinationLabel(treeUri.toString())
            showStatus(
                when {
                    result == null -> "Could not reach $where"
                    result.failed.isEmpty() -> "${if (doMove) "Moved" else "Copied"} ${result.done} to $where" +
                        if (result.renamed > 0) " (${result.renamed} numbered: the name was taken)" else ""
                    else -> "${if (doMove) "Moved" else "Copied"} ${result.done}; failed: ${result.failed.joinToString(", ")}"
                },
            )
            if (doMove) refreshFolder()
            if (move && !src.canEdit) showStatus("Copied: moving works in a picked folder, not in Pictures & DCIM")
        }
    }

    // --- All metadata ---

    suspend fun allMetadata(photo: PhotoWithCull): List<MetadataTag> = withContext(Dispatchers.IO) {
        val src = _activePhotoSource.value ?: return@withContext emptyList()
        val exif = images.allMetadata(src, photo)
        val sidecar = photo.sidecarNames.split('\n').firstOrNull { it.isNotEmpty() }?.let { name ->
            src.findChildByName(name, photo.folderPath)?.let { src.readText(it.docId) }
        }
        exif + (sidecar?.let { MetadataTags.readXmp(it) } ?: emptyList())
    }

    // --- Optional _bin move / restore ---

    fun moveRejectsToBin() {
        val saf = _activePhotoSource.value ?: return
        val rejects = _state.value.allPhotos.filter { it.effectiveFlag == Flag.REJECT.dbValue }
        if (rejects.isEmpty()) {
            showStatus("No rejected photos to move")
            return
        }
        viewModelScope.launch(Dispatchers.IO) {
            val moved = saf.moveToBin(rejects.map { it.docId })
            if (moved.isEmpty()) {
                showStatus("Could not move rejects to _bin")
                return@launch
            }
            for (p in rejects) {
                val newId = moved[p.docId] ?: continue
                photoDao.updateBinState(p.id, inBin = true, docId = newId)
            }
            showStatus("Moved ${moved.size} rejects to _bin")
        }
    }

    fun restoreFromBin() {
        val saf = _activePhotoSource.value ?: return
        val sourceId = _state.value.activeSource?.id ?: return
        viewModelScope.launch(Dispatchers.IO) {
            val binned = photoDao.getBinnedForSource(sourceId)
            if (binned.isEmpty()) return@launch
            val restored = saf.restoreFromBin(binned.map { it.docId })
            if (restored.size < binned.size) refreshFolder() // _bin may have been emptied or deleted by hand
            for (p in binned) {
                val newId = restored[p.docId] ?: continue
                photoDao.updateBinState(p.id, inBin = false, docId = newId)
            }
            showStatus("Restored ${restored.size} photos from _bin")
        }
    }

    // --- Direct delete (SAF + MediaStore) ---

    fun requestDelete(targets: List<PhotoWithCull>) {
        val src = _activePhotoSource.value ?: return
        if (targets.isEmpty()) return
        if (src is MediaStoreSource && Build.VERSION.SDK_INT >= 30) {
            val uris = buildList {
                for (p in targets) {
                    add(src.uriForShare(p.docId))
                    p.companionDocIds.split('\n').filter { it.isNotEmpty() }.forEach { add(src.uriForShare(it)) }
                }
            }
            _state.update { it.copy(pendingDeleteTargets = targets, pendingMediaStoreDeleteUris = uris) }
        } else {
            _state.update { it.copy(pendingDeleteTargets = targets, pendingMediaStoreDeleteUris = null) }
        }
    }

    fun dismissDeleteDialog() {
        _state.update { it.copy(pendingDeleteTargets = emptyList(), pendingMediaStoreDeleteUris = null) }
    }

    fun confirmSafDelete() {
        val src = _activePhotoSource.value ?: return
        val targets = _state.value.pendingDeleteTargets
        dismissDeleteDialog()
        if (targets.isEmpty()) return
        viewModelScope.launch(Dispatchers.IO) {
            val docIdsToDelete = ArrayList<String>(targets.size * 2)
            for (p in targets) {
                docIdsToDelete.add(p.docId)
                p.companionDocIds.split('\n').filter { it.isNotEmpty() }.forEach { docIdsToDelete.add(it) }
                // Also delete any existing XMP sidecars belonging to this photo
                for (sidecarName in p.sidecarNames.split('\n').filter { it.isNotEmpty() }) {
                    src.findChildByName(sidecarName, p.folderPath)?.docId?.let { docIdsToDelete.add(it) }
                }
            }
            val deletedDocIds = src.deleteDocuments(docIdsToDelete)
            val deletedPhotos = targets.filter { it.docId in deletedDocIds }
            finalizeDeletedPhotos(deletedPhotos, totalRequested = targets.size)
        }
    }

    fun onMediaStoreDeleteResult(succeeded: Boolean) {
        val targets = _state.value.pendingDeleteTargets
        dismissDeleteDialog()
        if (!succeeded || targets.isEmpty()) return
        viewModelScope.launch(Dispatchers.IO) {
            finalizeDeletedPhotos(targets, totalRequested = targets.size)
        }
    }

    private suspend fun finalizeDeletedPhotos(deletedPhotos: List<PhotoWithCull>, totalRequested: Int) {
        val deletedIds = deletedPhotos.map { it.id }.toSet()
        if (deletedIds.isEmpty()) {
            showStatus("Could not delete selected files")
            return
        }
        val prevVisible = _state.value.visiblePhotos
        val currentViewerId = _state.value.viewerPhotoId
        val nextViewerId = if (currentViewerId != null && currentViewerId in deletedIds) {
            val curIdx = prevVisible.indexOfFirst { it.id == currentViewerId }
            val remaining = prevVisible.filter { it.id !in deletedIds }
            if (remaining.isEmpty()) null
            else remaining[curIdx.coerceIn(0, remaining.lastIndex)].id
        } else {
            currentViewerId
        }

        deletedIds.toList().chunked(400).forEach { chunk ->
            photoDao.deleteByIds(chunk)
        }
        _state.update { s ->
            s.copy(
                selectedIds = s.selectedIds - deletedIds,
                viewerPhotoId = nextViewerId,
            )
        }
        val msg = if (deletedIds.size == totalRequested) {
            "Deleted ${deletedIds.size} ${if (deletedIds.size == 1) "file" else "files"}"
        } else {
            "Deleted ${deletedIds.size} of $totalRequested files"
        }
        showStatus(msg)
    }

    // --- Settings ---

    fun openSettings() = _state.update { it.copy(showSettings = true) }
    fun dismissSettings() = _state.update { it.copy(showSettings = false) }
    fun openHelp() = _state.update { it.copy(showHelp = true) }
    fun dismissHelp() = _state.update { it.copy(showHelp = false) }
    fun setStartupMode(mode: StartupMode) = viewModelScope.launch { settings.setStartupMode(mode) }
    fun setDefaultFolder(treeUri: Uri) = viewModelScope.launch {
        val app = getApplication<Application>()
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        runCatching { app.contentResolver.takePersistableUriPermission(treeUri, flags) }
        settings.setDefaultFolder(treeUri.toString())
        settings.setStartupMode(StartupMode.CUSTOM)
        openFolder(treeUri, persistPermission = false)
    }
    fun setGroupBySubfolders(v: Boolean) = viewModelScope.launch { settings.setGroupBySubfolders(v) }
    fun setAutoAdvance(v: Boolean) = viewModelScope.launch { settings.setAutoAdvance(v) }
    fun setWriteXmpBeforeSend(v: Boolean) = viewModelScope.launch { settings.setWriteXmpBeforeSend(v) }
    fun setShareRawOriginals(v: Boolean) = viewModelScope.launch { settings.setShareRawOriginals(v) }
    fun setIncludeJpegsInBatch(v: Boolean) = viewModelScope.launch { settings.setIncludeJpegsInBatch(v) }
    fun setEnableBin(v: Boolean) = viewModelScope.launch { settings.setEnableBin(v) }
    fun setCullVolumeKeys(v: Boolean) = viewModelScope.launch { settings.setCullVolumeKeys(v) }

    fun setThumbnailCacheMb(mb: Int) {
        images.setThumbnailLimit(mb)
        viewModelScope.launch { settings.setThumbnailCacheMb(mb) }
    }

    /** Bytes the thumbnails take on disk (read off the main thread). */
    suspend fun thumbnailCacheBytes(): Long = withContext(Dispatchers.IO) { images.thumbnailCacheBytes() }

    fun clearThumbnails() = images.clearThumbnails()

    fun clearStatus() = _state.update { it.copy(statusMessage = null) }
    private fun showStatus(msg: String) = _state.update { it.copy(statusMessage = msg) }

    private fun sortAndFilter(
        photos: List<PhotoWithCull>,
        filter: FlagFilter,
        minStars: Int,
        sort: PhotoSort,
        groupBySubfolders: Boolean = _state.value.prefs.groupBySubfolders,
        descending: Boolean = _state.value.prefs.sortDescending,
    ): List<PhotoWithCull> {
        val cmp = PhotoOrder.directedComparator(sort, descending)
        return photos
            .filter { filter.passes(Rating(it.effectiveStars, Flag.fromDb(it.effectiveFlag)), minStars) }
            .sortedWith { a, b ->
                if (groupBySubfolders) {
                    val folderCmp = when {
                        a.folderPath.isEmpty() && b.folderPath.isEmpty() -> 0
                        a.folderPath.isEmpty() -> -1
                        b.folderPath.isEmpty() -> 1
                        else -> NaturalOrder.compare(a.folderPath, b.folderPath)
                    }
                    if (folderCmp != 0) return@sortedWith folderCmp
                }
                cmp.compare(a.captureDate to a.fileName, b.captureDate to b.fileName)
            }
    }
}
