package app.rawboy.viewer.sources

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import app.rawboy.viewer.core.PhotoFileType
import app.rawboy.viewer.core.PhotoGroups
import app.rawboy.viewer.core.RenamePlan
import app.rawboy.viewer.data.PhotoWithCull
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** How a copy or move went. */
data class TransferResult(val done: Int, val failed: List<String>, val renamed: Int)

/**
 * Copy to / Move to, as the Mac app's: each photo goes with its JPEG and its sidecars into a folder picked with the
 * system picker. A name already taken there gets a number ("IMG_1-1.CR2", its JPEG and sidecars alike), so nothing is
 * ever replaced. A move deletes the originals only once every file of the photo is copied.
 */
class FileTransfer(private val context: Context) {
    private val resolver = context.contentResolver

    private data class Part(val docId: String, val name: String)

    suspend fun run(
        source: PhotoSource,
        photos: List<PhotoWithCull>,
        destination: Uri,
        move: Boolean,
        onProgress: (Int) -> Unit = {},
    ): TransferResult = withContext(Dispatchers.IO) {
        val destRoot = DocumentsContract.getTreeDocumentId(destination)
        val taken = childNames(destination, destRoot).toMutableSet()
        val sidecars = source.listFiles().filter { !it.isDirectory && PhotoGroups.isSidecar(it.name) }
            .associateBy { "${it.parentDir.lowercase()}/${it.name.lowercase()}" }
        var done = 0
        var renamed = 0
        val failed = ArrayList<String>()
        for ((i, p) in photos.withIndex()) {
            onProgress(i)
            val parts = ArrayList<Part>()
            parts.add(Part(p.docId, p.fileName))
            val compIds = p.companionDocIds.split('\n')
            p.companionNames.split('\n').forEachIndexed { k, name ->
                val id = compIds.getOrNull(k)
                if (name.isNotEmpty() && !id.isNullOrEmpty()) parts.add(Part(id, name))
            }
            p.sidecarNames.split('\n').filter { it.isNotEmpty() }.forEach { name ->
                sidecars["${p.folderPath.lowercase()}/${name.lowercase()}"]?.let { parts.add(Part(it.docId, name)) }
            }
            // The first free stem for every file of the photo: its own, else stem-1, stem-2…
            val stem = PhotoGroups.stem(p.fileName)
            var newStem = stem
            var k = 1
            while (parts.any { (RenamePlan.renamed(it.name, stem, newStem) ?: it.name).lowercase() in taken }) {
                newStem = "$stem-${k++}"
            }
            if (newStem != stem) renamed++
            var ok = true
            for (part in parts) {
                val name = RenamePlan.renamed(part.name, stem, newStem) ?: part.name
                if (!copyOne(source, part.docId, destination, destRoot, name)) {
                    ok = false
                    break
                }
                taken.add(name.lowercase())
            }
            if (!ok) {
                failed.add(p.fileName)
                continue
            }
            if (move) {
                val deleted = source.deleteDocuments(parts.map { it.docId })
                if (deleted.size < parts.size) failed.add("${p.fileName} (copied, original kept)") else done++
            } else {
                done++
            }
        }
        TransferResult(done, failed, renamed)
    }

    private fun copyOne(source: PhotoSource, docId: String, tree: Uri, parentId: String, name: String): Boolean {
        val mime = if (PhotoGroups.isSidecar(name)) "application/rdf+xml" else PhotoFileType.mimeTypeFor(name)
        val parent = DocumentsContract.buildDocumentUriUsingTree(tree, parentId)
        val created = runCatching { DocumentsContract.createDocument(resolver, parent, mime, name) }.getOrNull()
            ?: return false
        val ok = runCatching {
            val input = source.openInputStream(docId) ?: return@runCatching false
            input.use { i -> resolver.openOutputStream(created, "w")?.use { o -> i.copyTo(o, 1 shl 16) } } != null
        }.getOrDefault(false)
        if (!ok) runCatching { DocumentsContract.deleteDocument(resolver, created) }
        return ok
    }

    private fun childNames(tree: Uri, parentId: String): List<String> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
        val out = ArrayList<String>()
        runCatching {
            resolver.query(uri, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
                while (c.moveToNext()) c.getString(0)?.let { out.add(it.lowercase()) }
            }
        }
        return out
    }

    /** The folder's name, for menus and messages. */
    fun label(tree: Uri): String =
        runCatching { androidx.documentfile.provider.DocumentFile.fromTreeUri(context, tree)?.name }.getOrNull()
            ?: DocumentsContract.getTreeDocumentId(tree).substringAfterLast('/').substringAfterLast(':')
}
