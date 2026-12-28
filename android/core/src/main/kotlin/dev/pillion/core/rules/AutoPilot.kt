package dev.pillion.core.rules

import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.CallPhase
import dev.pillion.core.ancs.PhoneCall

/** An automatic action that is about to happen and can still be cancelled. */
data class Countdown(val uid: UInt, val action: CallAction, val secondsLeft: Int, val ruleId: String?)

/**
 * Applies the rules to calls.
 *
 * It acts only when it is certain: one ringing call, no other call, a caller the iPhone named (or clearly has
 * no name for), and a call that began while the phones were connected. In every other case the call is only
 * shown. Each call is decided once, so cancelling is final for that call.
 *
 * Not thread-safe: call every method from the same thread.
 */
class AutoPilot(private val listener: Listener) {
    interface Listener {
        /** Call [onTick] in one second, unless [stopTicking] comes first. */
        fun scheduleTick()
        fun stopTicking()
        fun onCountdown(countdown: Countdown?)
        fun perform(uid: UInt, action: CallAction)
    }

    var rules: List<Rule> = emptyList()

    /** Switching it off stops an automatic action that is on its way. */
    var riding: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            cancel()
        }

    private val decided = HashSet<UInt>()
    private var countdown: Countdown? = null

    fun onCallsChanged(calls: List<PhoneCall>) {
        decided.retainAll(calls.mapTo(HashSet()) { it.uid })

        val call = calls.singleOrNull()
        if (call == null) {
            // Two calls at once: whatever was planned for one of them, the rider decides now.
            calls.forEach { decided += it.uid }
            return cancel()
        }
        if (countdown != null && (countdown?.uid != call.uid || !call.isWaiting)) cancel()
        if (!call.isWaiting || call.uid in decided) return
        if (call.preExisting || call.nameLookupFailed) {
            decided += call.uid
            return
        }
        val name = call.callerName ?: return
        decided += call.uid

        val decision = RuleEngine.decide(rules, name, riding)
        val action = when (decision.action) {
            RuleAction.ANSWER -> CallAction.ANSWER.takeIf { call.canAnswer }
            RuleAction.DECLINE -> CallAction.DECLINE.takeIf { call.canDecline }
            RuleAction.SHOW -> null
        } ?: return
        advance(Countdown(call.uid, action, decision.delaySeconds, decision.ruleId))
    }

    fun onTick() {
        val current = countdown ?: return
        advance(current.copy(secondsLeft = current.secondsLeft - 1))
    }

    fun cancel() {
        if (countdown == null) return
        countdown = null
        listener.stopTicking()
        listener.onCountdown(null)
    }

    private fun advance(next: Countdown) {
        if (next.secondsLeft > 0) {
            countdown = next
            listener.onCountdown(next)
            listener.scheduleTick()
        } else {
            cancel()
            listener.perform(next.uid, next.action)
        }
    }

    private val PhoneCall.isWaiting get() = phase == CallPhase.RINGING && pendingAction == null
}
