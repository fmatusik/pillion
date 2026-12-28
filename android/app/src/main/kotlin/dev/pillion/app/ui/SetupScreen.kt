package dev.pillion.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.pillion.app.AppState
import dev.pillion.app.R
import dev.pillion.app.SyncStatus
import dev.pillion.app.agent.AgentClient

class Permission(val label: Int, val granted: Boolean, val request: () -> Unit)

/** What a pairing link carried. The owner still has to press Connect: any web page can open such a link. */
data class PairingLink(val server: String, val code: String)

/** Used before setting off, never while riding. */
@Composable
fun SetupScreen(
    state: AppState,
    permissions: List<Permission>,
    log: List<String>,
    link: PairingLink?,
    pair: (server: String, code: String) -> Unit,
    unpair: () -> Unit,
    close: () -> Unit,
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(28.dp),
    ) {
        OutlinedButton(onClick = close, modifier = Modifier.heightIn(min = 56.dp)) {
            Text(stringResource(R.string.back), fontSize = 18.sp)
        }
        // Someone who came through a pairing link wants to connect, not to look for the button.
        if (link != null) AgentSection(state, link, pair, unpair)
        Section(R.string.setup_phone) { permissions.forEach { PermissionRow(it) } }
        Section(R.string.setup_iphone) { Text(stringResource(R.string.setup_iphone_steps), fontSize = 18.sp) }
        if (link == null) AgentSection(state, null, pair, unpair)
        Section(R.string.diagnostics) {
            SelectionContainer {
                Text(log.joinToString("\n"), color = Colors.muted, fontSize = 13.sp, fontFamily = FontFamily.Monospace)
            }
        }
    }
}

@Composable
private fun Section(title: Int, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(title), fontSize = 24.sp, fontWeight = FontWeight.Bold)
        content()
    }
}

@Composable
private fun AgentSection(state: AppState, link: PairingLink?, pair: (String, String) -> Unit, unpair: () -> Unit) {
    val offersAnotherAgent = link != null && AgentClient.parseServer(link.server) != state.server
    Section(R.string.setup_agent) {
        if (state.paired && !offersAnotherAgent) {
            Text(stringResource(R.string.agent_connected, state.server.orEmpty()), fontSize = 18.sp)
            OutlinedButton(onClick = unpair) { Text(stringResource(R.string.disconnect), fontSize = 18.sp) }
        } else {
            PairingForm(state, link, pair)
        }
        SyncLine(state.sync)
    }
}

@Composable
private fun PermissionRow(permission: Permission) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(permission.label), Modifier.weight(1f), fontSize = 18.sp)
        if (permission.granted) {
            Text(stringResource(R.string.allowed), color = Colors.muted, fontSize = 18.sp)
        } else {
            Button(onClick = permission.request) { Text(stringResource(R.string.allow), fontSize = 18.sp) }
        }
    }
}

@Composable
private fun PairingForm(state: AppState, link: PairingLink?, pair: (String, String) -> Unit) {
    var address by rememberSaveable(link) { mutableStateOf(link?.server ?: state.server.orEmpty()) }
    var code by rememberSaveable(link) { mutableStateOf(link?.code.orEmpty()) }
    val server = AgentClient.parseServer(address)
    OutlinedTextField(
        value = address,
        onValueChange = { address = it },
        label = { Text(stringResource(R.string.agent_address)) },
        singleLine = true,
        isError = address.isNotBlank() && server == null,
        supportingText = {
            if (address.isNotBlank() && server == null) Text(stringResource(R.string.agent_bad_address))
        },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
        modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
        value = code,
        onValueChange = { code = it.take(12) },
        label = { Text(stringResource(R.string.agent_code)) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Characters,
            autoCorrectEnabled = false,
        ),
        modifier = Modifier.fillMaxWidth(),
    )
    Button(
        onClick = { server?.let { pair(it, code) } },
        enabled = server != null && code.isNotBlank() && state.sync != SyncStatus.RUNNING,
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
    ) { Text(stringResource(R.string.connect), fontSize = 18.sp) }
}
