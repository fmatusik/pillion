package dev.pillion.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.pillion.app.AppState
import dev.pillion.app.R
import dev.pillion.app.SyncStatus
import dev.pillion.app.link.LinkStatus
import dev.pillion.core.rules.CallerMatch
import dev.pillion.core.rules.Rule
import dev.pillion.core.rules.RuleAction

@Composable
fun HomeScreen(state: AppState, setRiding: (Boolean) -> Unit, sync: () -> Unit, openSetup: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        LinkLine(state.link)
        RidingSwitch(state.riding, setRiding)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.rules), fontSize = 24.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.weight(1f))
            if (state.paired) {
                OutlinedButton(onClick = sync, enabled = state.sync != SyncStatus.RUNNING) {
                    Text(stringResource(R.string.sync), fontSize = 18.sp)
                }
            }
        }
        SyncLine(state.sync)
        if (state.rules.isEmpty()) {
            Text(stringResource(R.string.rules_empty), color = Colors.muted, fontSize = 18.sp)
        }
        state.rules.forEach { RuleRow(it) }
        OutlinedButton(onClick = openSetup, modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp)) {
            Text(stringResource(R.string.setup), fontSize = 18.sp)
        }
    }
}

@Composable
private fun LinkLine(status: LinkStatus) {
    val color = when (status) {
        LinkStatus.READY -> Colors.answer
        LinkStatus.WAITING, LinkStatus.CONNECTING -> Colors.muted
        LinkStatus.PAIRING, LinkStatus.NEEDS_PERMISSION -> Colors.active
        LinkStatus.OFF, LinkStatus.BLUETOOTH_OFF, LinkStatus.FAILED -> Colors.end
    }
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
    Row(verticalAlignment = Alignment.CenterVertically) {
        Spacer(Modifier.size(16.dp).clip(CircleShape).background(color))
        Spacer(Modifier.width(12.dp))
        Text(stringResource(label), fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** Big enough for a gloved hand, and its colour alone tells the state. */
@Composable
private fun RidingSwitch(riding: Boolean, setRiding: (Boolean) -> Unit) {
    val content = if (riding) Colors.onActive else Colors.text
    Column(
        Modifier.fillMaxWidth()
            .heightIn(min = 220.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(if (riding) Colors.active else Colors.surface)
            .clickable(role = Role.Switch) { setRiding(!riding) }
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            stringResource(if (riding) R.string.riding_on else R.string.riding_off),
            color = content,
            fontSize = 48.sp,
            lineHeight = 52.sp,
            fontWeight = FontWeight.Black,
        )
        Text(
            stringResource(if (riding) R.string.riding_hint_on else R.string.riding_hint_off),
            color = content,
            fontSize = 18.sp,
        )
    }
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
    Text(stringResource(label), color = Colors.muted, fontSize = 16.sp)
}

/** The first line is made here from what the rule really does; the agent's own description comes second. */
@Composable
private fun RuleRow(rule: Rule) {
    val caller = when (val match = rule.caller) {
        CallerMatch.Any -> stringResource(R.string.caller_any)
        CallerMatch.Unknown -> stringResource(R.string.caller_no_name)
        is CallerMatch.Exact -> match.names.joinToString()
    }
    val effect = when {
        rule.action == RuleAction.ANSWER -> stringResource(R.string.rule_answer, caller, rule.delaySeconds)
        rule.action == RuleAction.DECLINE && rule.declineConfirmed ->
            stringResource(R.string.rule_decline, caller, rule.delaySeconds)
        else -> stringResource(R.string.rule_show, caller)
    }
    val details = listOfNotNull(
        rule.riding?.let { stringResource(if (it) R.string.when_riding else R.string.when_not_riding) },
        stringResource(R.string.rule_disabled).takeUnless { rule.enabled },
        rule.description,
    ).joinToString(" · ")
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(Colors.surface).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            effect,
            color = if (rule.enabled) Colors.text else Colors.muted,
            fontSize = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Text(details, color = Colors.muted, fontSize = 16.sp)
    }
}
