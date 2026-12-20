package app.rawboy.viewer.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import app.rawboy.viewer.core.ExportCrop
import app.rawboy.viewer.core.ExportOptions
import app.rawboy.viewer.core.PhotoSort
import app.rawboy.viewer.core.SlideFraming
import app.rawboy.viewer.core.Slideshow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.dataStore by preferencesDataStore(name = "viewer_settings")

enum class StartupMode(val raw: String, val label: String) {
    LAST("last", "Last folder"),
    PICTURES("pictures", "Pictures & DCIM"),
    CUSTOM("custom", "Default folder");

    companion object {
        fun fromRaw(raw: String?): StartupMode = entries.firstOrNull { it.raw == raw } ?: LAST
    }
}

const val DEFAULT_CACHE_MB = 300

/** The choices for the thumbnail cache's size, in MB. */
val CACHE_SIZES_MB = listOf(100, 300, 600, 1000, 2000)

data class ViewerPrefs(
    val lastFolderUri: String? = null,
    val defaultFolderUri: String? = null,
    val startupMode: StartupMode = StartupMode.LAST,
    val sort: PhotoSort = PhotoSort.DATE,
    /** Explicit direction; null = the sort's default (date newest first, name A to Z). */
    val sortDescendingChoice: Boolean? = null,
    val groupBySubfolders: Boolean = true,
    val autoAdvanceAfterRating: Boolean = true,
    val writeXmpBeforeSend: Boolean = false,
    val includeJpegsInBatch: Boolean = false,
    /** Share sheet: send a raw's own file instead of its JPEG. */
    val shareRawOriginals: Boolean = false,
    val enableBinOption: Boolean = true,
    val lastAutoMode: String = "looks",
    val cullVolumeKeys: Boolean = true,
    /** How many MB the grid thumbnails may take on disk. */
    val thumbnailCacheMb: Int = DEFAULT_CACHE_MB,
    /** Slideshow: seconds per photo, shuffled or in order, and how photos that don't match the screen are shown. */
    val slideshowSeconds: Int = Slideshow.DEFAULT_SECONDS,
    val slideshowShuffle: Boolean = false,
    val slideshowFraming: SlideFraming = SlideFraming.FIT,
    val slideshowLoop: Boolean = true,
    /** Export: the last options used. */
    val export: ExportOptions = ExportOptions(),
    /** Folders photos were last copied or moved to (tree URIs, newest first). */
    val recentDestinations: List<String> = emptyList(),
) {
    val sortDescending: Boolean get() = sortDescendingChoice ?: (sort == PhotoSort.DATE)
}

class ViewerSettings(private val context: Context) {
    private object Keys {
        val LAST_FOLDER = stringPreferencesKey("last_folder_uri")
        val DEFAULT_FOLDER = stringPreferencesKey("default_folder_uri")
        val STARTUP_MODE = stringPreferencesKey("startup_mode")
        val SORT = stringPreferencesKey("sort")
        val SORT_DESC = booleanPreferencesKey("sort_descending")
        val GROUP_BY_SUBFOLDERS = booleanPreferencesKey("group_by_subfolders")
        val AUTO_ADVANCE = booleanPreferencesKey("auto_advance")
        val WRITE_XMP_BEFORE_SEND = booleanPreferencesKey("write_xmp_before_send")
        val INCLUDE_JPEGS_IN_BATCH = booleanPreferencesKey("include_jpegs_in_batch")
        val SHARE_RAW_ORIGINALS = booleanPreferencesKey("share_raw_originals")
        val ENABLE_BIN = booleanPreferencesKey("enable_bin")
        val LAST_AUTO_MODE = stringPreferencesKey("last_auto_mode")
        val CULL_VOLUME_KEYS = booleanPreferencesKey("cull_volume_keys")
        val THUMBNAIL_CACHE_MB = intPreferencesKey("thumbnail_cache_mb")
        val SLIDESHOW_SECONDS = intPreferencesKey("slideshow_seconds")
        val SLIDESHOW_SHUFFLE = booleanPreferencesKey("slideshow_shuffle")
        val SLIDESHOW_FRAMING = stringPreferencesKey("slideshow_framing")
        val SLIDESHOW_LOOP = booleanPreferencesKey("slideshow_loop")
        val EXPORT_LONG_EDGE = intPreferencesKey("export_long_edge") // 0 = full size
        val EXPORT_CUSTOM_LONG_EDGE = intPreferencesKey("export_custom_long_edge") // 0 = none
        val EXPORT_SHORT_EDGE = intPreferencesKey("export_short_edge") // 0 = free
        val EXPORT_CROP = stringPreferencesKey("export_crop")
        val EXPORT_QUALITY = intPreferencesKey("export_quality")
        val EXPORT_REMOVE_LOCATION = booleanPreferencesKey("export_remove_location")
        val RECENT_DESTINATIONS = stringPreferencesKey("recent_destinations")
    }

    val prefs: Flow<ViewerPrefs> = context.dataStore.data.map { p ->
        ViewerPrefs(
            lastFolderUri = p[Keys.LAST_FOLDER],
            defaultFolderUri = p[Keys.DEFAULT_FOLDER],
            startupMode = StartupMode.fromRaw(p[Keys.STARTUP_MODE]),
            sort = PhotoSort.fromRaw(p[Keys.SORT]),
            sortDescendingChoice = p[Keys.SORT_DESC],
            groupBySubfolders = p[Keys.GROUP_BY_SUBFOLDERS] ?: true,
            autoAdvanceAfterRating = p[Keys.AUTO_ADVANCE] ?: true,
            writeXmpBeforeSend = p[Keys.WRITE_XMP_BEFORE_SEND] ?: false,
            includeJpegsInBatch = p[Keys.INCLUDE_JPEGS_IN_BATCH] ?: false,
            shareRawOriginals = p[Keys.SHARE_RAW_ORIGINALS] ?: false,
            enableBinOption = p[Keys.ENABLE_BIN] ?: true,
            lastAutoMode = p[Keys.LAST_AUTO_MODE] ?: "looks",
            cullVolumeKeys = p[Keys.CULL_VOLUME_KEYS] ?: true,
            thumbnailCacheMb = p[Keys.THUMBNAIL_CACHE_MB] ?: DEFAULT_CACHE_MB,
            slideshowSeconds = (p[Keys.SLIDESHOW_SECONDS] ?: Slideshow.DEFAULT_SECONDS)
                .coerceIn(Slideshow.MIN_SECONDS, Slideshow.MAX_SECONDS),
            slideshowShuffle = p[Keys.SLIDESHOW_SHUFFLE] ?: false,
            slideshowFraming = SlideFraming.fromRaw(p[Keys.SLIDESHOW_FRAMING]),
            slideshowLoop = p[Keys.SLIDESHOW_LOOP] ?: true,
            export = ExportOptions(
                longEdge = (p[Keys.EXPORT_LONG_EDGE] ?: 3000).takeIf { it > 0 },
                shortEdge = (p[Keys.EXPORT_SHORT_EDGE] ?: 0).takeIf { it > 0 },
                crop = ExportCrop.entries.firstOrNull { it.name == p[Keys.EXPORT_CROP] },
                quality = (p[Keys.EXPORT_QUALITY] ?: 90).coerceIn(50, 100),
                removeLocation = p[Keys.EXPORT_REMOVE_LOCATION] ?: false,
                customLongEdge = (p[Keys.EXPORT_CUSTOM_LONG_EDGE] ?: 0).takeIf { it > 0 },
            ),
            recentDestinations = p[Keys.RECENT_DESTINATIONS]?.split('\n')?.filter { it.isNotEmpty() } ?: emptyList(),
        )
    }

    suspend fun setLastFolder(uri: String?) = context.dataStore.edit {
        if (uri == null) it.remove(Keys.LAST_FOLDER) else it[Keys.LAST_FOLDER] = uri
    }

    suspend fun setDefaultFolder(uri: String?) = context.dataStore.edit {
        if (uri == null) it.remove(Keys.DEFAULT_FOLDER) else it[Keys.DEFAULT_FOLDER] = uri
    }

    suspend fun setStartupMode(mode: StartupMode) = context.dataStore.edit { it[Keys.STARTUP_MODE] = mode.raw }
    suspend fun setSort(sort: PhotoSort) = context.dataStore.edit { it[Keys.SORT] = sort.raw }
    suspend fun setSortOrder(sort: PhotoSort, descending: Boolean) = context.dataStore.edit {
        it[Keys.SORT] = sort.raw
        it[Keys.SORT_DESC] = descending
    }
    suspend fun setGroupBySubfolders(v: Boolean) = context.dataStore.edit { it[Keys.GROUP_BY_SUBFOLDERS] = v }
    suspend fun setAutoAdvance(v: Boolean) = context.dataStore.edit { it[Keys.AUTO_ADVANCE] = v }
    suspend fun setWriteXmpBeforeSend(v: Boolean) = context.dataStore.edit { it[Keys.WRITE_XMP_BEFORE_SEND] = v }
    suspend fun setIncludeJpegsInBatch(v: Boolean) = context.dataStore.edit { it[Keys.INCLUDE_JPEGS_IN_BATCH] = v }
    suspend fun setShareRawOriginals(v: Boolean) = context.dataStore.edit { it[Keys.SHARE_RAW_ORIGINALS] = v }
    suspend fun setEnableBin(v: Boolean) = context.dataStore.edit { it[Keys.ENABLE_BIN] = v }
    private fun cullResumeKey(sourceId: Long, scope: String) = longPreferencesKey("cull_resume_${sourceId}_$scope")

    /** The photo a culling pass over [scope] in source [sourceId] was on when it was left, if any. */
    suspend fun cullResume(sourceId: Long, scope: String): Long? =
        context.dataStore.data.first()[cullResumeKey(sourceId, scope)]

    suspend fun setCullResume(sourceId: Long, scope: String, photoId: Long?) = context.dataStore.edit {
        val key = cullResumeKey(sourceId, scope)
        if (photoId == null) it.remove(key) else it[key] = photoId
    }

    suspend fun setThumbnailCacheMb(mb: Int) = context.dataStore.edit { it[Keys.THUMBNAIL_CACHE_MB] = mb }
    suspend fun setCullVolumeKeys(v: Boolean) = context.dataStore.edit { it[Keys.CULL_VOLUME_KEYS] = v }
    suspend fun setSlideshow(seconds: Int, shuffle: Boolean, framing: SlideFraming, loop: Boolean) =
        context.dataStore.edit {
            it[Keys.SLIDESHOW_SECONDS] = seconds.coerceIn(Slideshow.MIN_SECONDS, Slideshow.MAX_SECONDS)
            it[Keys.SLIDESHOW_SHUFFLE] = shuffle
            it[Keys.SLIDESHOW_FRAMING] = framing.raw
            it[Keys.SLIDESHOW_LOOP] = loop
        }

    suspend fun setExport(o: ExportOptions) = context.dataStore.edit {
        it[Keys.EXPORT_LONG_EDGE] = o.longEdge ?: 0
        it[Keys.EXPORT_SHORT_EDGE] = o.shortEdge ?: 0
        it[Keys.EXPORT_CUSTOM_LONG_EDGE] = o.customLongEdge ?: 0
        val crop = o.crop
        if (crop == null) it.remove(Keys.EXPORT_CROP) else it[Keys.EXPORT_CROP] = crop.name
        it[Keys.EXPORT_QUALITY] = o.quality
        it[Keys.EXPORT_REMOVE_LOCATION] = o.removeLocation
    }

    /** Puts [uri] first among the recent destinations (up to 5). */
    suspend fun addRecentDestination(uri: String) = context.dataStore.edit {
        val list = listOf(uri) + (it[Keys.RECENT_DESTINATIONS]?.split('\n') ?: emptyList()).filter { u -> u.isNotEmpty() && u != uri }
        it[Keys.RECENT_DESTINATIONS] = list.take(5).joinToString("\n")
    }

    private fun editsSeededKey(sourceId: Long) = booleanPreferencesKey("edits_seeded_$sourceId")

    /** Whether turns and crops were read from this source's sidecars yet. */
    suspend fun editsSeeded(sourceId: Long): Boolean = context.dataStore.data.first()[editsSeededKey(sourceId)] ?: false
    suspend fun setEditsSeeded(sourceId: Long) = context.dataStore.edit { it[editsSeededKey(sourceId)] = true }

    suspend fun setLastAutoMode(mode: String) = context.dataStore.edit { it[Keys.LAST_AUTO_MODE] = mode }
}
