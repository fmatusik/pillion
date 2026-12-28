package dev.pillion.app.ui

import android.content.res.Configuration
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.pillion.app.AppState
import dev.pillion.app.R
import dev.pillion.app.callerName
import dev.pillion.app.headline
import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.PhoneCall

private class Pad(
    val label: Int,
    val kanji: String,
    val color: Color,
    val symbol: Symbol,
    /** Shown inside the symbol. */
    val number: Int? = null,
    val onClick: () -> Unit,
)

/**
 * The only screen used while riding. The buttons fill three quarters of it, so that each is at least a third of the
 * screen high, and differ in place, colour and shape. A button is there only when it does something.
 */
@Composable
fun CallScreen(state: AppState, call: PhoneCall, perform: (CallAction) -> Unit, cancel: () -> Unit) {
    val countdown = state.countdown?.takeIf { it.uid == call.uid }
    val pads = when {
        countdown != null -> listOf(
            Pad(R.string.cancel_countdown, "取消", Accent.violet, Symbol.CIRCLE, countdown.secondsLeft, cancel),
        )
        call.pendingAction != null -> emptyList()
        else -> listOfNotNull(
            Pad(R.string.answer, "応答", Accent.lime, Symbol.CIRCLE) { perform(CallAction.ANSWER) }
                .takeIf { call.canAnswer },
            Pad(R.string.decline, "拒否", Accent.red, Symbol.CROSS) { perform(CallAction.DECLINE) }
                .takeIf { call.canDecline },
            Pad(R.string.hang_up, "終了", Accent.red, Symbol.CROSS) { perform(CallAction.HANG_UP) }
                .takeIf { call.canHangUp },
        )
    }
    val headline = headline(LocalContext.current, call, countdown)
    val caller = callerName(LocalContext.current, call)

    Column(Modifier.fillMaxSize().padding(horizontal = 8.dp).padding(bottom = 8.dp)) {
        if (LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE) {
            // Too low for two lines: the name stands next to the headline.
            Row(
                Modifier.weight(1f).padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(20.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Headline(headline)
                CallerName(caller, maxLines = 1, Modifier.weight(1f))
            }
            Row(Modifier.weight(2f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pads.forEach { CallPad(it, Modifier.weight(1f).fillMaxHeight()) }
            }
        } else {
            Column(Modifier.weight(1f).padding(horizontal = 12.dp), verticalArrangement = Arrangement.Center) {
                Headline(headline)
                CallerName(caller, maxLines = 2)
            }
            Column(Modifier.weight(3f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                pads.forEach { CallPad(it, Modifier.weight(1f).fillMaxWidth()) }
            }
        }
    }
}

@Composable
private fun Headline(text: String) = Label(text, color = LocalPalette.current.ink, size = 22.sp)

@Composable
private fun CallerName(name: String, maxLines: Int, modifier: Modifier = Modifier) = BasicText(
    name,
    modifier,
    style = Type.name.copy(color = LocalPalette.current.ink),
    maxLines = maxLines,
    overflow = TextOverflow.Ellipsis,
    autoSize = TextAutoSize.StepBased(minFontSize = 28.sp, maxFontSize = 72.sp),
)

@Composable
private fun CallPad(pad: Pad, modifier: Modifier) {
    val touches = remember { MutableInteractionSource() }
    val pressed by touches.collectIsPressedAsState()
    // The colours of the symbol split for a moment under the finger.
    val split = remember { Animatable(0f) }
    LaunchedEffect(pressed) {
        if (pressed) split.snapTo(1f)
        split.animateTo(0f, tween(durationMillis = 320))
    }
    Box(
        modifier.clip(FieldShape).background(pad.color)
            .clickable(touches, ripple(), role = Role.Button, onClick = pad.onClick),
    ) {
        Kanji(
            pad.kanji,
            Accent.ink.copy(alpha = 0.1f),
            size = 170.sp,
            Modifier.align(Alignment.CenterEnd).wrapContentSize(unbounded = true).offset(x = 34.dp),
        )
        Column(
            Modifier.align(Alignment.Center),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Canvas(Modifier.size(104.dp)) {
                    val width = 9.dp.toPx()
                    val radius = (size.minDimension - width) / 2
                    val shift = Offset(12.dp.toPx() * split.value, 0f)
                    if (split.value > 0f) {
                        symbol(pad.symbol, Accent.cobalt, center - shift, radius, width)
                        symbol(pad.symbol, Color.White, center + shift, radius, width)
                    }
                    symbol(pad.symbol, Accent.ink, center, radius, width)
                }
                // The headline says the same number.
                pad.number?.let {
                    Text("$it", Modifier.clearAndSetSemantics {}, style = Type.poster, color = Accent.ink, fontSize = 40.sp)
                }
            }
            BasicText(
                stringResource(pad.label),
                Modifier.padding(horizontal = 12.dp),
                style = Type.poster.copy(color = Accent.ink),
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 20.sp, maxFontSize = 40.sp),
            )
        }
    }
}
