package dev.pillion.app.link

import android.os.Handler

/** Android allows one GATT operation at a time. This runs them in order, on [handler]'s thread. */
class GattQueue(private val handler: Handler, private val onStuck: (String) -> Unit) {
    private class Op(val name: String, val start: () -> Boolean, var done: (Int) -> Unit)

    private val pending = ArrayDeque<Op>()
    private var current: Op? = null
    private val timeout = Runnable {
        val op = current ?: return@Runnable
        onStuck(op.name)
        complete(STATUS_LOCAL_FAILURE)
    }

    /** [start] returns false if Android refused to begin. [done] gets the GATT status. */
    fun add(name: String, start: () -> Boolean, done: (Int) -> Unit) {
        pending.addLast(Op(name, start, done))
        next()
    }

    /** Ignores callbacks that do not belong to the running operation, such as an MTU change by the iPhone. */
    fun completeIf(name: String, status: Int) {
        if (current?.name == name) complete(status)
    }

    private fun complete(status: Int) {
        val op = current ?: return
        handler.removeCallbacks(timeout)
        current = null
        op.done(status)
        next()
    }

    /**
     * Forgets everything queued. An operation already handed to Android still has to finish before the
     * next one may start, but its result is ignored.
     */
    fun cancelAll() {
        pending.clear()
        current?.done = {}
    }

    /** For a closed connection: nothing will ever finish. */
    fun clear() {
        handler.removeCallbacks(timeout)
        pending.clear()
        current = null
    }

    private fun next() {
        if (current != null) return
        val op = pending.removeFirstOrNull() ?: return
        current = op
        handler.postDelayed(timeout, TIMEOUT_MS)
        if (!op.start()) complete(STATUS_LOCAL_FAILURE)
    }

    companion object {
        const val STATUS_LOCAL_FAILURE = 0x101
        private const val TIMEOUT_MS = 10_000L
    }
}
