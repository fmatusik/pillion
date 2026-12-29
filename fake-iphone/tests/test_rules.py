"""Rules from the agent, applied to calls by the real app in the emulator."""

import asyncio

import pytest

from conftest import READY
from fake_agent import CODE, rule
from test_app import wait_for_action

pytestmark = pytest.mark.emulator


async def use_rules(ui, agent, *rules):
    agent.publish(*rules)
    await ui.scroll_to("SYNCHRONIZUJ")
    before = len(agent.requests)
    assert await ui.tap("SYNCHRONIZUJ")
    async with asyncio.timeout(10):
        while len(agent.requests) == before:
            await asyncio.sleep(0.05)
    await asyncio.sleep(1)


async def expect_no_action(iphone, seconds):
    await asyncio.sleep(seconds)
    assert iphone.ancs.actions == []


async def test_answers_by_rule_after_the_delay(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", "  ania ", delay=4))
    started = asyncio.get_running_loop().time()
    iphone.ancs.ring("Ania")
    await wait_for_action(iphone, ("answer", "Ania"))
    assert 3.5 < asyncio.get_running_loop().time() - started < 6.5


async def test_cancelling_the_countdown_leaves_the_call_to_the_rider(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", "Ania", delay=12))
    iphone.ancs.ring("Ania")
    await ui.wait_for("ANULUJ")
    assert not await ui.is_visible("ODBIERZ")
    assert await ui.tap("ANULUJ")
    await ui.wait_for("ODBIERZ")
    await expect_no_action(iphone, 13)
    assert await ui.tap("ODBIERZ")
    await wait_for_action(iphone, ("answer", "Ania"))


async def test_caller_gives_up_during_the_countdown(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", "Ania", delay=8))
    uid = iphone.ancs.ring("Ania")
    await ui.wait_for("ANULUJ")
    iphone.ancs.remove(uid)
    await ui.wait_for(READY)
    await expect_no_action(iphone, 8)


async def test_other_callers_are_only_shown(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", "Ania", delay=0))
    iphone.ancs.ring("Bartek")
    await ui.wait_for("Bartek")
    await expect_no_action(iphone, 3)
    assert await ui.is_visible("ODRZUĆ")


async def test_unknown_number(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", match="unknown", delay=0))
    iphone.ancs.ring("‪+48 600 000 000‬")
    await wait_for_action(iphone, ("answer", "‪+48 600 000 000‬"))


async def test_decline_needs_the_owners_confirmation(ui, iphone, agent):
    await use_rules(ui, agent, rule("decline", match="any", delay=0))
    iphone.ancs.ring("Ania")
    await ui.wait_for("Ania")
    await expect_no_action(iphone, 3)
    iphone.ancs.remove(next(iter(iphone.ancs.notifications)))
    await ui.wait_for(READY)

    await use_rules(ui, agent, rule("decline", match="any", delay=0, declineConfirmed=True))
    iphone.ancs.ring("Ania")
    await wait_for_action(iphone, ("decline", "Ania"))


async def test_riding_rules_do_nothing_when_not_riding(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", match="any", delay=0))
    assert await ui.tap("JADĘ")
    await ui.wait_for("NIE JADĘ")
    iphone.ancs.ring("Ania")
    await ui.wait_for("Ania")
    await expect_no_action(iphone, 3)


async def test_a_second_call_is_never_answered_by_a_rule(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", match="any", delay=0))
    iphone.ancs.ring("Ania")
    await wait_for_action(iphone, ("answer", "Ania"))
    iphone.ancs.ring("Bartek")
    await ui.wait_for("Bartek")
    await asyncio.sleep(3)
    assert iphone.ancs.actions == [("answer", "Ania")]


async def test_a_call_from_before_the_connection_is_only_shown(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", match="any", delay=0))
    await iphone.drop_link()
    iphone.ancs.ring("Ania")
    iphone.return_to_range()
    await ui.wait_for("Ania", timeout=45)
    await expect_no_action(iphone, 3)


async def test_rules_work_without_internet_and_after_a_restart(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", "Ania", delay=1))
    await ui.set_internet(False)
    try:
        await ui.restart_app()
        await ui.wait_for("Brak połączenia z agentem. Zapisane reguły działają dalej.", timeout=45)
        await ui.wait_for(READY, timeout=45)
        iphone.ancs.ring("Ania")
        await wait_for_action(iphone, ("answer", "Ania"))
    finally:
        await ui.set_internet(True)


async def test_invalid_rules_do_not_replace_good_ones(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", "Ania", delay=1))
    await use_rules(ui, agent, rule("answer", match="any", delay=1), rule("answer", match="any", delay=99))
    assert await ui.is_visible("Agent odpowiedział nieprawidłowo. Zapisane reguły zostają.")
    iphone.ancs.ring("Ania")
    await wait_for_action(iphone, ("answer", "Ania"))


async def test_a_revoked_phone_keeps_its_rules_and_can_pair_again(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", "Ania", delay=1))
    agent.token_valid = False
    await ui.tap("SYNCHRONIZUJ")
    await ui.wait_for("Agent nie zna już tego telefonu. Połącz go ponownie w Ustawieniach.")
    iphone.ancs.ring("Ania")
    await wait_for_action(iphone, ("answer", "Ania"))
    for uid in list(iphone.ancs.notifications):
        iphone.ancs.remove(uid)

    await ui.open_pairing_link(agent.url, CODE)
    await ui.scroll_to("POŁĄCZ")
    await ui.tap("POŁĄCZ")
    await ui.wait_for(f"Połączono z {agent.url}")
    await ui.shell("input keyevent BACK")


async def test_the_agent_never_learns_about_calls(ui, iphone, agent):
    await use_rules(ui, agent, rule("answer", "Ania", delay=0))
    iphone.ancs.ring("Ania")
    await wait_for_action(iphone, ("answer", "Ania"))
    await use_rules(ui, agent) if await ui.is_visible("SYNCHRONIZUJ") else None
    assert {request for request in agent.requests} == {("GET", "/api/rules", "")}


async def test_the_chat_opens_only_when_not_riding_and_new_rules_arrive_on_return(ui, agent):
    await ui.scroll_to("USTAWIENIA")
    assert not await ui.is_visible("ZMIEŃ REGUŁY")
    await ui.restart_app()  # back to the top of the screen
    await ui.wait_for("JADĘ")
    assert await ui.tap("JADĘ")
    await ui.wait_for("NIE JADĘ")
    await use_rules(ui, agent, rule("answer", "Ania", delay=4))
    await ui.scroll_to("ZMIEŃ REGUŁY")
    assert await ui.tap("ZMIEŃ REGUŁY")
    await ui.wait_until_covered()
    assert ("POST", "/api/login-code", "{}") in agent.requests
    agent.publish(rule("answer", "Bartek", delay=4))
    await ui.return_to_app()
    await ui.wait_for("Bartek")
