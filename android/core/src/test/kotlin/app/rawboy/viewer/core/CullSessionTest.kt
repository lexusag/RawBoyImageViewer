package app.rawboy.viewer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CullSessionTest {
    @Test
    fun decisionsSetFlagsAndNeverToggle() {
        val pick = Rating(stars = 3, flag = Flag.PICK)
        assertEquals(pick, pick.after(CullDecision.PICK))
        assertEquals(Rating(3, Flag.REJECT), pick.after(CullDecision.REJECT))
        assertEquals(pick, pick.after(CullDecision.SKIP))
        assertEquals(Rating(0, Flag.PICK), Rating.NONE.after(CullDecision.PICK))
    }

    @Test
    fun scopes() {
        assertTrue(CullScope.UNFLAGGED.includes(Rating(4, null)))
        assertFalse(CullScope.UNFLAGGED.includes(Rating(0, Flag.PICK)))
        assertTrue(CullScope.ALL.includes(Rating(0, Flag.REJECT)))
        assertTrue(CullScope.REJECTS.includes(Rating(0, Flag.REJECT)))
        assertFalse(CullScope.REJECTS.includes(Rating.NONE))
    }

    @Test
    fun walksTheSnapshotAndUndoes() {
        val s = CullSession<Rating>(listOf(10, 11, 12))
        assertEquals(10L, s.current)
        assertFalse(s.canUndo)
        s.decide(CullDecision.PICK, Rating.NONE)
        s.decide(CullDecision.REJECT, Rating(2, null))
        assertEquals(12L, s.current)
        assertEquals(1, s.picks)
        assertEquals(1, s.rejects)

        val back = s.undo()!!
        assertEquals(11L, back.photoId)
        assertEquals(Rating(2, null), back.before)
        assertEquals(11L, s.current)
        assertEquals(0, s.rejects)

        s.decide(CullDecision.SKIP, Rating(2, null))
        s.decide(CullDecision.PICK, Rating.NONE)
        assertTrue(s.isFinished)
        assertNull(s.current)
        assertNull(s.decide(CullDecision.PICK, Rating.NONE))
        assertEquals(2, s.picks)
        assertEquals(1, s.skipped)

        // Undo from the end goes back to the last photo.
        assertEquals(12L, s.undo()!!.photoId)
        assertFalse(s.isFinished)
    }

    @Test
    fun countsTheLatestDecisionPerPhoto() {
        val s = CullSession<Rating>(listOf(1, 2), startIndex = 0)
        s.decide(CullDecision.PICK, Rating.NONE)
        s.undo()
        s.decide(CullDecision.REJECT, Rating.NONE)
        assertEquals(0, s.picks)
        assertEquals(1, s.rejects)
    }

    @Test
    fun startIndexIsClamped() {
        assertTrue(CullSession<Rating>(listOf(1), startIndex = 5).isFinished)
        assertTrue(CullSession<Rating>(emptyList()).isFinished)
    }

    @Test
    fun swipeDirections() {
        assertNull(CullSwipe.direction(3f, 2f, slop = 8f))
        assertEquals(CullGesture.PICK, CullSwipe.direction(40f, 10f, 8f))
        assertEquals(CullGesture.REJECT, CullSwipe.direction(-40f, 30f, 8f))
        assertEquals(CullGesture.SKIP, CullSwipe.direction(5f, -40f, 8f))
        assertEquals(CullGesture.UNDO, CullSwipe.direction(-5f, 40f, 8f))
        // Diagonal: up a bit more than sideways, but not enough to count as vertical.
        assertNull(CullSwipe.direction(30f, -40f, 8f))
    }

    @Test
    fun swipeRelease() {
        val w = 1000f
        val h = 2000f
        val fling = 1500f
        // Past 35% of the width commits.
        assertEquals(CullGesture.PICK, CullSwipe.release(360f, 0f, 0f, 0f, w, h, fling, 8f))
        // Short and slow springs back.
        assertNull(CullSwipe.release(200f, 0f, 300f, 0f, w, h, fling, 8f))
        // Short but flung commits.
        assertEquals(CullGesture.REJECT, CullSwipe.release(-120f, 10f, -2500f, 0f, w, h, fling, 8f))
        // A fling against the drag's direction doesn't.
        assertNull(CullSwipe.release(-120f, 10f, 2500f, 0f, w, h, fling, 8f))
        // Up by 35% of the height.
        assertEquals(CullGesture.SKIP, CullSwipe.release(0f, -700f, 0f, 0f, w, h, fling, 8f))
        assertNull(CullSwipe.release(0f, -600f, 0f, 0f, w, h, fling, 8f))
        assertEquals(CullGesture.UNDO, CullSwipe.release(0f, 300f, 0f, 2000f, w, h, fling, 8f))
        assertEquals(0.5f, CullSwipe.progress(175f, 0f, w, h), 1e-4f)
    }
}
