package dev.pillion.app.ui

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.pillion.app.AppState
import dev.pillion.app.R
import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.CallPhase
import dev.pillion.core.ancs.PhoneCall

private class BigButton(val label: Int, val color: Color, val textColor: Color, val onClick: () -> Unit)

/**
 * The only screen used while riding. The caller takes the top third and the buttons share the rest, edge to
 * edge, so that each one is at least a third of the screen high. A button is there only when it does something.
 */
@Composable
fun CallScreen(state: AppState, call: PhoneCall, perform: (CallAction) -> Unit, cancel: () -> Unit) {
    val countdown = state.countdown?.takeIf { it.uid == call.uid }
    val buttons = when {
        countdown != null -> listOf(BigButton(R.string.cancel_countdown, Colors.active, Colors.onActive, cancel))
        call.pendingAction != null -> emptyList()
        else -> listOfNotNull(
            BigButton(R.string.answer, Colors.answer, Color.White) { perform(CallAction.ANSWER) }
                .takeIf { call.canAnswer },
            BigButton(R.string.decline, Colors.end, Color.White) { perform(CallAction.DECLINE) }
                .takeIf { call.canDecline },
            BigButton(R.string.hang_up, Colors.end, Color.White) { perform(CallAction.HANG_UP) }
                .takeIf { call.canHangUp },
        )
    }
    val headline = when {
        countdown != null -> stringResource(
            if (countdown.action == CallAction.ANSWER) R.string.answering_in else R.string.declining_in,
            countdown.secondsLeft,
        )
        else -> stringResource(
            when (call.pendingAction) {
                CallAction.ANSWER -> R.string.sending_answer
                CallAction.DECLINE -> R.string.sending_decline
                CallAction.HANG_UP -> R.string.sending_hang_up
                null -> if (call.phase == CallPhase.RINGING) R.string.incoming_call else R.string.call_in_progress
            },
        )
    }
    val name = call.callerName
    val caller = when {
        !name.isNullOrBlank() -> name
        name == null && !call.nameLookupFailed -> stringResource(R.string.caller_loading)
        else -> stringResource(R.string.caller_unknown)
    }

    Column(Modifier.fillMaxSize().background(Colors.background)) {
        Caller(headline, caller, emphasize = countdown != null, Modifier.weight(1f))
        val landscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
        if (landscape) {
            Row(Modifier.weight(2f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                buttons.forEach { Pad(it, Modifier.weight(1f).fillMaxHeight()) }
            }
        } else {
            Column(Modifier.weight(2f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                buttons.forEach { Pad(it, Modifier.weight(1f).fillMaxWidth()) }
            }
        }
    }
}

@Composable
private fun Caller(headline: String, caller: String, emphasize: Boolean, modifier: Modifier) {
    Column(modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.Center) {
        Text(
            headline,
            color = if (emphasize) Colors.active else Colors.muted,
            fontSize = 28.sp,
            fontWeight = FontWeight.SemiBold,
        )
        BasicText(
            caller,
            style = TextStyle(color = Colors.text, fontWeight = FontWeight.Bold, lineHeight = 1.1.em),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            autoSize = TextAutoSize.StepBased(minFontSize = 28.sp, maxFontSize = 72.sp),
        )
    }
}

@Composable
private fun Pad(button: BigButton, modifier: Modifier) {
    Box(
        modifier.background(button.color).clickable(role = Role.Button, onClick = button.onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            stringResource(button.label),
            color = button.textColor,
            fontSize = 52.sp,
            fontWeight = FontWeight.Black,
            textAlign = TextAlign.Center,
        )
    }
}
