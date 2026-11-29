package app.rawboy.viewer.core

import kotlin.math.abs

/** What a culling swipe (or key) does to the photo on screen. [RATE] gives it stars ([CullMark.stars]). */
enum class CullDecision { PICK, REJECT, SKIP, RATE }

/** One photo's decision; [stars] only for [CullDecision.RATE]. */
data class CullMark(val photoId: Long, val decision: CullDecision, val stars: Int = 0)

/** Which photos a culling session goes through. */
enum class CullScope(val label: String) {
    UNFLAGGED("Unflagged"),
    ALL("All"),
    PICKS("Picks"),
    REJECTS("Rejects");

    /** Whether a photo with [rating] belongs to this scope. */
    fun includes(rating: Rating): Boolean = when (this) {
        UNFLAGGED -> rating.flag == null
        ALL -> true
        PICKS -> rating.flag == Flag.PICK
        REJECTS -> rating.flag == Flag.REJECT
    }
}

/**
 * The rating a culling decision leaves. Unlike the keys (`Rating.withFlag`), a swipe **sets** the flag and never
 * toggles it: swiping right on a photo that is already a pick keeps it a pick. Stars are kept; [CullDecision.SKIP]
 * changes nothing. [CullDecision.RATE] sets [stars] (also not a toggle) and, as stars always do, clears a reject.
 */
fun Rating.after(decision: CullDecision, stars: Int = 0): Rating = when (decision) {
    CullDecision.PICK -> copy(flag = Flag.PICK)
    CullDecision.REJECT -> copy(flag = Flag.REJECT)
    CullDecision.SKIP -> this
    CullDecision.RATE -> Rating(stars = stars.coerceIn(0, 5), flag = if (flag == Flag.REJECT) null else flag)
}

/**
 * One pass over a fixed list of photos, one decision each, with undo.
 *
 * The list is a snapshot taken when the session starts, so a photo that is flagged never leaves it (a filtered grid
 * would drop it and shift the next photo under the finger). A step is one photo, or a run of photos decided together
 * (a burst's best picked, the rest rejected). [T] is what undo needs to put the photos back as they were.
 */
class CullSession<T>(val ids: List<Long>, startIndex: Int = 0) {
    /** One decision (or a run of them), with the state the photos had before it. */
    data class Step<T>(val index: Int, val marks: List<CullMark>, val before: T) {
        val photoId: Long get() = marks.first().photoId
    }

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
    val rated: Int get() = latest().count { it.decision == CullDecision.RATE && it.stars > 0 }

    /** Records [decision] for the current photo and moves to the next. Null when the session is finished. */
    fun decide(decision: CullDecision, before: T, stars: Int = 0): Step<T>? {
        val id = current ?: return null
        return record(listOf(CullMark(id, decision, stars)), before)
    }

    /**
     * Records [marks] for the photos from the current one on, in the session's order, and moves past them. Null (and
     * nothing recorded) unless they are exactly the next `marks.size` photos.
     */
    fun decideRun(marks: List<CullMark>, before: T): Step<T>? {
        if (marks.isEmpty() || index + marks.size > ids.size) return null
        if (marks.map { it.photoId }.toSet() != ids.subList(index, index + marks.size).toSet()) return null
        return record(marks, before)
    }

    private fun record(marks: List<CullMark>, before: T): Step<T> {
        val step = Step(index, marks, before)
        log.addLast(step)
        index += marks.size
        return step
    }

    /** Takes the last step back and returns to its first photo. The caller restores [Step.before]. */
    fun undo(): Step<T>? {
        val step = log.removeLastOrNull() ?: return null
        index = step.index
        return step
    }

    /** Starts again from the first photo, forgetting the decisions' undo (the ratings stay). */
    fun restart() {
        log.clear()
        index = 0
    }

    private fun latest(): Collection<CullMark> = log.flatMap { it.marks }.associateBy { it.photoId }.values
}

/**
 * Bursts: runs of photos, next to each other in the culling order, shot within [MAX_GAP_SECONDS] of each other.
 * Dates are EXIF dates ("YYYY:MM:DD HH:MM:SS", whole seconds); photos without one never join a burst.
 */
object Bursts {
    const val MAX_GAP_SECONDS = 1L

    /** The runs of two or more photos, as index ranges into [dates]. */
    fun runs(dates: List<String?>, maxGapSeconds: Long = MAX_GAP_SECONDS): List<IntRange> {
        val seconds = dates.map { it?.let(::epochSeconds) }
        val out = ArrayList<IntRange>()
        var start = 0
        for (i in 1..seconds.size) {
            val a = seconds.getOrNull(i - 1)
            val b = seconds.getOrNull(i)
            val joined = i < seconds.size && a != null && b != null && kotlin.math.abs(b - a) <= maxGapSeconds
            if (!joined) {
                if (i - start >= 2) out.add(start until i)
                start = i
            }
        }
        return out
    }

    /** The burst [index] belongs to, if any. */
    fun at(runs: List<IntRange>, index: Int): IntRange? = runs.firstOrNull { index in it }

    /** Seconds since 1970 for an EXIF date, or null when it doesn't parse. */
    fun epochSeconds(exif: String): Long? = runCatching {
        val t = exif.trim()
        val y = t.substring(0, 4).toInt()
        val mo = t.substring(5, 7).toInt()
        val d = t.substring(8, 10).toInt()
        val h = t.substring(11, 13).toInt()
        val mi = t.substring(14, 16).toInt()
        val s = t.substring(17, 19).toInt()
        java.time.LocalDateTime.of(y, mo, d, h, mi, s).toEpochSecond(java.time.ZoneOffset.UTC)
    }.getOrNull()
}

/**
 * "This or that": the best of a run of photos, two at a time. The kept one ([champion]) stays; the other is set
 * aside and the next photo comes in, until none is left. [result] then picks the champion and rejects the rest, or
 * leaves the ones kept with [keepBoth] unflagged.
 */
class CullDuel(val ids: List<Long>) {
    private data class State(val champion: Int, val next: Int, val marks: Map<Long, CullDecision>)

    private val history = ArrayDeque<State>()
    private var state = State(champion = 0, next = 1, marks = emptyMap())

    val champion: Long get() = ids[state.champion]
    val challenger: Long? get() = ids.getOrNull(state.next)
    val isDone: Boolean get() = state.next >= ids.size
    val canStepBack: Boolean get() = history.isNotEmpty()
    /** Which comparison this is, from 1, and how many there are. */
    val round: Int get() = state.next.coerceAtMost(ids.size - 1)
    val rounds: Int get() = ids.size - 1

    /** The champion beats the challenger: the challenger is rejected. */
    fun keepChampion() = advance(winner = state.champion, loser = state.next, loserMark = CullDecision.REJECT)

    /** The challenger beats the champion: the champion is rejected and the challenger becomes champion. */
    fun keepChallenger() = advance(winner = state.next, loser = state.champion, loserMark = CullDecision.REJECT)

    /** Both are worth keeping: the challenger is left unflagged, the champion stays. */
    fun keepBoth() = advance(winner = state.champion, loser = state.next, loserMark = CullDecision.SKIP)

    fun stepBack() {
        state = history.removeLastOrNull() ?: return
    }

    private fun advance(winner: Int, loser: Int, loserMark: CullDecision) {
        if (isDone) return
        history.addLast(state)
        state = State(champion = winner, next = state.next + 1, marks = state.marks + (ids[loser] to loserMark))
    }

    /** The marks for every photo in [ids] order: the champion picked. Meaningful once [isDone]. */
    fun result(): List<CullMark> = ids.map { id ->
        CullMark(id, if (id == champion) CullDecision.PICK else state.marks[id] ?: CullDecision.SKIP)
    }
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
