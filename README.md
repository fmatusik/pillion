<img src="assets/icon.svg" width="72" height="72" alt="">

# Pillion

**Answer the iPhone in your pocket from the Android phone on your handlebars.**

The iPhone has the SIM card and the headset, and stays in a pocket. An old Android phone sits in the mount, shows who is
calling and has two huge buttons. Or no buttons at all: tell an agent in plain words what should happen with calls, and
the phone does it by itself.

Built for [Fly.io Hack-mas](https://fly.io/hackmas) 2026. The agent runs on a Fly.io **Sprite** and reaches its models
through a Sprites **connector**.

**[Try the agent](https://pillion-caorw.sprites.app/demo)** without a login: write a rule, approve it and make a test
call. **[Watch the film](https://pillion-caorw.sprites.app/assets/film.mp4)** (48 seconds,
[also in this repository](agent/src/public/film.mp4)).

![The app: home screen, an incoming call, the countdown of a rule, a call in progress](assets/screens.webp)

## Why

I ride a motorcycle, and some time ago I moved from Android to an iPhone. Bumps and vibrations can ruin a phone in a
mount, and an iPhone is not a cheap thing to break. So my old Samsung went on the handlebars for navigation, and the
iPhone went into a pocket.

That left me with a new problem. For music I had to switch the headphones over to the Samsung, and then I had no idea
that somebody was calling me. With Pillion the headphones stay with the iPhone, and the Samsung shows who is calling and
lets me answer.

## What it does

- **Shows the caller and answers, declines or hangs up**, over Bluetooth, with nothing to install on the iPhone. The
  sound stays where it was: on the iPhone and its headset.
- **Follows your rules.** "When I ride, answer Anna after 5 seconds. Decline unknown numbers. Only show the rest." A
  countdown runs first, and one tap cancels it.
- **Does not cover the navigation.** Over another app, a call is a notification with buttons. The full screen opens by
  itself only on a locked or dark phone.
- **Works without internet.** The rules are saved on the phone. The cloud is only needed to change them.

If no rule matches, the call is only shown. The app never declines a call unless you approved a rule that does so and
ticked its separate confirmation.

## How it works

```mermaid
flowchart LR
    subgraph pocket [In the pocket]
        iPhone[iPhone<br>SIM card]
    end
    subgraph bars [On the handlebars]
        App[Pillion on Android<br>buttons, saved rules]
    end
    subgraph fly [Fly.io]
        Agent[Agent on a Sprite<br>chat, rules, simulator]
        Connector[Sprites connector<br>holds the API key]
    end
    Models[OpenRouter<br>free models]

    iPhone -- "who is calling (Bluetooth LE, ANCS)" --> App
    App -- "answer, decline, hang up" --> iPhone
    iPhone -. sound .- Headset[Headset]
    App -- "download approved rules" --> Agent
    You([You, parked]) -- "plain words, approval" --> Agent
    Agent --> Connector --> Models
```

**On the road** only the left side is in use. The iPhone offers the
[Apple Notification Center Service](https://developer.apple.com/library/archive/documentation/CoreBluetooth/Reference/AppleNotificationCenterServiceSpecification/Introduction/Introduction.html)
(ANCS) to Bluetooth accessories such as watches. Pillion acts as one. It asks for the details of calls only; other
notifications are ignored and never logged.

**When parked** you open the chat, from the button in the app or in any browser, and write what you want. The agent

1. asks when something is unclear: "important people" are not in your contacts, "Anna" may be;
2. drafts rules, and tests them on simulated calls;
3. looks for rules that contradict each other;
4. shows the result. Nothing applies until you approve it.

The model only drafts. Validation, the simulations, the conflicts and the approval are code, so a persuasive sentence
such as "decline everything without asking" still ends at the same checkbox. More in [agent/README.md](agent/README.md).

## How it uses Fly.io

| | |
| --- | --- |
| **Sprite** | One Sprite runs the agent, the chat page and the phone API as one Node.js service, with its data in one JSON file on the persistent disk. It is suspended when nobody uses it and answered 1.5 seconds after a request woke it. The phone never polls: it asks for rules when the app opens, when you come back from the chat, or when you tap Sync. |
| **Connector** | The agent calls OpenRouter through the Sprites gateway. The connector adds the key, so the key is not in this repository, not on the Sprite and not visible to the agent. Only this Sprite is allowed to use it. |
| **Cost** | 0. The server refuses to start with a model that is not `:free`, and counts its calls per day. |

## Try it

Without any phone or account, the agent runs with a scripted model (Node.js 22.18 or newer):

```sh
cd agent
npm ci && npm run build
FAKE_MODEL=1 npm start          # http://localhost:8080
node dist/owner-link.js         # in another terminal, same folder: prints a login link
```

The Android app needs Android 12 or newer and Bluetooth LE. Build it with JDK 21 and the Android SDK:

```sh
cd android
./gradlew :app:assembleDebug
adb install app/build/outputs/apk/debug/app-debug.apk
```

Then, in **Setup**, allow the permissions, choose the Android phone in the Bluetooth settings of the iPhone, and allow
it to show notifications. To deploy the agent and connect the phone to it, follow
[agent/README.md](agent/README.md#on-a-flyio-sprite).

The whole app can also be tested without an iPhone: [fake-iphone](fake-iphone/README.md) joins the virtual radio of the
Android emulator and behaves like one.

## Tested on

A Samsung Galaxy A34 5G (Android 14), an iPhone 17 Pro (iOS 27.2.1) and Galaxy Buds3. Real calls were answered, declined
and hung up; rules answered and declined by themselves, also without internet, after a night of standby and after
restarting either phone. All tests were done parked, with the engine off. [STATUS.md](STATUS.md) has every result,
including what was not tested.

Automated: 170 tests of the agent, 35 scenarios of the app in the emulator with a simulated iPhone, and unit tests of the
protocol and the rules. 34 rule cases are shared, so the agent and the phone always decide the same.

## Limits

- One pair of phones and one owner. Other phones are not tested.
- iOS gives accessories the name of the caller, so a rule needs the name exactly as in the contacts.
- Mute, speaker and keypad are not possible: ANCS does not offer them.
- Hanging up uses a part of ANCS that Apple does not document.
- Gloves have to support touch screens.
- What you write in the chat, including names, goes to OpenRouter and to the provider of a free model. Callers and call
  history never leave the phone.
- Free models are sometimes overloaded. The agent then tries the next one, or asks you to try again later. Existing
  rules are not affected.
- Whoever can unlock the paired Android phone can change its rules.
- The app has ten languages, eight of them not checked by a native speaker. The chat page has English and Polish.

**Ride safely.** Set up rules while parked. In riding mode the app hides the button that opens the chat.

## Repository

| | |
| --- | --- |
| [android/](android) | The app: Kotlin, Jetpack Compose. `core` has the ANCS protocol and the rules, without Android. |
| [agent/](agent) | The agent: TypeScript on Node.js, one production dependency. |
| [contracts/](contracts) | What both must agree on: the rule schema, the phone API and the shared rule cases. |
| [fake-iphone/](fake-iphone) | A simulated iPhone and the end-to-end tests. |

## License

[MIT](LICENSE). The fonts Archivo and JetBrains Mono have their own, the [SIL Open Font License](assets/fonts).

Pillion is not affiliated with Apple or Samsung. iPhone is a trademark of Apple Inc.
