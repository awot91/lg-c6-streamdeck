// Stream Deck plugin for an LG C6 OLED (webOS 26).
//
// Actions (v1):
//   power   (key)   On ↔ off. On goes by Wake-on-LAN. Shows On, Standby, Waking…, Offline.
//   input   (key)   Switches to one HDMI input, waking the TV first if needed. Lit (cyan bar)
//                   while that input is on screen.
//   volume  (dial)  Turn = TV volume, press or tap = mute. The strip shows the TV's own level.
//
// How it fits together: tv.js knows the TV and is the only way to act on it (ssap.js speaks
// the protocol, wol.js wakes it). This file turns what happens on the deck into work for tv.js,
// and paints the keys and the strip from tv.js's readings. Painting never asks the TV
// anything, so it is instant; what a key shows is decided in faces.js and strip.js.

import streamDeck, { SingletonAction } from "@elgato/streamdeck";
import { inputFace, inputSettings, inputTag, powerFace } from "./faces.js";
import { keyImage } from "./key-image.js";
import { volumeFeedback } from "./strip.js";
import { Tv, normalizeAddress } from "./tv.js";
import { normalizeMac } from "./wol.js";

const PLUGIN_UUID = "com.awot.lg-c6";
const UUID = {
  power: `${PLUGIN_UUID}.power`,
  input: `${PLUGIN_UUID}.input`,
  volume: `${PLUGIN_UUID}.volume`,
};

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
let volumeClaim = null; // { level?, muted?, until }: what was just turned or pressed on a dial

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

function claimVolume(part, ms) {
  const live = volumeClaim && volumeClaim.until > Date.now() ? volumeClaim : {};
  volumeClaim = { ...live, ...part, until: Date.now() + ms };
  setTimeout(repaintAll, ms + 50);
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
  for (const action of volumeDial.actions) {
    if (!action.isDial()) continue;
    const feedback = volumeFeedback(s, { claim: volumeClaim, pairingHere: pairingOrigin === action.id });
    const key = JSON.stringify(feedback);
    if (painted.get(action.id) === key) continue;
    painted.set(action.id, key);
    send(action.setFeedback(feedback));
  }
  tick(s);
}

/** Steps inside a Multi Action are left alone: they show the action's own image. */
const onDeck = (action) => action.isKey() && !action.isInMultiAction();

const keyContext = (action) => ({
  flash: infoOf(action.id).flash,
  pairingHere: pairingOrigin === action.id,
  wakingHere: wakingOrigin === action.id,
  claim: inputClaim,
});

function paintKey(action, face) {
  const image = keyImage(face);
  if (painted.get(action.id) === image) return;
  painted.set(action.id, image);
  send(action.setImage(image));
}

// The progress ring of "Waking…" and "Allow on TV" moves; repaint while one is showing.
let ticker = null;
function tick(s) {
  const busy = Boolean(s.pairing || s.waking);
  if (busy && !ticker) ticker = setInterval(repaintAll, 500);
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
    const { input } = inputSettings(ev.payload.settings);
    if (!ready(action, inputTag(input))) return;
    if (tv.isOn) claimInput(input, 3000);
    else wakingOrigin = action.id;
    repaintAll();
    try {
      await tv.switchInput(input);
      claimInput(input, 1500); // the TV's own word on what is on screen follows shortly
    } catch (err) {
      inputClaim = null;
      alert(action, `Switch to ${inputTag(input)}: ${err.message}`);
    } finally {
      if (wakingOrigin === action.id) wakingOrigin = null;
      repaintAll();
    }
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

const powerKey = new PowerKey();
const inputKey = new InputKey();
const volumeDial = new VolumeDial();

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

streamDeck.ui.onSendToPlugin((ev) => {
  const event = ev.payload?.event;
  if (event === "pair") return void pairFrom(null);
  if (event === "status") return pushStatus(true);
  if (event === "getInputs") return send(streamDeck.ui.sendToPropertyInspector({ event, items: inputItems() }));
});
streamDeck.ui.onDidAppear(() => pushStatus(true));

tv.on("change", () => {
  repaintAll();
  pushStatus();
});

// ---- Start ------------------------------------------------------------------------------

for (const action of [powerKey, inputKey, volumeDial]) streamDeck.actions.registerAction(action);

process.on("unhandledRejection", (err) => log.error(`Unhandled: ${err?.stack ?? err}`));

await streamDeck.connect();
applyGlobals(await streamDeck.settings.getGlobalSettings());
streamDeck.settings.onDidReceiveGlobalSettings((ev) => applyGlobals(ev.settings));
streamDeck.system.onSystemDidWakeUp(() => tv.reconnectSoon()); // after the computer sleeps, don't wait out the backoff

export { tv };
