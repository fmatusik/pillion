package dev.pillion.app

import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.IncomingCall

enum class LinkStatus(val label: String) {
    OFF("Wyłączony"),
    WAITING("Czekam na iPhone'a"),
    CONNECTED("Połączono, przygotowuję…"),
    PAIRING("Parowanie: potwierdź na obu telefonach"),
    NEEDS_PERMISSION("Zezwól na powiadomienia dla tego urządzenia w iPhonie"),
    READY("Gotowe: czekam na połączenia"),
    ERROR("Błąd, zobacz log"),
}

data class LinkState(
    val status: LinkStatus = LinkStatus.OFF,
    val calls: List<IncomingCall> = emptyList(),
)

/** The Bluetooth layer behind an interface, so that tests can replace the radio. */
interface PhoneLink {
    fun start()
    fun stop()
    fun perform(uid: UInt, action: CallAction)

    interface Listener {
        fun onState(state: LinkState)
        /** Diagnostics. Never contains caller names or full Bluetooth addresses. */
        fun onLog(message: String)
    }
}
