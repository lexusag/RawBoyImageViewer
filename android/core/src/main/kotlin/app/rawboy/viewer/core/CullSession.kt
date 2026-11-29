package app.rawboy.viewer.core

import kotlin.math.abs

/** What a culling swipe (or key) does to the photo on screen. */
enum class CullDecision { PICK, REJECT, SKIP }

/** Which photos a culling session goes through. */
enum class CullScope(val label: String) {
    UNFLAGGED("Unflagged"),
    ALL("All"),
    REJECTS("Rejects");

    /** Whether a photo with [rating] belongs to this scope. */
    fun includes(rating: Rating): Boolean = when (this) {
        UNFLAGGED -> rating.flag == null
        ALL -> true
        REJECTS -> rating.flag == Flag.REJECT
    }
}

/**
 * The rating a culling decision leaves. Unlike the keys (`Rating.withFlag`), a swipe **sets** the flag and never
 * toggles it: swiping right on a photo that is already a pick keeps it a pick. Stars are kept; [CullDecision.SKIP]
 * changes nothing.
 */
fun Rating.after(decision: CullDecision): Rating = when (decision) {
    CullDecision.PICK -> copy(flag = Flag.PICK)
    CullDecision.REJECT -> copy(flag = Flag.REJECT)
    CullDecision.SKIP -> this
}

/**
 * One pass over a fixed list of photos, one decision each, with undo.
 *
 * The list is a snapshot taken when the session starts, so a photo that is flagged never leaves it (a filtered grid
 * would drop it and shift the next photo under the finger). [T] is what undo needs to put a photo back as it was.
 */
class CullSession<T>(val ids: List<Long>, startIndex: Int = 0) {
    /** One decision, with the state the photo had before it. */
    data class Step<T>(val index: Int, val photoId: Long, val decision: CullDecision, val before: T)

    var index: Int = startIndex.coerceIn(0, ids.size)
        private set

    private val log = ArrayDeque<Step<T>>()

    val current: Long? get() = ids.getOrNull(index)
    val isFinished: Boolean get() = index >= ids.size
    val canUndo: Boolean get() = log.isNotEmpty()
    val total: Int get() = ids.size

    /** Decisions made in this session, latest per photo (undone ones are gone). */
    val picks: Int get() = latest().count { it.decision == CullDecision.PICK }
    val rejects: Int get() = latest().count { it.decision == CullDecision.REJECT }
    val skipped: Int get() = latest().count { it.decision == CullDecision.SKIP }

    /** Records [decision] for the current photo and moves to the next. Null when the session is finished. */
    fun decide(decision: CullDecision, before: T): Step<T>? {
        val id = current ?: return null
        val step = Step(index, id, decision, before)
        log.addLast(step)
        index++
        return step
    }

    /** Takes the last decision back and returns to its photo. The caller restores [Step.before]. */
    fun undo(): Step<T>? {
        val step = log.removeLastOrNull() ?: return null
        index = step.index
        return step
    }

    private fun latest(): Collection<Step<T>> = log.associateBy { it.photoId }.values
}

/** A finished culling drag, read from where the finger went and how fast. */
enum class CullGesture { PICK, REJECT, SKIP, UNDO }

/**
 * Turns a drag into a [CullGesture]: right = pick, left = reject, up = skip, down = undo.
 *
 * A decision needs the photo dragged past [DISTANCE] of the view's width (height for up/down) or flung faster than
 * the fling speed in its direction. Up and down need a mostly vertical drag ([VERTICAL_BIAS]), so a sloppy sideways
 * swipe is never read as a skip or an undo.
 */
object CullSwipe {
    const val DISTANCE = 0.35f
    const val VERTICAL_BIAS = 1.5f

    /** The direction a drag points in, or null while it is too short to tell ([slop] px). */
    fun direction(dx: Float, dy: Float, slop: Float): CullGesture? {
        if (abs(dx) < slop && abs(dy) < slop) return null
        return if (abs(dy) > abs(dx) * VERTICAL_BIAS) {
            if (dy < 0) CullGesture.SKIP else CullGesture.UNDO
        } else if (abs(dx) >= abs(dy)) {
            if (dx > 0) CullGesture.PICK else CullGesture.REJECT
        } else {
            null // diagonal: neither
        }
    }

    /** How far towards committing the drag is, 0..1 (1 = released now, it commits). */
    fun progress(dx: Float, dy: Float, width: Float, height: Float): Float {
        val g = direction(dx, dy, slop = 1f) ?: return 0f
        val along = when (g) {
            CullGesture.PICK, CullGesture.REJECT -> abs(dx) / (width * DISTANCE)
            CullGesture.SKIP, CullGesture.UNDO -> abs(dy) / (height * DISTANCE)
        }
        return along.coerceIn(0f, 1f)
    }

    /**
     * The gesture a released drag commits, or null to spring back. [vx]/[vy] in px/s, [flingVelocity] the speed
     * that commits on its own (px/s).
     */
    fun release(
        dx: Float, dy: Float, vx: Float, vy: Float,
        width: Float, height: Float, flingVelocity: Float, slop: Float,
    ): CullGesture? {
        val g = direction(dx, dy, slop) ?: return null
        if (progress(dx, dy, width, height) >= 1f) return g
        val flung = when (g) {
            CullGesture.PICK -> vx > flingVelocity
            CullGesture.REJECT -> vx < -flingVelocity
            CullGesture.SKIP -> vy < -flingVelocity
            CullGesture.UNDO -> vy > flingVelocity
        }
        return if (flung) g else null
    }
}
