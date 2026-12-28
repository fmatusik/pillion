"""Drives the app in the emulator through adb, by what is visible on the screen."""

from __future__ import annotations

import asyncio
import os
import re
import xml.etree.ElementTree as ElementTree

PACKAGE = "dev.pillion.app"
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
        output, _ = await process.communicate()
        return output.decode(errors="replace")

    async def install(self, apk: str) -> None:
        output = await self.adb("install", "-r", "-g", apk)
        assert "Success" in output, output

    async def restart_app(self) -> None:
        await self.shell(f"am force-stop {PACKAGE}")
        await self.shell(f"am start -W -n {PACKAGE}/.MainActivity")

    async def nodes(self) -> list[ElementTree.Element]:
        output = await self.shell("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && cat /sdcard/ui.xml")
        start = output.find("<?xml")
        if start < 0:
            return []
        try:
            return list(ElementTree.fromstring(output[start : output.rindex(">") + 1]).iter("node"))
        except ElementTree.ParseError:
            return []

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

    async def is_enabled(self, label: str) -> bool:
        return any(n.get("text") == label and n.get("enabled") == "true" for n in await self.nodes())

    async def wait_for(self, text: str, timeout: float = 15) -> None:
        seen: list[str] = []
        try:
            async with asyncio.timeout(timeout):
                while True:
                    seen = await self.texts()
                    if text in seen:
                        return
                    await asyncio.sleep(0.2)
        except TimeoutError:
            raise AssertionError(f"{text!r} did not appear; on screen: {[t for t in seen if t]}") from None

    async def forget_paired_devices(self) -> None:
        """Clears Bluetooth pairings of the emulator."""
        await self.shell("pm clear com.android.bluetooth; cmd bluetooth_manager factory-reset")
        await self.shell("cmd bluetooth_manager enable")
        await self.shell("cmd bluetooth_manager wait-for-state:STATE_ON")
