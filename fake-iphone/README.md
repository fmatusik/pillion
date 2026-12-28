# Fake iPhone

A simulated iPhone for testing Pillion without real phones. It uses [Bumble](https://google.github.io/bumble/) to join
the virtual radio of the Android emulator, connects to the app, pairs, and serves ANCS over an encrypted link.

It covers the protocol and the Android Bluetooth stack. It does not show how iOS, One UI or a headset behave: those are
only tested on real phones, see [STATUS.md](../STATUS.md).

## Run the tests

```bash
uv venv --python 3.12 && uv sync
(cd ../android && ./gradlew :app:assembleDebug)
scripts/emulator.sh
uv run pytest                      # everything
uv run pytest -m "not emulator"    # only the simulator itself
```

The tests refuse to run on anything but an emulator, because they reset its Bluetooth pairings.

## Use it by hand

```bash
uv run python fake_iphone.py android-netsim
ring Ania     # Ania calls
end           # the caller hangs up
drop / back   # out of range / in range again
fail          # the next action returns ANCS error 0xA3
actions       # what the app asked for so far
```
