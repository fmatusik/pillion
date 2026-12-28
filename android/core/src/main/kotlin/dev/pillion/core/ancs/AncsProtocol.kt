package dev.pillion.core.ancs

import java.util.UUID

/** Constants and packet codecs from Apple's ANCS specification. All integers are little-endian. */
object Ancs {
    val SERVICE: UUID = UUID.fromString("7905F431-B5CE-4E99-A40F-4B1E122D00D0")
    val NOTIFICATION_SOURCE: UUID = UUID.fromString("9FBF120D-6301-42D9-8C58-25E699A21DBD")
    val CONTROL_POINT: UUID = UUID.fromString("69D1D8F3-45E1-49A8-9821-9BBDFDAAD9D9")
    val DATA_SOURCE: UUID = UUID.fromString("22EAC6E9-24D6-4BB5-BE44-B36ACE7C7BFB")

    const val EVENT_ADDED = 0
    const val EVENT_MODIFIED = 1
    const val EVENT_REMOVED = 2

    /** The notification was already there when this session began. */
    const val FLAG_PRE_EXISTING = 1 shl 2
    const val FLAG_POSITIVE_ACTION = 1 shl 3
    const val FLAG_NEGATIVE_ACTION = 1 shl 4

    const val CATEGORY_INCOMING_CALL = 1

    /** Not in Apple's specification, which ends at 11. Developers report it since about iOS 14. */
    const val CATEGORY_ACTIVE_CALL = 12

    const val COMMAND_GET_NOTIFICATION_ATTRIBUTES = 0
    const val COMMAND_PERFORM_NOTIFICATION_ACTION = 2

    const val ATTRIBUTE_TITLE = 1

    /** Longest caller name we ask for, in bytes. */
    const val MAX_TITLE_BYTES = 128

    fun describeStatus(status: Int): String = when (status) {
        0x00 -> "ok"
        0x05 -> "insufficient authentication (not paired?)"
        0x08 -> "insufficient authorization (notifications not allowed on the iPhone?)"
        0x0F -> "insufficient encryption (not paired?)"
        0xA0 -> "ANCS unknown command"
        0xA1 -> "ANCS invalid command"
        0xA2 -> "ANCS invalid parameter (call already gone?)"
        0xA3 -> "ANCS action failed"
        else -> "GATT status 0x%02X".format(status)
    }
}

enum class CallAction(val id: Int) {
    ANSWER(0),
    DECLINE(1),

    /** The negative action of a call in progress. */
    HANG_UP(1),
}

/** One 8-byte Notification Source packet. */
data class NotificationEvent(
    val eventId: Int,
    val flags: Int,
    val category: Int,
    val categoryCount: Int,
    val uid: UInt,
) {
    val canAnswer: Boolean get() = flags and Ancs.FLAG_POSITIVE_ACTION != 0
    val isPreExisting: Boolean get() = flags and Ancs.FLAG_PRE_EXISTING != 0
    val canDecline: Boolean get() = flags and Ancs.FLAG_NEGATIVE_ACTION != 0

    companion object {
        const val SIZE = 8

        /** Returns null for a malformed packet; the caller ignores it. */
        fun parse(packet: ByteArray): NotificationEvent? {
            if (packet.size != SIZE) return null
            return NotificationEvent(
                eventId = packet[0].toInt() and 0xFF,
                flags = packet[1].toInt() and 0xFF,
                category = packet[2].toInt() and 0xFF,
                categoryCount = packet[3].toInt() and 0xFF,
                uid = readUid(packet, 4),
            )
        }
    }
}

object AncsCommands {
    fun getTitle(uid: UInt, maxBytes: Int = Ancs.MAX_TITLE_BYTES): ByteArray {
        require(maxBytes in 1..0xFFFF)
        return byteArrayOf(Ancs.COMMAND_GET_NOTIFICATION_ATTRIBUTES.toByte()) +
            uidBytes(uid) +
            byteArrayOf(
                Ancs.ATTRIBUTE_TITLE.toByte(),
                (maxBytes and 0xFF).toByte(),
                (maxBytes shr 8).toByte(),
            )
    }

    fun performAction(uid: UInt, action: CallAction): ByteArray =
        byteArrayOf(Ancs.COMMAND_PERFORM_NOTIFICATION_ACTION.toByte()) +
            uidBytes(uid) +
            byteArrayOf(action.id.toByte())
}

/** Reassembles the Data Source response to [AncsCommands.getTitle], however iOS fragments it. */
class TitleResponseAssembler(private val uid: UInt) {
    sealed interface Result {
        data object Incomplete : Result
        data class Complete(val title: String) : Result
        data object OtherUid : Result
        data class Malformed(val reason: String) : Result
    }

    private var buffer = ByteArray(0)

    fun feed(fragment: ByteArray): Result {
        buffer += fragment
        if (buffer.isNotEmpty() && buffer[0].toInt() != Ancs.COMMAND_GET_NOTIFICATION_ATTRIBUTES) {
            return Result.Malformed("unexpected command id ${buffer[0]}")
        }
        if (buffer.size >= 5 && readUid(buffer, 1) != uid) return Result.OtherUid
        if (buffer.size >= 6 && buffer[5].toInt() != Ancs.ATTRIBUTE_TITLE) {
            return Result.Malformed("unexpected attribute id ${buffer[5]}")
        }
        if (buffer.size < HEADER_SIZE) return Result.Incomplete

        val length = (buffer[6].toInt() and 0xFF) or ((buffer[7].toInt() and 0xFF) shl 8)
        if (length > Ancs.MAX_TITLE_BYTES) return Result.Malformed("title longer than requested: $length")
        val end = HEADER_SIZE + length
        return when {
            buffer.size < end -> Result.Incomplete
            buffer.size > end -> Result.Malformed("${buffer.size - end} trailing bytes")
            else -> Result.Complete(decodeUtf8(buffer, HEADER_SIZE, end))
        }
    }

    private companion object {
        /** command (1) + uid (4) + attribute id (1) + length (2) */
        const val HEADER_SIZE = 8
    }
}

/** Decodes UTF-8, dropping a last character that the length limit cut in half. */
private fun decodeUtf8(bytes: ByteArray, start: Int, end: Int): String {
    var lead = end - 1
    while (lead > start && bytes[lead].toInt() and 0xC0 == 0x80) lead--
    var safeEnd = end
    if (lead >= start) {
        val first = bytes[lead].toInt() and 0xFF
        val expected = when {
            first >= 0xF0 -> 4
            first >= 0xE0 -> 3
            first >= 0xC0 -> 2
            else -> 1
        }
        if (end - lead < expected) safeEnd = lead
    }
    return String(bytes, start, safeEnd - start, Charsets.UTF_8)
}

private fun readUid(bytes: ByteArray, offset: Int): UInt =
    (0 until 4).fold(0u) { acc, i -> acc or ((bytes[offset + i].toUInt() and 0xFFu) shl (8 * i)) }

private fun uidBytes(uid: UInt): ByteArray = ByteArray(4) { (uid shr (8 * it)).toByte() }
