package app.rawboy.viewer.core

/** What the system Share sheet gets for one photo. */
sealed interface ShareChoice {
    /** The photo's own file. */
    data object Original : ShareChoice

    /** The JPEG (or other picture) shot beside the raw: [docId] / [name] of that companion file. */
    data class PairedPicture(val docId: String, val name: String) : ShareChoice

    /** A raw with no picture beside it: the app renders a full-size JPEG from its preview first. */
    data object RenderedJpeg : ShareChoice
}

object ShareChooser {
    /**
     * Other apps (messengers, mail, social, gallery) mostly can't open a raw, so by default a raw goes as the JPEG
     * beside it, or failing that as a JPEG rendered from its preview. With [rawOriginals] the raw file itself goes.
     * Pictures and videos always go as they are.
     *
     * [companionIds] and [companionNames] are the photo's companion files, line by line (as the database keeps them).
     */
    fun choose(
        fileName: String,
        companionIds: String,
        companionNames: String,
        rawOriginals: Boolean,
    ): ShareChoice {
        if (rawOriginals || PhotoFileType.of(fileName) != PhotoFileType.RAW) return ShareChoice.Original
        val ids = companionIds.split('\n')
        val names = companionNames.split('\n')
        for (i in ids.indices) {
            val id = ids[i]
            val name = names.getOrNull(i) ?: continue
            if (id.isNotEmpty() && PhotoFileType.of(name) == PhotoFileType.DISPLAY) {
                return ShareChoice.PairedPicture(id, name)
            }
        }
        return ShareChoice.RenderedJpeg
    }
}
