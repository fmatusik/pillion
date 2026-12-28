package dev.pillion.app

import android.Manifest
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.os.IBinder
import android.os.PowerManager
import dev.pillion.app.ui.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

/** Keeps the link to the iPhone alive while the app is not on screen, and announces calls. */
class LinkService : Service() {
    private val scope = CoroutineScope(Dispatchers.Main)
    private val controller get() = (application as PillionApp).controller
    private val notifications by lazy { CallNotifications(this) }

    /** The ringing call that was already on the call screen. */
    private var seen: UInt? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        notifications.createChannels()
        startForeground(
            CallNotifications.SERVICE_ID,
            notifications.service(controller.state.value),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
        )
        controller.startLink()
        scope.launch {
            combine(controller.state, MainActivity.isVisible, ::Pair)
                .distinctUntilChanged { (old, wasVisible), (new, isVisible) ->
                    wasVisible == isVisible && old.calls == new.calls && old.countdown == new.countdown
                }
                .collect { (state, isVisible) ->
                    announceRinging(state, isVisible)
                    notifications.updateService(state)
                }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        CallNotifications.handle(intent, controller)
        return START_STICKY
    }

    /** The owner chose another language. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        notifications.createChannels()
        notifications.updateService(controller.state.value)
    }

    override fun onDestroy() {
        scope.cancel()
        notifications.hideRinging()
        controller.stopLink()
        super.onDestroy()
    }

    private fun announceRinging(state: AppState, isVisible: Boolean) {
        val call = state.call?.takeIf { state.isRinging } ?: return notifications.hideRinging()
        if (isVisible) {
            seen = call.uid
            return notifications.hideRinging()
        }
        // The owner turned the screen off to be left alone. Announcing the same call again would turn it back on.
        val dismissed = seen == call.uid && !getSystemService(PowerManager::class.java).isInteractive
        if (dismissed) notifications.hideRinging() else notifications.showRinging(state, call)
    }

    companion object {
        val BLUETOOTH_PERMISSIONS =
            arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE)

        /** Does nothing without the Bluetooth permissions: Android would not let the service run. */
        fun start(context: Context) {
            val allowed = BLUETOOTH_PERMISSIONS.all {
                context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED
            }
            if (allowed) context.startForegroundService(Intent(context, LinkService::class.java))
        }
    }
}

/** Starts the link after a reboot and after an update, without anyone opening the app. */
class StartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> LinkService.start(context)
        }
    }
}
