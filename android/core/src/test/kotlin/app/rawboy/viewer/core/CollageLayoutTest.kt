package app.rawboy.viewer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** The cases of the Mac app's `CollageLayoutTests.swift`: keep the two in step. */
class CollageLayoutTest {
    private val square = CollageCanvas(1000, 1000)

    @Test
    fun canvasSizesAreClamped() {
        val c = CollageCanvas(10, 99999)
        assertEquals(CollageCanvas.MIN_SIDE, c.width)
        assertEquals(CollageCanvas.MAX_SIDE, c.height)
        assertEquals("Square 1:1", CollageCanvas.PRESETS[0].second.presetName)
        assertNull(CollageCanvas(1234, 999).presetName)
    }

    @Test
    fun arrangesLandscapePhotosInRows() {
        val l = CollageLayout.arranged(listOf("a", "b"), listOf(1.5, 1.5), square)
        // Two landscape photos on a square: stacked (1000 x 500 cells), not side by side (500 x 1000).
        assertEquals(listOf(Rect2D(0.0, 0.0, 1000.0, 500.0), Rect2D(0.0, 500.0, 1000.0, 500.0)), l.items.map { it.frame })
    }

    @Test
    fun arrangesNarrowPhotosInColumns() {
        val l = CollageLayout.arranged(listOf("a", "b", "c"), listOf(0.4, 0.4, 0.4), square)
        assertEquals(3, l.items.size)
        assertTrue(l.items.all { it.frame.height == 1000.0 && abs(it.frame.width - 1000.0 / 3) < 1e-9 })
    }

    @Test
    fun oddCountsFillTheCanvas() {
        val l = CollageLayout.arranged(listOf("a", "b", "c", "d", "e"), List(5) { 1.0 }, square)
        val area = l.items.sumOf { it.frame.width * it.frame.height }
        assertTrue(abs(area - 1_000_000) < 1e-6)
    }

    @Test
    fun gapShrinksEachPhoto() {
        val l = CollageLayout(square, listOf(CollageItem("a", Rect2D(0.0, 0.0, 500.0, 500.0))), gap = 20.0)
        assertEquals(Rect2D(10.0, 10.0, 480.0, 480.0), l.drawnFrame(l.items[0].frame))
    }

    @Test
    fun retargetKeepsRelativePlace() {
        val l = CollageLayout(square, listOf(CollageItem("a", Rect2D(100.0, 200.0, 500.0, 400.0))))
            .retargeted(CollageCanvas(2000, 500))
        assertEquals(Rect2D(200.0, 100.0, 1000.0, 200.0), l.items[0].frame)
    }

    @Test
    fun hitPrefersHandlesThenTopmost() {
        var l = CollageLayout(
            square,
            listOf(
                CollageItem("a", Rect2D(0.0, 0.0, 600.0, 600.0)),
                CollageItem("b", Rect2D(400.0, 400.0, 500.0, 500.0)),
            ),
        )
        assertEquals(CollageHit.Body("b"), l.hit(Point2D(500.0, 500.0), null, 10.0))
        assertEquals(CollageHit.Body("a"), l.hit(Point2D(100.0, 100.0), null, 10.0))
        assertEquals(CollageHit.Handle("a", CollageHandle.BOTTOM_RIGHT), l.hit(Point2D(600.0, 600.0), "a", 10.0))
        assertNull(l.hit(Point2D(990.0, 990.0), "a", 10.0))
        l = l.broughtToFront("a")
        assertEquals(CollageHit.Body("a"), l.hit(Point2D(500.0, 500.0), null, 10.0))
    }

    @Test
    fun moveStaysInsideAndSnaps() {
        val a = Rect2D(100.0, 100.0, 300.0, 300.0)
        val l = CollageLayout(
            square,
            listOf(CollageItem("a", a), CollageItem("b", Rect2D(600.0, 600.0, 200.0, 200.0))),
        )
        assertEquals(Rect2D(0.0, 700.0, 300.0, 300.0), l.moved(a, -500.0, 2000.0, "a"))
        // Left edge 5 px short of b's left edge: snaps onto it.
        assertEquals(600.0, l.moved(a, 495.0, 0.0, "a").x, 0.0)
        // Far from every line: unchanged.
        assertEquals(Rect2D(150.0, 150.0, 300.0, 300.0), l.moved(a, 50.0, 50.0, "a"))
    }

    @Test
    fun resizeKeepsTheOppositeEdgeAndAMinimum() {
        val a = Rect2D(100.0, 100.0, 300.0, 300.0)
        val l = CollageLayout(square, listOf(CollageItem("a", a)))
        assertEquals(Rect2D(100.0, 100.0, 450.0, 370.0), l.resized(a, CollageHandle.BOTTOM_RIGHT, 150.0, 70.0, "a"))
        val shrunk = l.resized(a, CollageHandle.TOP_LEFT, 900.0, 900.0, "a")
        assertTrue(shrunk.maxX == 400.0 && shrunk.maxY == 400.0 && shrunk.width == CollageLayout.MIN_FRAME)
        assertEquals(1000.0, l.resized(a, CollageHandle.RIGHT, 5000.0, 0.0, "a").maxX, 0.0)
    }

    @Test
    fun coverFillsTheFrame() {
        val frame = Rect2D(0.0, 0.0, 100.0, 100.0)
        assertEquals(Rect2D(-50.0, 0.0, 200.0, 100.0), CollageLayout.coverRect(Size2D(400.0, 200.0), frame))
        assertEquals(Rect2D(0.0, -100.0, 100.0, 300.0), CollageLayout.coverRect(Size2D(100.0, 300.0), frame))
    }

    @Test
    fun focusPicksTheShownPart() {
        val frame = Rect2D(0.0, 0.0, 100.0, 100.0)
        val wide = Size2D(200.0, 100.0)
        assertEquals(-50.0, CollageLayout.coverRect(wide, frame).x, 0.0)
        assertEquals(0.0, CollageLayout.coverRect(wide, frame, Point2D(0.0, 0.5)).x, 0.0)
        assertEquals(-100.0, CollageLayout.coverRect(wide, frame, Point2D(1.0, 0.5)).x, 0.0)
    }

    @Test
    fun panningFollowsTheFingerAndClamps() {
        val frame = Rect2D(0.0, 0.0, 100.0, 100.0)
        val wide = Size2D(200.0, 100.0)
        val c = CollageItem.CENTRED
        // Picture dragged 25 px right: its left edge moves from -50 to -25, so the focus goes 0.5 -> 0.25.
        assertEquals(Point2D(0.25, 0.5), CollageLayout.panned(c, wide, frame, 25.0, 40.0))
        assertEquals(0.0, CollageLayout.panned(c, wide, frame, 500.0, 0.0).x, 0.0)
        assertEquals(1.0, CollageLayout.panned(c, wide, frame, -500.0, 0.0).x, 0.0)
    }
}

class CollageFilesTest {
    @Test
    fun namesAreNumberedLikeTheMacApp() {
        assertEquals("Collage.jpg", CollageFiles.freeName(emptyList()))
        assertEquals("Collage-1.jpg", CollageFiles.freeName(listOf("collage.JPG")))
        assertEquals("Collage-2.jpg", CollageFiles.freeName(listOf("Collage.jpg", "Collage-1.jpg", "Other.jpg")))
    }
}
