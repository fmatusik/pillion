package dev.pillion.app.link

import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.PhoneCall

enum class LinkStatus { OFF, BLUETOOTH_OFF, WAITING, CONNECTING, PAIRING, NEEDS_PERMISSION, READY, FAILED }

data class LinkState(
    val status: LinkStatus = LinkStatus.OFF,
    val calls: List<PhoneCall> = emptyList(),
)

/** The Bluetooth layer behind an interface, so that tests can replace the radio. */
interface PhoneLink {
    fun start()
    fun stop()
    fun perform(uid: UInt, action: CallAction)

    /** Called on any thread. */
    interface Listener {
        fun onState(state: LinkState)
        /** Diagnostics. Never contains caller names or full Bluetooth addresses. */
        fun onLog(message: String)
    }
}
