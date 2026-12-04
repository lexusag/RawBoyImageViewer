package app.rawboy.viewer.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import app.rawboy.viewer.core.PhotoSort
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
    suspend fun setLastAutoMode(mode: String) = context.dataStore.edit { it[Keys.LAST_AUTO_MODE] = mode }
}
