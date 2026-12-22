package app.rawboy.viewer.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** The cases of the Mac app's `OrientationTests.swift` and `CropTests.swift`: keep them in step. */
class OrientationTest {
    @Test
    fun exifRoundTrips() {
        for (n in 1..8) assertEquals(n, Orientation.fromExif(n).exif)
    }

    @Test
    fun fourTurnsAreNone() {
        var o = Orientation.UP
        repeat(4) { o = o.then(Orientation.CLOCKWISE) }
        assertEquals(Orientation.UP, o)
        assertEquals(Orientation.UP, Orientation.fromExif(6).then(Orientation.ANTICLOCKWISE))
        assertEquals(6, Orientation.UP.then(Orientation.CLOCKWISE).exif)
        assertEquals(8, Orientation.UP.then(Orientation.ANTICLOCKWISE).exif)
    }

    @Test
    fun inverseUndoes() {
        for (n in 1..8) {
            val o = Orientation.fromExif(n)
            assertEquals(Orientation.UP, o.then(o.inverse))
            assertEquals(Orientation.UP, o.inverse.then(o))
        }
    }

    @Test
    fun turningAMirroredPhoto() {
        assertEquals(7, Orientation.fromExif(2).then(Orientation.CLOCKWISE).exif)
    }

    @Test
    fun deltaTakesOneOrientationToTheOther() {
        for (a in 1..8) for (b in 1..8) {
            assertEquals(b, Orientation.fromExif(a).then(Orientation.delta(a, b)).exif)
        }
    }

    @Test
    fun sidecarOrientation() {
        val text = XmpSidecar.writeOrientation(null, 6)
        assertEquals(6, XmpSidecar.readOrientation(text))
        assertTrue(text.contains("xmlns:tiff=\"http://ns.adobe.com/tiff/1.0/\""))
        val both = XmpSidecar.write(text, Rating(stars = 2))
        assertEquals(6, XmpSidecar.readOrientation(both))
        assertEquals(Rating(stars = 2), XmpSidecar.read(both))
        assertNull(XmpSidecar.readOrientation(XmpSidecar.writeOrientation(both, null)))
    }
}

class CropMathTest {
    private fun close(a: CropRect, b: List<Double>, tol: Double = 1e-9) =
        listOf(a.left, a.top, a.right, a.bottom).zip(b).all { abs(it.first - it.second) <= tol }

    @Test
    fun turnsWithThePicture() {
        val r = CropRect(0.1, 0.2, 0.5, 0.6)
        assertTrue(close(CropMath.rotate(r, 1), listOf(0.4, 0.1, 0.8, 0.5)))
        assertEquals(r, CropMath.rotate(r, 4))
        assertTrue(close(CropMath.rotate(CropMath.rotate(r, 1), -1), listOf(0.1, 0.2, 0.5, 0.6)))
    }

    @Test
    fun aspects() {
        assertEquals(listOf("2:1", "1:2"), listOf(CropAspect.TWO_ONE.label(false), CropAspect.TWO_ONE.label(true)))
        assertEquals("1:2.39", CropAspect.SCOPE.label(true))
        assertEquals(0.5, CropAspect.TWO_ONE.ratio(6000.0, 4000.0, true)!!, 1e-9)
        val scope = CropMath.withAspect(CropRect.FULL, 2.39, 6000.0, 4000.0)
        assertTrue(abs(scope.left) < 1e-6 && abs(scope.right - 1) < 1e-6)
        assertEquals(2.39, scope.width * 6000 / (scope.height * 4000), 1e-5)
    }

    @Test
    fun dragging() {
        val r = CropMath.withAspect(CropRect.FULL, 1.0, 6000.0, 4000.0)
        assertEquals(1.0, r.width * 6000 / (r.height * 4000), 1e-6)
        val d = CropMath.drag(r, CropHandle.BOTTOM_RIGHT, -0.1, 0.3, 1.0, 6000.0, 4000.0)
        assertEquals(1.0, d.width * 6000 / (d.height * 4000), 1e-6)
        assertTrue(d.bottom <= 1)
        val m = CropMath.drag(CropRect(0.2, 0.2, 0.4, 0.4), CropHandle.MOVE, 0.9, -0.5, null, 6000.0, 4000.0)
        assertTrue(close(m, listOf(0.8, 0.0, 1.0, 0.2), 1e-6))
        val free = CropMath.drag(CropRect.FULL, CropHandle.LEFT, 0.25, 0.0, null, 6000.0, 4000.0)
        assertTrue(close(free, listOf(0.25, 0.0, 1.0, 1.0), 1e-6))
        assertEquals(CropHandle.BOTTOM_LEFT, CropMath.handle(CropRect.FULL, 0.01, 0.99, 0.02, 0.02))
        assertEquals(CropHandle.MOVE, CropMath.handle(CropRect.FULL, 0.5, 0.5, 0.02, 0.02))
        assertNull(CropMath.handle(CropRect(0.2, 0.2, 0.4, 0.4), 0.9, 0.9, 0.02, 0.02))
    }

    @Test
    fun cropRectStoresAsText() {
        val r = CropRect(0.1, 0.2, 0.5, 0.6)
        assertEquals(r, CropRect.decode(r.encode()))
        assertNull(CropRect.decode(CropRect.FULL.encode()))
        assertNull(CropRect.decode(null))
        assertNull(CropRect.decode("nonsense"))
    }
}

class DevelopEditsTest {
    @Test
    fun geometryRoundTripsAndKeepsOtherEdits() {
        val rawboy = """{"format":"rawboy-edit","version":1,"values":{"exposure":0.7,"rotation":1}}"""
        val g = DevelopEdits.geometry(rawboy)
        assertNotNull(g)
        g!!
        assertTrue(g.rotation == 1 && !g.mirrored && g.crop.isFull)
        val edited = g.copy(crop = CropRect(0.1, 0.0, 0.9, 0.8))
        val out = DevelopEdits.write(rawboy, edited)!!
        val values = JSONObject(out).getJSONObject("values")
        assertEquals(0.7, values.getDouble("exposure"), 0.0)
        assertEquals(0.1, values.getDouble("cropLeft"), 0.0)
        assertFalse(values.has("cropTop"))
        assertEquals(edited.crop, DevelopEdits.geometry(out)?.crop)
        assertTrue(out.contains("\"cropLeft\":0.1,"))
        assertFalse(out.contains("0000000"))
    }

    @Test
    fun anExtendedCanvasSurvivesAWriteAndTheDatabase() {
        for (crop in listOf(
            """"cropLeft":-0.1,"cropRight":0.8""",
            """"cropLeft":-0.1,"cropTop":-0.2,"cropRight":1.1,"cropBottom":1.2""",
        )) {
            val json = """{"format":"rawboy-edit","version":1,"values":{"exposure":0.7,$crop}}"""
            val g = DevelopEdits.geometry(json)!!
            assertEquals(json, DevelopEdits.write(json, g))
            assertEquals(g.crop, CropRect.decode(g.crop.encode()))
        }
    }

    @Test
    fun anExtendedCanvasIsShownInsideThePhotoAndKeptByTheTool() {
        val extended = CropRect(-0.1, 0.0, 0.8, 1.2)
        assertEquals(CropRect(0.0, 0.0, 0.8, 1.0), extended.insideFrame)
        assertTrue(CropRect(-0.1, -0.1, 1.1, 1.1).insideFrame.isFull)
        assertTrue(CropRect(1.1, 0.0, 1.2, 1.0).insideFrame.isFull)
        assertEquals(extended, CropMath.afterTool(extended.insideFrame, extended))
        val turned = CropMath.rotate(extended, 1)
        assertEquals(turned, CropMath.afterTool(turned.insideFrame, extended, 1))
        val new = CropRect(0.2, 0.0, 0.8, 1.0)
        assertEquals(new, CropMath.afterTool(new, extended))
        assertEquals(CropRect.FULL, CropMath.afterTool(CropRect.FULL, extended))
    }

    @Test
    fun noEditsLeftMeansNoJson() {
        assertNull(DevelopEdits.write(null, DevelopGeometry()))
        assertNull(DevelopEdits.write("""{"format":"rawboy-edit","version":1,"values":{"rotation":2}}""", DevelopGeometry()))
        assertNull(DevelopEdits.geometry("""{"format":"other"}"""))
    }

    @Test
    fun flipVerticalIsAMirrorAndAHalfTurn() {
        val g = DevelopEdits.geometry("""{"format":"rawboy-edit","version":1,"values":{"flipVertical":true}}""")!!
        assertTrue(g.mirrored && g.rotation == 2)
        assertEquals(
            true,
            DevelopEdits.geometry("""{"format":"rawboy-edit","version":1,"values":{"straighten":1.5}}""")?.isStraightened,
        )
    }

    @Test
    fun sidecarKeepsTheJsonEscaped() {
        val json = """{"format":"rawboy-edit","version":1,"values":{"name":"a<b & \"c\""}}"""
        val text = XmpSidecar.writeDevelop(null, json)
        assertFalse(text.contains("a<b"))
        assertEquals(json, XmpSidecar.readDevelop(text))
        assertNull(XmpSidecar.readDevelop(XmpSidecar.writeDevelop(text, null)))
    }
}
