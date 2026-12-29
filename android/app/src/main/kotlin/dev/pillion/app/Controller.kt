package dev.pillion.app

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import dev.pillion.app.agent.AgentClient
import dev.pillion.app.agent.AgentClient.Result
import dev.pillion.app.agent.Settings
import dev.pillion.app.link.AncsLink
import dev.pillion.app.link.LinkState
import dev.pillion.app.link.LinkStatus
import dev.pillion.app.link.PhoneLink
import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.CallPhase
import dev.pillion.core.ancs.PhoneCall
import dev.pillion.core.rules.AutoPilot
import dev.pillion.core.rules.Countdown
import dev.pillion.core.rules.InvalidRulesException
import dev.pillion.core.rules.Rule
import dev.pillion.core.rules.RuleSet
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

enum class SyncStatus { IDLE, RUNNING, DONE, OFFLINE, WRONG_CODE, TOO_MANY_ATTEMPTS, PAIR_AGAIN, BAD_ANSWER }

data class AppState(
    val link: LinkStatus = LinkStatus.OFF,
    val calls: List<PhoneCall> = emptyList(),
    val countdown: Countdown? = null,
    val riding: Boolean = false,
    val rules: List<Rule> = emptyList(),
    val server: String? = null,
    val paired: Boolean = false,
    val sync: SyncStatus = SyncStatus.IDLE,
) {
    /** The call to put on screen: a new one matters more than the one in progress. */
    val call: PhoneCall? get() = calls.firstOrNull { it.phase == CallPhase.RINGING } ?: calls.firstOrNull()
    val isRinging: Boolean get() = call?.phase == CallPhase.RINGING
}

/**
 * Ties the Bluetooth link, the rules and the agent together. Everything here runs on the main thread, except the
 * network requests. Handling calls never touches the network.
 */
class Controller(
    private val context: Context,
    private val settings: Settings,
    private val client: AgentClient,
) {
    private val main = Handler(Looper.getMainLooper())
    private val network = Executors.newSingleThreadExecutor()
    private val time = DateTimeFormatter.ofPattern("HH:mm:ss")
    private var link: PhoneLink? = null

    private val mutableState = MutableStateFlow(
        AppState(riding = settings.riding, server = settings.server, paired = settings.token != null),
    )
    val state: StateFlow<AppState> = mutableState.asStateFlow()

    /** Newest first. For the diagnostics screen; without names. */
    private val mutableLog = MutableStateFlow(emptyList<String>())
    val log: StateFlow<List<String>> = mutableLog.asStateFlow()

    private val autoPilot: AutoPilot = AutoPilot(object : AutoPilot.Listener {
        override fun scheduleTick() {
            main.postDelayed(tick, 1_000)
        }

        override fun stopTicking() = main.removeCallbacks(tick)

        override fun onCountdown(countdown: Countdown?) = mutableState.update { it.copy(countdown = countdown) }

        override fun perform(uid: UInt, action: CallAction) {
            log("A rule decided: $action")
            link?.perform(uid, action)
        }
    })
    private val tick: Runnable = Runnable { autoPilot.onTick() }

    private val linkListener = object : PhoneLink.Listener {
        override fun onState(state: LinkState) {
            main.post {
                mutableState.update { it.copy(link = state.status, calls = state.calls) }
                autoPilot.onCallsChanged(state.calls)
            }
        }

        override fun onLog(message: String) {
            main.post { log(message) }
        }
    }

    init {
        autoPilot.riding = settings.riding
        useRules(settings.loadRules())
    }

    // --- Calls -----------------------------------------------------------------------------------

    fun startLink() {
        if (link != null) return
        link = AncsLink(context, linkListener).also { it.start() }
    }

    fun stopLink() {
        link?.stop()
        link = null
    }

    fun perform(uid: UInt, action: CallAction) {
        autoPilot.cancel()
        link?.perform(uid, action)
    }

    fun cancelCountdown() {
        log("Countdown cancelled")
        autoPilot.cancel()
    }

    fun setRiding(riding: Boolean) {
        settings.riding = riding
        autoPilot.riding = riding
        mutableState.update { it.copy(riding = riding) }
    }

    // --- Agent -----------------------------------------------------------------------------------

    fun pair(server: String, code: String) = inBackground({ client.pair(server, code) }) { result ->
        when (result) {
            is Result.Ok -> {
                settings.pair(server, result.body)
                mutableState.update { it.copy(server = server, paired = true) }
                finishSync(SyncStatus.DONE)
                sync()
            }
            is Result.Refused -> finishSync(
                when (result.status) {
                    401 -> SyncStatus.WRONG_CODE
                    429 -> SyncStatus.TOO_MANY_ATTEMPTS
                    else -> SyncStatus.BAD_ANSWER
                },
            )
            Result.Offline -> finishSync(SyncStatus.OFFLINE)
            Result.Unexpected -> finishSync(SyncStatus.BAD_ANSWER)
        }
    }

    /** Called when the app opens and from the Sync button, never on a timer: the agent sleeps in between. */
    fun sync() {
        val server = settings.server ?: return
        val token = settings.token ?: return
        inBackground({ client.rules(server, token) }) { result ->
            // Unpaired while the request was running: its answer no longer matters.
            if (settings.token != token) return@inBackground finishSync(SyncStatus.IDLE)
            finishSync(
                when (result) {
                    is Result.Ok -> acceptRules(result.body)
                    is Result.Refused -> if (result.status == 401) forgetToken() else SyncStatus.BAD_ANSWER
                    Result.Offline -> SyncStatus.OFFLINE
                    Result.Unexpected -> SyncStatus.BAD_ANSWER
                },
            )
        }
    }

    /** Gives [open] the address of the chat, with a code that logs in the browser. */
    fun openChat(open: (String) -> Unit) {
        val server = settings.server ?: return
        val token = settings.token ?: return
        inBackground({ client.loginCode(server, token) }) { result ->
            if (settings.token != token) return@inBackground finishSync(SyncStatus.IDLE)
            finishSync(
                when (result) {
                    is Result.Refused if result.status == 401 -> forgetToken()
                    Result.Offline -> SyncStatus.OFFLINE
                    else -> SyncStatus.IDLE
                },
            )
            when (result) {
                is Result.Ok -> open("$server/login#${result.body}")
                // An older agent has no codes. The browser may still be logged in with the owner's link.
                is Result.Refused if result.status == 404 -> open(server)
                else -> Unit
            }
        }
    }

    fun unpair() {
        settings.unpair()
        useRules(RuleSet.EMPTY)
        mutableState.update { it.copy(server = null, paired = false, sync = SyncStatus.IDLE) }
    }

    private fun forgetToken(): SyncStatus {
        settings.forgetToken()
        mutableState.update { it.copy(paired = false) }
        return SyncStatus.PAIR_AGAIN
    }

    private fun acceptRules(json: String): SyncStatus = try {
        val rules = RuleSet.parse(json)
        settings.saveRules(json)
        useRules(rules)
        log("Downloaded ${rules.rules.size} rules, revision ${rules.revision}")
        SyncStatus.DONE
    } catch (e: InvalidRulesException) {
        log("Kept the old rules: the agent sent something invalid")
        SyncStatus.BAD_ANSWER
    }

    private fun useRules(set: RuleSet) {
        autoPilot.rules = set.rules
        mutableState.update { it.copy(rules = set.rules) }
    }

    private fun finishSync(status: SyncStatus) = mutableState.update { it.copy(sync = status) }

    private fun <T> inBackground(work: () -> T, then: (T) -> Unit) {
        if (state.value.sync == SyncStatus.RUNNING) return
        finishSync(SyncStatus.RUNNING)
        network.execute {
            val result = work()
            main.post { then(result) }
        }
    }

    private fun log(message: String) {
        Log.i(TAG, message)
        mutableLog.update { (listOf("${LocalTime.now().format(time)}  $message") + it).take(MAX_LOG_LINES) }
    }

    private companion object {
        const val TAG = "Pillion"
        const val MAX_LOG_LINES = 300
    }
}
