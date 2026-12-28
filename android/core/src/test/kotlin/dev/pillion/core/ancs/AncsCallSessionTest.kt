package dev.pillion.core.ancs

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AncsCallSessionTest {
    private class Recorder : AncsCallSession.Listener {
        val writes = mutableListOf<ByteArray>()
        val requested = mutableListOf<UInt>()
        val logs = mutableListOf<String>()
        var calls = emptyList<PhoneCall>()

        override fun writeControlPoint(command: ByteArray) { writes += command }
        override fun onTitleRequested(uid: UInt) { requested += uid }
        override fun onCallsChanged(calls: List<PhoneCall>) { this.calls = calls }
        override fun log(message: String) { logs += message }
    }

    private val out = Recorder()
    private val session = AncsCallSession(out)

    private fun event(id: Int, uid: Int, flags: Int = 0x18, category: Int = 1) =
        session.onNotificationSource(bytes(id, flags, category, 1, uid, 0, 0, 0))

    private fun ring(uid: Int, name: String) {
        event(Ancs.EVENT_ADDED, uid)
        session.onCommandResult(0)
        session.onDataSource(titleResponse(uid.toUInt(), name))
    }

    @Test
    fun `shows the call at once, then its name`() {
        event(Ancs.EVENT_ADDED, 7)
        assertEquals(listOf(PhoneCall(7u, CallPhase.RINGING, null, true, true, false)), out.calls)
        session.onCommandResult(0)
        session.onDataSource(titleResponse(7u, "Ania"))
        assertEquals("Ania", out.calls.single().callerName)
    }

    @Test
    fun `name may arrive before the write is acknowledged`() {
        event(Ancs.EVENT_ADDED, 7)
        session.onDataSource(titleResponse(7u, "Ania"))
        session.onCommandResult(0)
        assertEquals("Ania", out.calls.single().callerName)
    }

    @Test
    fun `answers and declines`() {
        ring(7, "Ania")
        assertTrue(session.perform(7u, CallAction.ANSWER))
        assertContentEquals(bytes(2, 7, 0, 0, 0, 0), out.writes.last())
        session.onCommandResult(0)
        event(Ancs.EVENT_REMOVED, 7)
        assertTrue(out.calls.isEmpty())

        ring(8, "Bartek")
        assertTrue(session.perform(8u, CallAction.DECLINE))
        assertContentEquals(bytes(2, 8, 0, 0, 0, 1), out.writes.last())
    }

    @Test
    fun `answering does not wait for a slow name`() {
        event(Ancs.EVENT_ADDED, 7)
        session.onCommandResult(0)
        assertTrue(session.perform(7u, CallAction.ANSWER))
        assertContentEquals(bytes(2, 7, 0, 0, 0, 0), out.writes.last())
    }

    @Test
    fun `an action waits for the write in progress and goes before queued lookups`() {
        event(Ancs.EVENT_ADDED, 7)
        event(Ancs.EVENT_ADDED, 8)
        session.perform(7u, CallAction.ANSWER)
        assertEquals(1, out.writes.size)
        session.onCommandResult(0)
        assertContentEquals(bytes(2, 7, 0, 0, 0, 0), out.writes[1])
    }

    @Test
    fun `sends an action only once`() {
        ring(7, "Ania")
        assertTrue(session.perform(7u, CallAction.ANSWER))
        assertFalse(session.perform(7u, CallAction.ANSWER))
        assertFalse(session.perform(7u, CallAction.DECLINE))
        assertEquals(2, out.writes.size)
    }

    @Test
    fun `a failed action can be retried`() {
        ring(7, "Ania")
        session.perform(7u, CallAction.ANSWER)
        session.onCommandResult(0xA3)
        assertNull(out.calls.single().pendingAction)
        assertTrue(session.perform(7u, CallAction.ANSWER))
    }

    @Test
    fun `refuses actions that iOS does not offer`() {
        event(Ancs.EVENT_ADDED, 7, flags = 0)
        assertFalse(session.perform(7u, CallAction.ANSWER))
        assertFalse(session.perform(7u, CallAction.DECLINE))
        event(Ancs.EVENT_MODIFIED, 7, flags = 0x08)
        session.onCommandResult(0)
        assertFalse(session.perform(7u, CallAction.DECLINE))
        assertTrue(session.perform(7u, CallAction.ANSWER))
    }

    @Test
    fun `never requests content of other notifications`() {
        for (category in 0..20) if (category != 1 && category != 12) event(Ancs.EVENT_ADDED, 7, category = category)
        assertTrue(out.writes.isEmpty() && out.calls.isEmpty() && out.logs.isEmpty())
    }

    @Test
    fun `hangs up a call in progress that has a new uid`() {
        ring(7, "Ania")
        session.perform(7u, CallAction.ANSWER)
        session.onCommandResult(0)
        event(Ancs.EVENT_REMOVED, 7)
        event(Ancs.EVENT_ADDED, 8, flags = 0x10, category = 12)
        session.onCommandResult(0)
        session.onDataSource(titleResponse(8u, "Ania"))
        val call = out.calls.single()
        assertEquals(PhoneCall(8u, CallPhase.ACTIVE, "Ania", false, false, true), call)
        assertFalse(session.perform(8u, CallAction.ANSWER))
        assertFalse(session.perform(8u, CallAction.DECLINE))
        assertTrue(session.perform(8u, CallAction.HANG_UP))
        assertContentEquals(bytes(2, 8, 0, 0, 0, 1), out.writes.last())
    }

    @Test
    fun `a call in progress may keep the uid of the ringing call`() {
        ring(7, "Ania")
        session.perform(7u, CallAction.ANSWER)
        session.onCommandResult(0)
        event(Ancs.EVENT_MODIFIED, 7, flags = 0x10, category = 12)
        event(Ancs.EVENT_REMOVED, 7)
        assertEquals(PhoneCall(7u, CallPhase.ACTIVE, "Ania", false, false, true), out.calls.single())
        event(Ancs.EVENT_REMOVED, 7, category = 12)
        assertTrue(out.calls.isEmpty())
    }

    @Test
    fun `a queued decline never hangs up an answered call`() {
        event(Ancs.EVENT_ADDED, 7)
        assertTrue(session.perform(7u, CallAction.DECLINE))
        event(Ancs.EVENT_MODIFIED, 7, flags = 0x10, category = 12)
        session.onCommandResult(0)
        assertEquals(1, out.writes.size)
        assertNull(out.calls.single().pendingAction)
    }

    @Test
    fun `a ringing call cannot be hung up`() {
        ring(7, "Ania")
        assertFalse(session.perform(7u, CallAction.HANG_UP))
    }

    @Test
    fun `never logs a caller name`() {
        ring(7, "Ania")
        session.perform(7u, CallAction.ANSWER)
        session.onCommandResult(0xA3)
        event(Ancs.EVENT_REMOVED, 7)
        assertTrue(out.logs.isNotEmpty() && out.logs.none { "Ania" in it })
    }

    @Test
    fun `caller hangs up before the action`() {
        ring(7, "Ania")
        event(Ancs.EVENT_REMOVED, 7)
        assertFalse(session.perform(7u, CallAction.ANSWER))
        assertEquals(1, out.writes.size)
    }

    @Test
    fun `two calls get their own names`() {
        event(Ancs.EVENT_ADDED, 7)
        event(Ancs.EVENT_ADDED, 8)
        session.onCommandResult(0)
        assertEquals(1, out.writes.size)
        session.onDataSource(titleResponse(7u, "Ania"))
        session.onCommandResult(0)
        session.onDataSource(titleResponse(8u, "Bartek"))
        assertEquals(listOf("Ania", "Bartek"), out.calls.map { it.callerName })
    }

    @Test
    fun `late fragments of a finished call do not become the next name`() {
        event(Ancs.EVENT_ADDED, 7)
        session.onCommandResult(0)
        val late = titleResponse(7u, "Ania")
        session.onDataSource(late.copyOfRange(0, 9))
        event(Ancs.EVENT_REMOVED, 7)
        event(Ancs.EVENT_ADDED, 8)
        session.onDataSource(late.copyOfRange(9, late.size))
        session.onCommandResult(0)
        session.onDataSource(titleResponse(8u, "Bartek"))
        assertEquals("Bartek", out.calls.single().callerName)
    }

    @Test
    fun `a lost response times out and unblocks the next lookup`() {
        event(Ancs.EVENT_ADDED, 7)
        session.onCommandResult(0)
        event(Ancs.EVENT_ADDED, 8)
        session.onTitleTimeout(7u)
        assertTrue(out.calls.first().nameLookupFailed)
        assertEquals(listOf(7u, 8u), out.requested)
        session.onCommandResult(0)
        session.onDataSource(titleResponse(7u, "Ania"))
        session.onDataSource(titleResponse(8u, "Bartek"))
        assertEquals("Bartek", out.calls.last().callerName)
    }

    @Test
    fun `a failed lookup leaves the call answerable`() {
        event(Ancs.EVENT_ADDED, 7)
        session.onCommandResult(0xA2)
        assertNull(out.calls.single().callerName)
        assertTrue(out.calls.single().nameLookupFailed)
        assertTrue(session.perform(7u, CallAction.ANSWER))
    }

    @Test
    fun `a caller without a name is not a failed lookup`() {
        ring(7, "")
        assertEquals("", out.calls.single().callerName)
        assertFalse(out.calls.single().nameLookupFailed)
    }

    @Test
    fun `remembers that a call was there before the session`() {
        event(Ancs.EVENT_ADDED, 7, flags = 0x1C)
        event(Ancs.EVENT_MODIFIED, 7, flags = 0x18)
        assertTrue(out.calls.single().preExisting)
    }

    @Test
    fun `ignores garbage`() {
        session.onNotificationSource(ByteArray(3))
        session.onDataSource(bytes(1, 2, 3))
        session.onCommandResult(0)
        event(9, 7)
        event(Ancs.EVENT_REMOVED, 99)
        assertTrue(out.calls.isEmpty() && out.writes.isEmpty())
    }

    @Test
    fun `an old uid is dead after the link drops`() {
        ring(7, "Ania")
        session.close()
        assertTrue(out.calls.isEmpty())
        assertFalse(session.perform(7u, CallAction.ANSWER))
        assertFalse(AncsCallSession(out).perform(7u, CallAction.ANSWER))
        assertEquals(1, out.writes.size)
    }
}
