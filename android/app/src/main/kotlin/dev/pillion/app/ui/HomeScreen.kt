package dev.pillion.app.ui

import android.content.res.Configuration
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.pillion.app.AppState
import dev.pillion.app.R
import dev.pillion.app.SyncStatus
import dev.pillion.app.link.LinkStatus
import dev.pillion.core.rules.CallerMatch
import dev.pillion.core.rules.Rule
import dev.pillion.core.rules.RuleAction

private val Margin = 20.dp

@Composable
fun HomeScreen(
    state: AppState,
    setRiding: (Boolean) -> Unit,
    sync: () -> Unit,
    changeRules: () -> Unit,
    openSetup: () -> Unit,
) {
    if (LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE) {
        Row(Modifier.fillMaxSize()) {
            Column(Modifier.weight(1f).fillMaxHeight().padding(start = Margin, bottom = 12.dp)) {
                LinkLine(state.link)
                RidingPoster(state.riding, setRiding, Modifier.weight(1f))
            }
            Column(Modifier.weight(1f).fillMaxHeight().verticalScroll(rememberScrollState())) {
                Rules(state, sync, changeRules, openSetup)
            }
        }
    } else {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Column(Modifier.padding(horizontal = Margin)) {
                LinkLine(state.link)
                RidingPoster(state.riding, setRiding, Modifier.height(330.dp))
            }
            Rules(state, sync, changeRules, openSetup)
        }
    }
}

@Composable
private fun LinkLine(status: LinkStatus) {
    val label = when (status) {
        LinkStatus.OFF -> R.string.status_off
        LinkStatus.BLUETOOTH_OFF -> R.string.status_bluetooth_off
        LinkStatus.WAITING -> R.string.status_waiting
        LinkStatus.CONNECTING -> R.string.status_connecting
        LinkStatus.PAIRING -> R.string.status_pairing
        LinkStatus.NEEDS_PERMISSION -> R.string.status_needs_permission
        LinkStatus.READY -> R.string.status_ready
        LinkStatus.FAILED -> R.string.status_failed
    }
    val shape = when (status) {
        LinkStatus.READY -> LinkShape.JOINED
        LinkStatus.CONNECTING, LinkStatus.PAIRING, LinkStatus.NEEDS_PERMISSION -> LinkShape.TOUCHING
        else -> LinkShape.APART
    }
    val problem = when (status) {
        LinkStatus.OFF, LinkStatus.BLUETOOTH_OFF, LinkStatus.FAILED, LinkStatus.NEEDS_PERMISSION -> true
        else -> false
    }
    Row(
        Modifier.fillMaxWidth().padding(vertical = 18.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LinkGlyph(shape, problem)
        Text(stringResource(label), Modifier.weight(1f), fontSize = 20.sp)
        Code("PLLN")
    }
}

/** Big enough for a gloved hand. A field full of colour is on, an empty one is off. */
@Composable
private fun RidingPoster(riding: Boolean, setRiding: (Boolean) -> Unit, modifier: Modifier) {
    val palette = LocalPalette.current
    val field by animateColorAsState(if (riding) Accent.lime else palette.paper, tween(700), label = "field")
    val ink = if (riding) Accent.ink else palette.ink
    Box(
        modifier.fillMaxWidth().clip(FieldShape)
            .drawBehind {
                drawRect(field)
                if (!riding) cropMarks(palette.line)
            }
            .toggleable(riding, role = Role.Switch, onValueChange = setRiding),
    ) {
        Kanji(
            if (riding) "走行" else "停車",
            ink.copy(alpha = if (riding) 0.13f else 0.07f),
            size = 230.sp,
            Modifier.align(Alignment.CenterEnd).wrapContentSize(unbounded = true).offset(x = 46.dp, y = (-14).dp),
        )
        Code(if (riding) "RDNG 01" else "RDNG 00", Modifier.padding(22.dp), ink.copy(alpha = 0.75f))
        Column(
            Modifier.align(Alignment.BottomStart).padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BasicText(
                stringResource(if (riding) R.string.riding_on else R.string.riding_off),
                style = Type.poster.copy(color = ink),
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 24.sp, maxFontSize = 88.sp),
            )
            Text(stringResource(if (riding) R.string.riding_hint_on else R.string.riding_hint_off), color = ink)
        }
    }
}

@Composable
private fun Rules(state: AppState, sync: () -> Unit, changeRules: () -> Unit, openSetup: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Margin).padding(top = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Label(stringResource(R.string.rules), color = LocalPalette.current.ink, size = 14.sp)
        Code("  %02d".format(state.rules.size))
        Spacer(Modifier.weight(1f))
        if (state.paired) TextAction(stringResource(R.string.sync), state.sync != SyncStatus.RUNNING, onClick = sync)
    }
    Column(Modifier.padding(horizontal = Margin)) {
        SyncLine(state.sync)
        if (state.rules.isEmpty()) Text(stringResource(R.string.rules_empty), Modifier.padding(vertical = 8.dp))
    }
    if (state.rules.isNotEmpty()) {
        val position = rememberLazyListState()
        LazyRow(
            Modifier.padding(top = 14.dp),
            position,
            contentPadding = PaddingValues(horizontal = Margin),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            itemsIndexed(state.rules, key = { _, rule -> rule.id }) { index, rule ->
                RulePoster(index + 1, rule, Modifier.graphicsLayer { lean(position, index) })
            }
        }
    }
    Row(Modifier.padding(Margin), horizontalArrangement = Arrangement.spacedBy(28.dp)) {
        // The chat needs reading and typing, so it is not offered while riding.
        if (state.paired && !state.riding) {
            TextAction(stringResource(R.string.change_rules), state.sync != SyncStatus.RUNNING, onClick = changeRules)
        }
        TextAction(stringResource(R.string.setup), onClick = openSetup)
    }
}

/** The posters stand on an arc: the further from the first place, the more they turn away. */
private fun GraphicsLayerScope.lean(position: LazyListState, index: Int) {
    val layout = position.layoutInfo
    val item = layout.visibleItemsInfo.find { it.index == index } ?: return
    val distance = (item.offset.toFloat() / layout.viewportSize.width.coerceAtLeast(1)).coerceIn(-1f, 1f)
    rotationY = -18f * distance
    translationY = 26.dp.toPx() * distance * distance
    cameraDistance = 14f * density
}

@Composable
fun SyncLine(sync: SyncStatus) {
    val label = when (sync) {
        SyncStatus.IDLE -> return
        SyncStatus.RUNNING -> R.string.sync_running
        SyncStatus.DONE -> R.string.sync_done
        SyncStatus.OFFLINE -> R.string.sync_offline
        SyncStatus.WRONG_CODE -> R.string.sync_wrong_code
        SyncStatus.TOO_MANY_ATTEMPTS -> R.string.sync_too_many
        SyncStatus.PAIR_AGAIN -> R.string.sync_pair_again
        SyncStatus.BAD_ANSWER -> R.string.sync_bad_answer
    }
    Text(stringResource(label), color = LocalPalette.current.muted, fontSize = 16.sp)
}

/** Caller and effect are made here from what the rule really does; the agent's own description comes last. */
@Composable
private fun RulePoster(number: Int, rule: Rule, modifier: Modifier) {
    val palette = LocalPalette.current
    val declines = rule.action == RuleAction.DECLINE && rule.declineConfirmed
    val (color, symbol) = when {
        rule.action == RuleAction.ANSWER -> Accent.lime to Symbol.CIRCLE
        declines -> Accent.red to Symbol.CROSS
        else -> palette.paper to null
    }
    val isLoud = rule.enabled && symbol != null
    val ink = if (isLoud) Accent.ink else palette.ink
    val caller = when (val match = rule.caller) {
        CallerMatch.Any -> stringResource(R.string.caller_any)
        CallerMatch.Unknown -> stringResource(R.string.caller_no_name)
        is CallerMatch.Exact -> match.names.joinToString()
    }
    val effect = when (symbol) {
        Symbol.CIRCLE -> stringResource(R.string.rule_answer, rule.delaySeconds)
        Symbol.CROSS -> stringResource(R.string.rule_decline, rule.delaySeconds)
        null -> stringResource(R.string.rule_show)
    }
    val condition = listOfNotNull(
        rule.riding?.let { stringResource(if (it) R.string.when_riding else R.string.when_not_riding) },
        stringResource(R.string.rule_disabled).takeUnless { rule.enabled },
    ).joinToString(" / ")
    Box(
        modifier.size(216.dp, 288.dp).clip(FieldShape)
            .background(if (isLoud) color else palette.paper)
            .drawBehind { if (!isLoud) cropMarks(palette.line) }
            .semantics(mergeDescendants = true) {},
    ) {
        if (symbol != null) {
            Canvas(Modifier.fillMaxSize()) {
                symbol(symbol, ink, center.copy(x = size.width * 0.78f, y = size.height * 0.17f), 62.dp.toPx(), 1.5.dp.toPx())
            }
        }
        Column(Modifier.fillMaxSize().padding(18.dp)) {
            Code("R%02d".format(number), color = ink)
            Spacer(Modifier.weight(1f))
            Text(
                caller,
                style = Type.name.copy(color = ink, fontSize = 30.sp),
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
            Text(effect, Modifier.padding(top = 4.dp), color = ink)
            if (condition.isNotEmpty()) Label(condition, Modifier.padding(top = 10.dp), ink)
            Text(
                rule.description,
                Modifier.padding(top = 4.dp),
                color = ink,
                fontSize = 14.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
