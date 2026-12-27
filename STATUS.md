# Status

Last update: 2026-12-28, 00:00 CET

**Stage:** 0 and 1. Gate 1 (a real call answered from the Samsung) is due 2026-12-29, 14:00 CET. **Not reached yet.**

## What works, and how we know

| Part | State | Checked with |
| --- | --- | --- |
| ANCS parser and call session (`android/core`) | Works | 24 unit tests on the JVM |
| Android probe app (`android/app`) | Written, **never run** | Type-checked against AOSP 16 only |
| Rule contract (`contracts/`) | Written | Cases validated against the schema; no engine yet |
| `fake-iphone` | Not started | Bumble 0.0.236 installs on Python 3.12 |
| Agent, Sprite, connector | Not started | |
| Emulator tests | Not started | |

## Blocked

- APK build and emulator: need the owner to accept the Android SDK licence.
- Emulator: this user has no access to `/dev/kvm`.
- Sprite: needs the owner's Fly.io account.

## Hardware tests

Nothing has been tested on real phones.

| Test | Result | Date | Notes |
| --- | --- | --- | --- |
| S1 pairing | not tested | | |
| S2 caller name | not tested | | |
| S3 answer | not tested | | |
| S4 audio in the headset | not tested | | |
| S5 decline | not tested | | |
| S6 locked iPhone in a pocket | not tested | | |
| S7 30 minutes idle, screen off | not tested | | |
| S8 reconnect after walking away | not tested | | |
| S9 restart of each phone | not tested | | |
| S10 auto-answer and cancel | not tested | | |
| S11 no internet on the Samsung | not tested | | |
| S12 gloves | not tested | | |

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
- Several developers report that ANCS accessories are missing from Bluetooth settings on iOS 18.
