"""Drives the app in the emulator through adb, by what is visible on the screen."""

from __future__ import annotations

import asyncio
import os
import re
import xml.etree.ElementTree as ElementTree
from urllib.parse import quote

PACKAGE = "dev.pillion.app"
ADB_TIMEOUT = 60
PAIR_BUTTONS = {"Pair", "PAIR", "Pair & connect", "PAIR & CONNECT"}


class PhoneUi:
    def __init__(self, serial: str) -> None:
        # A real phone may be attached to the same computer: never touch it.
        if not serial.startswith("emulator-"):
            raise ValueError(f"refusing to test on {serial}: not an emulator")
        self._serial = serial
        self._adb = os.environ.get("ADB", "adb")

    async def shell(self, command: str) -> str:
        return await self.adb("shell", command)

    async def adb(self, *args: str) -> str:
        process = await asyncio.create_subprocess_exec(
            self._adb, "-s", self._serial, *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT
        )
        try:
            async with asyncio.timeout(ADB_TIMEOUT):
                output, _ = await process.communicate()
        except TimeoutError:
            process.kill()
            raise AssertionError(f"adb {' '.join(args)} did not finish in {ADB_TIMEOUT} s") from None
        return output.decode(errors="replace")

    async def install(self, apk: str) -> None:
        # Rules, pairing and riding mode of an earlier run would decide about the calls of this one.
        await self.adb("uninstall", PACKAGE)
        output = await self.adb("install", "-g", apk)
        assert "Success" in output, output
        # The emulator draws without a graphics card: slow animations would starve everything else.
        await self.shell("settings put global animator_duration_scale 0")
        # A busy host makes the system itself "not respond"; that dialog would sit on top of the app.
        await self.shell("settings put global hide_error_dialogs 1")
        await self.set_language("pl")

    async def restart_app(self) -> None:
        await self.clear_screen()
        await self.shell(f"am force-stop {PACKAGE}")
        await self._start(f"-n {PACKAGE}/.ui.MainActivity")

    async def _start(self, intent: str) -> None:
        output = await self.shell(f"am start -W {intent}")
        assert "Error" not in output, output

    async def clear_screen(self) -> None:
        """Screen on, unlocked, and no notification panel in front of the app or of a system dialog."""
        await self.shell("input keyevent WAKEUP; wm dismiss-keyguard; cmd statusbar collapse")

    async def return_to_app(self) -> None:
        await self.clear_screen()
        await self._start(f"-n {PACKAGE}/.ui.MainActivity")

    async def app_on_screen(self) -> str:
        return await self.shell("dumpsys activity activities | grep topResumedActivity")

    async def wait_until_covered(self) -> None:
        """Another app has taken over the screen, and Android has told Pillion so."""
        async with asyncio.timeout(20):
            while "mStopped=true" not in await self.shell(f"dumpsys activity {PACKAGE}/.ui.MainActivity"):
                await asyncio.sleep(0.2)

    async def wait_for_banner(self, shown: bool, timeout: float = 10) -> None:
        """The call banner over another app. It is a separate window, which a screen dump does not contain."""
        try:
            async with asyncio.timeout(timeout):
                while await self._has_banner() != shown:
                    await asyncio.sleep(0.2)
        except TimeoutError:
            raise AssertionError(f"banner {'did not appear' if shown else 'stayed'}") from None

    async def _has_banner(self) -> bool:
        state = await self.shell("dumpsys activity service com.android.systemui/.SystemUIService 2>/dev/null")
        assert "mHeadsUpPinnedMode=" in state, "this Android does not tell whether a banner is up"
        return "mHeadsUpPinnedMode=true" in state

    async def set_language(self, tag: str) -> None:
        await self.shell(f"cmd locale set-app-locales {PACKAGE} --user 0 --locales {tag}")

    async def open_notifications(self) -> None:
        async with asyncio.timeout(20):
            # A list that is still closing ignores the request.
            while "NotificationShade" not in await self.shell("dumpsys window | grep mCurrentFocus"):
                await self.shell("cmd statusbar expand-notifications")
                await asyncio.sleep(1)

    async def nodes(self) -> list[ElementTree.Element]:
        """What is on the screen. A failed dump is retried: it must never look like an empty screen."""
        output = ""
        for _ in range(8):
            output = await self.shell("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml && cat /sdcard/ui.xml")
            start = output.find("<?xml")
            if start >= 0:
                try:
                    return list(ElementTree.fromstring(output[start : output.rindex(">") + 1]).iter("node"))
                except ElementTree.ParseError:
                    pass
            await asyncio.sleep(0.2)
        raise AssertionError(f"cannot read the screen: {output[-300:]}")

    async def texts(self) -> list[str]:
        return [node.get("text", "") for node in await self.nodes()]

    async def tap(self, *labels: str) -> bool:
        """Taps the first enabled element with one of the labels, as a finger would."""
        for node in await self.nodes():
            if node.get("text") in labels and node.get("enabled") == "true":
                left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds", "")))
                await self.shell(f"input tap {(left + right) // 2} {(top + bottom) // 2}")
                return True
        return False

    async def tap_when_visible(self, label: str) -> None:
        await self.wait_for(label)
        assert await self.tap(label), f"{label!r} went away"

    async def is_visible(self, label: str) -> bool:
        return label in await self.texts()

    async def scroll_to(self, *labels: str) -> None:
        for _ in range(10):
            if set(labels) & set(await self.texts()):
                return
            # Slowly, so that the list stops where the finger does and nothing is skipped.
            await self.shell("input swipe 540 1700 540 1000 1000")
        raise AssertionError(f"{labels} not found on this screen")

    async def open_pairing_link(self, server: str, code: str) -> None:
        link = f"pillion://pair?server={quote(server, safe='')}&code={code}"
        await self._start(f"-a android.intent.action.VIEW -d '{link}' {PACKAGE}")

    async def set_internet(self, enabled: bool) -> None:
        state = "enable" if enabled else "disable"
        await self.shell(f"svc wifi {state}; svc data {state}")

    async def wait_for_network(self) -> None:
        """The emulator gets its network some time after it says that it has booted."""
        async with asyncio.timeout(60):
            while "1 received" not in await self.shell("ping -c 1 -W 2 10.0.2.2"):
                await asyncio.sleep(1)

    async def wait_for(self, text: str, timeout: float = 15) -> None:
        await self.wait_for_any(text, timeout=timeout)

    async def wait_for_any(self, *texts: str, timeout: float = 15) -> None:
        seen: list[str] = []
        try:
            async with asyncio.timeout(timeout):
                while True:
                    seen = await self.texts()
                    if set(texts) & set(seen):
                        return
                    await asyncio.sleep(0.2)
        except TimeoutError:
            raise AssertionError(f"{' or '.join(map(repr, texts))} did not appear; on screen: {[t for t in seen if t]}") from None

    async def skip_browser_welcome(self) -> None:
        """Chrome in a new emulator asks for an account and for notifications before it shows any page."""
        await self.shell("pm grant com.android.chrome android.permission.POST_NOTIFICATIONS")
        await self.shell("echo 'chrome --disable-fre --no-first-run' > /data/local/tmp/chrome-command-line")
        await self.shell("am set-debug-app --persistent com.android.chrome; am force-stop com.android.chrome")

    async def forget_paired_devices(self) -> None:
        """Clears Bluetooth pairings of the emulator."""
        await self.shell("pm clear com.android.bluetooth; cmd bluetooth_manager factory-reset")
        await self.shell("cmd bluetooth_manager enable")
        await self.shell("cmd bluetooth_manager wait-for-state:STATE_ON")
