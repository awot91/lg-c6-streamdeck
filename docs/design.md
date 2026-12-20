# How the plugin works, and why

The plugin connects a Stream Deck, which sends events and draws what it is told, with a TV that is switched off most of the time and, while it is on, can be changed with its own remote at any moment. So what the plugin knows about the TV is always a *reading*, and the TV is often simply not there.

```
Stream Deck app ⇄ plugin.js ⇄ tv.js ⇄ ssap.js ⇄ WebSocket, wss port 3001 ⇄ LG C6
                  actions,     state,   protocol
                  painting     retries     └── wol.js ⇄ UDP broadcast, port 9 ──┘
```

- **ssap.js** turns "ask the TV this" into JSON messages and back. Each request carries an id of the plugin's choosing and the TV answers under that id, in any order. It knows nothing about keys.
- **tv.js** keeps one connection open while it can, holds the readings the TV pushes (power, volume, mute, what is on screen), and is the only way anything acts on the TV.
- **plugin.js** translates: a key press becomes an operation on `tv`, and every change in `tv` repaints the deck. What a key shows is decided in **faces.js** and **strip.js** from one snapshot of the TV; painting never asks the TV anything, so it is instant.

## The protocol on one page

SSAP ("Simple Service Access Protocol") is what LG's own phone app speaks. It is a WebSocket on port 3001 with TLS; the TV's certificate is self-signed. Every message is JSON: `{ id, type, uri, payload }`.

- `request` → one `response` (or `error`) under the same id: `ssap://audio/setVolume {"volume": 20}`.
- `subscribe` → a `response` now and another one every time the value changes: `ssap://audio/getVolume`. This is why the strip follows the TV's remote without polling.
- Before anything else, a connection goes through a handshake: `hello`, then `system/getSystemInfo` (newer webOS wants that before the registration), then `register`. Every answer carries the id of its request except the one to `hello`, which comes as `{"type":"hello","payload":{…}}` with no id; 0.1.0 waited for one and so never got past this step with a real TV. With a client key from an earlier pairing the TV answers `registered` at once. Without one it answers `response` with `pairingType: "PROMPT"`, shows its Allow prompt, and the real answer (`registered` with a new key, or an error) comes when somebody presses a button on the remote, or after 120 s.
- Nothing but the system info is answered before the registration.

The endpoints v1 uses: `tvpower/power/getPowerState`, `audio/getVolume`, `audio/getStatus` (mute), `applicationManager/getForegroundAppInfo` (what is on screen), `connectionmanager/getinfo` (the MAC addresses), `tv/getExternalInputList`, `tv/switchInput`, `system.launcher/launch`, `audio/setVolume`, `audio/setMute`, `system/turnOff`.

v1.1 adds `tvpower/power/turnOffScreen` and `turnOnScreen` (the power reading then says `Screen Off`), `applicationManager/listLaunchPoints` (the apps), `com.webos.media/getForegroundAppInfo` (the play state, where an app reports one) and the **button channel**: `networkinput/getPointerInputSocket` answers with the address of a second WebSocket, on which a remote-button press is the text frame `type:button\nname:UP\n\n`. The TV answers nothing there. webOS 26 hands that address only to a pairing that asked for `CONTROL_INPUT_TEXT` and `CONTROL_MOUSE_AND_KEYBOARD` (lgtv2 had to add them in 2.0.2); ours always has.

## Decisions

### 1. A small client of our own, not a library

The protocol is small: a handshake, requests matched by id, subscriptions. `ssap.js` is about three hundred lines with its comments, tested against the simulated TV. The libraries that exist (lgtv2 for Node, aiowebostv in Python) are good, and they are where this one's endpoint list was checked. But each had LG's signed registration manifest built in, so when webOS 26 started refusing it in August 2026 (decision 2), all of them stopped pairing with webOS 26 sets until they shipped a fix. The fix itself was a few lines. Owning the part that broke is the point.

*What a library would have given:* reconnection, the pointer socket for remote buttons, years of edge cases. The first is in `tv.js` with tests; the second comes with the remote-button keys (v1.1); the third is why the endpoint list follows Home Assistant's client.

### 2. The registration is unsigned, and asks for more than v1 uses

Since 2014 every third-party client has sent the same manifest, signed with an LG test certificate (`com.lge.test`). webOS 26 firmware from about August 2026 refuses it before any prompt: `403 Pairing rejected: blacklisted certificate detected`. Without the `signed` block and `signatures` the TV shows its normal prompt. The price is the permissions only a signature unlocks, `WRITE_SETTINGS` above all (picture and sound settings). Nothing in v1 needs them.

The permission list is not trimmed to what v1 uses, which would be the least-privilege choice. The TV asks again whenever the list changes, so asking for what the planned keys need means one pairing per TV instead of one per release. And a permission left out fails only on a real TV, where the tests cannot see it. The list is the one Home Assistant's client sends to webOS 26 sets, which is known to pair.

### 3. A reconnect never puts the prompt up

When the TV is reset or a firmware update drops its pairings, the stored key is no longer known and the TV answers a reconnect with its prompt. Left alone, the retry loop would put that prompt on the screen every few seconds, for as long as the TV is on. So `handshake()` takes `allowPrompt`, and only a press of a key (or the panel's Pair button) sets it. A reconnect that meets a prompt fails with `KEY_REJECTED`, the connection is closed, the key is forgotten and the keys say **Pair TV**. The tests count the prompts.

### 4. Off is a state, not an error

The TV is off every night. "Cannot be reached" is something `tv` *is* (`link: "offline"`), and the connection is tried again after 1, 2, 3, 5, 8, 13, 20 and then every 30 seconds, or every second while the plugin is waking the TV. Only something the user did can flash a warning.

- **Readings go with the connection.** When it closes, power, volume and the app on screen are dropped, not kept as if still true. A key never shows a reading from a connection that is gone.
- **A TV can vanish without closing.** One that loses power or drops off Wi-Fi leaves the TCP connection open on our side. A ping goes out every 10 seconds; no pong by the next one and the connection is dropped.
- **A TV in standby answers nothing at all**, so connecting gives up after 3 seconds instead of waiting out the operating system's TCP timeout (about 21 seconds on Windows), which would stall the loop.
- **"On" is the TV's own rule set**, the same as Home Assistant's: *Active Standby* and *Suspend* are off; *Screen Off* is on (the sound still plays); and a shutdown is announced in `processing` ("Request Power Off") while the state still says *Active*, so that counts as off already. With Quick Start+ the TV stays connected in Active Standby, which is why "connected" and "on" are separate (`online` and `isOn`).

### 5. Wake-on-LAN is judged by the TV turning up

A magic packet gets no answer. So `wake()` sends it, keeps the connection loop on its fast pace, sends again every 5 seconds, and resolves when the TV is connected and on, or gives up after 40 seconds (**Offline**). Two concurrent wakes share one promise.

- **The MAC address comes from the TV**, from `connectionmanager/getinfo`, both the wired and the Wi-Fi one, the first time the plugin reaches it. Nobody has to find it in a menu.
- **The packet goes everywhere it might be needed.** Windows sends `255.255.255.255` out of one network adapter only, and on a PC with a VPN or Hyper-V that is not always the one the TV is on. So it also goes to the broadcast address of every local network and to the TV's last known address. Extra copies cost nothing.

### 6. Painting is a function of one snapshot

`faces.js` and `strip.js` take `tv.snapshot()` and what the key itself is doing and return what it shows. No I/O and no clock of their own, so `test/units.mjs` walks through every state of every key without a TV, and the e2e tests read the face back out of the image the plugin sent.

**The request is shown over the reading** (as in the Element IV plugin, decision 4 there). A press of an Input key lights it at once, before the TV confirms; it places a *claim* ("show HDMI 2 as on screen until …"), and painting looks at claims first and readings second. When the claim runs out, the TV's word shows again; if the switch failed, the key goes back by itself with nothing to undo.

### 7. The dial sends the latest level, not every tick

A fast spin produces more ticks than the TV answers requests. Queueing a request per tick would leave the TV catching up for seconds after the hand has stopped. Instead the ticks add up in the claim, one request is in flight at a time, and when it returns only the newest level goes out. The e2e test turns the dial 20 ticks and checks that fewer than 20 requests arrived.

Turning a muted dial unmutes first, as the remote does: a dial that moves while the sound stays off looks broken.

The dial only turns what the TV can turn. With the C6's sound on optical to an amplifier, volume and mute from the dial didn't take (found on the first run with the real TV, 0.1.1): the amplifier sets the level, and the TV has no say in it. webOS reports this per sound output: `volumeStatus.volumeSyncable` (webOS 22 and later; `supportvolume` on webOS 4) is false when the device on the output can't follow the TV's volume. Home Assistant reads the same flag to decide whether to offer setting a volume. Outputs that include the TV's own speaker can always be set. Where the TV says no, or turns a request down without saying so beforehand, the strip names the output and says *Set it on the amp*, and the dial sends nothing more for that output on that connection. That beats a number that jumps back and a warning on every turn.

### 8. The plugin owns the pairing record, and repairs it

The client key, the address it belongs to and the learned MAC addresses live in the Stream Deck app's global settings, not in a file in the plugin folder: an update replaces that folder, and the app's settings survive it. They are one object shared with the settings panels, and a panel writes back everything as it last saw it. A panel opened before pairing would put back a record without the key. The plugin is the only one that changes that record, so whenever it is handed a different one for the same address, it writes its own again: the owner repairs (Element IV plugin, decision 7). A new address is a new TV, and its pairing starts from nothing.

The key is a credential of sorts: whoever has it can control the TV from the local network without a prompt. It is never written to the log; the e2e test checks.

### 9. TLS without verification, knowingly

The TV's certificate is self-signed and differs from TV to TV, so there is nothing to verify it against, and the third-party clients skip the check. The connection is still encrypted, which keeps out somebody merely listening on the network. It does not keep out somebody on the same network who can impersonate the TV; that person could capture the client key. On a home network that is an accepted risk.

The next step would be to remember the TV's certificate fingerprint at pairing and refuse a different one later (trust on first use). It is not in v1 because a firmware update or a reset may give the TV a new certificate, and the plugin would then need a way to ask "trust this one?". That is UI, and it belongs with real-TV experience of how often it happens.

### 10. One drawing for every key, checked as a picture

Every key face is SVG from one function (`key-image.js`), so the live keys, the action-list icons, the keys' first look and `docs/keys.png` cannot drift apart; `test/looks.mjs` fails if a committed image no longer matches the code. It also renders each state with a real SVG renderer and looks at the pixels that carry the state: the light across a lit key and its rim, the black standby key, the red dot of a fault, the amber run round the key's edge and where it has gone. The SVG sticks to what any renderer draws the same way: paths, rects, circles, linear and radial gradients (no CSS, no filters, no dashes, no `pathLength`).

Since 1.2 the look is Draft 2's, evolved in 1.3 into Draft 3's (decision 16), and its words are drawn as the outlines of Geist's letters (`text.js`), not as SVG text. The Stream Deck app draws SVG text in a font the computer has, Geist is on none, and a fallback font would change every label's width; outlines look the same everywhere, measured as Draft 2 measures them ("Allow on TV" is 112.5 px at 20 px). The two weights ship in `fonts/` and opentype.js reads them, with kerning and, for the volume, tabular figures. A label too wide for the 120 px between the margins is cut at a word with an ellipsis, never set smaller or wrapped; a label in a script Geist lacks falls back to SVG text, so it still shows. Since the cut should be rare rather than clever, the key's settings show it while the label is typed (1.2.2): the panel (`ui/label.js`) sends its current choices, and the plugin answers with the label as `fitLabel()` would draw it, so the panel and the key cannot disagree. Names the plugin chooses itself are short where it can: an App key without a label takes the plugin's own name for the common apps before the TV's. The drawing is cached by text, so a repaint costs well under a millisecond a key.

### 11. Buttons go over the button channel, which opens on the first press

Navigation, Home, quick settings and playback are sent as remote-button presses, not as SSAP requests such as `media.controls/play`: a button reaches whatever is on screen, a TV app or an HDMI device (the TV passes it on as a CEC command), while an SSAP request only reaches TV apps. The PS5 is on an HDMI input.

The channel opens on the first press and is opened again when it has gone; aiowebostv opens it with the connection and drops the connection when the channel goes. Opened late, a TV that refuses the channel costs the button keys only, and power, inputs and volume work on. It is pinged like the main connection, because the TV acknowledges no press: a channel that died in silence would swallow presses in silence. A press that finds the channel just closed is sent once more on a new one.

A turn of a dial becomes one press per tick, 45 ms apart. At most ten wait behind the hand, so after a fast spin the TV stops moving within half a second of the dial; the e2e test spins 30 ticks and checks both the count and the stop. Held arrow keys repeat after 400 ms, every 110 ms, like the remote. Play or pause is two buttons; which one to send comes from the play state the app reports, and for an app that reports none, the opposite of the last one sent.

### 12. The remote page is a profile that comes with the plugin

A plugin can switch the deck only to a profile it brings along, and the remote page has to leave the user's own page 1 alone (the Element IV dial lives there). So page 2 is a profile, *LG C6 Remote*: the **Remote ›** key asks Stream Deck for it by the name in the manifest, and **‹ TV** asks for no name, which means the profile that was active before. `AutoInstall` is off: Stream Deck adds the profile on the first switch, so installing the plugin never changes the deck by itself.

The profile is written by `test/make-profile.mjs` from `bin/remote-page.js`, in the layout the Stream Deck app itself exports, byte for byte the same each time, and checked in CI. Elgato's documentation only says to export a profile from the app, so the layout is copied from real exports: seven, made by Stream Deck 7.2 to 7.6, two of them for Stream Deck +. A `.streamDeckProfile` is a zip with a `package.json` (app version, device model, the plugins it needs) and the profile inside `Profiles/`; folder names are ids in capitals, ids inside manifests in small letters (version 3.0).

Up to 1.2.2 the file left out the `package.json` and the `Profiles/` folder around the profile, from older notes on the format. The app installed it as a profile with nothing in it. 1.2.3 writes what the app writes, and gives the file a new path (`profiles/LG C6 Remote`, which is also its name for the plugin) and new ids: Stream Deck installs a bundled profile once and keeps it, so the corrected one has to arrive as a new profile, and the empty one is deleted in the app. The one thing here no test can check is the app importing it.

### 13. Sound switching is tested on the TV before anything is built on it

Input keys that also set the sound (speakers for the PC, optical for the PS5) only make sense if a key can switch the TV's sound, and before 1.1.1 nobody knew whether a C6 on webOS 26 would let an unsigned pairing do that. Clients have used four ways: the sound service (`apiadapter/audio/changeSoundOutput`, what Home Assistant's library sends), the settings service (`settings/setSystemSettings`, which needs WRITE_SETTINGS), and each of them run by the TV itself through an alert whose close action is the internal call (bscpylgtv's "luna request"). So 1.1.1 ships a test (`bin/sound.js`) before the feature: it tries the four in turn, counts one only once the TV's own reading of its output has moved (some requests are accepted and do nothing), stops at the first that works, puts the sound back the same way, and shows each answer in the panel. Its result decides how the Sound option is built, or whether it is. On a C6 with webOS 26 the first way, the sound service, worked, and 1.2 builds on it (decision 14).

### 14. An Input key is also a scene

Draft 2 had a separate Scene key that ran steps in order (wake, then HDMI 2, then optical out), marked with a bolt. Its steps are an Input key's plus one, so 1.2 makes them one action: an Input key may also put the sound on the TV speakers or optical. One action means one list of symbols, one settings panel and one way to be lit, and the tag can stay the port.

A key is lit only while both its input and its sound are where it puts them, so it tells the truth about the TV: *Game* (HDMI 2, speakers) goes dark when the sound is moved to optical with the remote. The sound comes from two readings, the volume subscription and the sound-output subscription, because not every firmware reports a change of output in the volume reading. A press shows the key lit at once (claims, as for inputs) and the TV's readings take over a few seconds later. The steps run in order and a failed one stops the rest: a refused input leaves the sound alone, and a refused sound leaves the input switched and the key dark, with the warning triangle and the TV's words in the log.

Keys use the sound service only, the way the test found to work. Of the other three, two put an alert on the screen, and the settings service was never needed on a C6; they stay in the test, so a TV that refuses the sound service can still be diagnosed from the panel. The Browse Inputs dial borrows a key's name and symbol but switches the input only (1.2.1; 1.2.0 applied the key's sound too): the sound stays the keys' business, so browsing never moves it.

### 15. Each strip slice is one image

The Stream Deck app draws a dial's strip from a layout of text, bar and image items, and those can't draw the keys' surface, Geist, the bar's thumb or tabular figures. So every dial's layout is one image item over the whole 200 × 100 slice (`layouts/strip.json`), and `strip-image.js` draws the slice the way `key-image.js` draws a key. The cost is an image of about 5 KB per change instead of a few fields; a turn of the volume sends one per level the strip shows, which the app takes in its stride. The tests read a slice back from a record written into the image, as they read keys.

### 16. Draft 3: a key that is on lights up as a whole

Draft 2 told a key that is on by a cyan symbol with a faint glow behind it, and the symbols of the other keys were nearly as light, so on and off differed mostly in hue. Draft 3 (1.3) keeps Draft 2's dark keys, colours, symbols and type, and takes its cue from the TV itself: a key that is on lights up the way the C6's panel does, light across the whole key, brightest behind the symbol, with a rim in the same light. The symbols of keys that are not lit are a shade quieter than their labels, so a lit key also stands apart by brightness, and standby is black. While something is under way, the amber ring round the symbol became a stretch of the key's own edge that goes round, so the symbol stays clear; it is a path worked out from the turn (`runPath`), not a dashed outline, so every renderer draws it the same. The symbols grew from 48 to 54 px (60 on keys without a label), the fault dot's radius from 5 to 6 px. On the strip, headers are in sentence case (*TV volume*) instead of spaced capitals, which leaves room beside the header for a longer note (*Headphones*), and the volume slice lights up while it is turned, as a key that is on does.

## How it is tested

There is no TV in a test run, so the tests build one. `test/rig/sim-tv.mjs` is a C6 as far as the plugin can tell: wss with a self-signed certificate, the handshake, the webOS 26 rule that refuses a signed manifest, prompts that are allowed, denied or ignored, readings pushed to subscribers, power states with and without Quick Start+, a TV that is off and resets connections, Wake-on-LAN on a UDP port that only its own MAC addresses wake. `test/rig/mock-streamdeck.mjs` plays the Stream Deck app, as in the Element IV plugin.

- **`e2e.mjs`** starts the **real plugin process** between the two and checks what the keys and the strip show, situation by situation: pairing from a key and from the panel, a refused pairing, inputs that follow the remote, the dial, power off and on, waking from an Input key, a TV that does not wake, a panel writing back an old record, a TV that forgot the pairing, a TV that goes away in the middle of a request; since 1.2, Input keys that set the sound: lit only while both are there, waking first, a refused sound, the dial switching the input only.
- **`ssap.mjs`** runs the protocol and the TV layer on their own against the simulated TV: the order of the handshake, answers out of order, timeouts, a TV that stops answering pings.
- **`units.mjs`** and **`looks.mjs`**: the pure parts, and the images.

Every push runs all of it on Windows and Linux. `PLUGIN=<folder> node test/e2e.mjs` runs the e2e checks against another copy of the plugin folder; against the installer's contents, which have the production libraries only, it catches a test-only library used at run time. v0.1.0's installer passed that way.

**What this cannot show** is where the simulation is wrong about the real TV. That is covered by hand: every feature has been tested on a real C6 with webOS 26 and a Stream Deck +.

## Questions worth having an answer to

**Why the network and not HDMI-CEC?** A PC's graphics card doesn't speak CEC, and the laptop is connected to the TV by HDMI only for some of the time. The network reaches the TV whatever is plugged in, and it can read the TV's state back, which CEC from a PC can't.

**Why not LG's cloud (ThinQ)?** Every press would go to a server and back, it would stop working when the internet does, and it needs an account. The TV is a few metres away.

**How does an Input key know its input is on screen?** webOS runs each input as an app (`com.webos.app.hdmi2`), and the plugin subscribes to the app in front. One subscription lights every Input key, and it follows the remote too.

**What if two keys are pressed at once?** Pairing and waking are each one promise shared by everyone who asks; a second press joins the first. The dial coalesces (decision 7). Switching inputs twice quickly sends both, and the TV's answer about what is on screen settles which key is lit.

**What happens when the computer sleeps?** The connection dies with it. When Stream Deck reports that the system woke up, the plugin tries again at once instead of waiting out the backoff.

**Why is Screen Off counted as on?** The TV is running and the sound plays; the Power key should turn it off, not on. (The Screen key in v1.1 is what turns the screen back on.)

**What would break first with two TVs?** There is one `Tv` and one address in the global settings. Every key would need a setting for which TV it means, and `tv.js` would become a map of them. Nothing below `tv.js` would change.

**Why plain JavaScript?** The Stream Deck app runs the plugin folder as it is, so there is no build step that could differ between a developer's machine and the installer, and the code is the same as the Element IV plugin's. The types live in the names and in the tests.
