"""The language chosen in the app: on its screens and in its notifications, and still there after a restart."""

import pytest
import pytest_asyncio

pytestmark = pytest.mark.emulator


@pytest_asyncio.fixture
async def polish_again(ui):
    yield
    await ui.set_language("pl")


async def choose(ui, setup: str, language: str) -> None:
    await ui.scroll_to(setup)
    assert await ui.tap(setup)
    await ui.scroll_to(language)
    assert await ui.tap(language)


async def test_choosing_a_language(ui, iphone, polish_again):
    await choose(ui, "USTAWIENIA", "🇩🇪 Deutsch")
    await ui.wait_for("SPRACHE")
    await ui.shell("input keyevent BACK")
    await ui.wait_for("Mit dem iPhone verbunden")

    await ui.open_notifications()
    await ui.wait_for("Wartet auf Anrufe")
    await ui.restart_app()
    await ui.wait_for("Mit dem iPhone verbunden", timeout=60)

    uid = iphone.ancs.ring("Bartek")
    await ui.wait_for("ANNEHMEN")
    iphone.ancs.remove(uid)

    await choose(ui, "EINSTELLUNGEN", "🇯🇵 日本語")
    await ui.wait_for("言語")
    await ui.shell("input keyevent BACK")
    await ui.wait_for("iPhoneに接続済み")
