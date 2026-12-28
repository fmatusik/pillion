"""Calls while another app, such as navigation, is on screen: announced by a notification that never covers it."""

import asyncio

import pytest
import pytest_asyncio

from conftest import READY
from fake_agent import rule
from test_app import wait_for_action
from test_rules import use_rules

pytestmark = pytest.mark.emulator

OTHER_APP = "com.android.settings"


@pytest_asyncio.fixture
async def other_app(ui, iphone):
    await ui.shell("am start -W -a android.settings.SETTINGS")
    yield
    for uid in list(iphone.ancs.notifications):
        iphone.ancs.remove(uid)
    await ui.return_to_app()
    await ui.wait_for(READY)


@pytest_asyncio.fixture
async def countdown_rule(ui, agent):
    await use_rules(ui, agent, rule("answer", "Ania", delay=15))


async def test_a_call_leaves_the_other_app_on_screen(ui, iphone, other_app):
    # Must not push the call down and fold it, which would hide its button.
    await ui.shell("cmd notification post -t Weather weather 'Rain in an hour'")
    uid = iphone.ancs.ring("Bartek")
    await ui.wait_for_banner(True)
    assert OTHER_APP in await ui.app_on_screen()
    await ui.open_notifications()
    await ui.tap_when_visible("Answer")
    await wait_for_action(iphone, ("answer", "Bartek"))
    await ui.wait_for("Rozmowa")
    # Android does not reorder an open list. The rider opens it again when the talk is over.
    await ui.clear_screen()
    await asyncio.sleep(1)
    await ui.open_notifications()
    await ui.tap_when_visible("Hang Up")
    await wait_for_action(iphone, ("answer", "Bartek"), ("hang_up", "Bartek"))
    assert uid not in iphone.ancs.notifications


async def test_declining_from_the_notification(ui, iphone, other_app):
    iphone.ancs.ring("Bartek")
    await ui.wait_for_banner(True)
    await ui.open_notifications()
    await ui.tap_when_visible("Decline")
    await wait_for_action(iphone, ("decline", "Bartek"))


async def test_the_banner_goes_away_when_the_caller_gives_up(ui, iphone, other_app):
    uid = iphone.ancs.ring("Bartek")
    await ui.wait_for_banner(True)
    # Banners of ordinary notifications disappear after a few seconds; a call has to stay.
    await asyncio.sleep(12)
    await ui.wait_for_banner(True)
    iphone.ancs.remove(uid)
    await ui.wait_for_banner(False)
    assert iphone.ancs.actions == []


async def test_cancelling_a_countdown_from_the_notification(ui, iphone, countdown_rule, other_app):
    iphone.ancs.ring("Ania")
    await ui.wait_for_banner(True)
    await asyncio.sleep(2)
    # The text changes every second, and a screen dump waits for a quiet second. This is the middle button of the banner
    # on the screen of the "pillion" AVD.
    await ui.shell("input tap 385 426")
    await ui.open_notifications()
    await ui.wait_for("Dzwoni")
    await asyncio.sleep(15)
    assert iphone.ancs.actions == []
    assert OTHER_APP in await ui.app_on_screen()


async def test_a_dark_screen_shows_the_whole_call_screen(ui, iphone, other_app):
    await ui.shell("input keyevent SLEEP")
    await asyncio.sleep(1)
    iphone.ancs.ring("Bartek")
    await ui.wait_for("ODBIERZ")
    assert "dev.pillion.app" in await ui.app_on_screen()

    # Turning the screen off silences the call for good.
    await ui.shell("input keyevent SLEEP")
    await asyncio.sleep(4)
    assert "Asleep" in await ui.shell("dumpsys power | grep mWakefulness=")


@pytest_asyncio.fixture
async def pin(ui, other_app):
    """Without a PIN the emulator only goes dark, it does not lock."""
    await ui.shell("locksettings set-pin 1234")
    yield
    await ui.shell("locksettings clear --old 1234; wm dismiss-keyguard")


async def test_a_locked_phone_keeps_the_call_screen_until_the_call_ends(ui, iphone, pin):
    await ui.shell("input keyevent SLEEP")
    # Android locks some seconds after the screen goes dark.
    await asyncio.sleep(8)
    iphone.ancs.ring("Bartek")
    await ui.tap_when_visible("ODBIERZ")
    await wait_for_action(iphone, ("answer", "Bartek"))
    # Longer than the app waits before it gives the screen back to navigation on an unlocked phone.
    await asyncio.sleep(5)
    await ui.tap_when_visible("ROZŁĄCZ")
    await wait_for_action(iphone, ("answer", "Bartek"), ("hang_up", "Bartek"))
    await asyncio.sleep(5)
    assert "showing=true" in await ui.shell("dumpsys window policy | grep -w showing"), "the phone is still locked"
    assert "NotificationShade" in await ui.shell("dumpsys window | grep mCurrentFocus"), "the lock screen is in front"
