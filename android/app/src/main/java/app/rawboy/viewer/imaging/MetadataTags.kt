package app.rawboy.viewer.imaging

import androidx.exifinterface.media.ExifInterface

/** One line of the All metadata list. */
data class MetadataTag(val group: String, val name: String, val value: String)

/**
 * Every tag a photo holds that Android's EXIF reader knows (EXIF, TIFF, GPS, DNG), read by walking the reader's own
 * list of tag names, plus the fields of an XMP sidecar. The Mac's list also has makers' notes, which Android can't
 * read.
 */
object MetadataTags {
    private val tagNames: List<String> by lazy {
        ExifInterface::class.java.fields
            .filter { it.name.startsWith("TAG_") && it.type == String::class.java && java.lang.reflect.Modifier.isStatic(it.modifiers) }
            .mapNotNull { runCatching { it.get(null) as String }.getOrNull() }
            .distinct()
    }

    private val imageTags = setOf(
        "Make", "Model", "Software", "Artist", "Copyright", "DateTime", "ImageDescription", "Orientation",
        "ImageWidth", "ImageLength", "XResolution", "YResolution", "ResolutionUnit", "BitsPerSample", "Compression",
        "PhotometricInterpretation", "SamplesPerPixel", "PlanarConfiguration", "YCbCrPositioning", "YCbCrSubSampling",
        "NewSubfileType", "SubfileType", "StripOffsets", "StripByteCounts", "RowsPerStrip", "JPEGInterchangeFormat",
        "JPEGInterchangeFormatLength", "TransferFunction", "WhitePoint", "PrimaryChromaticities", "YCbCrCoefficients",
        "ReferenceBlackWhite",
    )
    private val dngTags = setOf("DNGVersion", "DefaultCropSize", "ColorSpace")

    private fun groupOf(name: String): String = when {
        name.startsWith("GPS") -> "GPS"
        name in dngTags || name.startsWith("DNG") -> "DNG"
        name in imageTags -> "Image"
        name.startsWith("Thumbnail") || name.startsWith("Interoperability") -> "Other"
        name.startsWith("Orf") || name.startsWith("Rw2") || name.startsWith("Pef") -> "Maker"
        else -> "Exif"
    }

    /** Group order on screen. */
    val GROUPS = listOf("Image", "Exif", "GPS", "DNG", "Maker", "Other", "XMP")

    fun read(exif: ExifInterface): List<MetadataTag> {
        val out = ArrayList<MetadataTag>()
        for (name in tagNames) {
            val value = runCatching { exif.getAttribute(name) }.getOrNull()?.trim()?.trimEnd('\u0000') ?: continue
            if (value.isEmpty()) continue
            out.add(MetadataTag(groupOf(name), name, if (value.length > 300) value.take(300) + "…" else value))
        }
        return sorted(out)
    }

    /** The fields of an XMP sidecar: `prefix:Name="value"` attributes and `<prefix:Name>value</prefix:Name>` elements. */
    fun readXmp(text: String): List<MetadataTag> {
        val out = LinkedHashMap<String, String>()
        Regex("""\s([A-Za-z][\w.-]*:[A-Za-z][\w.-]*)\s*=\s*"([^"]*)"""").findAll(text).forEach { m ->
            val name = m.groupValues[1]
            if (!name.startsWith("xmlns:") && !name.startsWith("rdf:") && !name.startsWith("x:")) out[name] = m.groupValues[2]
        }
        Regex("""<([A-Za-z][\w.-]*:[A-Za-z][\w.-]*)>([^<]+)</\1>""").findAll(text).forEach { m ->
            if (m.groupValues[2].isNotBlank()) out[m.groupValues[1]] = m.groupValues[2].trim()
        }
        return out.map { (k, v) -> MetadataTag("XMP", k, if (v.length > 300) v.take(300) + "…" else v) }
    }

    fun sorted(tags: List<MetadataTag>): List<MetadataTag> =
        tags.sortedWith(compareBy({ GROUPS.indexOf(it.group).let { i -> if (i < 0) 99 else i } }, { it.name.lowercase() }))
}
