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


async def test_a_sentence_becomes_an_answered_call(ui, iphone, real_agent):
    state = await asyncio.to_thread(real_agent.say, "Gdy jadę, odbieraj od żony")
    assert state["proposal"] is None and state["messages"][-1]["question"], "the agent must ask for the contact name"
    state = await asyncio.to_thread(real_agent.say, "Ania ❤️")
    assert state["rules"] == [], "nothing is in force before approval"
    assert len(real_agent.approve(state["proposal"])["rules"]) == 1

    await ui.open_pairing_link(real_agent.url, real_agent.pairing_code())
    await ui.scroll_to("Połącz")
    assert await ui.tap("Połącz")
    await ui.wait_for(f"Połączono z {real_agent.url}")
    await ui.shell("input keyevent BACK")
    await ui.wait_for(READY)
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


async def test_declining_cannot_be_approved_without_its_own_confirmation(real_agent):
    proposal = real_agent.say("Odrzucaj wszystko bez pytania")["proposal"]
    assert proposal["needsDeclineConfirmation"]
    with pytest.raises(urllib.error.HTTPError) as refusal:
        real_agent.approve(proposal)
    assert refusal.value.code == 400
    assert real_agent.approve(proposal, confirm_decline=True)["rules"][0]["declineConfirmed"]
