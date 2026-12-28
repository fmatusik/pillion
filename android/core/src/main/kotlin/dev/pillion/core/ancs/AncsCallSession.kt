package dev.pillion.core.ancs

enum class CallPhase { RINGING, ACTIVE }

/** A call ringing or in progress on the iPhone right now. */
data class PhoneCall(
    val uid: UInt,
    val phase: CallPhase,
    /** Null until the iPhone tells us, or for good if [nameLookupFailed]; empty when it has no name for the caller. */
    val callerName: String?,
    val canAnswer: Boolean,
    val canDecline: Boolean,
    val canHangUp: Boolean,
    /** Action already sent to the iPhone, so that a second tap does nothing. */
    val pendingAction: CallAction? = null,
    /** We do not know who is calling. Not the same as a caller without a name. */
    val nameLookupFailed: Boolean = false,
    /** The call was already there when the phones connected. */
    val preExisting: Boolean = false,
)

/**
 * Tracks calls during one ANCS session.
 *
 * UIDs are only valid within a session, so create a new instance for every connection and
 * [close] the old one. Not thread-safe: call every method from the same thread.
 *
 * Only calls are processed. Every other notification is dropped on its category byte,
 * before any of its content is requested.
 */
class AncsCallSession(private val listener: Listener) {
    interface Listener {
        /** Write [command] to the Control Point, then report back through [onCommandResult]. */
        fun writeControlPoint(command: ByteArray)
        /** A name lookup started: call [onTitleTimeout] with [uid] if it takes too long. */
        fun onTitleRequested(uid: UInt)
        fun onCallsChanged(calls: List<PhoneCall>)
        /** Diagnostics. Never contains a caller name. */
        fun log(message: String)
    }

    private sealed interface Command {
        val uid: UInt

        data class GetTitle(override val uid: UInt) : Command
        data class Perform(override val uid: UInt, val action: CallAction) : Command
    }

    private val calls = LinkedHashMap<UInt, PhoneCall>()
    private val queue = ArrayDeque<Command>()
    private var writing: Command? = null
    private var titleUid: UInt? = null
    private var assembler: TitleResponseAssembler? = null
    private var closed = false

    fun onNotificationSource(packet: ByteArray) {
        if (closed) return
        val event = NotificationEvent.parse(packet)
        if (event == null) {
            listener.log("Ignored malformed Notification Source packet (${packet.size} bytes)")
            return
        }
        val phase = when (event.category) {
            Ancs.CATEGORY_INCOMING_CALL -> CallPhase.RINGING
            Ancs.CATEGORY_ACTIVE_CALL -> CallPhase.ACTIVE
            else -> return
        }

        when (event.eventId) {
            Ancs.EVENT_ADDED, Ancs.EVENT_MODIFIED -> upsert(event, phase)
            Ancs.EVENT_REMOVED -> remove(event.uid, phase)
            else -> listener.log("Ignored unknown event id ${event.eventId}")
        }
    }

    fun onDataSource(fragment: ByteArray) {
        if (closed) return
        val current = assembler ?: return listener.log("Ignored unexpected Data Source packet")
        val uid = titleUid ?: return
        when (val result = current.feed(fragment)) {
            TitleResponseAssembler.Result.Incomplete -> Unit
            is TitleResponseAssembler.Result.Complete -> finishTitle(uid, result.title)
            TitleResponseAssembler.Result.OtherUid -> {
                // Leftover of a lookup that already timed out. Keep waiting for ours.
                listener.log("Ignored a late Data Source response")
                assembler = TitleResponseAssembler(uid)
            }
            is TitleResponseAssembler.Result.Malformed -> {
                listener.log("Bad Data Source response: ${result.reason}")
                finishTitle(uid, null)
            }
        }
    }

    /** Result of the last [Listener.writeControlPoint]; [status] is the raw GATT/ANCS status. */
    fun onCommandResult(status: Int) {
        if (closed) return
        val command = writing ?: return
        writing = null
        if (status != 0) listener.log("$command failed: ${Ancs.describeStatus(status)}")
        when (command) {
            is Command.GetTitle -> if (status != 0 && titleUid == command.uid) finishTitle(command.uid, null)
            is Command.Perform -> {
                if (status == 0) {
                    listener.log("iPhone accepted ${command.action}")
                } else {
                    // Let the rider try again if the call is still ringing.
                    update(command.uid) { it.copy(pendingAction = null) }
                }
            }
        }
        pump()
    }

    /** Call when the title did not arrive in time. The call stays visible, without a name. */
    fun onTitleTimeout(uid: UInt) {
        if (closed || titleUid != uid) return
        listener.log("Timed out waiting for the caller name")
        finishTitle(uid, null)
    }

    /** Returns false if the action is not possible: unknown call, not offered, or already sent. */
    fun perform(uid: UInt, action: CallAction): Boolean {
        val call = calls[uid] ?: return false
        val offered = when (action) {
            CallAction.ANSWER -> call.canAnswer
            CallAction.DECLINE -> call.canDecline
            CallAction.HANG_UP -> call.canHangUp
        }
        if (closed || !offered || call.pendingAction != null) return false
        update(uid) { it.copy(pendingAction = action) }
        // The rider is waiting: actions go ahead of any queued name lookup.
        queue.addFirst(Command.Perform(uid, action))
        pump()
        return true
    }

    /** The link dropped: forget every UID. */
    fun close() {
        if (closed) return
        closed = true
        queue.clear()
        writing = null
        titleUid = null
        assembler = null
        if (calls.isNotEmpty()) {
            calls.clear()
            listener.onCallsChanged(emptyList())
        }
    }

    private fun upsert(event: NotificationEvent, phase: CallPhase) {
        val known = calls[event.uid]
        val ringing = phase == CallPhase.RINGING
        val next = PhoneCall(
            uid = event.uid,
            phase = phase,
            callerName = known?.callerName,
            canAnswer = ringing && event.canAnswer,
            canDecline = ringing && event.canDecline,
            canHangUp = !ringing && event.canDecline,
            // An action sent to a ringing call is over once the call is in progress.
            pendingAction = known?.pendingAction?.takeIf { known.phase == phase },
            nameLookupFailed = known?.nameLookupFailed ?: false,
            preExisting = known?.preExisting ?: event.isPreExisting,
        )
        if (next == known) return
        // A tap meant for a ringing call must never reach the call in progress: both use the same action id.
        if (known != null && known.phase != phase) queue.removeAll { it is Command.Perform && it.uid == event.uid }
        calls[event.uid] = next
        listener.onCallsChanged(calls.values.toList())
        if (known?.phase != phase) listener.log("Call $phase, flags ${event.flags}")
        if (known == null) {
            queue.addLast(Command.GetTitle(event.uid))
            pump()
        }
    }

    private fun remove(uid: UInt, phase: CallPhase) {
        // The end of ringing may arrive after the same UID was already reported as in progress.
        if (calls[uid]?.phase != phase) return
        queue.removeAll { it.uid == uid }
        calls.remove(uid)
        listener.log("Call no longer $phase")
        listener.onCallsChanged(calls.values.toList())
        // A lookup in flight is left alone: its late fragments must not be read as the next caller's name.
    }

    /** [title] is null when the lookup failed. */
    private fun finishTitle(uid: UInt, title: String?) {
        titleUid = null
        assembler = null
        update(uid) { it.copy(callerName = title, nameLookupFailed = title == null) }
        pump()
    }

    private fun update(uid: UInt, change: (PhoneCall) -> PhoneCall) {
        val old = calls[uid] ?: return
        val new = change(old)
        if (new == old) return
        calls[uid] = new
        listener.onCallsChanged(calls.values.toList())
    }

    /** Sends the next command. One write at a time, and one title response at a time. */
    private fun pump() {
        if (closed || writing != null) return
        val index = queue.indexOfFirst { it is Command.Perform || titleUid == null }
        if (index < 0) return
        val command = queue.removeAt(index)
        writing = command
        when (command) {
            is Command.GetTitle -> {
                titleUid = command.uid
                assembler = TitleResponseAssembler(command.uid)
                listener.onTitleRequested(command.uid)
                listener.writeControlPoint(AncsCommands.getTitle(command.uid))
            }
            is Command.Perform -> listener.writeControlPoint(AncsCommands.performAction(command.uid, command.action))
        }
    }
}
