# Changelog

## 1.3.0

The Draft 3 look: the same keys, states and symbols, easier to read at a glance.

- **A key that is on lights up as a whole:** cyan light across the key, brightest behind the symbol, with a cyan rim. The symbols of keys that aren't lit are a shade dimmer, so on and off differ in brightness, not just in colour.
- **Standby is black**, like the TV when it is off.
- **Waking and pairing:** an amber line runs round the key's edge instead of a ring round the symbol, so the symbol stays clear.
- **Bigger symbols** (54 px, 60 on keys without a label) and a bigger red dot for faults.
- **Touch strips:** headers in sentence case (*TV volume*), a bigger volume figure, and the volume strip lights up while you turn it. Beside *TV volume* there is now room to name *Headphones* as the sound output.

## 1.2.3

- **The remote page has its keys and dials.** The profile that comes with the plugin is now laid out the way the Stream Deck app exports profiles: a `package.json`, and the profile inside a `Profiles/` folder. Without them the app added *LG C6 Remote* as an empty profile. The file moved to `profiles/LG C6 Remote` and has new ids, so Stream Deck adds it as a new profile.
- **Once, after installing:** delete the empty *LG C6 Remote* in Stream Deck's settings (Profiles), then press **Remote ›** and let Stream Deck add the new one.

## 1.2.2

- **The settings say when a label won't fit.** Under the Label field of Input and App keys, a line shows how a label too wide for the key will show on it (*On the key: “PlayStatio…”*), while you type. The plugin measures it with the same code that draws the key. Labels stay one size on one line, as in Draft 2.
- **Short names for common apps.** Without a label of yours, an App key for one of the common apps goes by the plugin's short name (*Prime Video*) rather than a long one from the TV (*Amazon Prime Video*, which would show as *Amazon…*). The settings list keeps the TV's names.

## 1.2.1

- **Browse Inputs switches the input only**, never the sound. It still shows an input's key's name and symbol; the Sound choice stays with the key (1.2.0 applied it from the dial too).

## 1.2.0

The Draft 2 look, and scenes folded into the Input key.

- **An Input key can set the sound too.** Each Input key has a **Sound** choice: leave it where it is, TV speakers, or optical. A press turns the TV on if needed, switches to the input, then moves the sound by the TV's sound service, the way 1.1.1's test found to work on a C6. The key is lit only while both its input and its sound are there, also when they are changed with the TV's remote. This is Draft 2's scene as one key, with no *SCENE* tag or bolt: the tag is the port.
- **One list of symbols for every Input key**: HDMI plug, laptop, PC, game controller, arcade stick, streaming box.
- **Browse Inputs** switches to an input that has a key as the key does, sound included, and shows the key's symbol.
- **The Draft 2 look** on every key: lit from above, cyan light behind an active symbol (no more cyan bar), an amber ring that turns while waking or pairing, a red dot on faults, a dimmer key in standby, Tabler symbols, and Geist type drawn as outlines, so the keys look the same on every computer.
- **Each dial's strip is one image** with the keys' surface and type, TV Volume included: the level in tabular figures over a bar, a thumb while turning, *Muted* in red, the sound output beside the header.
- The plugin brings Geist (SIL Open Font License) and opentype.js (MIT) and draws Tabler Icons (MIT); the licences are in `licenses/`.

## 1.1.1

- **Test sound switching**, in the TV section of every key's and dial's settings. It tries the four ways a client can move the TV's sound (the sound service, the settings service, and each of them through a TV alert), stops at the first that actually moves it, puts the sound back the same way, and lists what the TV answered to each. It decides whether input keys can get a Sound option (speakers or optical), which only works if the TV lets this pairing switch the sound.

## 1.1.0

The v1.1 keys and dials from the approved design.

- **Screen** turns the panel off while the sound plays on, and back on. Lit while the panel is off.
- **App** opens a TV app, turning the TV on first if needed, and is lit while the app is in front. The list is the TV's own, or common apps when the TV won't share it; any other app can be typed by its id.
- **Remote Button** sends one button of the TV's remote: arrows, OK, Back, Home, quick settings, play/pause. Arrows repeat while held.
- **The remote page**: the **Remote Page** key switches to *LG C6 Remote*, a profile that comes with the plugin (arrows, OK, Home, Back; TV Volume, two Navigate dials, Playback), and its **‹ TV** key goes back to the profile you came from. Stream Deck adds the profile on the first press.
- **Browse Inputs** (dial) shows what is on screen; turning browses the inputs without switching, a press switches, a tap stops.
- **Navigate** (dial): left and right, or up and down; press for OK, tap for Back.
- **Playback** (dial): turn to rewind or fast-forward, press or tap to play or pause.
- Remote buttons, navigation and playback go out on the TV's button channel, like the remote's own presses, so they also reach HDMI devices. The channel opens on the first press; a TV that refuses it leaves everything else working.
- Version numbers now follow the design's: v1 was 0.1.x, this is 1.1.0.

## 0.1.2

- **TV Volume with the sound on optical.** With its sound going to an amplifier over optical, the TV doesn't set the volume you hear. Volume and mute from the dial didn't take, and the level jumped back on every turn. Now the strip says *Optical out* and *Set it on the amp*, and the dial sends nothing. The plugin knows from the TV's own flag for that output (`volumeSyncable`, the one Home Assistant reads), or from the first volume request the TV turns down. On the TV's speakers the dial works as before.

## 0.1.1

- **Fixed: pairing stopped before the TV's prompt.** The TV answers the first message of every connection (hello) without the id it was sent, and 0.1.0 waited for an answer carrying that id. It gave up after 10 seconds, before the TV could show its prompt, so pairing and every connection failed. The plugin now takes that one answer by its type, and the simulated TV in the tests answers the way the real one does.

## 0.1.0

The first version: Power, Input and TV Volume, from the approved design.

- **Power** turns the TV off, and on with Wake-on-LAN. It shows On, Standby, Waking… (with a ring that fills while it waits) and Offline.
- **Input** switches to an HDMI input, turning the TV on first if needed, and is lit while its input is on screen, also when you switch with the remote. Label and symbol are yours to pick; the settings list the TV's inputs by the names the TV has for them.
- **TV Volume** on a dial: turn for the volume, press or tap to mute, and the strip follows the TV's own level live. It names the sound output when the sound isn't going to the TV's speakers.
- **Pairing that works with webOS 26.** Since its firmware of about August 2026 the TV refuses the signed registration that third-party apps have sent since 2014; the plugin sends the unsigned one webOS 26 accepts. Pairing happens once, on a press; a reconnect never puts the TV's prompt up by itself.
- **The TV's MAC address is learned** the first time the plugin reaches it, so Wake-on-LAN needs no typing. Packets go to every local network, which matters on a PC with a VPN or a second adapter.
- A TV that is off is a state, not an error: the plugin reconnects by itself when the TV comes on, and quickly after it has woken it.
- Tested against a simulated C6 and a mock Stream Deck app, on Windows and Linux.
