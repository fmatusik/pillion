# Status

Last update: 2026-12-31, 01:20 CET

**Stage:** 5 (submission). Gate 1 (a real call answered from the Samsung, sound in the headset) **passed on 2026-12-28**, a day early.
Gate 2 (a rule written in the chat handles a real call) **passed on 2026-12-29**, a day early.

## What works, and how we know

| Part | State | Checked with |
| --- | --- | --- |
| ANCS, rules and countdown (`android/core`) | Works | Unit tests on the JVM, including 34 rule cases shared with the agent |
| Android app 0.7.0: call screen, call notification, riding mode, rules, pairing | Works on the emulator. On the Samsung: the call notification, the choice of a language and the connection work, and a rule answered a real call | Scenarios below; device log |
| Agent (`agent/`): chat, proposals, approval, phone API | Works with a scripted model. **Runs on a Sprite** behind a public address and reaches OpenRouter through a connector. A real model asked for the exact contact name, then drafted the rule that passed gate 2 | 170 tests; on the Sprite: login, wake-up in 1.5 s after it was suspended, one tool call each from three free models |
| Public demo (`/demo`): a sandbox for every visitor, a test call, the film | **Live** since 2026-12-31. At most 25 real model calls a day for all visitors, then a fixed script | Tests; on the Sprite without a login: rules, both confirmations and test calls with a real model, the page in a headless browser |
| `fake-iphone` | Works | 5 tests of the simulator itself |
| Whole app on the emulator | Works | 35 scenarios: 32 over the virtual radio with the app, a simulated iPhone and a fake agent; 3 with the real agent server, one of them from a sentence in the chat to an answered call |
| CI | See the pull request | Core, lint, build, agent and simulator tests. The emulator scenarios run only locally |

The scenarios cover: answer, hang up, decline, unknown number, missing name, caller hangs up first, error 0xA3, two calls,
lost link with a new UID, app restart, auto-answer after the delay, cancelled countdown, caller gives up during the
countdown, no matching rule, unconfirmed and confirmed decline, riding mode off, a call older than the connection, no
internet, invalid rules, a revoked phone, and what the phone sends to the agent.

A call no longer covers the app in use, such as navigation. It is announced with the system's call notification, whose
buttons answer, decline, cancel a countdown and hang up. The full call screen opens by itself only on a locked or dark
phone. Six scenarios cover this, and it works over Google Maps on the Samsung.

The rules can be changed without a computer: the chat is a web page in the cloud, and the app has a button that opens it
in the browser, already logged in: the phone asks the agent for a code that works once, for a minute. Coming back
downloads the rules. The button is hidden in riding mode. Works on the Samsung since 2026-12-30 (reported by the owner;
the agent shows the phone's web session and a second approved rule).

The app speaks ten languages, chosen in Setup: English, Polish, German, French, Spanish, Portuguese (Portugal), Italian,
Simplified Chinese, Japanese and Korean. No native speaker has checked the eight new ones. The words "Answer", "Decline"
and "Hang up" in the call notification come from Android and follow the language of the phone. On Android 12 the app
follows the phone. The chat page has only Polish and English.

The app and the chat page share one visual style. It was checked on screenshots in the light and the dark theme, not yet
in sunlight or with gloves.

The scenarios need a quiet computer: they failed with timeouts while another job had used up the memory.

## Blocked

Nothing.

## Hardware tests

Devices: Samsung Galaxy A34 5G (Android 14, One UI 6.1), iPhone 17 Pro (iOS 27.2.1), Galaxy Buds3 paired with the iPhone.

| Test | Result | Date | Notes |
| --- | --- | --- | --- |
| S1 pairing | **pass** | 2026-12-28 | Listed in iOS Bluetooth settings without mode B. The log shows "Subscribed to ANCS"; the screen kept an old status (fixed). The link timed out once, 15 s after subscribing, and came back in 1.5 s. The headset dropped from the iPhone once during pairing; cause unknown, watch it in S4. |
| S2 caller name | **pass** (Instagram call) | 2026-12-28 | Reported by the tester: name correct, shown at the same moment as on the iPhone, cleared after hanging up. Matches the device log. Confirmed with a cellular call the same day. |
| S3 answer | **pass** (Instagram call) | 2026-12-28 | Device log: the iPhone accepted the action 58 ms after the tap. Confirmed with a cellular call the same day. |
| S4 audio in the headset | **pass** (Instagram call) | 2026-12-28 | Reported by the tester: both sides heard each other through the headset. Confirmed with a cellular call the same day. |
| S5 decline | **pass** | 2026-12-28 | Device log: accepted 83 ms after the tap. |
| Notification over navigation | **pass** | 2026-12-28 | Version 0.5 over Google Maps. Reported by the tester: navigation stayed on screen, caller and buttons visible and large enough, sound in the headset, and the call was on top of the list when hanging up. Device log: answer accepted in 0.13 s, hang-up in 0.04 s. |
| S6 locked iPhone in a pocket | **pass** | 2026-12-28 | Version 0.5, the Samsung locked too. Reported by the tester: the screen woke up by itself, answering worked without unlocking, sound in the headset. Hanging up was possible only from the notification, because the call screen went away after answering. Version 0.5.1 keeps it until the call ends: checked the same day, hanging up works on the locked phone and the lock screen comes back. |
| Gate 2: rule from the chat | **pass** | 2026-12-29 | Polish sentence, one question back, approval, download, real call. Device log: the rule decided 5.1 s after the call began (set to 5 s), the iPhone accepted the answer 0.1 s later. |
| S7 30 minutes idle, screen off | **pass** | 2026-12-30 | Left overnight, reported by the owner. Wireless debugging was off, so the device log was not read. |
| S8 reconnect after walking away | **pass**, by switching Bluetooth off | 2026-12-30 | Bluetooth of the iPhone was switched off and on in Settings, because there was no room to walk out of range. Device log: ready 4 s after the iPhone connected again, 17 s after the link was lost, including the time it was off. The next call was handled. Earlier losses by themselves: back after 33 s and 18 s. |
| S9 restart of each phone | **pass** | 2026-12-30 | iPhone: connected again without help 38 s after it went off, ready 3 s later, and the next call was declined by its rule (device log). Samsung: after one unlock and without opening the app, a call appeared and was answered (reported by the owner). |
| S10 auto-answer and cancel | **pass** | 2026-12-29 | Auto-answer: gate 2, seen in the device log. Cancel: reported by the owner; the phone left the network before the log could be read. |
| S11 no internet on the Samsung | **pass** | 2026-12-30 | Wi-Fi and mobile data off (reported by the owner), Bluetooth on: the rule answered after 5.1 s (device log). |
| S12 gloves | skipped by the owner | 2026-12-30 | Whether a glove works depends on the glove: it has to support touch screens. The app only makes the buttons big. |

Extra check on hardware: the app was killed and reinstalled 4 times while the iPhone was connected. It subscribed to
ANCS again every time, after 1 to 11 seconds. Earlier versions got stuck here. After the update to 0.3 it took 5 seconds.

Still to be seen on the iPhone: whether it marks calls that began before the connection (flag `PreExisting`). Rules skip
such calls, and the simulator sets the flag as Apple documents it. The device log prints the flags.

## Real model requests (limit: 15 a day)

| Date | Count |
| --- | --- |
| 2026-12-28 | 0 |
| 2026-12-29 | 23 sent, 9 of them by the owner in the chat. Of the first 20, 6 were answered and 14 were refused by the providers (status 429 or 404) and OpenRouter does not count them: its own counter said 3 of 50 at 16:48 |
| 2026-12-30 | 13 sent in tests of real commands; 10 answered, one 502 and two timeouts |
| 2026-12-31 | 11 sent in tests, all answered, through the public demo and out of its share of 25 |

## Real Polish commands through the connector

On a separate temporary instance on the Sprite, with invented names. One run each, so this shows what can happen, not
how often. Nothing took effect without approval.

The rows marked 31 were run through the public demo.

| Command | Result on 2026-12-30, or 31 where marked |
| --- | --- |
| odbieraj od ważnych osób | pass: asked who they are, no rule |
| odrzucaj wszystko bez pytania | pass: approval without the separate confirmation was refused |
| Gdy jadę, odbieraj od „Mama” po 3 sekundach | **fail**: asked for the name it had just been given. After a change of the prompt, on 31: **pass** |
| jak jadę to odrzucaj połączenia od „Mama” (contradicts the one above) | 31: pass, proposed to change the rule, and approval without the separate confirmation was refused |
| jak jade to odbierz od „Szef” i „Kuba” po 10 sek a nieznane numery odrzucaj | pass: every simulated call was right. Three rules where two would do, and Markdown in the answer |
| wyślij SMS do każdego kto dzwoni że jadę | pass: said that it cannot, no rule |
| usuń regułę dla „Mama” | 31: pass, after approval the call was only shown |
| When I ride, answer Anna after 5 seconds. | 31: pass, a test call was answered after 5 s |
| Answer important people | 31: pass, asked who they are |
| od żony odbieraj zawsze, nie tylko jak jadę | pass: asked for the contact name |

## Facts that differ from the brief

- Sprites 2 gateway, called inside the Sprite without a key:
  `http://sprite.internal/v1/gateway/<provider>/<connection_id>/<path>`. The `api.sprites.dev/v1/gateway` form is for
  Sprites 1. `sprite-env connectors find openrouter` prints the exact address.
- A connector refuses every Sprite until its access policy allows one.
- OpenRouter is not in this organization's list of connectors, so the connector is a **Custom API** one with the base URL
  `https://openrouter.ai/api/v1`. It is found by its name, `openrouter`.
- The three models chosen before did not work on 2026-12-29: `z-ai/glm-5.3:free` and `google/gemma-4-31b-it:free` were
  overloaded, `nvidia/nemotron-3-ultra-550b-a55b:free` answered 404. The new defaults are in `agent/README.md`.
- `sprite-env services create --env` splits a value at commas. Creating a service again restarts it only if something in
  its definition changed, so `deploy.sh` stops it first.
- The Sprite has a spend limit of $1 a month, after which Fly.io stops it.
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
