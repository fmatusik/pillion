package dev.pillion.app.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import dev.pillion.app.AppState
import dev.pillion.app.LinkService
import dev.pillion.app.PillionApp
import dev.pillion.app.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val controller get() = (application as PillionApp).controller
    private var inSetup by mutableStateOf(false)
    private var pairingLink by mutableStateOf<PairingLink?>(null)
    private var permissions by mutableStateOf(emptyList<Permission>())

    /** Opened for a call from its notification: gives the screen back to navigation, or to the lock screen, afterwards. */
    private var cameForCall = false

    /** The chat is open in the browser, so there may be new rules when the owner comes back. */
    private var changingRules = false

    private val askPermissions =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { LinkService.start(this) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val bars = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT)
        enableEdgeToEdge(bars, bars)
        handle(intent)
        setContent {
            PillionTheme {
                val state by controller.state.collectAsStateWithLifecycle()
                val log by controller.log.collectAsStateWithLifecycle()
                Iridescence(occasion = listOf(state.link, state.riding, state.call?.uid, inSetup))
                Content(state, log)
            }
        }
        lifecycleScope.launch {
            controller.state.map { it.isRinging to it.riding }.distinctUntilChanged().collect { (ringing, riding) ->
                setTurnScreenOn(ringing)
                val keepOn = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                if (ringing || riding) window.addFlags(keepOn) else window.clearFlags(keepOn)
            }
        }
        lifecycleScope.launch {
            controller.state.map { it.call != null }.distinctUntilChanged().collectLatest { inCall ->
                // The iPhone ends the ringing call a moment before it reports the same call as active.
                if (!inCall) delay(LOCK_AGAIN_MS)
                setShowWhenLocked(inCall)
            }
        }
        lifecycleScope.launch {
            controller.state.map { it.isRinging to (it.call != null) }.distinctUntilChanged().collectLatest { (ringing, inCall) ->
                if (ringing || !cameForCall) return@collectLatest
                // Nothing to give back to but the lock screen, where hanging up is harder.
                if (inCall && getSystemService(KeyguardManager::class.java).isKeyguardLocked) return@collectLatest
                delay(GIVE_BACK_MS)
                // Opened by hand in the meantime: the rider wants to see it.
                if (!cameForCall) return@collectLatest
                cameForCall = false
                moveTaskToBack(true)
            }
        }
        if (savedInstanceState == null) {
            LinkService.start(this)
            controller.sync()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onStart() {
        super.onStart()
        mutableVisible.value = true
        permissions = checkPermissions()
        if (changingRules) {
            changingRules = false
            controller.sync()
        }
    }

    override fun onResume() {
        super.onResume()
        // Coming back from a system settings page.
        permissions = checkPermissions()
    }

    override fun onStop() {
        mutableVisible.value = false
        super.onStop()
    }

    @Composable
    private fun Content(state: AppState, log: List<String>) {
        val call = state.call
        val padding = Modifier.fillMaxSize().safeDrawingPadding()
        Box(padding) {
            when {
                call != null -> CallScreen(
                    state,
                    call,
                    perform = { controller.perform(call.uid, it) },
                    cancel = controller::cancelCountdown,
                )
                inSetup -> {
                    BackHandler { inSetup = false }
                    SetupScreen(
                        state, permissions, log, pairingLink,
                        pair = controller::pair,
                        unpair = controller::unpair,
                        close = { inSetup = false },
                    )
                }
                else -> HomeScreen(
                    state,
                    setRiding = controller::setRiding,
                    sync = controller::sync,
                    changeRules = ::openChat,
                    openSetup = { inSetup = true },
                )
            }
        }
    }

    /** The rules are approved in the browser, never in this app. */
    private fun openChat() = controller.openChat { address ->
        // The answer takes a moment. A call, riding mode or another app that came up meanwhile matters more.
        val state = controller.state.value
        val inUse = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        if (!inUse || state.riding || state.call != null) return@openChat
        try {
            startActivity(Intent(Intent.ACTION_VIEW, address.toUri()))
            changingRules = true
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, state.server, Toast.LENGTH_LONG).show()
        }
    }

    private fun handle(intent: Intent) {
        cameForCall = intent.getBooleanExtra(EXTRA_CALL, false)
        val uri = intent.data?.takeIf { it.scheme == "pillion" && it.isHierarchical } ?: return
        val server = uri.getQueryParameter("server") ?: return
        val code = uri.getQueryParameter("code") ?: return
        pairingLink = PairingLink(server, code)
        inSetup = true
    }

    private fun checkPermissions(): List<Permission> {
        val bluetooth = LinkService.BLUETOOTH_PERMISSIONS
        val notifications = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            arrayOf(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            emptyArray()
        }
        val manager = getSystemService(NotificationManager::class.java)
        // Android 14 lets the owner take this away. Before, installing the app was enough.
        val fullScreen = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            Permission(R.string.permission_full_screen, manager.canUseFullScreenIntent()) {
                openSettings(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
            }
        } else {
            null
        }
        return listOfNotNull(
            Permission(R.string.permission_bluetooth, bluetooth.all(::isGranted)) { askPermissions.launch(bluetooth) },
            Permission(
                R.string.permission_notifications,
                manager.areNotificationsEnabled(),
            ) { askPermissions.launch(notifications) },
            fullScreen,
            Permission(
                R.string.permission_battery,
                getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName),
            ) { askForBattery() },
        )
    }

    /** Pillion is not on Google Play, and an all-day link to a companion device is what this is meant for. */
    @SuppressLint("BatteryLife")
    private fun askForBattery() = openSettings(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)

    private fun openSettings(action: String) = startActivity(Intent(action, "package:$packageName".toUri()))

    private fun isGranted(permission: String) =
        checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    companion object {
        private const val EXTRA_CALL = "call"
        private const val GIVE_BACK_MS = 3_000L
        private const val LOCK_AGAIN_MS = 500L

        private val mutableVisible = MutableStateFlow(false)
        val isVisible: StateFlow<Boolean> = mutableVisible.asStateFlow()

        fun callIntent(context: Context): Intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra(EXTRA_CALL, true)
    }
}
