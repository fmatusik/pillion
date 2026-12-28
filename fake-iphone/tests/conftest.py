import asyncio
import os
import pathlib

import pytest_asyncio

from fake_iphone import FakeIphone
from phone_ui import PAIR_BUTTONS, PhoneUi

APK = pathlib.Path(__file__).parents[2] / "android/app/build/outputs/apk/debug/app-debug.apk"
READY = "Gotowe: czekam na połączenia"
IDLE = "Nikt nie dzwoni"


@pytest_asyncio.fixture(scope="session")
async def ui() -> PhoneUi:
    ui = PhoneUi(os.environ.get("PILLION_EMULATOR", "emulator-5580"))
    await ui.install(str(APK))
    return ui


@pytest_asyncio.fixture(scope="session")
async def paired_iphone(ui: PhoneUi, tmp_path_factory):
    """Pairs once, from nothing, through the real pairing dialog."""
    await ui.forget_paired_devices()
    await ui.restart_app()
    iphone = FakeIphone("android-netsim", tmp_path_factory.mktemp("keys") / "keys.json")
    await iphone.start()
    async with asyncio.timeout(60):
        while not iphone.ready.is_set():
            await ui.tap(*PAIR_BUTTONS)
            await asyncio.sleep(0.5)
    yield iphone
    await iphone.stop()


@pytest_asyncio.fixture
async def iphone(ui: PhoneUi, paired_iphone: FakeIphone):
    """A connected iPhone with nobody calling and default behaviour."""
    ancs = paired_iphone.ancs
    paired_iphone.return_to_range()
    for uid in list(ancs.notifications):
        ancs.remove(uid)
    ancs.next_action_error = None
    ancs.answer_titles = True
    ancs.fragment_size = None
    async with asyncio.timeout(60):
        await paired_iphone.ready.wait()
    await ui.wait_for(READY)
    await ui.wait_for(IDLE)
    ancs.actions.clear()
    ancs.title_requests.clear()
    return paired_iphone
