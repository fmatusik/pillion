package dev.pillion.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import dev.pillion.core.ancs.CallAction
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/** Keeps the Bluetooth link alive while the app is not on screen. */
class LinkService : Service() {
    private var link: PhoneLink? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        if (link == null) {
            val hid = intent?.getBooleanExtra(EXTRA_HID, false) ?: false
            link = AncsLink(applicationContext, Hub, hid).also {
                Hub.link = it
                it.start()
            }
        }
        return START_REDELIVER_INTENT
    }

    override fun onDestroy() {
        link?.stop()
        link = null
        Hub.link = null
        super.onDestroy()
    }

    private fun notification(): Notification {
        val channel = NotificationChannel(CHANNEL, "Połączenie z iPhone'em", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setContentTitle("Pillion działa")
            .setContentText("Czeka na połączenia z iPhone'a")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
    }

    /** Connects the service with the screen. Everything here is read on the main thread. */
    object Hub : PhoneLink.Listener {
        private val main = Handler(Looper.getMainLooper())
        private val time = DateTimeFormatter.ofPattern("HH:mm:ss")
        private val lines = ArrayDeque<String>()

        @Volatile
        var link: PhoneLink? = null
        var state = LinkState()
            private set
        var onChange: (() -> Unit)? = null

        val logText: String get() = lines.joinToString("\n")

        fun perform(uid: UInt, action: CallAction) {
            link?.perform(uid, action)
        }

        override fun onState(state: LinkState) {
            main.post {
                this.state = state
                onChange?.invoke()
            }
        }

        override fun onLog(message: String) {
            Log.i(TAG, message)
            val line = "${LocalTime.now().format(time)}  $message"
            main.post {
                lines.addFirst(line)
                while (lines.size > MAX_LINES) lines.removeLast()
                onChange?.invoke()
            }
        }
    }

    companion object {
        private const val TAG = "Pillion"
        private const val CHANNEL = "link"
        private const val NOTIFICATION_ID = 1
        private const val EXTRA_HID = "hid"
        private const val MAX_LINES = 200

        fun start(context: Context, advertiseHid: Boolean) {
            context.startForegroundService(
                Intent(context, LinkService::class.java).putExtra(EXTRA_HID, advertiseHid),
            )
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, LinkService::class.java))
        }
    }
}
