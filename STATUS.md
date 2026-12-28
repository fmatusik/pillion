# Status

Last update: 2026-12-28, 13:20 CET

**Stage:** 3. Gate 1 (a real call answered from the Samsung, sound in the headset) **passed on 2026-12-28**, a day early.
Gate 2 (a rule written in the chat handles a real call) is due at the end of 2026-12-30.

## What works, and how we know

| Part | State | Checked with |
| --- | --- | --- |
| ANCS parser and call session (`android/core`) | Works | 28 unit tests on the JVM |
| Android probe app (`android/app`) | Runs on the Samsung, subscribes to ANCS | Device log |
| Rule contract (`contracts/`) | Written | Cases validated against the schema; no engine yet |
| `fake-iphone` | Works | 5 tests of the simulator itself |
| Agent, Sprite, connector | Not started | |
| Whole app on the emulator | Works | 11 scenarios over the virtual radio (Netsim): pairing, answer, hang up, decline, unknown number, missing name, caller hangs up first, error 0xA3, two calls, lost link with a new UID, app restart |

## Blocked

- Sprite: needs the owner's Fly.io account.

## Hardware tests

Devices: Samsung Galaxy A34 5G (Android 14, One UI 6.1), iPhone 17 Pro (iOS 27.2.1), Galaxy Buds3 paired with the iPhone.

| Test | Result | Date | Notes |
| --- | --- | --- | --- |
| S1 pairing | **pass** | 2026-12-28 | Listed in iOS Bluetooth settings without mode B. The log shows "Subscribed to ANCS"; the screen kept an old status (fixed). The link timed out once, 15 s after subscribing, and came back in 1.5 s. The headset dropped from the iPhone once during pairing; cause unknown, watch it in S4. |
| S2 caller name | **pass** (Instagram call) | 2026-12-28 | Reported by the tester: name correct, shown at the same moment as on the iPhone, cleared after hanging up. Matches the device log. Confirmed with a cellular call the same day. |
| S3 answer | **pass** (Instagram call) | 2026-12-28 | Device log: the iPhone accepted the action 58 ms after the tap. Confirmed with a cellular call the same day. |
| S4 audio in the headset | **pass** (Instagram call) | 2026-12-28 | Reported by the tester: both sides heard each other through the headset. Confirmed with a cellular call the same day. |
| S5 decline | **pass** | 2026-12-28 | Device log: accepted 83 ms after the tap. |
| S6 locked iPhone in a pocket | not tested | | |
| S7 30 minutes idle, screen off | not tested | | Good sign: the same app process went from 00:24 to 11:50 on 2026-12-28 and then answered a call. |
| S8 reconnect after walking away | not tested | | The link dropped by itself at 13:08 on 2026-12-28 and came back without help, but only after 33 s. Too slow. |
| S9 restart of each phone | not tested | | |
| S10 auto-answer and cancel | not tested | | |
| S11 no internet on the Samsung | not tested | | |
| S12 gloves | not tested | | |

Extra check on hardware: the app was killed and reinstalled 4 times while the iPhone was connected. It subscribed to
ANCS again every time, after 1 to 11 seconds. Earlier versions got stuck here.

## Real model requests (limit: 15 a day)

| Date | Count |
| --- | --- |
| 2026-12-28 | 0 |

## Facts that differ from the brief

- Sprites 2 gateway, called inside the Sprite without a key:
  `http://sprite.internal/v1/gateway/<provider>/<connection_id>/<path>`. The `api.sprites.dev/v1/gateway` form is for
  Sprites 1. `sprite-env connectors find openrouter` prints the exact address.
- A connector refuses every Sprite until its access policy allows one.
- The managed OpenRouter connector bills usage to Fly.io. Use "bring your own key".
- The $1 credit lasts 7 days; the $5 monthly allowance needs a card. Prizes are announced January 4 to 7.
- Several developers report that ANCS accessories are missing from Bluetooth settings on iOS 18. Not a problem on
  iOS 27.2.1.

## Backlog (requested by the owner)

After gate 2, unless something turns out to be trivial:

- [x] Hang up a call in progress from the Samsung. **Works on the phones** (2026-12-28, accepted in 36 ms).
- [ ] Mute the microphone.
- [ ] Switch the speaker.
- [ ] Keypad (DTMF) during a call.

Hanging up uses ANCS category 12 ("Active Call"), which Apple does not document. Developers report that it works since
about iOS 14. ANCS has no mute, speaker or keypad.

The iPhone 17 Pro (iOS 27.2.1) offers these services over Bluetooth LE: 1800, 1801, 180A, 180F, 1805, ANCS, Apple Media
Service (89D3502B) and two private Apple ones (D0611E78, 9FA480E0). There is no Telephone Bearer Service (184C), so mute,
speaker and keypad have no direct route. The only idea left is acting as a Bluetooth keyboard; not investigated.
