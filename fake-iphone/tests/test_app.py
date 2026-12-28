"""Whole-app scenarios: the real app in the emulator, a simulated iPhone, and a virtual radio."""

import asyncio

import pytest

from conftest import IDLE, READY
from fake_iphone import ACTION_FAILED, CATEGORY_SOCIAL, NEGATIVE_ACTION, POSITIVE_ACTION

pytestmark = pytest.mark.emulator


async def wait_for_action(iphone, *expected, timeout=10):
    try:
        async with asyncio.timeout(timeout):
            while iphone.ancs.actions != list(expected):
                await asyncio.sleep(0.05)
    except TimeoutError:
        raise AssertionError(f"expected {list(expected)}, got {iphone.ancs.actions}") from None


async def test_answer_then_hang_up(ui, iphone):
    iphone.ancs.ring("Żółta Łódź")
    await ui.wait_for("Dzwoni: Żółta Łódź")
    assert await ui.tap("ODBIERZ")
    await wait_for_action(iphone, ("answer", "Żółta Łódź"))
    await ui.wait_for("Rozmowa: Żółta Łódź")
    assert not await ui.is_enabled("ODBIERZ")
    assert await ui.tap("ROZŁĄCZ")
    await wait_for_action(iphone, ("answer", "Żółta Łódź"), ("hang_up", "Żółta Łódź"))
    await ui.wait_for(IDLE)


async def test_decline(ui, iphone):
    iphone.ancs.ring("Bartek")
    await ui.wait_for("Dzwoni: Bartek")
    assert await ui.tap("ODRZUĆ")
    await wait_for_action(iphone, ("decline", "Bartek"))
    await ui.wait_for(IDLE)


async def test_fragmented_name(ui, iphone):
    iphone.ancs.fragment_size = 3
    iphone.ancs.ring("Zażółć Gęślą")
    await ui.wait_for("Dzwoni: Zażółć Gęślą")


async def test_unknown_number(ui, iphone):
    iphone.ancs.ring("")
    await ui.wait_for("Dzwoni: numer nieznany")
    assert await ui.is_enabled("ODBIERZ")


async def test_call_stays_answerable_when_the_name_never_comes(ui, iphone):
    iphone.ancs.answer_titles = False
    iphone.ancs.ring("Ania")
    await ui.wait_for("Dzwoni: numer nieznany")
    assert await ui.tap("ODBIERZ")
    await wait_for_action(iphone, ("answer", "Ania"))


async def test_caller_hangs_up_first(ui, iphone):
    uid = iphone.ancs.ring("Ania")
    await ui.wait_for("Dzwoni: Ania")
    iphone.ancs.remove(uid)
    await ui.wait_for(IDLE)
    assert not await ui.is_enabled("ODBIERZ")
    assert iphone.ancs.actions == []


async def test_failed_action_can_be_retried(ui, iphone):
    iphone.ancs.ring("Ania")
    await ui.wait_for("Dzwoni: Ania")
    iphone.ancs.next_action_error = ACTION_FAILED
    await ui.tap("ODBIERZ")
    await wait_for_action(iphone, ("failed", "Ania"))
    assert await ui.tap("ODBIERZ")
    await wait_for_action(iphone, ("failed", "Ania"), ("answer", "Ania"))


async def test_a_second_call_is_shown_over_the_one_in_progress(ui, iphone):
    iphone.ancs.ring("Ania")
    await ui.wait_for("Dzwoni: Ania")
    await ui.tap("ODBIERZ")
    await ui.wait_for("Rozmowa: Ania")
    iphone.ancs.ring("Bartek")
    await ui.wait_for("Dzwoni: Bartek")
    assert await ui.tap("ODRZUĆ")
    await wait_for_action(iphone, ("answer", "Ania"), ("decline", "Bartek"))
    await ui.wait_for("Rozmowa: Ania")


async def test_other_notifications_are_never_read(ui, iphone):
    iphone.ancs.add("Secret message", CATEGORY_SOCIAL, POSITIVE_ACTION | NEGATIVE_ACTION)
    iphone.ancs.ring("Ania")
    await ui.wait_for("Dzwoni: Ania")
    requested = {iphone.ancs.notifications[uid].title for uid in iphone.ancs.title_requests}
    assert requested == {"Ania"}


async def test_link_lost_while_ringing(ui, iphone):
    iphone.ancs.ring("Ania")
    await ui.wait_for("Dzwoni: Ania")
    await iphone.drop_link()
    await ui.wait_for("Czekam na iPhone'a")
    await ui.wait_for(IDLE)
    assert not await ui.is_enabled("ODBIERZ")

    # Still ringing when the phones meet again, now under another UID.
    iphone.return_to_range()
    await ui.wait_for("Dzwoni: Ania", timeout=45)
    assert await ui.tap("ODBIERZ")
    await wait_for_action(iphone, ("answer", "Ania"))


async def test_app_restart_while_connected(ui, iphone):
    await ui.restart_app()
    await ui.wait_for(READY, timeout=45)
    iphone.ancs.ring("Ania")
    await ui.wait_for("Dzwoni: Ania")
