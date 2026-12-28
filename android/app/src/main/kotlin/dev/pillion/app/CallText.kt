package dev.pillion.app

import android.content.Context
import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.CallPhase
import dev.pillion.core.ancs.PhoneCall
import dev.pillion.core.rules.Countdown

/** The words of the call screen and of the notification, so that both say the same. */
fun callerName(context: Context, call: PhoneCall): String {
    val name = call.callerName
    return when {
        !name.isNullOrBlank() -> name
        name == null && !call.nameLookupFailed -> context.getString(R.string.caller_loading)
        else -> context.getString(R.string.caller_unknown)
    }
}

fun headline(context: Context, call: PhoneCall, countdown: Countdown?): String = when {
    countdown != null -> context.getString(
        if (countdown.action == CallAction.ANSWER) R.string.answering_in else R.string.declining_in,
        countdown.secondsLeft,
    )
    else -> context.getString(
        when (call.pendingAction) {
            CallAction.ANSWER -> R.string.sending_answer
            CallAction.DECLINE -> R.string.sending_decline
            CallAction.HANG_UP -> R.string.sending_hang_up
            null -> if (call.phase == CallPhase.RINGING) R.string.incoming_call else R.string.call_in_progress
        },
    )
}
