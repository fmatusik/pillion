package dev.pillion.core.ancs

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AncsProtocolTest {
    private val uid = 0xF1020304u

    @Test
    fun `parses little-endian uid, including the top bit`() {
        val event = NotificationEvent.parse(bytes(0, 0x18, 1, 2, 0x04, 0x03, 0x02, 0xF1))!!
        assertEquals(NotificationEvent(0, 0x18, 1, 2, uid), event)
        assertTrue(event.canAnswer && event.canDecline)
    }

    @Test
    fun `rejects packets of the wrong size`() {
        assertNull(NotificationEvent.parse(ByteArray(0)))
        assertNull(NotificationEvent.parse(ByteArray(7)))
        assertNull(NotificationEvent.parse(ByteArray(9)))
    }

    @Test
    fun `encodes commands`() {
        assertContentEquals(bytes(0, 4, 3, 2, 0xF1, 1, 128, 0), AncsCommands.getTitle(uid))
        assertContentEquals(bytes(0, 4, 3, 2, 0xF1, 1, 0x2C, 0x01), AncsCommands.getTitle(uid, 300))
        assertContentEquals(bytes(2, 4, 3, 2, 0xF1, 0), AncsCommands.performAction(uid, CallAction.ANSWER))
        assertContentEquals(bytes(2, 4, 3, 2, 0xF1, 1), AncsCommands.performAction(uid, CallAction.DECLINE))
    }

    @Test
    fun `reassembles Polish names at every fragment size`() {
        val name = "Żółta Gęś Łukasz"
        val response = titleResponse(uid, name)
        for (size in 1..response.size) {
            val assembler = TitleResponseAssembler(uid)
            val fragments = response.toList().chunked(size) { it.toByteArray() }
            fragments.dropLast(1).forEach { assertEquals(TitleResponseAssembler.Result.Incomplete, assembler.feed(it)) }
            assertEquals(TitleResponseAssembler.Result.Complete(name), assembler.feed(fragments.last()))
        }
    }

    @Test
    fun `accepts an empty name`() {
        assertEquals(
            TitleResponseAssembler.Result.Complete(""),
            TitleResponseAssembler(uid).feed(titleResponse(uid, "")),
        )
    }

    @Test
    fun `drops a character cut in half by the length limit`() {
        val cut = "Anią".toByteArray().dropLast(1).toByteArray()
        assertEquals(
            TitleResponseAssembler.Result.Complete("Ani"),
            TitleResponseAssembler(uid).feed(titleResponse(uid, cut)),
        )
    }

    @Test
    fun `reports malformed responses`() {
        fun feed(packet: ByteArray) = TitleResponseAssembler(uid).feed(packet)
        assertIs<TitleResponseAssembler.Result.Malformed>(feed(bytes(7)))
        assertEquals(TitleResponseAssembler.Result.OtherUid, feed(titleResponse(5u, "Ania")))
        assertIs<TitleResponseAssembler.Result.Malformed>(feed(titleResponse(uid, "Ania").also { it[5] = 3 }))
        assertIs<TitleResponseAssembler.Result.Malformed>(feed(titleResponse(uid, "Ania") + 0))
        assertIs<TitleResponseAssembler.Result.Malformed>(feed(titleResponse(uid, "x".repeat(129))))
    }
}

internal fun bytes(vararg values: Int): ByteArray = ByteArray(values.size) { values[it].toByte() }

internal fun titleResponse(uid: UInt, name: String): ByteArray = titleResponse(uid, name.toByteArray())

internal fun titleResponse(uid: UInt, name: ByteArray): ByteArray =
    bytes(0) + ByteArray(4) { (uid shr (8 * it)).toByte() } + bytes(1, name.size and 0xFF, name.size shr 8) + name
