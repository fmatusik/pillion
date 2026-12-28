package dev.pillion.app.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import dev.pillion.app.AppState
import dev.pillion.app.LinkService
import dev.pillion.app.PillionApp
import dev.pillion.app.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val controller get() = (application as PillionApp).controller
    private var inSetup by mutableStateOf(false)
    private var pairingLink by mutableStateOf<PairingLink?>(null)
    private var permissions by mutableStateOf(emptyList<Permission>())

    /** The app put itself over navigation for a call, and gives the screen back afterwards. */
    private var cameForCall = false

    private val askPermissions =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { LinkService.start(this) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The app is always dark, whatever the phone's theme is.
        val bars = SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(bars, bars)
        handle(intent)
        setContent {
            PillionTheme {
                Surface(Modifier.fillMaxSize()) {
                    val state by controller.state.collectAsStateWithLifecycle()
                    val log by controller.log.collectAsStateWithLifecycle()
                    Content(state, log)
                }
            }
        }
        lifecycleScope.launch {
            controller.state.map { it.isRinging to it.riding }.distinctUntilChanged().collect { (ringing, riding) ->
                setShowWhenLocked(ringing)
                setTurnScreenOn(ringing)
                val keepOn = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                if (ringing || riding) window.addFlags(keepOn) else window.clearFlags(keepOn)
            }
        }
        lifecycleScope.launch {
            controller.state.map { it.isRinging }.distinctUntilChanged().collectLatest { ringing ->
                if (ringing || !cameForCall) return@collectLatest
                delay(GIVE_BACK_MS)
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
        isVisible = true
        permissions = checkPermissions()
    }

    override fun onResume() {
        super.onResume()
        // Coming back from a system settings page.
        permissions = checkPermissions()
    }

    override fun onStop() {
        isVisible = false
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
                    openSetup = { inSetup = true },
                )
            }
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
        return listOf(
            Permission(R.string.permission_bluetooth, bluetooth.all(::isGranted)) { askPermissions.launch(bluetooth) },
            Permission(
                R.string.permission_notifications,
                getSystemService(NotificationManager::class.java).areNotificationsEnabled(),
            ) { askPermissions.launch(notifications) },
            Permission(R.string.permission_overlay, Settings.canDrawOverlays(this)) {
                openSettings(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)
            },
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

        @Volatile
        var isVisible = false
            private set

        fun callIntent(context: Context): Intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra(EXTRA_CALL, true)
    }
}
