package app.rawboy.viewer.sources

import android.graphics.Bitmap
import android.net.Uri
import app.rawboy.viewer.core.ByteSource
import app.rawboy.viewer.core.CollageFiles
import java.io.Closeable
import java.io.InputStream

/** One file entry returned by a [PhotoSource] listing (metadata only, no file bytes read). */
data class SourceFileEntry(
    val docId: String,
    val name: String,
    val size: Long,
    val mtime: Long,
    val mimeType: String,
    val isDirectory: Boolean,
    val parentDir: String = "",
    val parentDocId: String = "",
)

/** A [ByteSource] paired with a handle that must be closed after use. */
interface CloseableByteSource : ByteSource, Closeable

/**
 * Abstraction over where a photo folder lives.
 * Implemented now by [LocalSafSource] (SAF tree on internal storage / SD / USB);
 * designed so a future `DriveSource` (Google Drive REST v3 + HTTP Range reads) plugs in cleanly.
 */
interface PhotoSource {
    val rootUri: String
    val label: String

    suspend fun listFiles(): List<SourceFileEntry>
    fun openByteSource(docId: String, size: Long): CloseableByteSource?
    fun openInputStream(docId: String): InputStream?
    fun loadOsThumbnail(docId: String, maxPx: Int): Bitmap? = null
    suspend fun readText(docId: String): String?
    suspend fun findChildByName(name: String, parentDir: String = ""): SourceFileEntry?
    suspend fun writeText(name: String, existingDocId: String?, content: String, parentDir: String = ""): String?
    suspend fun deleteDocuments(docIds: List<String>): Set<String>
    suspend fun moveToBin(docIds: List<String>): Map<String, String>
    suspend fun restoreFromBin(docIds: List<String>): Map<String, String>

    /** File names currently in `_bin`; empty if the folder is gone (e.g. deleted by hand), null if this source has no bin. */
    suspend fun listBinNames(): Set<String>? = null
    fun uriForShare(docId: String): Uri

    /**
     * Writes a collage JPEG into a `_collages` folder (see `CollageFiles`): at the top of a picked folder, or beside
     * [nearDir]'s photos in the media library. Returns the path shown to the user, or null when it couldn't be saved.
     */
    suspend fun saveCollage(jpeg: ByteArray, nearDir: String): String? =
        saveJpeg(jpeg, CollageFiles.DIR_NAME, CollageFiles.STEM, nearDir)

    /**
     * Writes a new JPEG named [stem].jpg (numbered when taken: [stem]-1.jpg…) into the subfolder [dirName]: at the
     * top of a picked folder, or beside [nearDir]'s photos in the media library. Returns the path shown to the user,
     * or null when it couldn't be saved.
     */
    suspend fun saveJpeg(jpeg: ByteArray, dirName: String, stem: String, nearDir: String): String? = null

    /** Whether files can be renamed, moved and have sidecars written here (a picked folder: yes; the library: no). */
    val canEdit: Boolean get() = false

    /** Renames a file; returns its new document id, or null when it couldn't. */
    suspend fun renameDocument(docId: String, newName: String): String? = null
}
