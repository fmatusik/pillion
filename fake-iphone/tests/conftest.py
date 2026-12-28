import asyncio
import os
import pathlib

import pytest_asyncio

from fake_agent import CODE, FakeAgent
from fake_iphone import FakeIphone
from phone_ui import PAIR_BUTTONS, PhoneUi

APK = pathlib.Path(__file__).parents[2] / "android/app/build/outputs/apk/debug/app-debug.apk"
READY = "Połączono z iPhone’em"


@pytest_asyncio.fixture(scope="session")
async def ui() -> PhoneUi:
    ui = PhoneUi(os.environ.get("PILLION_EMULATOR", "emulator-5580"))
    await ui.install(str(APK))
    await ui.wait_for_network()
    return ui


@pytest_asyncio.fixture(scope="session")
async def paired_iphone(ui: PhoneUi, tmp_path_factory):
    """Pairs once, from nothing, through the real pairing dialog."""
    await ui.forget_paired_devices()
    await ui.restart_app()
    iphone = FakeIphone("android-netsim", tmp_path_factory.mktemp("keys") / "keys.json")
    await iphone.start()
    # Android has just restarted Bluetooth and draws its dialog for the first time: slow on a busy computer.
    async with asyncio.timeout(150):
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
    ancs.actions.clear()
    ancs.title_requests.clear()
    return paired_iphone


@pytest_asyncio.fixture(scope="module")
async def paired_agent(ui: PhoneUi, paired_iphone: FakeIphone):
    """
    Connects the phone to the agent, through a pairing link and the Connect button. Once per file, because another file
    may have connected the phone to a different agent.
    """
    agent = FakeAgent()
    await ui.open_pairing_link(agent.url, CODE)
    await ui.scroll_to("POŁĄCZ")
    assert agent.requests == [], "a link alone must not connect the phone"
    assert await ui.tap("POŁĄCZ")
    await ui.wait_for(f"Połączono z {agent.url}")
    await ui.shell("input keyevent BACK")
    yield agent
    agent.close()


@pytest_asyncio.fixture
async def agent(ui: PhoneUi, iphone: FakeIphone, paired_agent: FakeAgent):
    """A paired agent without rules, with the phone in riding mode."""
    paired_agent.publish()
    if await ui.tap("NIE JADĘ"):
        await ui.wait_for("JADĘ")
    paired_agent.requests.clear()
    return paired_agent
