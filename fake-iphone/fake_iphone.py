"""A simulated iPhone: a Bluetooth LE central that connects to Pillion and serves ANCS.

Interactive use, with the emulator running:

    python fake_iphone.py android-netsim

It imitates what the app relies on: ANCS needs an encrypted link, a call that is answered turns into
an "Active Call" notification (category 12) with a new UID, and UIDs start over with each session.
Everything else about iOS is out of scope, so passing here does not prove that a real iPhone works.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import logging
import pathlib
import struct
import sys

from bumble import att, gatt, hci, pairing
from bumble.core import UUID, AdvertisingData, PhysicalTransport
from bumble.device import Connection, Device, DeviceConfiguration
from bumble.transport import open_transport

logger = logging.getLogger("fake-iphone")

ANCS_SERVICE = UUID("7905F431-B5CE-4E99-A40F-4B1E122D00D0")
NOTIFICATION_SOURCE = UUID("9FBF120D-6301-42D9-8C58-25E699A21DBD")
CONTROL_POINT = UUID("69D1D8F3-45E1-49A8-9821-9BBDFDAAD9D9")
DATA_SOURCE = UUID("22EAC6E9-24D6-4BB5-BE44-B36ACE7C7BFB")

EVENT_ADDED, EVENT_MODIFIED, EVENT_REMOVED = 0, 1, 2
CATEGORY_INCOMING_CALL, CATEGORY_SOCIAL, CATEGORY_ACTIVE_CALL = 1, 4, 12
PRE_EXISTING, POSITIVE_ACTION, NEGATIVE_ACTION = 1 << 2, 1 << 3, 1 << 4
UNKNOWN_COMMAND, INVALID_COMMAND, INVALID_PARAMETER, ACTION_FAILED = 0xA0, 0xA1, 0xA2, 0xA3


@dataclasses.dataclass
class Notification:
    uid: int
    title: str
    category: int
    flags: int


class AncsServer:
    """The ANCS protocol, without any radio, so that it can be tested by itself."""

    def __init__(self) -> None:
        self.notifications: dict[int, Notification] = {}
        self.actions: list[tuple[str, str]] = []
        """What the app asked for, as (action, title): the evidence that tests check."""
        self.title_requests: list[int] = []
        self.next_action_error: int | None = None
        self.answer_titles = True
        self.fragment_size: int | None = None
        self.on_source = lambda packet: None
        self.on_data = lambda fragment: None
        self._next_uid = 1

    def new_session(self) -> None:
        """A new subscriber sees everything that is still active, under new UIDs and marked as older."""
        current = list(self.notifications.values())
        self.notifications.clear()
        for item in current:
            self.add(item.title, item.category, item.flags | PRE_EXISTING)

    def add(self, title: str, category: int, flags: int) -> int:
        uid = self._next_uid
        self._next_uid += 1
        self.notifications[uid] = Notification(uid, title, category, flags)
        self._emit(EVENT_ADDED, self.notifications[uid])
        return uid

    def remove(self, uid: int) -> None:
        item = self.notifications.pop(uid, None)
        if item:
            self._emit(EVENT_REMOVED, item)

    def ring(self, name: str) -> int:
        return self.add(name, CATEGORY_INCOMING_CALL, POSITIVE_ACTION | NEGATIVE_ACTION)

    def _emit(self, event: int, item: Notification) -> None:
        count = sum(n.category == item.category for n in self.notifications.values())
        self.on_source(struct.pack("<BBBBI", event, item.flags, item.category, count, item.uid))

    def handle_command(self, command: bytes) -> int:
        """Returns 0 or an ANCS error code."""
        if not command:
            return INVALID_COMMAND
        if command[0] == 0:
            return self._get_attributes(command)
        if command[0] == 2:
            return self._perform_action(command)
        return UNKNOWN_COMMAND

    def _get_attributes(self, command: bytes) -> int:
        if len(command) != 8 or command[5] != 1:
            return INVALID_COMMAND
        uid, _, max_length = struct.unpack("<IBH", command[1:])
        item = self.notifications.get(uid)
        if item is None:
            return INVALID_PARAMETER
        self.title_requests.append(uid)
        if self.answer_titles:
            title = item.title.encode()[:max_length]
            response = struct.pack("<BIBH", 0, uid, 1, len(title)) + title
            size = self.fragment_size or len(response)
            for start in range(0, len(response), size):
                self.on_data(response[start : start + size])
        return 0

    def _perform_action(self, command: bytes) -> int:
        if len(command) != 6 or command[5] > 1:
            return INVALID_COMMAND
        uid, action = struct.unpack("<IB", command[1:])
        item = self.notifications.get(uid)
        if item is None:
            return INVALID_PARAMETER
        if self.next_action_error is not None:
            error, self.next_action_error = self.next_action_error, None
            self.actions.append(("failed", item.title))
            return error
        if not item.flags & (POSITIVE_ACTION if action == 0 else NEGATIVE_ACTION):
            return ACTION_FAILED

        ringing = item.category == CATEGORY_INCOMING_CALL
        self.actions.append(("answer" if action == 0 else "decline" if ringing else "hang_up", item.title))
        self.remove(uid)
        if action == 0:
            self.add(item.title, CATEGORY_ACTIVE_CALL, NEGATIVE_ACTION)
        return 0


class FakeIphone:
    def __init__(self, transport: str, key_store: pathlib.Path) -> None:
        self.ancs = AncsServer()
        self.ready = asyncio.Event()
        """Set while the app is subscribed to both ANCS characteristics."""
        self._transport_name = transport
        self._key_store = key_store
        self._connection: Connection | None = None
        self._subscribed: set[UUID] = set()
        self._reconnect = True
        self._outgoing: asyncio.Queue[tuple[gatt.Characteristic, bytes]] = asyncio.Queue()
        self._tasks: list[asyncio.Task] = []

    async def start(self) -> None:
        self._transport = await open_transport(self._transport_name)
        config = DeviceConfiguration(
            name="Fake iPhone",
            address=hci.Address("F0:F1:F2:F3:F4:F5"),
            keystore=f"JsonKeyStore:{self._key_store}",
        )
        self._device = Device.from_config_with_hci(config, self._transport.source, self._transport.sink)
        self._device.pairing_config_factory = lambda connection: pairing.PairingConfig(
            sc=True,
            mitm=False,
            bonding=True,
            delegate=pairing.PairingDelegate(),
            identity_address_type=pairing.PairingConfig.AddressType.RANDOM,
        )
        self._source = self._notifying(NOTIFICATION_SOURCE)
        self._data = self._notifying(DATA_SOURCE)
        control = gatt.Characteristic(
            CONTROL_POINT,
            gatt.Characteristic.Properties.WRITE,
            gatt.Characteristic.WRITEABLE,
            gatt.CharacteristicValue(write=self._on_command),
        )
        self._device.add_service(gatt.Service(ANCS_SERVICE, [self._source, control, self._data]))
        self.ancs.on_source = lambda packet: self._outgoing.put_nowait((self._source, packet))
        self.ancs.on_data = self._queue_data
        await self._device.power_on()
        self._tasks = [asyncio.create_task(self._send_loop()), asyncio.create_task(self._connect_loop())]

    async def stop(self) -> None:
        self._reconnect = False
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        await self._disconnect()
        await self._transport.close()

    async def drop_link(self) -> None:
        """Out of range: disconnects and stays away until [return_to_range]."""
        self._reconnect = False
        await self._disconnect()

    def return_to_range(self) -> None:
        self._reconnect = True

    async def _disconnect(self) -> None:
        connection = self._connection
        if connection:
            await connection.disconnect()
            while self._connection is connection:
                await asyncio.sleep(0.05)

    # --- GATT ----------------------------------------------------------------------------------

    def _notifying(self, uuid: UUID) -> gatt.Characteristic:
        """Bumble does not check permissions of its own CCCD, so this one insists on encryption."""

        def write(bearer: att.Bearer, value: bytes) -> None:
            self._require_encryption(bearer)
            self._device.gatt_server.write_cccd(bearer, characteristic, value)
            self._on_subscription(uuid, bool(value and value[0] & 1))

        characteristic = gatt.Characteristic(
            uuid,
            gatt.Characteristic.Properties.NOTIFY,
            gatt.Characteristic.Permissions(0),
            b"",
            [
                gatt.Descriptor(
                    gatt.GATT_CLIENT_CHARACTERISTIC_CONFIGURATION_DESCRIPTOR,
                    gatt.Descriptor.READABLE | gatt.Descriptor.WRITEABLE,
                    att.AttributeValueV2(
                        lambda bearer: self._device.gatt_server.read_cccd(bearer, characteristic), write=write
                    ),
                )
            ],
        )
        return characteristic

    def _require_encryption(self, bearer: att.Bearer) -> None:
        if not (self._connection and self._connection.is_encrypted):
            raise att.ATT_Error(att.ATT_INSUFFICIENT_AUTHENTICATION_ERROR)

    def _on_subscription(self, uuid: UUID, enabled: bool) -> None:
        (self._subscribed.add if enabled else self._subscribed.discard)(uuid)
        logger.info("subscriptions: %d of 2", len(self._subscribed))
        # Pillion must listen to Data Source before calls start to arrive.
        if uuid == NOTIFICATION_SOURCE and enabled:
            self.ancs.new_session()
        if len(self._subscribed) == 2:
            self.ready.set()
        else:
            self.ready.clear()

    def _on_command(self, bearer: att.Bearer, command: bytes) -> None:
        self._require_encryption(bearer)
        status = self.ancs.handle_command(bytes(command))
        logger.info("command %s -> 0x%02X", bytes(command).hex(), status)
        if status:
            raise att.ATT_Error(status)

    def _queue_data(self, fragment: bytes) -> None:
        # Bumble silently cuts what does not fit into one packet; iOS splits it.
        limit = int(self._connection.att_mtu) - 3 if self._connection else len(fragment)
        for start in range(0, len(fragment), limit):
            self._outgoing.put_nowait((self._data, fragment[start : start + limit]))

    async def _send_loop(self) -> None:
        while True:
            characteristic, packet = await self._outgoing.get()
            if self._connection:
                await self._device.notify_subscriber(self._connection, characteristic, packet)

    # --- Connection ----------------------------------------------------------------------------

    async def _connect_loop(self) -> None:
        while True:
            await asyncio.sleep(0.2)
            if self._connection or not self._reconnect:
                continue
            try:
                address = await self._find_pillion()
                await self._connect(address)
            except asyncio.CancelledError:
                raise
            except Exception as error:  # The radio may fail at any moment; a real phone just tries again.
                logger.warning("connecting failed: %r", error)
                await asyncio.sleep(1)

    async def _find_pillion(self) -> hci.Address:
        found: asyncio.Future[hci.Address] = asyncio.get_running_loop().create_future()

        def on_advertisement(advertisement) -> None:
            wanted = advertisement.data.get_all(AdvertisingData.LIST_OF_128_BIT_SERVICE_SOLICITATION_UUIDS)
            solicits = any(ANCS_SERVICE in (item if isinstance(item, list) else [item]) for item in wanted)
            if solicits and advertisement.is_connectable and not found.done():
                found.set_result(advertisement.address)

        self._device.on(self._device.EVENT_ADVERTISEMENT, on_advertisement)
        await self._device.start_scanning(filter_duplicates=False)
        try:
            return await found
        finally:
            await self._device.stop_scanning()
            self._device.remove_listener(self._device.EVENT_ADVERTISEMENT, on_advertisement)

    async def _connect(self, address: hci.Address) -> None:
        logger.info("found Pillion, connecting")
        connection = await self._device.connect(address, transport=PhysicalTransport.LE, timeout=10)
        self._connection = connection

        def on_disconnection(reason: int) -> None:
            logger.info("disconnected, reason 0x%02X", reason)
            self._connection = None
            self._subscribed.clear()
            self.ready.clear()

        connection.on(connection.EVENT_DISCONNECTION, on_disconnection)
        connection.on(connection.EVENT_SECURITY_REQUEST, lambda _: asyncio.ensure_future(self._secure(connection)))
        # A known device is encrypted at once, like iOS does; a new one waits for the pairing request.
        if self._device.keystore and await self._device.keystore.get(str(connection.peer_address)):
            await self._secure(connection)

    async def _secure(self, connection: Connection) -> None:
        if connection.is_encrypted:
            return
        try:
            known = self._device.keystore and await self._device.keystore.get(str(connection.peer_address))
            if known:
                await connection.encrypt()
            else:
                await connection.pair()
            logger.info("link is encrypted (%s)", "known device" if known else "paired")
        except Exception as error:
            logger.warning("securing the link failed: %r", error)


HELP = """ring NAME | end | drop | back | fail (next action returns 0xA3) | actions | quit"""


async def interactive(transport: str) -> None:
    phone = FakeIphone(transport, pathlib.Path(".fake-iphone-keys.json"))
    await phone.start()
    print(HELP)
    while True:
        line = (await asyncio.to_thread(sys.stdin.readline)).strip()
        command, _, argument = line.partition(" ")
        if command == "ring":
            phone.ancs.ring(argument)
        elif command == "end":
            for uid in list(phone.ancs.notifications):
                phone.ancs.remove(uid)
        elif command == "drop":
            await phone.drop_link()
        elif command == "back":
            phone.return_to_range()
        elif command == "fail":
            phone.ancs.next_action_error = ACTION_FAILED
        elif command == "actions":
            print(json.dumps(phone.ancs.actions, ensure_ascii=False))
        elif command == "quit":
            break
        else:
            print(HELP)
    await phone.stop()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(relativeCreated)7d %(message)s")
    asyncio.run(interactive(sys.argv[1] if len(sys.argv) > 1 else "android-netsim"))
