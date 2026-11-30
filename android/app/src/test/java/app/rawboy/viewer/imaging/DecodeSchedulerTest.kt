package app.rawboy.viewer.imaging

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import java.util.Collections
import org.junit.Test

class DecodeSchedulerTest {
    @Test
    fun urgentWaiterOvertakesTheQueue() = runBlocking(Dispatchers.Default) {
        val scheduler = DecodeScheduler(permits = 1)
        val order = Collections.synchronizedList(ArrayList<String>())
        val release = CompletableDeferred<Unit>()
        val first = async {
            scheduler.run(DecodeScheduler.Ticket(DecodePriority.GRID)) { order += "first"; kotlinx.coroutines.runBlocking { release.await() } }
        }
        while (order.isEmpty()) delay(5)
        val jobs = listOf(
            "grid" to DecodePriority.GRID,
            "prefetch" to DecodePriority.PREFETCH,
            "screen" to DecodePriority.SCREEN,
        ).map { (name, p) ->
            async(start = CoroutineStart.DEFAULT) { scheduler.run(DecodeScheduler.Ticket(p)) { order += name } }.also { delay(20) }
        }
        release.complete(Unit)
        (jobs + first).awaitAll()
        assertEquals(listOf("first", "screen", "prefetch", "grid"), order)
    }

    @Test
    fun cancelledWaiterNeverRuns() = runBlocking(Dispatchers.Default) {
        val scheduler = DecodeScheduler(permits = 1)
        val ran = Collections.synchronizedList(ArrayList<String>())
        val release = CompletableDeferred<Unit>()
        val busy = async {
            scheduler.run(DecodeScheduler.Ticket(DecodePriority.SCREEN)) { ran += "busy"; kotlinx.coroutines.runBlocking { release.await() } }
        }
        while (ran.isEmpty()) delay(5)
        val stale = async { scheduler.run(DecodeScheduler.Ticket(DecodePriority.PREFETCH)) { ran += "stale" } }
        delay(30)
        stale.cancel()
        val next = async { scheduler.run(DecodeScheduler.Ticket(DecodePriority.GRID)) { ran += "next" } }
        delay(30)
        release.complete(Unit)
        busy.await()
        next.await()
        assertTrue("stale" !in ran)
        assertEquals(listOf("busy", "next"), ran)
    }
}
