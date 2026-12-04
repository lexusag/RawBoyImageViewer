package app.rawboy.viewer.core

/** What a rename template can use about one photo. */
data class RenameContext(
    /** The photo's main file name, with or without extension. */
    val fileName: String,
    val camera: String? = null,
    val lens: String? = null,
    val iso: Int? = null,
    /** "YYYY:MM:DD HH:MM:SS" (EXIF), or null if unknown. */
    val date: String? = null,
    /** The name of the folder the photo is in. */
    val folder: String? = null,
    /** The photo's number in this rename, for `#`. */
    val index: Int = 1,
    /** What `{name}` gives, when it isn't the file's own stem (a find and replace applied to the original name). */
    val originalStem: String? = null,
)

/**
 * File name templates for renaming photos: text with `{keywords}` and `#` counters, e.g. `{date}_###` →
 * "2026-11-11_001". A port of RawBoyBrowseKit's `RenameTemplate.swift`: keep the two in step.
 */
object RenameTemplate {
    const val DEFAULT_TEMPLATE = "{name}"

    /** The keywords, for the dialog's buttons and the help. */
    val KEYWORDS: List<Pair<String, String>> = listOf(
        "{name}" to "original name",
        "{date}" to "2026-11-11",
        "{time}" to "14-30-05",
        "{camera}" to "camera",
        "{lens}" to "lens",
        "{iso}" to "ISO",
        "{folder}" to "folder name",
        "{year}" to "year",
        "{month}" to "month",
        "{day}" to "day",
        "{hour}" to "hour",
        "{minute}" to "minute",
        "{second}" to "second",
        "###" to "number: ### = 001",
    )

    private val dateKeys = setOf("year", "yy", "month", "day", "hour", "minute", "second", "date", "time")
    private const val MAX_STEM = 150
    private val reserved: Set<String> =
        setOf("con", "prn", "aux", "nul") + (1..9).flatMap { listOf("com$it", "lpt$it") }

    /** [text] with characters file systems refuse replaced, the ends trimmed and the length capped. */
    fun sanitize(text: String): String {
        val sb = StringBuilder()
        var i = 0
        while (i < text.length) {
            val cp = text.codePointAt(i)
            if (cp < 0x20 || cp == 0x7f || cp.toChar() in "/\\:*?\"<>|" && cp < 0x80) sb.append('_') else sb.appendCodePoint(cp)
            i += Character.charCount(cp)
        }
        var s = sb.toString().split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")
        fun trim(x: String) = x.trim { it == '.' || it == ' ' || it == '\t' }
        s = trim(s)
        if (s.codePointCount(0, s.length) > MAX_STEM) s = trim(s.substring(0, s.offsetByCodePoints(0, MAX_STEM)))
        if (s.lowercase() in reserved) s = "_$s"
        return s
    }

    /** The date parts of an EXIF date, or null if it isn't one. */
    internal fun dateParts(date: String?): Map<String, String>? {
        val c = date ?: return null
        if (c.length < 19 || c[4] != ':' || c[7] != ':' || (c[10] != ' ' && c[10] != 'T') || c[13] != ':' || c[16] != ':') {
            return null
        }
        fun part(a: Int, b: Int): String? = c.substring(a, b).takeIf { s -> s.all { it in '0'..'9' } }
        val y = part(0, 4) ?: return null
        val mo = part(5, 7) ?: return null
        val d = part(8, 10) ?: return null
        val h = part(11, 13) ?: return null
        val mi = part(14, 16) ?: return null
        val s = part(17, 19) ?: return null
        return mapOf(
            "year" to y, "yy" to y.takeLast(2), "month" to mo, "day" to d, "hour" to h, "minute" to mi, "second" to s,
            "date" to "$y-$mo-$d", "time" to "$h-$mi-$s",
        )
    }

    /** The name (without extension) [template] gives [context], or [template] itself when [literal]. */
    fun apply(template: String, context: RenameContext, literal: Boolean = false): String {
        if (literal) return sanitize(template)
        val values = HashMap<String, String>()
        values["name"] = context.originalStem ?: PhotoGroups.stem(context.fileName)
        values["camera"] = context.camera ?: ""
        values["lens"] = context.lens ?: ""
        values["iso"] = context.iso?.takeIf { it > 0 }?.toString() ?: ""
        values["folder"] = context.folder ?: ""
        dateParts(context.date)?.let { values.putAll(it) }
        val text = if (template.isBlank()) DEFAULT_TEMPLATE else template

        val out = StringBuilder()
        var i = 0
        while (i < text.length) {
            val ch = text[i]
            if (ch == '#') {
                var j = i
                while (j < text.length && text[j] == '#') j++
                val digits = maxOf(0, context.index).toString()
                repeat(maxOf(0, (j - i) - digits.length)) { out.append('0') }
                out.append(digits)
                i = j
                continue
            }
            if (ch == '{') {
                val close = text.indexOf('}', i)
                if (close > i && text.substring(i + 1, close).all { it in 'a'..'z' || it in 'A'..'Z' }) {
                    val key = text.substring(i + 1, close).lowercase()
                    if (values[key] != null || key in dateKeys) out.append(values[key] ?: "")
                    else out.append(text, i, close + 1) // unknown words stay as typed, so a typo shows
                    i = close + 1
                    continue
                }
            }
            out.append(ch)
            i++
        }
        return sanitize(out.toString())
    }
}

/** Find and replace on a name: plain text or a regular expression, on the original name or the template's result. */
data class RenameReplace(
    val find: String = "",
    val replace: String = "",
    val regex: Boolean = false,
    val caseSensitive: Boolean = false,
    val target: Target = Target.RESULT,
) {
    enum class Target { ORIGINAL, RESULT }

    val isActive: Boolean get() = find.isNotEmpty()

    private fun expression(): Regex =
        if (caseSensitive) Regex(find) else Regex(find, RegexOption.IGNORE_CASE)

    /** Why the regular expression can't be used, or null when it can (or when it isn't one). */
    val error: String?
        get() {
            if (!isActive || !regex) return null
            return if (runCatching { expression() }.isSuccess) null else "Not a valid regular expression"
        }

    /** [text] with every match of [find] replaced. `$1`… and `$0` give a regex's groups. */
    fun apply(text: String): String {
        if (!isActive) return text
        if (regex) {
            val e = runCatching { expression() }.getOrNull() ?: return text
            return runCatching { e.replace(text, replace) }.getOrDefault(text)
        }
        return text.replace(find, replace, ignoreCase = !caseSensitive)
    }
}

/** One photo in a rename: the files it has now and what each becomes. */
data class RenameItem(
    val id: String,
    val oldStem: String,
    val newStem: String,
    /** Every file of the photo (main, companions, sidecars) as (old name, new name). */
    val files: List<Pair<String, String>>,
    val status: Status,
) {
    sealed interface Status {
        data object Ok : Status
        data object Unchanged : Status
        data class Conflict(val reason: String) : Status
    }

    val newMain: String get() = files.firstOrNull()?.second ?: id
}

/** What a rename would do, worked out before anything is touched. */
object RenamePlan {
    fun make(
        photos: List<Pair<PhotoGroup, RenameContext>>,
        template: String,
        start: Int,
        existing: List<String>,
        literal: Boolean = false,
        replace: RenameReplace = RenameReplace(),
    ): List<RenameItem> {
        val rep = if (replace.error == null) replace else RenameReplace()
        val items = ArrayList<RenameItem>()
        for ((n, photo) in photos.withIndex()) {
            val (group, base) = photo
            var context = base.copy(index = start + n)
            val beforeTemplate = rep.target == RenameReplace.Target.ORIGINAL && !literal
            if (beforeTemplate) context = context.copy(originalStem = rep.apply(PhotoGroups.stem(context.fileName)))
            var newStem = RenameTemplate.apply(template, context, literal)
            if (!beforeTemplate) newStem = RenameTemplate.sanitize(rep.apply(newStem))
            val names = listOf(group.main) + group.companions + group.sidecars
            val files = names.map { it to (renamed(it, group.stem, newStem) ?: it) }
            val status = when {
                newStem.isEmpty() -> RenameItem.Status.Conflict("Empty name")
                files.all { it.first == it.second } -> RenameItem.Status.Unchanged
                else -> RenameItem.Status.Ok
            }
            items.add(RenameItem(group.main, group.stem, newStem, files, status))
        }
        val freed = items.filter { it.status == RenameItem.Status.Ok }
            .flatMap { i -> i.files.map { it.first.lowercase() } }.toSet()
        val blocked = existing.map { it.lowercase() }.toSet() - freed
        val users = HashMap<String, Int>()
        for (item in items) for (f in item.files) users.merge(f.second.lowercase(), 1, Int::plus)
        for (i in items.indices) {
            if (items[i].status != RenameItem.Status.Ok) continue
            for ((_, new) in items[i].files) {
                val key = new.lowercase()
                if ((users[key] ?: 0) > 1) {
                    items[i] = items[i].copy(status = RenameItem.Status.Conflict("Same name as another photo"))
                    break
                }
                if (key in blocked) {
                    items[i] = items[i].copy(status = RenameItem.Status.Conflict("$new already exists"))
                    break
                }
            }
        }
        return items
    }

    /** [name] with the photo's [oldStem] (case-insensitively) replaced by [newStem]; null when it doesn't start with it. */
    fun renamed(name: String, oldStem: String, newStem: String): String? {
        if (!name.lowercase().startsWith(oldStem.lowercase())) return null
        return newStem + name.substring(oldStem.length)
    }

    /** Whether the rename can go ahead: something changes and nothing conflicts. */
    fun canApply(items: List<RenameItem>): Boolean {
        var changes = false
        for (item in items) {
            when (item.status) {
                is RenameItem.Status.Conflict -> return false
                RenameItem.Status.Ok -> changes = true
                RenameItem.Status.Unchanged -> Unit
            }
        }
        return changes
    }
}
