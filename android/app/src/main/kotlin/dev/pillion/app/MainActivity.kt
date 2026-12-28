package dev.pillion.app

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import dev.pillion.app.LinkService.Hub
import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.CallPhase

/** Stage 1 probe screen: only what the hardware tests need. The real interface replaces it. */
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var caller: TextView
    private lateinit var answer: Button
    private lateinit var decline: Button
    private lateinit var log: TextView
    private lateinit var hid: CheckBox

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(buildLayout())
        if (missingPermissions().isEmpty()) startLink() else requestPermissions(missingPermissions(), 0)
    }

    override fun onStart() {
        super.onStart()
        Hub.onChange = ::render
        render()
    }

    override fun onStop() {
        Hub.onChange = null
        super.onStop()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        startLink()
    }

    private fun startLink() {
        // Notifications are optional; without the Bluetooth ones the service may not even start.
        if (missingPermissions().any { it != Manifest.permission.POST_NOTIFICATIONS }) {
            Hub.onLog("Bluetooth permission is missing: allow \"Nearby devices\" in the app settings")
            return
        }
        LinkService.start(this, hid.isChecked)
    }

    private fun restartLink() {
        LinkService.stop(this)
        window.decorView.postDelayed(::startLink, RESTART_DELAY_MS)
    }

    private fun missingPermissions(): Array<String> {
        val needed = mutableListOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) needed += Manifest.permission.POST_NOTIFICATIONS
        return needed.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }.toTypedArray()
    }

    private fun render() {
        val state = Hub.state
        status.text = state.status.label
        log.text = Hub.logText
        // A new ringing call matters more than the one in progress.
        val call = state.calls.firstOrNull { it.phase == CallPhase.RINGING } ?: state.calls.firstOrNull()
        val active = call?.phase == CallPhase.ACTIVE
        val prefix = if (active) "Rozmowa" else "Dzwoni"
        caller.text = when {
            call == null -> "Nikt nie dzwoni"
            call.callerName == null -> "$prefix…"
            call.callerName.isNullOrBlank() -> "$prefix: numer nieznany"
            else -> "$prefix: ${call.callerName}"
        }
        val idle = call != null && call.pendingAction == null
        val negative = if (active) CallAction.HANG_UP else CallAction.DECLINE
        decline.text = if (active) "ROZŁĄCZ" else "ODRZUĆ"
        bind(answer, idle && call.canAnswer) { call?.let { Hub.perform(it.uid, CallAction.ANSWER) } }
        bind(decline, idle && (call.canDecline || call.canHangUp)) { call?.let { Hub.perform(it.uid, negative) } }
    }

    private fun bind(button: Button, enabled: Boolean, action: () -> Unit) {
        button.isEnabled = enabled
        button.alpha = if (enabled) 1f else 0.25f
        button.setOnClickListener { action() }
    }

    private fun buildLayout(): View {
        status = text(18f)
        caller = text(30f).apply { typeface = Typeface.DEFAULT_BOLD }
        answer = bigButton("ODBIERZ", "#2E7D32")
        decline = bigButton("ODRZUĆ", "#C62828")
        log = text(12f).apply { typeface = Typeface.MONOSPACE }
        hid = CheckBox(this).apply {
            text = "iPhone mnie nie widzi (tryb B)"
            setTextColor(Color.WHITE)
        }
        val restart = Button(this).apply {
            text = "Restart"
            setOnClickListener { restartLink() }
        }
        val tools = LinearLayout(this).apply {
            addView(hid, LinearLayout.LayoutParams(0, WRAP, 1f))
            addView(restart)
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
            fitsSystemWindows = true
            addView(status)
            addView(caller)
            addView(answer, LinearLayout.LayoutParams(MATCH, 0, 3f))
            addView(decline, LinearLayout.LayoutParams(MATCH, 0, 3f))
            addView(tools)
            addView(ScrollView(context).apply { addView(log) }, LinearLayout.LayoutParams(MATCH, 0, 2f))
        }
    }

    private fun text(size: Float) = TextView(this).apply {
        textSize = size
        setTextColor(Color.WHITE)
        setPadding(24, 12, 24, 12)
    }

    private fun bigButton(label: String, color: String) = Button(this).apply {
        text = label
        textSize = 40f
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        setBackgroundColor(Color.parseColor(color))
    }

    private companion object {
        const val MATCH = LinearLayout.LayoutParams.MATCH_PARENT
        const val WRAP = LinearLayout.LayoutParams.WRAP_CONTENT
        const val RESTART_DELAY_MS = 1_000L
    }
}
