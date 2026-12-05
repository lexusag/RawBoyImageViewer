package app.rawboy.viewer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class SlideshowTest {
    @Test
    fun inOrderStartsAtTheChosenPhotoAndWraps() {
        assertEquals(listOf(2, 3, 4, 0, 1), Slideshow.order(5, 2, shuffle = false))
        assertEquals(emptyList<Int>(), Slideshow.order(0, 0, shuffle = false))
        assertEquals(listOf(0, 1, 2), Slideshow.order(3, -4, shuffle = false))
    }

    @Test
    fun shuffleKeepsTheFirstPhotoAndShowsEveryPhotoOnce() {
        val order = Slideshow.order(50, 7, shuffle = true, random = Random(1))
        assertEquals(7, order.first())
        assertEquals((0 until 50).toSet(), order.toSet())
        assertEquals(50, order.size)
        assertTrue(order != Slideshow.order(50, 7, shuffle = false))
    }

    @Test
    fun framingFitsOrFills() {
        // A 3:2 landscape photo on an upright 1080 × 2400 screen.
        val fit = Slideshow.scale(6000.0, 4000.0, 1080.0, 2400.0, SlideFraming.FIT)
        assertEquals(0.18, fit, 1e-9)
        val fill = Slideshow.scale(6000.0, 4000.0, 1080.0, 2400.0, SlideFraming.FILL)
        assertEquals(0.6, fill, 1e-9)
        // Landscape on an upright screen: Fill if same way shows it whole...
        assertEquals(fit, Slideshow.scale(6000.0, 4000.0, 1080.0, 2400.0, SlideFraming.FILL_SAME), 1e-12)
        // ...and fills when both are upright, and the other way round.
        assertEquals(0.4, Slideshow.scale(4000.0, 6000.0, 1080.0, 2400.0, SlideFraming.FILL_SAME), 1e-9)
        assertEquals(0.4, Slideshow.scale(6000.0, 4000.0, 2400.0, 1080.0, SlideFraming.FILL_SAME), 1e-9)
        // An upright photo on a landscape screen is cropped by Fill screen.
        assertEquals(0.6, Slideshow.scale(4000.0, 6000.0, 2400.0, 1080.0, SlideFraming.FILL), 1e-9)
    }

    @Test
    fun squaresAreEitherWay() {
        assertTrue(Slideshow.sameWay(1000.0, 1000.0, 1080.0, 2400.0))
        assertFalse(Slideshow.sameWay(1500.0, 1000.0, 1080.0, 2400.0))
        assertEquals(SlideFraming.FIT, SlideFraming.fromRaw("nope"))
        assertEquals(SlideFraming.FILL, SlideFraming.fromRaw("fill"))
    }
}

class ExportPlanTest {
    @Test
    fun sizesAreCappedAndNeverEnlarged() {
        val o = ExportOptions(longEdge = 3000)
        assertEquals(3000 to 2000, ExportPlan.outputSize(6000, 4000, CropRect.FULL, o))
        assertEquals(1500 to 1000, ExportPlan.outputSize(1500, 1000, CropRect.FULL, o))
        assertEquals(6000 to 4000, ExportPlan.outputSize(6000, 4000, CropRect.FULL, ExportOptions(longEdge = null)))
    }

    @Test
    fun instagramIs1440OnTheShortSideAtAnExactRatio() {
        val o = ExportOptions.instagram()
        assertTrue(o.isInstagram)
        assertEquals(ExportCrop.THREE_FOUR, o.crop)
        val crop = ExportPlan.effectiveCrop(null, o.crop, 6000.0, 4000.0)
        assertEquals(3.0 / 4.0, crop.width * 6000 / (crop.height * 4000), 1e-9)
        assertEquals(1440 to 1920, ExportPlan.outputSize(6000, 4000, crop, o))
        val square = o.copy(crop = ExportCrop.SQUARE)
        assertEquals(1440 to 1440, ExportPlan.outputSize(6000, 4000, ExportPlan.effectiveCrop(null, square.crop, 6000.0, 4000.0), square))
    }

    @Test
    fun ratioCropsSitInTheMiddleOfTheUsersCrop() {
        val user = CropRect(0.5, 0.0, 1.0, 1.0)
        val c = ExportPlan.effectiveCrop(user, ExportCrop.SQUARE, 6000.0, 4000.0)
        assertEquals(0.75, (c.left + c.right) / 2, 1e-9)
        assertEquals(c.width * 6000, c.height * 4000, 1e-6)
        assertTrue(c.left >= 0.5 - 1e-9)
    }

    @Test
    fun customSizesAndNames() {
        assertEquals(1600, ExportOptions.parseLongEdge(" 1600 "))
        assertEquals(null, ExportOptions.parseLongEdge("10"))
        assertEquals(null, ExportOptions.parseLongEdge("abc"))
        assertEquals("IMG_1.jpg", ExportPlan.freeName("IMG_1", listOf("other.jpg")))
        assertEquals("IMG_1-1.jpg", ExportPlan.freeName("IMG_1", listOf("img_1.JPG")))
    }
}
