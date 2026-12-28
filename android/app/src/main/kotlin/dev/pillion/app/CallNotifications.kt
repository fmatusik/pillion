package dev.pillion.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Person
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import dev.pillion.app.ui.MainActivity
import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.CallPhase
import dev.pillion.core.ancs.PhoneCall

/**
 * What the owner sees while another app, usually navigation, is on screen: the banner Android shows for any phone call.
 * The other app stays where it is. Only a dark or locked screen gets the whole call screen.
 */
class CallNotifications(private val context: Context) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    fun createChannels() {
        manager.createNotificationChannel(
            NotificationChannel(LINK_CHANNEL, context.getString(R.string.channel_link), NotificationManager.IMPORTANCE_LOW),
        )
        manager.createNotificationChannel(
            NotificationChannel(CALL_CHANNEL, context.getString(R.string.channel_calls), NotificationManager.IMPORTANCE_HIGH)
                // The iPhone rings already.
                .apply { setSound(null, null) },
        )
        // Not a banner, but above the silent notifications, where a call would be folded and hide its button.
        manager.createNotificationChannel(
            NotificationChannel(
                ONGOING_CHANNEL, context.getString(R.string.call_in_progress), NotificationManager.IMPORTANCE_DEFAULT,
            ).apply { setSound(null, null) },
        )
    }

    fun showRinging(state: AppState, call: PhoneCall) = manager.notify(CALL_ID, ringing(state, call))

    fun hideRinging() = manager.cancel(CALL_ID)

    fun updateService(state: AppState) = manager.notify(SERVICE_ID, service(state))

    /** The permanent notification of the service: the call in progress, or that the app is waiting for one. */
    fun service(state: AppState): Notification {
        val call = state.calls.firstOrNull { it.phase == CallPhase.ACTIVE && it.canHangUp }
        val builder = Notification.Builder(context, if (call == null) LINK_CHANNEL else ONGOING_CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
        if (call == null) {
            return builder
                .setContentTitle(context.getString(R.string.link_running))
                .setContentIntent(open(REQUEST_OPEN_APP, Intent(context, MainActivity::class.java)))
                .build()
        }
        return builder
            .setStyle(Notification.CallStyle.forOngoingCall(caller(call), perform(call, CallAction.HANG_UP)))
            .setContentText(context.getString(R.string.call_in_progress))
            .setCategory(Notification.CATEGORY_CALL)
            .setContentIntent(openCall())
            .build()
    }

    private fun ringing(state: AppState, call: PhoneCall): Notification {
        val countdown = state.countdown?.takeIf { it.uid == call.uid }
        val style = Notification.CallStyle.forIncomingCall(
            caller(call), perform(call, CallAction.DECLINE), perform(call, CallAction.ANSWER),
        )
        val builder = Notification.Builder(context, CALL_CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setStyle(style)
            .setContentText(headline(context, call, countdown))
            .setCategory(Notification.CATEGORY_CALL)
            .setContentIntent(openCall())
            // Android opens it only on a dark or locked screen, and otherwise shows the banner until the call ends.
            .setFullScreenIntent(openCall(), true)
            .setOngoing(true)
            // The name and the countdown change the text, and must not bring a dismissed banner back.
            .setOnlyAlertOnce(true)
        if (countdown != null) {
            val icon = Icon.createWithResource(context, R.drawable.ic_cancel)
            val label = context.getString(R.string.cancel_countdown_short)
            builder.addAction(Notification.Action.Builder(icon, label, command(ACTION_CANCEL_COUNTDOWN, call)).build())
        }
        return builder.build()
    }

    private fun caller(call: PhoneCall): Person = Person.Builder().setName(callerName(context, call)).setImportant(true).build()

    private fun perform(call: PhoneCall, action: CallAction) = command(action.name, call)

    private fun command(action: String, call: PhoneCall): PendingIntent {
        val intent = Intent(context, LinkService::class.java).setAction(action).putExtra(EXTRA_UID, call.uid.toInt())
        return PendingIntent.getService(
            context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    private fun openCall() = open(REQUEST_OPEN_CALL, MainActivity.callIntent(context))

    private fun open(request: Int, intent: Intent) =
        PendingIntent.getActivity(context, request, intent, PendingIntent.FLAG_IMMUTABLE)

    companion object {
        const val SERVICE_ID = 1
        private const val CALL_ID = 2
        private const val LINK_CHANNEL = "link"
        private const val CALL_CHANNEL = "calls"
        private const val ONGOING_CHANNEL = "ongoing"
        private const val REQUEST_OPEN_APP = 0
        private const val REQUEST_OPEN_CALL = 1
        private const val ACTION_CANCEL_COUNTDOWN = "CANCEL_COUNTDOWN"
        private const val EXTRA_UID = "uid"

        /** Carries out a button of a notification. The UID makes a late tap harmless: it no longer names a call. */
        fun handle(intent: Intent?, controller: Controller) {
            val action = intent?.action ?: return
            val uid = intent.getIntExtra(EXTRA_UID, 0).toUInt()
            if (action == ACTION_CANCEL_COUNTDOWN) {
                if (controller.state.value.countdown?.uid == uid) controller.cancelCountdown()
            } else {
                CallAction.entries.find { it.name == action }?.let { controller.perform(uid, it) }
            }
        }
    }
}
