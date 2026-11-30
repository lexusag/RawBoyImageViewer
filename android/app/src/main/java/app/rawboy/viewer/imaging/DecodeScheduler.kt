package app.rawboy.viewer.imaging

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CancellationException

/** Who is waiting for a slow decode; lower runs first. */
enum class DecodePriority { SCREEN, PREFETCH, GRID }

/**
 * Runs the slow decodes (a raw with no embedded preview, which the system decodes in full) a few at a time.
 * Waiting requests are served by priority, then first come first served, so the photo on screen jumps ahead of the
 * look-ahead and the grid's thumbnails. A request cancelled while it waits leaves the queue at once; a decode already
 * running can't be stopped, so nothing is started for a request cancelled by then.
 */
class DecodeScheduler(private val permits: Int) {
    class Ticket(var priority: DecodePriority) {
        internal var seq = 0L
        internal val granted = CompletableDeferred<Unit>()

        /** True once a place was given: the decode is running or done and can't be called off. */
        val started: Boolean get() = granted.isCompleted
    }

    private val lock = Any()
    private val waiting = ArrayList<Ticket>()
    private var running = 0
    private var counter = 0L

    /** Moves a waiting [ticket] up when something more urgent wants the same result. */
    fun raise(ticket: Ticket, to: DecodePriority) {
        synchronized(lock) {
            if (to < ticket.priority) ticket.priority = to
        }
    }

    suspend fun <T> run(ticket: Ticket, block: () -> T): T {
        synchronized(lock) {
            ticket.seq = counter++
            if (running < permits) {
                running++
                ticket.granted.complete(Unit)
            } else {
                waiting.add(ticket)
            }
        }
        try {
            ticket.granted.await()
        } catch (e: CancellationException) {
            synchronized(lock) {
                if (!waiting.remove(ticket)) release()
            }
            throw e
        }
        try {
            return block()
        } finally {
            synchronized(lock) { release() }
        }
    }

    /** Called with the lock held: hands the freed place to the most urgent waiter. */
    private fun release() {
        running--
        val next = waiting.minWithOrNull(compareBy<Ticket>({ it.priority }, { it.seq })) ?: return
        waiting.remove(next)
        running++
        next.granted.complete(Unit)
    }
}
