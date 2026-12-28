package dev.pillion.app

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelUuid
import dev.pillion.core.ancs.Ancs
import dev.pillion.core.ancs.AncsCallSession
import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.IncomingCall
import java.util.UUID

/**
 * Talks to the iPhone over Bluetooth LE.
 *
 * The roles are crossed: this phone advertises as a peripheral that is looking for ANCS, the iPhone
 * connects to it as a central, and then this phone acts as a GATT client on that same connection.
 *
 * All state lives on one background thread. Permissions are checked by the UI before [start].
 */
@SuppressLint("MissingPermission")
class AncsLink(
    private val context: Context,
    private val listener: PhoneLink.Listener,
    /** Also advertise as an input device: some iOS versions hide devices that only solicit ANCS. */
    private val advertiseHid: Boolean,
) : PhoneLink {
    private val thread = HandlerThread("ancs-link").apply { start() }
    private val handler = Handler(thread.looper)
    private val manager = context.getSystemService(BluetoothManager::class.java)
    private val adapter: BluetoothAdapter? = manager.adapter

    private var running = false
    private var status = LinkStatus.OFF
    private var calls = emptyList<IncomingCall>()
    private var server: BluetoothGattServer? = null
    private var peer: Peer? = null

    /** Connected devices that are not examined yet. */
    private val waiting = LinkedHashSet<BluetoothDevice>()

    /** Connected devices without ANCS. Left alone until they disconnect. */
    private val notIphone = HashSet<BluetoothDevice>()

    /** Rebuilds of a broken link since the last time ANCS worked. */
    private var rebuilds = 0

    /** One connection to one device. Dropped as a whole on disconnect, along with its ANCS UIDs. */
    private inner class Peer(val device: BluetoothDevice) {
        lateinit var gatt: BluetoothGatt
        val queue = GattQueue(handler) { log("No answer from Bluetooth for: $it") }
        var session: AncsCallSession? = null
        var subscribing = false
        var bondRequested = false
        var discoveries = 0
        var refusals = 0
    }

    override fun start() = post {
        if (running) return@post
        running = true
        val filter = IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
        filter.addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
        // Only the system can send these two, so receiving from outside the app is safe.
        val exported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        context.registerReceiver(receiver, filter, null, handler, if (exported) Context.RECEIVER_EXPORTED else 0)
        open()
    }

    override fun stop() = post {
        if (running) {
            running = false
            context.unregisterReceiver(receiver)
            shutDown()
            setStatus(LinkStatus.OFF)
        }
        thread.quitSafely()
    }

    override fun perform(uid: UInt, action: CallAction) = post {
        val accepted = peer?.session?.perform(uid, action) ?: false
        log(if (accepted) "Sending $action" else "Cannot send $action now")
    }

    // --- Advertising and the server side -------------------------------------------------------

    private fun open() {
        val adapter = adapter
        if (adapter == null || !adapter.isEnabled) {
            log("Bluetooth is off")
            setStatus(LinkStatus.ERROR)
            return
        }
        // Without an open server Android does not tell us about incoming connections.
        server = manager.openGattServer(context, serverCallback)?.also { it.addService(pillionService()) }
        if (server == null) {
            log("Could not open the GATT server")
            setStatus(LinkStatus.ERROR)
            return
        }
        setStatus(LinkStatus.WAITING)
        adoptConnected()
        if (peer == null) advertise()
    }

    /** The iPhone may be connected already: from before a restart, or after our client was detached. */
    private fun adoptConnected() {
        if (!running || server == null || peer != null) return
        manager.getConnectedDevices(BluetoothProfile.GATT).forEach(::onDeviceConnected)
    }

    private val adopt = Runnable { adoptConnected() }

    private fun shutDown() {
        waiting.clear()
        notIphone.clear()
        val closing = server
        server = null
        peer?.let { drop(it) }
        stopAdvertising()
        try {
            closing?.close()
        } catch (e: RuntimeException) {
            log("Cleanup: ${e.javaClass.simpleName}")
        }
    }

    private fun stopAdvertising() {
        // Null while Bluetooth is off, which stops advertising anyway.
        adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback)
    }

    /** One characteristic that needs encryption: reading it, e.g. in nRF Connect, starts pairing. */
    private fun pillionService() =
        BluetoothGattService(PILLION_SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY).apply {
            addCharacteristic(
                BluetoothGattCharacteristic(
                    PILLION_PAIR,
                    BluetoothGattCharacteristic.PROPERTY_READ,
                    BluetoothGattCharacteristic.PERMISSION_READ_ENCRYPTED,
                ),
            )
        }

    /**
     * Only while nobody is connected: an iPhone that is already connected may answer the advertisement
     * with a second connection, and Android mixes the two up until nothing can be sent.
     */
    private fun advertise() {
        val advertiser = adapter?.bluetoothLeAdvertiser
        if (advertiser == null) {
            log("This phone cannot advertise over Bluetooth LE")
            setStatus(LinkStatus.ERROR)
            return
        }
        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
            .setConnectable(true)
            .setTimeout(0)
            .build()
        // 31 bytes at most: flags (3) + solicitation (18) + optional HID service (4).
        val data = AdvertiseData.Builder().addServiceSolicitationUuid(ParcelUuid(Ancs.SERVICE))
        if (advertiseHid) data.addServiceUuid(ParcelUuid(HID_SERVICE))
        val scanResponse = AdvertiseData.Builder().setIncludeDeviceName(true).build()
        advertiser.startAdvertising(settings, data.build(), scanResponse, advertiseCallback)
    }

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings) = post {
            log("Advertising as \"${adapter?.name}\"${if (advertiseHid) " (+HID)" else ""}")
        }

        override fun onStartFailure(errorCode: Int) = post {
            if (errorCode == ADVERTISE_FAILED_ALREADY_STARTED) return@post
            val hint = if (errorCode == ADVERTISE_FAILED_DATA_TOO_LARGE) ": shorten this phone's Bluetooth name" else ""
            log("Advertising failed, error $errorCode$hint")
            setStatus(LinkStatus.ERROR)
        }
    }

    private val serverCallback = object : BluetoothGattServerCallback() {
        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) = post {
            if (!running) return@post
            when (newState) {
                BluetoothProfile.STATE_CONNECTED -> onDeviceConnected(device)
                BluetoothProfile.STATE_DISCONNECTED -> {
                    waiting.remove(device)
                    notIphone.remove(device)
                    peer?.takeIf { it.device == device }?.let {
                        log("${mask(device)} disconnected (server, status $status)")
                        drop(it)
                    }
                }
            }
        }

        override fun onCharacteristicReadRequest(
            device: BluetoothDevice,
            requestId: Int,
            offset: Int,
            characteristic: BluetoothGattCharacteristic,
        ) = post {
            val value = "Pillion".toByteArray()
            val known = characteristic.uuid == PILLION_PAIR && offset <= value.size
            server?.sendResponse(
                device,
                requestId,
                if (known) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_INVALID_OFFSET,
                offset,
                if (known) value.copyOfRange(offset, value.size) else null,
            )
        }
    }

    // --- The client side, on the connection opened by the iPhone -------------------------------

    /** Android reports every LE device connected to this phone here, e.g. a watch. ANCS decides. */
    private fun onDeviceConnected(device: BluetoothDevice) {
        if (device in notIphone) return
        val current = peer
        if (current != null) {
            if (current.device != device && waiting.add(device)) log("${mask(device)} connected too, will check it later")
            return
        }
        log("${mask(device)} connected, bond state ${device.bondState}")
        val next = Peer(device)
        val gatt = device.connectGatt(
            context,
            false,
            clientCallback(next),
            BluetoothDevice.TRANSPORT_LE,
            BluetoothDevice.PHY_LE_1M_MASK,
            handler,
        )
        if (gatt == null) {
            log("connectGatt was refused")
            return
        }
        next.gatt = gatt
        peer = next
        stopAdvertising()
        setStatus(LinkStatus.CONNECTED)
    }

    private fun clientCallback(owner: Peer) = object : BluetoothGattCallback() {
        private fun ifCurrent(block: () -> Unit) = post { if (peer === owner) block() }

        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) = ifCurrent {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                log("GATT client attached")
                // No MTU request: the iPhone negotiates its own, and Android looks up services meanwhile.
                later(owner, SETTLE_MS) { if (owner.discoveries == 0) discover(owner) }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                log("${mask(owner.device)} disconnected (client, status $status)")
                drop(owner)
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) = ifCurrent {
            owner.queue.completeIf("discovery", status)
        }

        override fun onServiceChanged(gatt: BluetoothGatt) = ifCurrent {
            log("iPhone changed its services")
            endSession(owner)
            owner.discoveries = 0
            discover(owner)
        }

        override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) =
            ifCurrent { owner.queue.completeIf("subscribe", status) }

        override fun onCharacteristicWrite(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            status: Int,
        ) = ifCurrent { owner.queue.completeIf("command", status) }

        override fun onCharacteristicChanged(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray,
        ) = ifCurrent { onPacket(owner, characteristic.uuid, value) }

        @Deprecated("Called instead of the overload above before Android 13")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
            val value = characteristic.value?.copyOf() ?: return
            ifCurrent { onPacket(owner, characteristic.uuid, value) }
        }
    }

    private fun onPacket(owner: Peer, source: UUID, value: ByteArray) {
        when (source) {
            Ancs.NOTIFICATION_SOURCE -> owner.session?.onNotificationSource(value)
            Ancs.DATA_SOURCE -> owner.session?.onDataSource(value)
        }
    }

    private fun discover(owner: Peer) {
        owner.discoveries++
        owner.queue.add("discovery", { owner.gatt.discoverServices() }) { status ->
            if (status != BluetoothGatt.GATT_SUCCESS) log("Service discovery: ${Ancs.describeStatus(status)}")
            onDiscovered(owner)
        }
    }

    private fun onDiscovered(owner: Peer) {
        val hasAncs = owner.gatt.getService(Ancs.SERVICE) != null
        log("Services: ${owner.gatt.services.size}, ANCS ${if (hasAncs) "found" else "not found"}")
        log("Service ids: " + owner.gatt.services.joinToString { it.uuid.toString().take(8) })
        val bonded = owner.device.bondState == BluetoothDevice.BOND_BONDED
        when {
            // Checked first: ANCS needs an encrypted link, and may only show up after pairing.
            !bonded -> bond(owner)
            hasAncs -> subscribe(owner)
            owner.discoveries < MAX_DISCOVERIES -> later(owner) { discover(owner) }
            // Every device has at least the two generic services: an empty list means a dead link.
            owner.gatt.services.isEmpty() -> rebuild(owner)
            else -> {
                log("${mask(owner.device)} is paired but offers no ANCS, so it is probably not the iPhone")
                notIphone += owner.device
                drop(owner)
            }
        }
    }

    private fun bond(owner: Peer) {
        if (owner.device.bondState == BluetoothDevice.BOND_BONDING || owner.bondRequested) return
        owner.bondRequested = true
        setStatus(LinkStatus.PAIRING)
        log("Pairing requested: ${owner.device.createBond()}")
    }

    /** Data Source first: a call may arrive the moment Notification Source is enabled. */
    private fun subscribe(owner: Peer) {
        if (owner.session != null || owner.subscribing) return
        val service = owner.gatt.getService(Ancs.SERVICE) ?: return
        val dataSource = service.getCharacteristic(Ancs.DATA_SOURCE)
        val notificationSource = service.getCharacteristic(Ancs.NOTIFICATION_SOURCE)
        val controlPoint = service.getCharacteristic(Ancs.CONTROL_POINT)
        if (dataSource == null || notificationSource == null || controlPoint == null) {
            log("ANCS is incomplete on this iPhone")
            setStatus(LinkStatus.ERROR)
            return
        }
        owner.subscribing = true
        enableNotifications(owner, dataSource) {
            owner.session = AncsCallSession(sessionListener(owner, controlPoint))
            enableNotifications(owner, notificationSource) {
                owner.subscribing = false
                owner.refusals = 0
                rebuilds = 0
                log("Subscribed to ANCS")
                setStatus(LinkStatus.READY)
            }
        }
    }

    private fun enableNotifications(owner: Peer, characteristic: BluetoothGattCharacteristic, then: () -> Unit) {
        val start = {
            val descriptor = characteristic.getDescriptor(CLIENT_CONFIG)
            descriptor != null &&
                owner.gatt.setCharacteristicNotification(characteristic, true) &&
                writeDescriptor(owner.gatt, descriptor)
        }
        owner.queue.add("subscribe", start) { status ->
            if (status == BluetoothGatt.GATT_SUCCESS) return@add then()
            log("Subscribing failed: ${Ancs.describeStatus(status)}")
            if (status !in PERMISSION_ERRORS) return@add rebuild(owner)
            endSession(owner)
            owner.refusals++
            setStatus(LinkStatus.NEEDS_PERMISSION)
            // iOS refuses until the owner allows notifications, and does not say when that happens.
            if (owner.refusals < MAX_REFUSALS) later(owner) { discover(owner) }
        }
    }

    private fun sessionListener(owner: Peer, controlPoint: BluetoothGattCharacteristic) =
        object : AncsCallSession.Listener {
            override fun writeControlPoint(command: ByteArray) {
                val session = owner.session
                owner.queue.add("command", { writeCharacteristic(owner.gatt, controlPoint, command) }) { status ->
                    if (owner.session === session) session?.onCommandResult(status)
                }
            }

            override fun onTitleRequested(uid: UInt) {
                val session = owner.session
                handler.postDelayed({ session?.onTitleTimeout(uid) }, TITLE_TIMEOUT_MS)
            }

            override fun onCallsChanged(calls: List<IncomingCall>) {
                this@AncsLink.calls = calls
                publish()
            }

            override fun log(message: String) = this@AncsLink.log(message)
        }

    private fun endSession(owner: Peer) {
        owner.session?.close()
        owner.session = null
        owner.subscribing = false
        owner.queue.cancelAll()
    }

    private fun drop(owner: Peer, adoptAfterMs: Long = RETRY_MS) {
        endSession(owner)
        owner.queue.clear()
        owner.gatt.close()
        if (peer === owner) peer = null
        if (!running || server == null) return
        setStatus(LinkStatus.WAITING)
        waiting.firstOrNull()?.let {
            waiting.remove(it)
            onDeviceConnected(it)
        }
        if (peer != null) return
        advertise()
        handler.removeCallbacks(adopt)
        handler.postDelayed(adopt, adoptAfterMs)
    }

    /**
     * Lets go of a link on which nothing can be sent and waits for the iPhone to connect again.
     *
     * After this app was killed, Android spends a few seconds closing the old connection but still lists
     * it as connected. Attaching to it again only keeps it half-dead, so the wait gets longer each time.
     */
    private fun rebuild(owner: Peer) {
        rebuilds++
        log("The link is broken, waiting for a new one (attempt $rebuilds)")
        owner.gatt.disconnect()
        server?.cancelConnection(owner.device)
        drop(owner, (REBUILD_WAIT_MS * rebuilds).coerceAtMost(MAX_REBUILD_WAIT_MS))
    }

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                BluetoothAdapter.ACTION_STATE_CHANGED -> onAdapterState(
                    intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR),
                )
                BluetoothDevice.ACTION_BOND_STATE_CHANGED -> onBondState(
                    intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR),
                )
            }
        }
    }

    private fun onAdapterState(state: Int) {
        when (state) {
            BluetoothAdapter.STATE_ON -> open()
            BluetoothAdapter.STATE_TURNING_OFF -> {
                log("Bluetooth is turning off")
                shutDown()
                setStatus(LinkStatus.ERROR)
            }
        }
    }

    /** Asks the device itself: its address may change from random to real while pairing. */
    private fun onBondState(state: Int) {
        val owner = peer ?: return
        when (state) {
            BluetoothDevice.BOND_BONDED -> if (owner.device.bondState == BluetoothDevice.BOND_BONDED) {
                log("Paired")
                // Android can report this again after a reconnect, when ANCS already works.
                if (owner.session != null || owner.subscribing) return
                owner.discoveries = 0
                setStatus(LinkStatus.CONNECTED)
                discover(owner)
            }
            BluetoothDevice.BOND_NONE -> if (owner.bondRequested) {
                log("Pairing was rejected or timed out")
                owner.bondRequested = false
                setStatus(LinkStatus.CONNECTED)
            }
        }
    }

    // --- Helpers -------------------------------------------------------------------------------

    private fun post(block: () -> Unit) {
        handler.post(block)
    }

    private fun later(owner: Peer, delayMs: Long = RETRY_MS, block: () -> Unit) {
        handler.postDelayed({ if (peer === owner) block() }, delayMs)
    }

    private fun setStatus(next: LinkStatus) {
        status = next
        publish()
    }

    private fun publish() = listener.onState(LinkState(status, calls))

    private fun log(message: String) = listener.onLog(message)

    private fun mask(device: BluetoothDevice) = "Device …${device.address.takeLast(5)}"

    private fun writeDescriptor(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor): Boolean {
        val value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return gatt.writeDescriptor(descriptor, value) == BluetoothStatusCodes.SUCCESS
        }
        @Suppress("DEPRECATION")
        descriptor.value = value
        @Suppress("DEPRECATION")
        return gatt.writeDescriptor(descriptor)
    }

    private fun writeCharacteristic(
        gatt: BluetoothGatt,
        characteristic: BluetoothGattCharacteristic,
        value: ByteArray,
    ): Boolean {
        val type = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return gatt.writeCharacteristic(characteristic, value, type) == BluetoothStatusCodes.SUCCESS
        }
        characteristic.writeType = type
        @Suppress("DEPRECATION")
        characteristic.value = value
        @Suppress("DEPRECATION")
        return gatt.writeCharacteristic(characteristic)
    }

    private companion object {
        val CLIENT_CONFIG: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        val HID_SERVICE: UUID = UUID.fromString("00001812-0000-1000-8000-00805f9b34fb")
        val PILLION_SERVICE: UUID = UUID.fromString("5b1e0001-7a3c-4f0e-9d53-70696c6c696f")
        val PILLION_PAIR: UUID = UUID.fromString("5b1e0002-7a3c-4f0e-9d53-70696c6c696f")
        /** Insufficient authentication, authorization and encryption: the iPhone answered, and said no. */
        val PERMISSION_ERRORS = setOf(0x05, 0x08, 0x0F)
        const val MAX_DISCOVERIES = 4
        const val MAX_REFUSALS = 60
        const val RETRY_MS = 3_000L
        const val SETTLE_MS = 1_000L
        const val REBUILD_WAIT_MS = 15_000L
        const val MAX_REBUILD_WAIT_MS = 60_000L
        const val TITLE_TIMEOUT_MS = 3_000L
    }
}
