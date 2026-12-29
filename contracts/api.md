# Phone API

What the Android app and the agent say to each other. JSON over HTTPS. The phone never sends caller names, call
history or the riding state: rules are evaluated on the phone.

Every error response is `{"error": "<machine readable code>"}`.

## `POST /api/pair`

Exchanges a one-time code, shown on the chat page, for a token. No authentication.

- Request: `{"code": "K7M2QX9P"}`. Eight characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`. The server ignores case,
  spaces and dashes.
- `200`: `{"token": "<43 characters, base64url of 32 random bytes>"}`
- `400 invalid_json`, `413 body_too_large` (over 16 KiB): not a request of the app.
- `401 invalid_code`: wrong, used or expired. A code works once, for 10 minutes.
- `429 too_many_attempts`: 10 wrong guesses were made while this code was valid, by anyone. A new code from the chat page
  starts from zero.

The QR code holds `pillion://pair?server=<url-encoded https origin>&code=<code>`.

## `GET /api/rules`

- Header: `Authorization: Bearer <token>`
- `200`: `{"revision": 7, "rules": [ ... ]}`. Only approved rules, each valid against `rule.schema.json`, in the order in
  which they are evaluated. `revision` grows with every change.
- `401 unauthorized`: missing, unknown or revoked token.

The phone replaces all of its rules at once. If one rule is invalid, or the answer is not understood, it keeps the old
rules and says so. After `401` it also keeps them, and asks to pair again.

## `POST /api/login-code`

Logs in the browser of the phone, so the owner can change the rules there without a computer.

- Header: `Authorization: Bearer <token>`
- `200`: `{"code": "<43 characters, base64url of 32 random bytes>"}`. It works once, for one minute. A new one replaces it.
- `401 unauthorized`: missing, unknown or revoked token.

The phone opens `<server>/login#<code>` in the browser. The part after `#` is not sent to the server; the page takes it
from there. A phone has one such session. It lasts 30 days, and disconnecting the phone on the chat page ends it.

This means that whoever can unlock a paired phone can change the rules. Rules that decline calls still need their own
confirmation on the page.
