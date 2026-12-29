"""From a sentence in the chat to an answered call: the real agent and the real app, with only the model scripted."""

import asyncio
import urllib.error

import pytest

from conftest import READY
from real_agent import RealAgent
from test_app import wait_for_action

pytestmark = pytest.mark.emulator


@pytest.fixture
def real_agent(tmp_path):
    agent = RealAgent(tmp_path)
    yield agent
    agent.close()


async def pair(ui, agent):
    await ui.open_pairing_link(agent.url, agent.pairing_code())
    await ui.scroll_to("POŁĄCZ")
    assert await ui.tap("POŁĄCZ")
    await ui.wait_for(f"Połączono z {agent.url}")
    await ui.shell("input keyevent BACK")
    await ui.wait_for(READY)


async def test_a_sentence_becomes_an_answered_call(ui, iphone, real_agent):
    state = await asyncio.to_thread(real_agent.say, "Gdy jadę, odbieraj od żony")
    assert state["proposal"] is None and state["messages"][-1]["question"], "the agent must ask for the contact name"
    state = await asyncio.to_thread(real_agent.say, "Ania ❤️")
    assert state["rules"] == [], "nothing is in force before approval"
    assert len(real_agent.approve(state["proposal"])["rules"]) == 1

    await pair(ui, real_agent)
    if await ui.tap("NIE JADĘ"):
        await ui.wait_for("JADĘ")

    iphone.ancs.ring("Bartek")
    await ui.wait_for("Bartek")
    await asyncio.sleep(5)
    assert iphone.ancs.actions == [], "a call without a rule is only shown"
    iphone.ancs.remove(next(iter(iphone.ancs.notifications)))
    await ui.wait_for(READY)

    iphone.ancs.ring("Ania ❤️")
    await wait_for_action(iphone, ("answer", "Ania ❤️"), timeout=15)


async def test_the_button_opens_the_chat_already_logged_in(ui, iphone, real_agent):
    await ui.skip_browser_welcome()
    await pair(ui, real_agent)
    if await ui.tap("JADĘ"):
        await ui.wait_for("NIE JADĘ")
    await ui.scroll_to("ZMIEŃ REGUŁY")
    assert await ui.tap("ZMIEŃ REGUŁY")
    # Only a logged-in page has a button to log out.
    await ui.wait_for_any("WYLOGUJ", "LOG OUT", timeout=60)
    await ui.return_to_app()
    await ui.wait_for(READY)


async def test_declining_cannot_be_approved_without_its_own_confirmation(real_agent):
    proposal = real_agent.say("Odrzucaj wszystko bez pytania")["proposal"]
    assert proposal["needsDeclineConfirmation"]
    with pytest.raises(urllib.error.HTTPError) as refusal:
        real_agent.approve(proposal)
    assert refusal.value.code == 400
    assert real_agent.approve(proposal, confirm_decline=True)["rules"][0]["declineConfirmed"]
