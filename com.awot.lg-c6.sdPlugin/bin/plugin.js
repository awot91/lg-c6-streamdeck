// Stream Deck plugin for an LG C6 OLED (webOS 26).
//
// Actions (v1):
//   power   (key)   On ↔ off. On goes by Wake-on-LAN. Shows On, Standby, Waking…, Offline.
//   input   (key)   Switches to one HDMI input, waking the TV first if needed, and (1.2) can
//                   put the sound on the TV speakers or optical as well: what other remotes call a
//                   scene. Lit while that input is on screen and the sound is where it puts it.
//   volume  (dial)  Turn = TV volume, press or tap = mute. The strip shows the TV's own level.
//
// Actions (v1.1):
//   screen      (key)   Panel off ↔ on while the sound plays on. Lit while the panel is off.
//   app         (key)   Opens a TV app, waking the TV first if needed. Lit while it is in front.
//   page        (key)   To the remote page (the "LG C6 Remote" profile that comes with the
//                       plugin), or back to the profile you came from.
//   button      (key)   One remote button: arrows, OK, Back, Home, Settings, Play/Pause.
//                       Arrows repeat while held.
//   input-dial  (dial)  Turn = browse the HDMI inputs, press = switch, tap = stop browsing.
//   navigate    (dial)  Turn = left/right or up/down, press = OK, tap = Back.
//   playback    (dial)  Turn = rewind / fast-forward, press or tap = play or pause.
// Remote buttons, navigation and playback go over the TV's button channel (buttons.js), so
// they reach HDMI devices too, as the remote's do.
//
// How it fits together: tv.js knows the TV and is the only way to act on it (ssap.js speaks
// the protocol, wol.js wakes it). This file turns what happens on the deck into work for tv.js,
// and paints the keys and the strip from tv.js's readings. Painting never asks the TV
// anything, so it is instant; what a key shows is decided in faces.js and strip.js.

import streamDeck, { SingletonAction } from "@elgato/streamdeck";
import {
  COMMON_APPS,
  REMOTE_BUTTONS,
  REPEATING_BUTTONS,
  SOUND_CHOICES,
  TURN_MS,
  appFace,
  appSettings,
  buttonFace,
  buttonSettings,
  inputFace,
  inputSettings,
  inputTag,
  pageFace,
  pageSettings,
  powerFace,
  screenFace,
} from "./faces.js";
import { fitLabel, keyImage } from "./key-image.js";
import { REMOTE_PROFILE } from "./remote-page.js";
import { summarizeSoundTest } from "./sound.js";
import { inputDialFeedback, navigateFeedback, playbackFeedback, volumeFeedback } from "./strip.js";
import { Tv, inputAppId, normalizeAddress } from "./tv.js";
import { normalizeMac } from "./wol.js";

const PLUGIN_UUID = "com.awot.lg-c6";
const UUID = {
  power: `${PLUGIN_UUID}.power`,
  input: `${PLUGIN_UUID}.input`,
  volume: `${PLUGIN_UUID}.volume`,
  screen: `${PLUGIN_UUID}.screen`,
  app: `${PLUGIN_UUID}.app`,
  page: `${PLUGIN_UUID}.page`,
  button: `${PLUGIN_UUID}.button`,
  inputDial: `${PLUGIN_UUID}.input-dial`,
  navigate: `${PLUGIN_UUID}.navigate`,
  playback: `${PLUGIN_UUID}.playback`,
};

const SOUND_WAIT_MS = Number(process.env.LG_C6_SOUND_WAIT_MS) || 4000; // for the sound test to see the TV move (tests shorten it)
const BROWSE_MS = 8000; // the Browse Inputs dial stops browsing after this long without a turn
const PRESS_GAP_MS = 45; // between presses from one turn of a dial
const MAX_QUEUED_PRESSES = 10; // a fast spin sends at most this many presses behind the hand
const REPEAT_AFTER_MS = 400; // a held arrow key starts repeating after this…
const REPEAT_EVERY_MS = 110; // …at this pace

const log = streamDeck.logger;
log.setLevel("info");

// For the end-to-end tests only: where Wake-on-LAN goes (the simulated TV's UDP port instead of
// the broadcasts) and shorter waits. Unset in normal use.
const env = process.env;
const wakeTargetsFromEnv = String(env.LG_C6_WOL_TARGETS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => {
    const [address, port] = s.split(":");
    return { address, port: Number(port) || 9 };
  });

const tv = new Tv({
  log,
  wakeTargets: wakeTargetsFromEnv,
  wakeTimeoutMs: Number(env.LG_C6_WAKE_TIMEOUT_MS) || undefined,
  timeouts: env.LG_C6_PAIRING_TIMEOUT_MS ? { pairing: Number(env.LG_C6_PAIRING_TIMEOUT_MS) } : undefined,
});

/** Sends to the deck without waiting; a failure there is worth a line in the log, not more. */
const send = (promise) => void Promise.resolve(promise).catch((err) => log.warn(`Stream Deck: ${err?.message ?? err}`));

function alert(action, message) {
  log.warn(message);
  send(action.showAlert());
}

// ---- The TV's address and the pairing (global settings) ------------------------------
//
// { host, mac, tv: { address, clientKey, macs } }. `host` and `mac` are the user's, typed in a
// settings panel. `tv` is the plugin's own record of the pairing. A settings panel writes back
// all global settings as it last saw them, `tv` included, so a panel left open while pairing
// would put back a record without the key. The plugin is the only one that changes `tv`, so
// whenever it is handed one that differs from its own, it writes its own again: the owner
// repairs. The client key is a secret of sorts and never goes into the log.

let globals = {};
let record = null; // { address, clientKey, macs }

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sameRecord = (a, b) => isObject(a) && isObject(b) && a.address === b.address && (a.clientKey ?? null) === (b.clientKey ?? null) && [...(a.macs ?? [])].join() === [...(b.macs ?? [])].join();

function applyGlobals(settings) {
  globals = isObject(settings) ? settings : {};
  const address = normalizeAddress(globals.host);
  const incoming = isObject(globals.tv) ? globals.tv : null;
  if (!record && incoming) record = { address: incoming.address ?? null, clientKey: incoming.clientKey ?? null, macs: Array.isArray(incoming.macs) ? incoming.macs : [] };
  if (address && record?.address !== address) record = { address, clientKey: null, macs: [] }; // another TV: the pairing does not carry over
  const typedMacs = String(globals.mac ?? "")
    .split(/[\s,;]+/)
    .map(normalizeMac)
    .filter(Boolean);
  const paired = record && record.address === address ? record : null;
  tv.configure({ address, clientKey: paired?.clientKey ?? null, macs: [...(paired?.macs ?? []), ...typedMacs] });
  if (record && !sameRecord(record, incoming)) saveGlobals();
  repaintAll();
}

function saveGlobals() {
  globals = { ...globals, tv: { ...record } };
  send(streamDeck.settings.setGlobalSettings(globals));
}

tv.on("paired", (clientKey) => {
  record = { macs: [], ...record, address: tv.address, clientKey };
  saveGlobals();
});
tv.on("unpaired", () => {
  if (!record) return;
  record = { ...record, clientKey: null };
  saveGlobals();
});
tv.on("macs", (macs) => {
  record = { address: tv.address, clientKey: tv.clientKey, ...record, macs };
  saveGlobals();
});

// ---- What each key is doing ------------------------------------------------------------

const keyInfo = new Map(); // action id → { settings, flash }
let pairingOrigin = null; // the action that started the pairing under way, or "panel"
let wakingOrigin = null; // the action whose press is waking the TV
let inputClaim = null; // { input, until }: the input pressed last, shown as on screen until the TV says
let soundClaim = null; // { output, until }: where an Input key just put the sound, the same way
let volumeClaim = null; // { level?, muted?, until }: what was just turned or pressed on a dial
let screenClaim = null; // { off, until }: what the Screen key was just pressed to
let appClaim = null; // { id, until }: the app opened last, shown as in front until the TV says
const browsing = new Map(); // Browse Inputs dial id → { index, until }
const activity = new Map(); // Navigate / Playback dial id → until when it shows as just used
const held = new Set(); // Remote button keys held down
const repeats = new Map(); // Remote button key id → its repeat timer

const infoOf = (id) => {
  if (!keyInfo.has(id)) keyInfo.set(id, { settings: {}, flash: null });
  return keyInfo.get(id);
};

function remember(ev) {
  infoOf(ev.action.id).settings = ev.payload.settings ?? {};
}

function forget(action) {
  keyInfo.delete(action.id);
  painted.delete(action.id);
}

function flash(actionId, kind, ms) {
  infoOf(actionId).flash = { kind, until: Date.now() + ms };
  repaintAll();
  setTimeout(repaintAll, ms + 50);
}

function claimInput(input, ms) {
  inputClaim = { input, until: Date.now() + ms };
  setTimeout(repaintAll, ms + 50);
}

function claimSound(output, ms) {
  soundClaim = { output, until: Date.now() + ms };
  setTimeout(repaintAll, ms + 50);
}

function claimVolume(part, ms) {
  const live = volumeClaim && volumeClaim.until > Date.now() ? volumeClaim : {};
  volumeClaim = { ...live, ...part, until: Date.now() + ms };
  setTimeout(repaintAll, ms + 50);
}

function claimScreen(off, ms) {
  screenClaim = { off, until: Date.now() + ms };
  setTimeout(repaintAll, ms + 50);
}

function claimApp(id, ms) {
  appClaim = { id, until: Date.now() + ms };
  setTimeout(repaintAll, ms + 50);
}

/** A dial shows as just used (cyan) for a moment. */
function touch(actionId, ms = 400) {
  activity.set(actionId, Date.now() + ms);
  setTimeout(repaintAll, ms + 50);
  repaintAll();
}

/**
 * The inputs the Browse Inputs dial goes through: the TV's HDMI inputs (HDMI 1–4 until it has
 * said), named as an Input key on the deck names them, else as the TV does, with that key's
 * symbol. The dial switches inputs only: a key's Sound choice stays with the key.
 */
function inputChoices() {
  const listed = Array.isArray(tv.inputs) ? tv.inputs.filter((d) => /^HDMI_\d+$/i.test(d?.id ?? "")) : [];
  const ids = listed.length ? listed.map((d) => d.id) : ["HDMI_1", "HDMI_2", "HDMI_3", "HDMI_4"];
  const fromKeys = new Map();
  for (const action of inputKey.actions) {
    const settings = infoOf(action.id).settings;
    const mine = inputSettings(settings);
    const named = String(settings?.label ?? "").trim() !== "";
    if (!fromKeys.has(mine.input) || (named && !fromKeys.get(mine.input).named)) fromKeys.set(mine.input, { ...mine, named });
  }
  return ids.map((input) => {
    const tag = inputTag(input);
    const key = fromKeys.get(input);
    const tvName = String(listed.find((d) => d.id === input)?.label ?? "").trim();
    const fromTv = tvName && tvName.replace(/\s/g, "").toLowerCase() !== tag.replace(/\s/g, "").toLowerCase() ? tvName : "";
    const label = (key?.named && key.label) || fromTv || tag;
    return { input, tag, label, glyph: key?.glyph ?? "hdmi", appId: inputAppId(input, tv.inputs) };
  });
}

// ---- Remote-button presses -----------------------------------------------------------------

const queues = new Map(); // dial id → { names: [], running }

/**
 * Presses `name` `count` times, one after the other, for a dial turned by `count` ticks. Turning
 * faster than the presses go out keeps at most a few in hand, so the TV stops when the hand does.
 */
function queuePresses(action, name, count, what) {
  const q = queues.get(action.id) ?? { names: [], running: false };
  queues.set(action.id, q);
  for (let i = 0; i < count && q.names.length < MAX_QUEUED_PRESSES; i++) q.names.push(name);
  touch(action.id);
  if (q.running) return;
  q.running = true;
  void (async () => {
    try {
      while (q.names.length) {
        await tv.press(q.names.shift());
        if (q.names.length) await new Promise((r) => setTimeout(r, PRESS_GAP_MS));
      }
    } catch (err) {
      q.names.length = 0;
      alert(action, `${what}: ${err.message}`);
    } finally {
      q.running = false;
    }
  })();
}

/** One press from a key or dial, with the usual checks first. */
async function pressFrom(action, name, what) {
  if (!ready(action, what)) return;
  if (!tv.isOn) return alert(action, `${what}: the TV is off`);
  try {
    await tv.press(name);
  } catch (err) {
    alert(action, `${what}: ${err.message}`);
  }
}

async function playPauseFrom(action) {
  if (!ready(action, "Play/Pause")) return;
  if (!tv.isOn) return alert(action, "Play/Pause: the TV is off");
  try {
    await tv.playPause();
  } catch (err) {
    alert(action, `Play/Pause: ${err.message}`);
  }
}

function stopRepeat(actionId) {
  clearTimeout(repeats.get(actionId));
  clearInterval(repeats.get(actionId));
  repeats.delete(actionId);
}

/** A held arrow repeats, like the remote's, until the key comes up (or a press fails). */
function startRepeat(action, name) {
  stopRepeat(action.id);
  const first = setTimeout(() => {
    const every = setInterval(() => {
      if (!held.has(action.id)) return stopRepeat(action.id);
      tv.press(name).catch((err) => {
        stopRepeat(action.id);
        log.warn(`${name} (held): ${err.message}`);
      });
    }, REPEAT_EVERY_MS);
    repeats.set(action.id, every);
  }, REPEAT_AFTER_MS);
  repeats.set(action.id, first);
}

// ---- Painting ---------------------------------------------------------------------------

const painted = new Map(); // action id → what was sent last, to send only changes
let repaintQueued = false;

/** Repaints every action on the deck, once, after the code that asked has finished. */
function repaintAll() {
  if (repaintQueued) return;
  repaintQueued = true;
  setImmediate(() => {
    repaintQueued = false;
    paintNow();
  });
}

function paintNow() {
  const s = tv.snapshot();
  for (const action of powerKey.actions) {
    if (onDeck(action)) paintKey(action, powerFace(s, keyContext(action)));
  }
  for (const action of inputKey.actions) {
    if (onDeck(action)) paintKey(action, inputFace(s, infoOf(action.id).settings, keyContext(action)));
  }
  for (const action of screenKey.actions) {
    if (onDeck(action)) paintKey(action, screenFace(s, keyContext(action)));
  }
  for (const action of appKey.actions) {
    if (onDeck(action)) paintKey(action, appFace(s, infoOf(action.id).settings, keyContext(action)));
  }
  for (const action of pageKey.actions) {
    if (onDeck(action)) paintKey(action, pageFace(infoOf(action.id).settings));
  }
  for (const action of buttonKey.actions) {
    if (onDeck(action)) paintKey(action, buttonFace(s, infoOf(action.id).settings, keyContext(action)));
  }
  for (const action of volumeDial.actions) {
    if (action.isDial()) paintStrip(action, volumeFeedback(s, { claim: volumeClaim, pairingHere: pairingOrigin === action.id }));
  }
  const choices = inputChoices();
  for (const action of inputDial.actions) {
    if (action.isDial()) paintStrip(action, inputDialFeedback(s, { choices, browsing: browsing.get(action.id), claim: inputClaim, pairingHere: pairingOrigin === action.id }));
  }
  for (const action of navigateDial.actions) {
    if (action.isDial()) paintStrip(action, navigateFeedback(s, infoOf(action.id).settings, { activeUntil: activity.get(action.id) ?? 0, pairingHere: pairingOrigin === action.id }));
  }
  for (const action of playbackDial.actions) {
    if (action.isDial()) paintStrip(action, playbackFeedback(s, { activeUntil: activity.get(action.id) ?? 0, pairingHere: pairingOrigin === action.id }));
  }
  tick(s);
}

function paintStrip(action, feedback) {
  const key = JSON.stringify(feedback);
  if (painted.get(action.id) === key) return;
  painted.set(action.id, key);
  send(action.setFeedback(feedback));
}

/** Steps inside a Multi Action are left alone: they show the action's own image. */
const onDeck = (action) => action.isKey() && !action.isInMultiAction();

const keyContext = (action) => ({
  flash: infoOf(action.id).flash,
  pairingHere: pairingOrigin === action.id,
  wakingHere: wakingOrigin === action.id,
  claim: inputClaim,
  soundClaim,
  screenClaim,
  appClaim,
  held: held.has(action.id),
});

function paintKey(action, face) {
  const image = keyImage(face);
  if (painted.get(action.id) === image) return;
  painted.set(action.id, image);
  send(action.setImage(image));
}

// The ring of "Waking…" and "Allow on TV" turns: repaint while one is showing, eight steps a turn.
let ticker = null;
function tick(s) {
  const busy = Boolean(s.pairing || s.waking);
  if (busy && !ticker) ticker = setInterval(repaintAll, TURN_MS / 8);
  if (!busy && ticker) {
    clearInterval(ticker);
    ticker = null;
  }
}

// ---- Things that take a while, started from a key ---------------------------------------

/** Pairs, starting from a key or dial (`action`) or from a settings panel (null). */
async function pairFrom(action) {
  const origin = action?.id ?? "panel";
  pairingOrigin = origin;
  repaintAll();
  try {
    await tv.pair();
    if (action) flash(action.id, "paired", 2500);
  } catch (err) {
    log.warn(`Pairing: ${err.message}`);
    if (action) {
      flash(action.id, "pairFailed", 6000);
      send(action.showAlert());
    }
  } finally {
    if (pairingOrigin === origin) pairingOrigin = null;
    repaintAll();
    pushStatus();
  }
}

/**
 * What every TV key does first: says why it can't act yet, or starts what has to come first.
 * Returns true when the key may go on.
 */
function ready(action, what) {
  if (!tv.host) {
    alert(action, `${what}: enter the TV's IP address in the key's settings first`);
    return false;
  }
  if (!tv.clientKey) {
    void pairFrom(action);
    return false;
  }
  return !tv.pairing; // presses while the prompt is up are ignored
}

/**
 * What an Input key does, and the Browse Inputs dial when it switches: the TV on if it is off,
 * the input, then the sound output if there is one (`choice`: { input, sound, tag }; the dial
 * gives no sound). Each
 * is shown as done straight away and stays so until the TV's own readings take over; a step
 * that fails stops there, with a warning on the key.
 */
async function switchTo(action, { input, sound, tag }) {
  if (tv.isOn) claimInput(input, 3000);
  else wakingOrigin = action.id;
  if (sound && tv.isOn) claimSound(sound, 4000);
  repaintAll();
  try {
    await tv.switchInput(input); // wakes the TV first if needed
    claimInput(input, 1500); // the TV's own word on what is on screen follows shortly
  } catch (err) {
    inputClaim = null;
    soundClaim = null;
    return alert(action, `Switch to ${tag}: ${err.message}`);
  } finally {
    if (wakingOrigin === action.id) wakingOrigin = null;
    repaintAll();
  }
  if (!sound) return;
  if (tv.volume?.soundOutput === sound) return void (soundClaim = null);
  claimSound(sound, 4000);
  repaintAll();
  try {
    await tv.setSoundOutput(sound);
    claimSound(sound, 2500); // until the TV says where its sound is
  } catch (err) {
    soundClaim = null;
    alert(action, `Sound to ${SOUND_CHOICES[sound]}: ${err.message}`);
  } finally {
    repaintAll();
  }
}

// ---- Actions ----------------------------------------------------------------------------

class TvAction extends SingletonAction {
  onWillAppear(ev) {
    remember(ev);
    painted.delete(ev.action.id);
    repaintAll();
  }

  onDidReceiveSettings(ev) {
    remember(ev);
    repaintAll();
  }

  onWillDisappear(ev) {
    forget(ev.action);
  }
}

class PowerKey extends TvAction {
  manifestId = UUID.power;

  async onKeyDown(ev) {
    const action = ev.action;
    if (!ready(action, "Power")) return;
    if (tv.isOn) {
      try {
        await tv.powerOff();
      } catch (err) {
        alert(action, `Power off: ${err.message}`);
      }
      return;
    }
    wakingOrigin = action.id;
    repaintAll();
    try {
      await tv.wake();
    } catch (err) {
      alert(action, `Power on: ${err.message}`);
    } finally {
      if (wakingOrigin === action.id) wakingOrigin = null;
      repaintAll();
    }
  }
}

class InputKey extends TvAction {
  manifestId = UUID.input;

  async onKeyDown(ev) {
    const action = ev.action;
    const choice = inputSettings(ev.payload.settings);
    if (!ready(action, choice.tag)) return;
    await switchTo(action, choice);
  }
}

const STEPS = [1, 2, 5];

class VolumeDial extends TvAction {
  manifestId = UUID.volume;
  #sending = false;
  #again = false;

  onDialRotate(ev) {
    if (!tv.isOn || tv.volume?.level == null || tv.volume.adjustable === false) return; // nothing to turn; the strip says why
    const step = STEPS.includes(Number(ev.payload.settings?.step)) ? Number(ev.payload.settings.step) : 1;
    const live = volumeClaim && volumeClaim.until > Date.now() && volumeClaim.level !== undefined;
    const from = live ? volumeClaim.level : tv.volume.level;
    claimVolume({ level: Math.max(0, Math.min(100, from + ev.payload.ticks * step)), muted: false }, 1500);
    repaintAll();
    void this.#flush(ev.action);
  }

  /**
   * Sends the level the dial was turned to. Turning faster than the TV answers sends only the
   * latest level once the request in flight is done: ticks add up, requests don't queue up.
   */
  async #flush(action) {
    if (this.#sending) {
      this.#again = true;
      return;
    }
    this.#sending = true;
    try {
      do {
        this.#again = false;
        const target = volumeClaim?.level;
        if (target === undefined) break;
        if (tv.volume?.muted) await tv.setMute(false); // turning a muted dial unmutes, like the remote
        await tv.setVolume(target);
      } while (this.#again);
      if (volumeClaim) claimVolume({}, 1000); // until the TV's reading catches up
    } catch (err) {
      volumeClaim = null;
      // A TV that can't set the volume on this sound output: the strip now says so, no warning.
      if (tv.volume?.adjustable !== false) alert(action, `Volume: ${err.message}`);
    } finally {
      this.#sending = false;
      repaintAll();
    }
  }

  async onDialDown(ev) {
    await this.#toggleMute(ev.action);
  }

  async onTouchTap(ev) {
    await this.#toggleMute(ev.action);
  }

  async #toggleMute(action) {
    if (!ready(action, "Mute")) return;
    if (!tv.isOn) return alert(action, "Mute: the TV is off");
    if (tv.volume?.adjustable === false) return; // the strip says where the volume is set
    const live = volumeClaim && volumeClaim.until > Date.now() && volumeClaim.muted !== undefined;
    const muted = !(live ? volumeClaim.muted : tv.volume?.muted ?? false);
    claimVolume({ muted }, 1500);
    repaintAll();
    try {
      await tv.setMute(muted);
    } catch (err) {
      volumeClaim = null;
      if (tv.volume?.adjustable !== false) alert(action, `Mute: ${err.message}`);
      repaintAll();
    }
  }
}

// ---- v1.1 actions --------------------------------------------------------------------------

class ScreenKey extends TvAction {
  manifestId = UUID.screen;

  async onKeyDown(ev) {
    const action = ev.action;
    if (!ready(action, "Screen")) return;
    if (!tv.isOn) return alert(action, "Screen: the TV is off");
    const nowOff = screenClaim && screenClaim.until > Date.now() ? screenClaim.off : tv.screenOff;
    const off = !nowOff;
    claimScreen(off, 3000); // until the TV's power reading says "Screen Off", or not
    repaintAll();
    try {
      await tv.setScreen(!off);
    } catch (err) {
      screenClaim = null;
      alert(action, `Screen ${off ? "off" : "on"}: ${err.message}`);
    } finally {
      repaintAll();
    }
  }
}

class AppKey extends TvAction {
  manifestId = UUID.app;

  async onKeyDown(ev) {
    const action = ev.action;
    const { id, label } = appSettings(ev.payload.settings, tv.apps);
    if (!id) return alert(action, "App: pick an app in the key's settings first");
    if (!ready(action, label)) return;
    if (tv.isOn) claimApp(id, 4000);
    else wakingOrigin = action.id;
    repaintAll();
    try {
      await tv.launchApp(id);
      claimApp(id, 2000); // the TV's own word on what is in front follows shortly
    } catch (err) {
      appClaim = null;
      alert(action, `Open ${label}: ${err.message}`);
    } finally {
      if (wakingOrigin === action.id) wakingOrigin = null;
      repaintAll();
    }
  }
}

class PageKey extends TvAction {
  manifestId = UUID.page;

  onKeyDown(ev) {
    const device = ev.action.device.id;
    // Without a profile name Stream Deck goes back to the profile that was active before.
    if (pageSettings(ev.payload.settings).to === "tv") send(streamDeck.profiles.switchToProfile(device));
    else send(streamDeck.profiles.switchToProfile(device, REMOTE_PROFILE));
  }
}

/** What a warning calls the keys that show only a symbol. */
const SYMBOL_ONLY = Object.freeze({ UP: "Up", DOWN: "Down", LEFT: "Left", RIGHT: "Right", ENTER: "OK" });

class ButtonKey extends TvAction {
  manifestId = UUID.button;

  async onKeyDown(ev) {
    const action = ev.action;
    const { button } = buttonSettings(ev.payload.settings);
    const what = REMOTE_BUTTONS[button].label || SYMBOL_ONLY[button];
    if (!ready(action, what)) return;
    if (!tv.isOn) return alert(action, `${what}: the TV is off`);
    held.add(action.id);
    repaintAll();
    try {
      if (button === "PLAYPAUSE") await tv.playPause();
      else await tv.press(button);
    } catch (err) {
      held.delete(action.id);
      repaintAll();
      return alert(action, `${what}: ${err.message}`);
    }
    if (REPEATING_BUTTONS.includes(button) && held.has(action.id)) startRepeat(action, button);
  }

  onKeyUp(ev) {
    held.delete(ev.action.id);
    stopRepeat(ev.action.id);
    repaintAll();
  }

  onWillDisappear(ev) {
    held.delete(ev.action.id);
    stopRepeat(ev.action.id);
    super.onWillDisappear(ev);
  }
}

class InputDial extends TvAction {
  manifestId = UUID.inputDial;

  onDialRotate(ev) {
    if (!tv.host || !tv.clientKey) return; // the strip says what comes first
    const choices = inputChoices();
    const n = choices.length;
    const live = browsing.get(ev.action.id);
    const ticks = ev.payload.ticks;
    let from = live && live.until > Date.now() ? live.index : choices.findIndex((c) => c.appId === tv.appId);
    if (from < 0) from = ticks > 0 ? -1 : 0; // nothing of these on screen: start at an end
    browsing.set(ev.action.id, { index: (((from + ticks) % n) + n) % n, until: Date.now() + BROWSE_MS });
    setTimeout(repaintAll, BROWSE_MS + 50);
    repaintAll();
  }

  async onDialDown(ev) {
    const action = ev.action;
    const live = browsing.get(action.id);
    if (!tv.host || !tv.clientKey) return void ready(action, "Input");
    if (!live || live.until <= Date.now()) return; // a press only switches to what was browsed to
    const choice = inputChoices()[live.index];
    browsing.delete(action.id);
    if (!choice || !ready(action, choice.tag)) return repaintAll();
    await switchTo(action, { input: choice.input, tag: choice.tag }); // the input only, never the sound
  }

  onTouchTap(ev) {
    browsing.delete(ev.action.id);
    repaintAll();
  }

  onWillDisappear(ev) {
    browsing.delete(ev.action.id);
    super.onWillDisappear(ev);
  }
}

const AXES = Object.freeze({ horizontal: ["LEFT", "RIGHT"], vertical: ["UP", "DOWN"] });

class NavigateDial extends TvAction {
  manifestId = UUID.navigate;

  onDialRotate(ev) {
    if (!tv.isOn) return; // nothing to move; the strip says why
    const [back, forward] = AXES[ev.payload.settings?.axis === "vertical" ? "vertical" : "horizontal"];
    const ticks = ev.payload.ticks;
    queuePresses(ev.action, ticks > 0 ? forward : back, Math.abs(ticks), "Navigate");
  }

  async onDialDown(ev) {
    touch(ev.action.id);
    await pressFrom(ev.action, "ENTER", "OK");
  }

  async onTouchTap(ev) {
    touch(ev.action.id);
    await pressFrom(ev.action, "BACK", "Back");
  }

  onWillDisappear(ev) {
    activity.delete(ev.action.id);
    queues.delete(ev.action.id);
    super.onWillDisappear(ev);
  }
}

class PlaybackDial extends TvAction {
  manifestId = UUID.playback;

  onDialRotate(ev) {
    if (!tv.isOn) return;
    const ticks = ev.payload.ticks;
    // Each press seeks a step of the app's own size; three per turn event is plenty.
    queuePresses(ev.action, ticks > 0 ? "FASTFORWARD" : "REWIND", Math.min(Math.abs(ticks), 3), "Seek");
  }

  async onDialDown(ev) {
    touch(ev.action.id);
    await playPauseFrom(ev.action);
  }

  async onTouchTap(ev) {
    touch(ev.action.id);
    await playPauseFrom(ev.action);
  }

  onWillDisappear(ev) {
    activity.delete(ev.action.id);
    queues.delete(ev.action.id);
    super.onWillDisappear(ev);
  }
}

const powerKey = new PowerKey();
const inputKey = new InputKey();
const volumeDial = new VolumeDial();
const screenKey = new ScreenKey();
const appKey = new AppKey();
const pageKey = new PageKey();
const buttonKey = new ButtonKey();
const inputDial = new InputDial();
const navigateDial = new NavigateDial();
const playbackDial = new PlaybackDial();

// ---- Settings panels ---------------------------------------------------------------------

/** A line for the panel's status box. */
function statusOf(s = tv.snapshot()) {
  const last = s.problem ? ` Last problem: ${s.problem.message}.` : "";
  if (!s.configured) return { tone: "info", text: "Enter the TV's IP address. The TV shows it under Settings → Network, and so does your router's list of devices." };
  if (s.pairing) return { tone: "busy", text: s.pairing.prompted ? "Choose Allow on the TV." : "Connecting to the TV…" };
  if (!s.paired) return { tone: "info", text: `Not paired yet. Turn the TV on, press Pair, then choose Allow on the TV.${last}` };
  if (s.waking) return { tone: "busy", text: "Waking the TV…" };
  if (s.isOn) return { tone: "ok", text: `Connected to ${s.name ?? "the TV"}.` };
  if (s.online) return { tone: "ok", text: `Connected to ${s.name ?? "the TV"}, which is in standby.` };
  const mac = s.macsKnown ? "" : " Wake-on-LAN needs its MAC address, which the plugin learns the next time the TV is on.";
  return { tone: "info", text: `Paired. The TV is off or out of reach.${mac}${last}` };
}

let lastStatus = "";
function pushStatus(force = false) {
  if (!streamDeck.ui.action) return; // no panel open
  const status = statusOf();
  const key = JSON.stringify(status);
  if (!force && key === lastStatus) return;
  lastStatus = key;
  send(streamDeck.ui.sendToPropertyInspector({ event: "status", ...status }));
}

/** The HDMI inputs for the Input key's dropdown: the TV's own list (with its names) or HDMI 1–4. */
function inputItems() {
  const listed = Array.isArray(tv.inputs) ? tv.inputs.filter((d) => /^HDMI_\d+$/i.test(d?.id ?? "")) : [];
  if (listed.length === 0) return [1, 2, 3, 4].map((n) => ({ value: `HDMI_${n}`, label: `HDMI ${n}` }));
  return listed.map((d) => {
    const tag = inputTag(d.id);
    const name = String(d.label ?? "").trim();
    return { value: d.id, label: name && name.replace(/\s/g, "") !== tag.replace(/\s/g, "") ? `${tag} · ${name}` : tag };
  });
}

/**
 * The apps for the App key's dropdown: the TV's own list, asked for when the panel opens, or
 * common ones when the TV won't share it (the panel says how to add any other).
 */
async function appItems() {
  let apps = tv.apps;
  if (tv.online) {
    try {
      apps = await tv.loadApps();
    } catch (err) {
      log.info(`The TV's list of apps: ${err.message}`);
    }
  }
  return (apps?.length ? apps : COMMON_APPS).map((a) => ({ value: a.id, label: a.title }));
}

/**
 * How a key's label will show on the key, for its settings panel (ui/label.js), with the same
 * code that draws the key: the panel's current choices over the saved settings, so it follows
 * the Label field as it is typed. Input and App keys only; the others have no label to set.
 */
function previewLabel(action, fromPanel) {
  const kind = action?.manifestId;
  if (kind !== UUID.input && kind !== UUID.app) return;
  const typed = Object.fromEntries(["label", "input", "app", "customApp"].filter((k) => typeof fromPanel?.[k] === "string").map((k) => [k, fromPanel[k]]));
  const settings = { ...(keyInfo.get(action.id)?.settings ?? {}), ...typed };
  const label = kind === UUID.app ? appSettings(settings, tv.apps).label : inputSettings(settings).label;
  const shown = fitLabel(label);
  send(streamDeck.ui.sendToPropertyInspector({ event: "labelPreview", shown, cut: shown !== label }));
}

/**
 * The panel's "Test sound switching": tries every way of moving the TV's sound and puts it back,
 * answering the panel with "running", then the verdict and a line per way tried.
 */
async function runSoundTest() {
  const reply = (body) => send(streamDeck.ui.sendToPropertyInspector({ event: "soundTest", ...body }));
  if (!tv.host || !tv.clientKey) return reply({ state: "error", message: "Pair with the TV first." });
  if (!tv.isOn) return reply({ state: "error", message: "Turn the TV on first." });
  reply({ state: "running" });
  try {
    const summary = summarizeSoundTest(await tv.testSoundSwitching({ waitMs: SOUND_WAIT_MS }));
    log.info(`Sound test: ${summary.verdict}`);
    reply({ state: "done", ...summary });
  } catch (err) {
    log.warn(`Sound test: ${err.message}`);
    reply({ state: "error", message: err.message });
  }
}

streamDeck.ui.onSendToPlugin((ev) => {
  const event = ev.payload?.event;
  if (event === "soundTest") return void runSoundTest();
  if (event === "labelPreview") return previewLabel(ev.action, ev.payload.settings);
  if (event === "pair") return void pairFrom(null);
  if (event === "status") return pushStatus(true);
  if (event === "getInputs") return send(streamDeck.ui.sendToPropertyInspector({ event, items: inputItems() }));
  if (event === "getApps") return void appItems().then((items) => send(streamDeck.ui.sendToPropertyInspector({ event, items })));
});
streamDeck.ui.onDidAppear(() => pushStatus(true));

tv.on("change", () => {
  repaintAll();
  pushStatus();
});

// ---- Start ------------------------------------------------------------------------------

for (const action of [powerKey, inputKey, volumeDial, screenKey, appKey, pageKey, buttonKey, inputDial, navigateDial, playbackDial]) streamDeck.actions.registerAction(action);

process.on("unhandledRejection", (err) => log.error(`Unhandled: ${err?.stack ?? err}`));

await streamDeck.connect();
applyGlobals(await streamDeck.settings.getGlobalSettings());
streamDeck.settings.onDidReceiveGlobalSettings((ev) => applyGlobals(ev.settings));
streamDeck.system.onSystemDidWakeUp(() => tv.reconnectSoon()); // after the computer sleeps, don't wait out the backoff

export { tv };
