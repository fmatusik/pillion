package dev.pillion.core.ancs

/** A call ringing on the iPhone right now. */
data class IncomingCall(
    val uid: UInt,
    /** Null until the iPhone tells us; empty when it has no name for the caller. */
    val callerName: String?,
    val canAnswer: Boolean,
    val canDecline: Boolean,
    /** Action already sent to the iPhone, so that a second tap does nothing. */
    val pendingAction: CallAction? = null,
)

/**
 * Tracks incoming calls during one ANCS session.
 *
 * UIDs are only valid within a session, so create a new instance for every connection and
 * [close] the old one. Not thread-safe: call every method from the same thread.
 *
 * Only incoming calls are processed. Every other notification is dropped on its category byte,
 * before any of its content is requested.
 */
class AncsCallSession(private val listener: Listener) {
    interface Listener {
        /** Write [command] to the Control Point, then report back through [onCommandResult]. */
        fun writeControlPoint(command: ByteArray)
        /** A name lookup started: call [onTitleTimeout] with [uid] if it takes too long. */
        fun onTitleRequested(uid: UInt)
        fun onCallsChanged(calls: List<IncomingCall>)
        /** Diagnostics. Never contains a caller name. */
        fun log(message: String)
    }

    private sealed interface Command {
        val uid: UInt

        data class GetTitle(override val uid: UInt) : Command
        data class Perform(override val uid: UInt, val action: CallAction) : Command
    }

    private val calls = LinkedHashMap<UInt, IncomingCall>()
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
        if (event.category != Ancs.CATEGORY_INCOMING_CALL) {
            // Header only, to find out whether iOS reports a call in progress under a newer category.
            if (event.category > Ancs.LAST_DOCUMENTED_CATEGORY) {
                listener.log("Undocumented category ${event.category}: event ${event.eventId}, flags ${event.flags}")
            }
            return
        }

        when (event.eventId) {
            Ancs.EVENT_ADDED, Ancs.EVENT_MODIFIED -> upsert(event)
            Ancs.EVENT_REMOVED -> remove(event.uid)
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
                finishTitle(uid, "")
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
            is Command.GetTitle -> if (status != 0 && titleUid == command.uid) finishTitle(command.uid, "")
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
        finishTitle(uid, "")
    }

    /** Returns false if the action is not possible: unknown call, not offered, or already sent. */
    fun perform(uid: UInt, action: CallAction): Boolean {
        val call = calls[uid] ?: return false
        val offered = if (action == CallAction.ANSWER) call.canAnswer else call.canDecline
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

    private fun upsert(event: NotificationEvent) {
        val known = calls[event.uid]
        val next = known?.copy(canAnswer = event.canAnswer, canDecline = event.canDecline)
            ?: IncomingCall(event.uid, null, event.canAnswer, event.canDecline)
        if (next == known) return
        calls[event.uid] = next
        listener.onCallsChanged(calls.values.toList())
        if (known == null) {
            listener.log("Incoming call (answer=${event.canAnswer}, decline=${event.canDecline})")
            queue.addLast(Command.GetTitle(event.uid))
            pump()
        }
    }

    private fun remove(uid: UInt) {
        queue.removeAll { it.uid == uid }
        if (calls.remove(uid) == null) return
        listener.log("Call no longer ringing")
        listener.onCallsChanged(calls.values.toList())
        // A lookup in flight is left alone: its late fragments must not be read as the next caller's name.
    }

    private fun finishTitle(uid: UInt, title: String) {
        titleUid = null
        assembler = null
        update(uid) { it.copy(callerName = title) }
        pump()
    }

    private fun update(uid: UInt, change: (IncomingCall) -> IncomingCall) {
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
