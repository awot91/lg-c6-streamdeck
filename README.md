# LG C6 for Stream Deck

Controls an LG C6 OLED (webOS 26) from an Elgato Stream Deck + over the TV's own network control service, SSAP: JSON messages over a WebSocket on the local network, the way LG's phone app talks to the TV. Nothing goes through a cloud service, and nothing needs a cable to the TV.

![Every key state and the dials' strips](docs/keys.png)

*The plugin's own images for each key state and each dial's strip (Draft 2 of the design). Cyan light behind the symbol is on, or on screen now; amber with a turning ring is in progress; red with a dot is a fault; a dimmer key is a TV in standby.*

What is new in each version is in [CHANGELOG.md](CHANGELOG.md); how the plugin works inside, and why, in [docs/design.md](docs/design.md).

> **On the real TV so far:** pairing, Power and the Input keys work on a C6 with webOS 26 (0.1.1), and so does switching its sound by the sound service (1.1.1's test). Everything else is tested against a simulated C6 that follows what is known about webOS 26 (see docs/design.md, *How it is tested*): the v1.1 keys and dials, and the remote page, whose profile now follows what the Stream Deck app itself exports (1.2.3; the earlier one came in empty). The log says what happened on a first run.

## Actions

| Action | Controller | What it does |
|---|---|---|
| **Power** | Key | Turns the TV off, or on with Wake-on-LAN. Shows **On**, **Standby**, **Waking…** (with an amber ring that turns while it waits) and **Offline** (it did not come on). On a new setup it shows **Set up** or **Pair TV**, and a press pairs. |
| **Input** | Key | Switches to one HDMI input, and (1.2) can put the sound on the TV speakers or optical too: what other remotes call a scene, as one key. You pick the input, a label, a symbol (HDMI plug, laptop, PC, game controller, arcade stick, streaming box) and the sound (leave it, TV speakers or optical). The key's tag is the port (*HDMI 2*). It is lit while its input is on screen and, if it sets the sound, while the sound is there too, also when you change them with the TV's remote. Pressed while the TV is off, it turns the TV on first. |
| **TV Volume** | Dial | Turn for the TV's volume (1, 2 or 5 steps per tick); press the dial or tap the strip to mute. Turning while muted unmutes. The strip shows the TV's own level, live, also when the remote changes it, and names the sound output beside its header when it isn't the TV's speakers (*Optical*, *HDMI ARC*…). When the sound goes to a device that sets its own level, such as an amplifier on optical, the TV can't change what you hear: the strip says *Set it on the amp* and the dial rests. |
| **Screen** (v1.1) | Key | Turns the panel off while the sound plays on, easier on the OLED when you are only listening, and back on. Lit (**Screen off**) while the panel is off. Any remote button but volume also brings the picture back. |
| **App** (v1.1) | Key | Opens a TV app, turning the TV on first if needed. Pick the app from the TV's own list, or type its id. Lit while the app is in front. Without a label of yours the key goes by the app's name: a short one for common apps (*Prime Video*, where the TV may say *Amazon Prime Video*), else the TV's. |
| **Remote Page** (v1.1) | Key | **Remote ›** goes to the remote page; **‹ TV** comes back to the profile you were on. See *The remote page* below. |
| **Remote Button** (v1.1) | Key | One button of the TV's remote: Up, Down, Left, Right, OK, Back, Home, Quick settings or Play/Pause. Arrows repeat while held. They go out like the remote's own presses, so they also reach an HDMI device that takes TV remote commands. |
| **Browse Inputs** (v1.1) | Dial | At rest the strip shows what is on screen (*Laptop · HDMI 1*). Turning browses the inputs (*‹ PS5 ›*, amber) without switching; a press switches to the one shown, a tap stops browsing. An input with an Input key takes that key's name and symbol; any other goes by the TV's name for it. A press switches the input only, never the sound. |
| **Navigate** (v1.1) | Dial | Turn to move around the TV's menus and apps (left and right, or up and down as set), press for OK, tap the strip for Back. |
| **Playback** (v1.1) | Dial | Turn to rewind or fast-forward, press or tap to play or pause, with the remote's own buttons. Play or pause follows what the app reports; for an app that reports nothing it takes turns. |

The keys react the moment they are pressed and are then corrected by what the TV reports. A press that fails puts the Stream Deck app's warning triangle on the key, and the reason is in the log.

## The remote page

Page 2 of the design, the remote, comes with the plugin as a Stream Deck profile called **LG C6 Remote**: ‹ TV, Up, OK and Home over Left, Down, Right and Back, with TV Volume, Navigate (left and right), Navigate (up and down) and Playback on the dials. A plugin can only switch the deck to a profile it brings along, so that is what the **Remote ›** key does; the first time, Stream Deck asks whether to add the profile. Its **‹ TV** key goes back to whichever profile you were on, so your own page 1 stays exactly as you set it up, Element IV dial included. The remote page is an ordinary profile: you can change it in the Stream Deck app.

## On the TV, once

1. **Its IP address**: *Settings → Network* on the TV, or your router's list of devices. Reserve it in the router (a DHCP reservation) so it does not change.
2. **Turn on via Wi-Fi**, for the Power key to turn the TV on: under *General*, in *Mobile TV On* or *TV On With Mobile* (the name varies by model). Without it the TV ignores Wake-on-LAN.
3. **LG Connect Apps**, if your TV's network settings have it.
4. The PC running Stream Deck and the TV have to be on **the same network**. Wake-on-LAN is a broadcast and does not cross from one router's network into another's.

## Install (Windows)

**With the installer:** download `com.awot.lg-c6.streamDeckPlugin` from the [Releases](../../releases) page, double-click it and confirm in the Stream Deck app.

**By hand:** quit the Stream Deck app (tray icon → Quit), copy the folder `com.awot.lg-c6.sdPlugin` to `%APPDATA%\Elgato\StreamDeck\Plugins\`, run `npm install --omit=dev` inside it (Node.js 24, once), and start the app again.

macOS works the same way; the plugin folder goes in `~/Library/Application Support/com.elgato.StreamDeck/Plugins/`.

## Setting it up

1. Find the **LG C6** group in the Stream Deck app's action list and drag **Power** onto a key. In its settings, type the TV's IP address. The key says **Pair TV**.
2. With the TV on, press the key (or **Pair with the TV** in the settings). The TV asks whether to allow the connection: choose **Allow**. The key says **Paired**, then **On**. This happens once; the pairing is kept in the Stream Deck app's settings and survives updates of the plugin.
3. Drag **Input** onto a key per input you use, or per setup: *Game* on HDMI 2 with the TV speakers and *PC* on HDMI 1 with optical can be two keys. Its settings list the TV's inputs with the names the TV has for them (*HDMI 2 · PlayStation 5*), the symbols, and where the sound goes. A label shows on the key in one size on one line; about 11 characters fit, and if yours won't, the settings say how it will show (*On the key: “PlayStatio…”*) while you type.
4. Drag **TV Volume** onto a dial.
5. For the rest of page 1 as designed: **Screen** next to Power, **Remote Button** set to *Home* and **Remote Page** on the bottom row, and **Browse Inputs** and **Navigate** on the two dials to the right of TV Volume. Then press **Remote ›** once to add the remote page.

The TV's MAC address, which Wake-on-LAN needs, is learned from the TV the first time the plugin reaches it. The settings panel says when it is still missing; you can also type it there.

## Testing sound switching

**Test sound switching**, in the TV section of any key's or dial's settings, finds out whether keys can move this TV's sound between its speakers and optical, which an Input key's Sound choice needs. Input keys use the sound service, the first of the ways it tries, which works on a C6 with webOS 26; if the test finds that your TV allows only another way, please open an issue with its result. It moves the sound to the other output for a few seconds and back, trying each of the four ways clients have used, and lists what the TV answered to each, under the button. Run it with the TV on and nothing playing; the TV may flash a message.

## Troubleshooting

Log file: `%APPDATA%\Elgato\StreamDeck\Plugins\com.awot.lg-c6.sdPlugin\logs\com.awot.lg-c6.0.log`. It says what the plugin did, what the TV answered, and why something failed. The pairing key is never written to it.

| Symptom | Cause / fix |
|---|---|
| Pressing **Pair TV** shows nothing on the TV | The TV has to be on. Check the IP address. Switch on *LG Connect Apps* if the TV has it. |
| **Pair failed** | Somebody chose *Deny*, or nobody answered within the two minutes the TV shows its prompt. The TV's own words are in the log. Press again. |
| The keys say **Pair TV** again after a TV update | Firmware updates and factory resets can make the TV forget its pairings. Press the key and choose *Allow*. The plugin never puts the prompt up by itself. |
| Power on: **Waking…**, then **Offline** | *Turn on via Wi-Fi* is off; the PC and the TV are on different networks; or the TV's MAC address is not known yet (the settings panel says so). Some energy-saving settings cut the TV's network in standby. |
| The strip says **Optical out** and **Set it on the amp** | The TV's sound goes to an amplifier over optical, which sets the level itself; the TV doesn't set volume or mute for it. Turn the volume on the amplifier. To use the dial, set the TV's *Sound Out* to its speakers. |
| An Input key never lights up | An app is in front (Netflix, the home screen): then no input is on screen. Otherwise pick the input again from the list in the key's settings. |
| Everything shows **Standby** although the TV is on | The address is wrong, or the TV is on another network. The status line in the settings panel says what the plugin sees. |
| Remote buttons, Navigate or Playback warn with *401 insufficient permissions* | The TV gives the button channel only to a pairing that asked for it. This plugin's pairing does; if the TV still refuses, pair again from a key's settings and choose *Allow*, and send the log. |
| **Remote ›** does nothing | Stream Deck has not added the remote page: check the log and the Stream Deck app's profile list for *LG C6 Remote*. A profile it already has is never replaced, so after a plugin update that changes the page, delete the old one there first. |
| The remote page is empty | That is the profile from 1.2.2 or before, which the Stream Deck app read as empty. With 1.2.3 or later installed, delete the empty *LG C6 Remote* in Stream Deck's settings (Profiles), then press **Remote ›** and let Stream Deck add the new one. |
| The App key's list has only a few common apps | The TV did not share its own list (reading it takes a permission it may not give this pairing). Pick from the list, or type the app's id under *Other app id*. |

## Requirements

- Stream Deck software **7.1 or newer** (SDK 3; the app brings its own Node.js 24), Windows 10 or macOS 13 and newer.
- An LG TV with webOS. Made for the C6 and webOS 26, whose pairing rules it follows (it sends the unsigned registration webOS 26 accepts). Other webOS TVs from the last years speak the same protocol on the same port and should work.

## Development

Everything is plain JavaScript (no build step), like the [Element IV plugin](https://github.com/awot91/element-iv-streamdeck). In `bin/`:

| File | What it is |
|---|---|
| `ssap.js` | The protocol: one WebSocket, the handshake, requests and subscriptions matched by id, errors by kind, the heartbeat. |
| `buttons.js` | The TV's button channel: remote-button presses on a second WebSocket. |
| `registration.js` | The registration message, unsigned for webOS 26, and why. |
| `tv.js` | What is known about the TV and the only way to act on it: the connection and its retries, pairing, waking, the readings the TV pushes, buttons, screen, apps. |
| `remote-page.js` | The remote page's layout and name, for the profile and the Remote key. |
| `wol.js` | Wake-on-LAN: the magic packet and where it goes. |
| `faces.js`, `strip.js` | What each key and each dial's strip show, decided from one snapshot of the TV. |
| `key-image.js`, `strip-image.js` | Draw every key face and every strip slice as SVG, in Draft 2's look. |
| `glyphs.js`, `text.js` | The symbols (Tabler Icons and a few drawn to match), and words drawn as the outlines of Geist's letters. |
| `sound.js` | The four ways to move the TV's sound, and the test that finds which one this TV allows. |
| `plugin.js` | The actions: deck events in, painted keys and strip out, the global settings. |

The settings panels are in `ui/`. Their component library is bundled, so they work without internet: `ui/sdpi-components.js` is [sdpi-components](https://sdpi-components.dev) 3.0.2, MIT licence, © Corsair Memory Inc. and contributors.

The keys are drawn with [Geist](https://vercel.com/font) (in `fonts/`, SIL Open Font License 1.1, © Vercel), read by [opentype.js](https://opentype.js.org) (MIT), and with symbols from [Tabler Icons](https://tabler.io/icons) (MIT, © Paweł Kuna). Their licences are in `licenses/`.

Tests, all against a simulated TV (run `npm install` inside the plugin folder first):

```
node test/units.mjs    registration, Wake-on-LAN, parsers, what every key shows in every state
node test/looks.mjs    key images, checked as pictures; the static images still match the code
node test/ssap.mjs     the protocol and the TV layer against the simulated TV
node test/e2e.mjs      the real plugin process between a mock Stream Deck app and the simulated TV
```

On GitHub, `.github/workflows/ci.yml` runs all of them for every push, on Windows and on Linux, and then builds the installer. For a tag such as `v1.1.0` it also attaches the installer to a release of that name; the tag has to be the version in `manifest.json`.

`node test/make-images.mjs` writes the static images (action list icons, the keys' first look, the plugin icon) from the same drawing code the plugin uses; `node test/keys-sheet.mjs` draws `docs/keys.png`; `node test/make-profile.mjs` writes the remote page's profile, `profiles/LG C6 Remote.streamDeckProfile`, from `bin/remote-page.js` (CI checks it is up to date). `npx @elgato/cli validate com.awot.lg-c6.sdPlugin` checks the manifest and the layouts.

To release: the version in `manifest.json` and `package.json`, a section in `CHANGELOG.md`, `node test/make-profile.mjs` (the profile names the plugin's version), then a tag `vX.Y.Z`.

## How it was built

I used an AI coding assistant to help build this project.

## Licence

MIT, see [LICENSE](LICENSE). The fonts, symbols and settings library named under Development keep their own licences, in `com.awot.lg-c6.sdPlugin/licenses/` and `com.awot.lg-c6.sdPlugin/ui/sdpi-components-LICENSE.md`.

This is an independent project, not affiliated with or endorsed by LG Electronics or Elgato.
