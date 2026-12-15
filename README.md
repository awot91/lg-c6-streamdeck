# LG C6 for Stream Deck

Controls an LG C6 OLED (webOS 26) from an Elgato Stream Deck + over the TV's own network control service, SSAP: JSON messages over a WebSocket on the local network, the way LG's phone app talks to the TV. Nothing goes through a cloud service, and nothing needs a cable to the TV.

![Every key state and the volume strip](docs/keys.png)

*The plugin's own images for each key state and the volume dial's strip. Cyan is on, or on screen now; amber is in progress; red is a fault.*

What is new in each version is in [CHANGELOG.md](CHANGELOG.md); how the plugin works inside, and why, in [docs/design.md](docs/design.md).

> **v0.1 has not yet worked with a real TV.** It is tested against a simulated C6 that follows what is known about webOS 26 (see docs/design.md, *How it is tested*). The first run on the real TV is the test that counts; the log says what happened.

## Actions

| Action | Controller | What it does |
|---|---|---|
| **Power** | Key | Turns the TV off, or on with Wake-on-LAN. Shows **On**, **Standby**, **Waking…** (with a ring that fills while it waits) and **Offline** (it did not come on). On a new setup it shows **Set up** or **Pair TV**, and a press pairs. |
| **Input** | Key | Switches to one HDMI input. You pick the input, a label and a symbol (HDMI plug, laptop, game controller, streaming box). The key is lit, with a cyan bar, while its input is on screen, also when you switch with the TV's remote. Pressed while the TV is off, it turns the TV on first and then switches. |
| **TV Volume** | Dial | Turn for the TV's volume (1, 2 or 5 steps per tick); press the dial or tap the strip to mute. Turning while muted unmutes. The strip shows the TV's own level, live, also when the remote changes it, and names the sound output when it isn't the TV's speakers (*Optical out*, *HDMI ARC*…). When the sound goes to a device that sets its own level, such as an amplifier on optical, the TV can't change what you hear: the strip says *Set it on the amp* and the dial rests. |

The keys react the moment they are pressed and are then corrected by what the TV reports. A press that fails puts the Stream Deck app's warning triangle on the key, and the reason is in the log.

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
3. Drag **Input** onto a key per input you use. Its settings list the TV's inputs with the names the TV has for them (*HDMI 2 · PlayStation 5*).
4. Drag **TV Volume** onto a dial.

The TV's MAC address, which Wake-on-LAN needs, is learned from the TV the first time the plugin reaches it. The settings panel says when it is still missing; you can also type it there.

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

## Requirements

- Stream Deck software **7.1 or newer** (SDK 3; the app brings its own Node.js 24), Windows 10 or macOS 13 and newer.
- An LG TV with webOS. Made for the C6 and webOS 26, whose pairing rules it follows (it sends the unsigned registration webOS 26 accepts). Other webOS TVs from the last years speak the same protocol on the same port and should work.

## Development

Everything is plain JavaScript (no build step), like the [Element IV plugin](https://github.com/awot91/element-iv-streamdeck). In `bin/`:

| File | What it is |
|---|---|
| `ssap.js` | The protocol: one WebSocket, the handshake, requests and subscriptions matched by id, errors by kind, the heartbeat. |
| `registration.js` | The registration message, unsigned for webOS 26, and why. |
| `tv.js` | What is known about the TV and the only way to act on it: the connection and its retries, pairing, waking, the readings the TV pushes. |
| `wol.js` | Wake-on-LAN: the magic packet and where it goes. |
| `faces.js`, `strip.js` | What each key and the dial's strip show, decided from one snapshot of the TV. |
| `key-image.js` | Draws every key face as SVG. |
| `plugin.js` | The actions: deck events in, painted keys and strip out, the global settings. |

The settings panels are in `ui/`. Their component library is bundled, so they work without internet: `ui/sdpi-components.js` is [sdpi-components](https://sdpi-components.dev) 3.0.2, MIT licence, © Corsair Memory Inc. and contributors.

Tests, all against a simulated TV (run `npm install` inside the plugin folder first):

```
node test/units.mjs    registration, Wake-on-LAN, parsers, what every key shows in every state
node test/looks.mjs    key images, checked as pictures; the static images still match the code
node test/ssap.mjs     the protocol and the TV layer against the simulated TV
node test/e2e.mjs      the real plugin process between a mock Stream Deck app and the simulated TV
```

On GitHub, `.github/workflows/ci.yml` runs all of them for every push, on Windows and on Linux, and then builds the installer. For a tag such as `v0.1.0` it also attaches the installer to a release of that name; the tag has to be the version in `manifest.json`.

`node test/make-images.mjs` writes the static images (action list icons, the keys' first look, the plugin icon) from the same drawing code the plugin uses; `node test/keys-sheet.mjs` draws `docs/keys.png`. `npx @elgato/cli validate com.awot.lg-c6.sdPlugin` checks the manifest and the layout.

To release: the version in `manifest.json` and `package.json`, a section in `CHANGELOG.md`, then a tag `vX.Y.Z`.
