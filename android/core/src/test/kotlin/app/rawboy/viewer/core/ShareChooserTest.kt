package app.rawboy.viewer.core

import org.junit.Assert.assertEquals
import org.junit.Test

class ShareChooserTest {
    @Test
    fun rawWithJpegSharesTheJpeg() {
        val c = ShareChooser.choose("a/IMG_1.ARW", "id9\nid8", "IMG_1.JPG\nIMG_1.xmp", rawOriginals = false)
        assertEquals(ShareChoice.PairedPicture("id9", "IMG_1.JPG"), c)
    }

    @Test
    fun rawAloneIsRendered() {
        assertEquals(ShareChoice.RenderedJpeg, ShareChooser.choose("IMG_1.CR3", "", "", rawOriginals = false))
        assertEquals(ShareChoice.RenderedJpeg, ShareChooser.choose("IMG_1.CR3", "x", "IMG_1.xmp", rawOriginals = false))
    }

    @Test
    fun rawOriginalsSettingSendsTheRaw() {
        assertEquals(ShareChoice.Original, ShareChooser.choose("IMG_1.ARW", "id9", "IMG_1.JPG", rawOriginals = true))
    }

    @Test
    fun picturesAndVideosGoAsTheyAre() {
        assertEquals(ShareChoice.Original, ShareChooser.choose("IMG_1.jpg", "", "", rawOriginals = false))
        assertEquals(ShareChoice.Original, ShareChooser.choose("clip.mp4", "", "", rawOriginals = false))
    }
}
