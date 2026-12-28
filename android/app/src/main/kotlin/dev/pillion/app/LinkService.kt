package dev.pillion.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.provider.Settings
import dev.pillion.app.ui.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** Keeps the link to the iPhone alive while the app is not on screen, and brings the app up for a call. */
class LinkService : Service() {
    private val scope = CoroutineScope(Dispatchers.Main)
    private val controller get() = (application as PillionApp).controller
    private val notifications get() = getSystemService(NotificationManager::class.java)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        notifications.createNotificationChannel(
            NotificationChannel(LINK_CHANNEL, getString(R.string.channel_link), NotificationManager.IMPORTANCE_LOW),
        )
        notifications.createNotificationChannel(
            NotificationChannel(CALL_CHANNEL, getString(R.string.channel_calls), NotificationManager.IMPORTANCE_HIGH)
                // The iPhone rings already.
                .apply { setSound(null, null) },
        )
        startForeground(LINK_ID, linkNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        controller.startLink()
        scope.launch {
            controller.state.map { it.isRinging }.distinctUntilChanged().collect { ringing ->
                if (ringing) showCall() else notifications.cancel(CALL_ID)
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        scope.cancel()
        controller.stopLink()
        super.onDestroy()
    }

    /** Navigation is probably on screen. Covering it needs a permission; without it, Android shows a banner. */
    private fun showCall() {
        if (MainActivity.isVisible) return
        val intent = MainActivity.callIntent(this)
        if (Settings.canDrawOverlays(this)) startActivity(intent)
        val open = PendingIntent.getActivity(this, 1, intent, PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, CALL_CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.incoming_call))
            .setCategory(Notification.CATEGORY_CALL)
            .setContentIntent(open)
            // Turns the screen on when the phone is locked.
            .setFullScreenIntent(open, true)
            .setAutoCancel(true)
            .build()
        notifications.notify(CALL_ID, notification)
    }

    private fun linkNotification(): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, LINK_CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.link_running))
            .setContentIntent(open)
            .setOngoing(true)
            .build()
    }

    companion object {
        private const val LINK_CHANNEL = "link"
        private const val CALL_CHANNEL = "calls"
        private const val LINK_ID = 1
        private const val CALL_ID = 2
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
