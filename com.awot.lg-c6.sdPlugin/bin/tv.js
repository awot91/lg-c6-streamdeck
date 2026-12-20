// What the plugin knows about the TV, and the only way it acts on it.
//
//   plugin.js ⇄ tv.js ⇄ ssap.js ⇄ WebSocket, wss port 3001 ⇄ LG C6
//                  ├── buttons.js ⇄ the TV's button channel ──┤
//                  └─── wol.js ⇄ UDP broadcast, port 9 ─────────┘
//
// tv.js keeps one connection open while it can, holds the readings the TV pushes (power,
// volume, mute, the app or input on screen, the play state) and offers the few operations the
// keys need. Remote buttons go over a second channel, opened on the first press.
// A TV that is off or out of reach is something the TV *is* ("offline"), not an error: the
// connection is tried again with a growing pause, and much faster while waking it.
//
// Readings are pushed by the TV (subscriptions), so they are never older than the connection
// itself. When the connection goes, they are dropped rather than kept as if still true.

import { EventEmitter } from "node:events";
import { ButtonChannel } from "./buttons.js";
import { SOUND_ROUTES, SOUND_URI, outputName, soundRequest, testTarget } from "./sound.js";
import { SSAP_PORT, SsapConnection, SsapError } from "./ssap.js";
import { normalizeMac, wake as sendWake, wakeTargets } from "./wol.js";

export const WAKE_TIMEOUT_MS = 40_000;
export const PAIR_PROMPT_MS = 120_000; // how long the TV keeps its Allow prompt up
const WAKE_RESEND_MS = 5_000; // a packet can be missed; keep sending while waiting
const FAST_RETRY_MS = 1_000; // while waking
const BACKOFF_MS = [1000, 2000, 3000, 5000, 8000, 13000, 20000, 30000];
const POWER_RECHECK_MS = 6_000; // after "turn off", ask again if the TV is still there

export const URI = Object.freeze({
  power: "com.webos.service.tvpower/power/getPowerState",
  volume: "audio/getVolume",
  audioStatus: "audio/getStatus",
  foregroundApp: "com.webos.applicationManager/getForegroundAppInfo",
  connectionInfo: "com.webos.service.connectionmanager/getinfo",
  inputs: "tv/getExternalInputList",
  turnOff: "system/turnOff",
  switchInput: "tv/switchInput",
  launch: "system.launcher/launch",
  setVolume: "audio/setVolume",
  setMute: "audio/setMute",
  screenOff: "com.webos.service.tvpower/power/turnOffScreen",
  screenOn: "com.webos.service.tvpower/power/turnOnScreen",
  screenOffLegacy: "com.webos.service.tv.power/turnOffScreen", // webOS before 5 has no tvpower screen service
  screenOnLegacy: "com.webos.service.tv.power/turnOnScreen",
  launchPoints: "com.webos.applicationManager/listLaunchPoints",
  media: "com.webos.media/getForegroundAppInfo",
});

/** The apps in a listLaunchPoints answer, { id, title }, by title. Inputs are left out: the Input keys have those. */
export function parseApps(payload) {
  const points = Array.isArray(payload?.launchPoints) ? payload.launchPoints : [];
  const seen = new Set();
  const apps = [];
  for (const p of points) {
    const id = typeof p?.id === "string" ? p.id.trim() : "";
    if (!id || seen.has(id) || /^com\.webos\.app\.(hdmi|externalinput)/i.test(id)) continue;
    seen.add(id);
    apps.push({ id, title: String(p.title ?? "").trim() || id });
  }
  return apps.sort((a, b) => a.title.localeCompare(b.title));
}

/** The play state of what is in front, from com.webos.media/getForegroundAppInfo: "playing", "paused"…, or null. */
export function parsePlayState(payload) {
  const info = Array.isArray(payload?.foregroundAppInfo) ? payload.foregroundAppInfo : [];
  const state = info.find((i) => typeof i?.playState === "string")?.playState;
  return state ? state.toLowerCase() : null;
}

/** The pause before connection attempt number `attempt` (0-based). */
export const backoffMs = (attempt) => BACKOFF_MS[Math.min(Math.max(0, attempt), BACKOFF_MS.length - 1)];

/** "192.168.1.50" or "192.168.1.50:3001" → { host, port }; host null when there is none. */
export function parseAddress(text) {
  const s = String(text ?? "").trim();
  if (!s) return { host: null, port: SSAP_PORT };
  const m = /^([^\s:/]+)(?::(\d{1,5}))?$/.exec(s);
  if (!m) return { host: null, port: SSAP_PORT };
  const port = m[2] ? Number(m[2]) : SSAP_PORT;
  return { host: m[1], port: port > 0 && port < 65536 ? port : SSAP_PORT };
}

/** The address the way the plugin stores it: "192.168.1.50", or with ":port" if not 3001. */
export function normalizeAddress(text) {
  const { host, port } = parseAddress(text);
  if (!host) return null;
  return port === SSAP_PORT ? host : `${host}:${port}`;
}

/**
 * Whether the TV is on, by webOS's power state. The same rules as Home Assistant's client:
 * "Active Standby" and "Suspend" are off; "Screen Off" is on (sound still plays); and webOS
 * announces a shutdown in `processing` ("Request Power Off", "Prepare Active Standby") while
 * the state still says "Active". A TV that reports no power state at all is on while an app
 * is in front.
 */
export function isOnByPower(power, appId) {
  if (!power) return Boolean(appId);
  if (!power.state || ["Power Off", "Suspend", "Active Standby"].includes(power.state)) return false;
  const processing = String(power.processing ?? "").toLowerCase();
  return !["power off", "active standby", "suspend"].some((phrase) => processing.includes(phrase));
}

/** The volume reading in an audio/getVolume answer. Newer webOS nests it under volumeStatus. */
export function parseVolume(payload) {
  const s = payload?.volumeStatus ?? payload ?? {};
  const out = {};
  const level = Number(s.volume);
  if (s.volume !== undefined && Number.isFinite(level)) out.level = Math.round(level);
  const muted = s.muteStatus ?? s.muted ?? s.mute;
  if (typeof muted === "boolean") out.muted = muted;
  if (typeof s.soundOutput === "string") out.soundOutput = s.soundOutput;
  const syncable = s.volumeSyncable ?? s.supportvolume; // webOS 22 and later; webOS 4
  if (typeof syncable === "boolean") out.syncable = syncable;
  return out;
}

/**
 * Whether the TV can set the volume you hear. Per sound output, webOS says whether the device
 * on it follows the TV's volume (`syncable`): an amplifier on optical doesn't, and volume and
 * mute requests then don't take (they didn't on a C6 with its sound on optical). Outputs that
 * include the TV's own speaker always can. `refused`: the outputs whose volume or mute the TV
 * turned down on this connection, for a firmware that doesn't say.
 */
export function canSetVolume(volume, refused = new Set()) {
  if (!volume) return false;
  const output = volume.soundOutput ?? "tv_speaker";
  if (output.startsWith("tv_")) return true;
  if (volume.syncable === false) return false;
  return !refused.has(output);
}

/** The app id webOS gives an input on screen: HDMI_2 → com.webos.app.hdmi2. */
export function inputAppId(inputId, inputs) {
  const listed = Array.isArray(inputs) ? inputs.find((d) => d?.id === inputId)?.appId : null;
  if (listed) return listed;
  return `com.webos.app.${String(inputId ?? "").toLowerCase().replace(/_/g, "")}`;
}

const problemOf = (err) => ({ code: err?.code ?? "ERROR", message: err?.message ?? String(err), at: Date.now() });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Tv extends EventEmitter {
  // Configuration
  host = null;
  port = SSAP_PORT;
  clientKey = null;
  macs = [];
  // Readings, all from the current connection
  link = "unconfigured"; // unconfigured | unpaired | connecting | online | offline
  power = null; // { state, processing } as the TV reports it
  volume = null; // { level, muted, soundOutput, syncable, adjustable }: see canSetVolume
  appId = null; // what is on screen: an app, or an input's app (com.webos.app.hdmi1)
  playState = null; // "playing", "paused"…: what the app in front reports, if it does
  apps = null; // [{ id, title }]: the TV's apps, for the App key's list; kept like `inputs`
  inputs = null; // the TV's list of HDMI inputs; kept after the connection goes, for the settings panel
  systemInfo = null; // model name and the like; kept as well
  // Activities that take a while, with their deadlines (meanwhile the keys show an amber run going round)
  pairing = null; // { startedAt, until, prompted } while pairing
  waking = null; // { startedAt, until } after Wake-on-LAN, until the TV is on
  problem = null; // { code, message, at }: the last failure worth showing; cleared on success

  #log;
  #timeouts;
  #wakeTimeoutMs;
  #fixedWakeTargets;
  #conn = null;
  #connecting = null;
  #generation = 0; // bumped whenever the target changes; older attempts discard their result
  #timer = null;
  #attempt = 0;
  #wakePromise = null;
  #pairPromise = null;
  #powerRecheck = null;
  #refused = new Set(); // sound outputs whose volume or mute the TV turned down on this connection
  #buttons = null; // the button channel, while open: { conn, channel }
  #buttonsOpening = null; // { conn, promise } while it is being opened
  #lastPlay = null; // the last of PLAY / PAUSE sent, for apps that report no play state
  #soundTesting = false;

  /**
   * `wakeTargets`: fixed [{ address, port }] for Wake-on-LAN instead of the broadcasts (tests).
   * `timeouts`: overrides for ssap.js's TIMEOUTS.
   */
  constructor({ log, wakeTimeoutMs, wakeTargets: fixedTargets, timeouts } = {}) {
    super();
    this.#log = log ?? console;
    this.#timeouts = timeouts ?? {};
    this.#wakeTimeoutMs = wakeTimeoutMs ?? WAKE_TIMEOUT_MS;
    this.#fixedWakeTargets = fixedTargets?.length ? fixedTargets : null;
  }

  get online() {
    return this.#conn !== null;
  }

  get isOn() {
    return this.#conn !== null && isOnByPower(this.power, this.appId);
  }

  /** The panel is off while the TV plays on: "Screen Off" in the power reading. */
  get screenOff() {
    return this.isOn && this.power?.state === "Screen Off";
  }

  get address() {
    return this.host ? normalizeAddress(`${this.host}:${this.port}`) : null;
  }

  get name() {
    const model = this.systemInfo?.modelName;
    return model ? `LG ${model}` : null;
  }

  /** Everything the keys are painted from, at one moment. */
  snapshot() {
    return {
      configured: this.host !== null,
      paired: this.clientKey !== null,
      link: this.link,
      online: this.online,
      isOn: this.isOn,
      screenOff: this.screenOff,
      playState: this.playState,
      power: this.power,
      volume: this.volume,
      appId: this.appId,
      inputs: this.inputs,
      apps: this.apps,
      pairing: this.pairing,
      waking: this.waking,
      problem: this.problem,
      macsKnown: this.macs.length > 0,
      name: this.name,
      now: Date.now(),
    };
  }

  /**
   * Which TV, with which key. Calling it again with the same values changes nothing, so it can
   * be called on every settings event.
   */
  configure({ address, clientKey = null, macs = [] } = {}) {
    const { host, port } = parseAddress(address);
    const learned = [...new Set(macs.map(normalizeMac).filter(Boolean))];
    if (learned.join() !== this.macs.join()) this.macs = learned;
    const sameTv = host === this.host && port === this.port;
    if (sameTv && (clientKey ?? null) === this.clientKey) return;
    if (this.pairing && sameTv) return; // the pairing decides the key
    this.host = host;
    this.port = port;
    this.clientKey = clientKey ?? null;
    if (!sameTv) {
      this.problem = null;
      this.systemInfo = null;
      this.inputs = null;
    }
    this.#drop();
    if (!host) this.#setLink("unconfigured");
    else if (!this.clientKey) this.#setLink("unpaired");
    else {
      this.#setLink("connecting");
      this.#scheduleConnect(0);
    }
  }

  /** Try again now, e.g. after the computer woke from sleep. */
  reconnectSoon() {
    this.#attempt = 0;
    if (!this.#conn) this.#scheduleConnect(0);
  }

  // ---- Operations ----------------------------------------------------------------

  /**
   * Pairs: connects without a key, so the TV shows its Allow prompt, and resolves with the new
   * key once somebody chooses Allow. The TV has to be on.
   */
  pair() {
    if (!this.host) return Promise.reject(new SsapError("NOT_CONFIGURED", "Enter the TV's IP address first"));
    if (this.#pairPromise) return this.#pairPromise;
    this.#pairPromise = this.#pair();
    return this.#pairPromise;
  }

  async #pair() {
    this.#drop(); // the backoff loop stays out of the way while the prompt is up
    const generation = this.#generation;
    const startedAt = Date.now();
    this.pairing = { startedAt, until: startedAt + PAIR_PROMPT_MS, prompted: false };
    this.problem = null;
    this.#changed("pairing");
    let conn = null;
    try {
      conn = await SsapConnection.open(this.host, { port: this.port, log: this.#log, timeouts: this.#timeouts });
      const { clientKey, systemInfo } = await conn.handshake({
        allowPrompt: true,
        onPrompt: () => {
          this.pairing = { ...this.pairing, prompted: true };
          this.#log.info("The TV is showing its Allow prompt");
          this.#changed("pairing");
        },
      });
      if (generation !== this.#generation) throw new SsapError("CANCELLED", "Pairing was cancelled: the TV's address changed");
      this.clientKey = clientKey;
      this.pairing = null;
      this.#log.info("Paired with the TV");
      this.emit("paired", clientKey);
      this.#attempt = 0;
      this.#adopt(conn, systemInfo);
      return clientKey;
    } catch (err) {
      conn?.close();
      this.problem = problemOf(err.code === "UNREACHABLE" ? new SsapError("UNREACHABLE", "The TV must be on to pair. Turn it on with its remote and try again.") : err);
      throw err;
    } finally {
      this.pairing = null;
      this.#pairPromise = null;
      if (generation === this.#generation && !this.#conn) {
        this.#setLink(this.clientKey ? "offline" : "unpaired");
        if (this.clientKey) this.#scheduleConnect(backoffMs(0));
      }
      this.#changed("pairing");
    }
  }

  /** On → off; anything else → on. */
  async togglePower() {
    if (this.isOn) return this.powerOff();
    return this.wake();
  }

  /** Turns the TV off. Does nothing when it is off already. */
  async powerOff() {
    const conn = this.#conn;
    if (!conn || !this.isOn) return false;
    // The TV may drop the connection before it answers, so nobody waits for the answer.
    conn.fire(URI.turnOff);
    this.power = { state: this.power?.state ?? "Active", processing: "Request Power Off" };
    this.#changed("power");
    // If it is still there in a few seconds, ask how it is instead of trusting the guess above.
    clearTimeout(this.#powerRecheck);
    this.#powerRecheck = setTimeout(() => {
      if (this.#conn !== conn) return;
      conn.request(URI.power).then(
        (p) => this.#setPower(p),
        () => {},
      );
    }, POWER_RECHECK_MS);
    this.#powerRecheck.unref?.();
    return true;
  }

  /**
   * Turns the TV on with Wake-on-LAN and resolves once it is connected and on. Packets go out
   * again every few seconds until then, because nothing confirms that one arrived.
   */
  wake() {
    if (this.isOn) return Promise.resolve();
    if (this.#wakePromise) return this.#wakePromise;
    if (!this.host || !this.clientKey) return Promise.reject(new SsapError("NOT_PAIRED", "Pair with the TV first"));
    if (this.macs.length === 0) {
      return Promise.reject(new SsapError("NO_MAC", "The TV's MAC address isn't known yet. Turn the TV on once with its remote so the plugin can learn it, or enter it in the settings."));
    }
    this.#wakePromise = this.#wake();
    return this.#wakePromise;
  }

  async #wake() {
    const generation = this.#generation;
    const startedAt = Date.now();
    this.waking = { startedAt, until: startedAt + this.#wakeTimeoutMs };
    this.problem = null;
    this.#changed("waking");
    this.#log.info(`Waking the TV (${this.macs.join(", ")})`);
    try {
      let lastSent = -Infinity;
      while (!this.isOn) {
        if (generation !== this.#generation) throw new SsapError("CANCELLED", "Waking was cancelled: the TV's address changed");
        const now = Date.now();
        if (now >= this.waking.until) throw new SsapError("WAKE_TIMEOUT", `The TV did not come on within ${Math.round(this.#wakeTimeoutMs / 1000)} s`);
        if (now - lastSent >= WAKE_RESEND_MS) {
          lastSent = now;
          await sendWake(this.macs, this.#fixedWakeTargets ?? wakeTargets(this.host));
          if (!this.#conn) this.#scheduleConnect(0);
        }
        await this.#nextChange(Math.min(FAST_RETRY_MS, Math.max(1, this.waking.until - Date.now())));
      }
      this.#log.info(`The TV is on after ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
    } catch (err) {
      this.problem = problemOf(err);
      this.#log.warn(`Waking the TV: ${err.message}`);
      throw err;
    } finally {
      this.waking = null;
      this.#wakePromise = null;
      this.#changed("waking");
    }
  }

  /** Switches to an HDMI input ("HDMI_2"), turning the TV on first if needed. */
  async switchInput(inputId) {
    if (!this.isOn) await this.wake();
    let lastError = null;
    // Just after waking the TV can refuse for a moment; then once more, and then the other way.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.#requireOn().request(URI.switchInput, { inputId });
        return;
      } catch (err) {
        if (["CLOSED", "OFFLINE", "OFF"].includes(err.code)) throw err;
        lastError = err;
        if (attempt === 0) await sleep(1000);
      }
    }
    this.#log.warn(`switchInput refused (${lastError?.message}); opening the input's app instead`);
    await this.#requireOn().request(URI.launch, { id: inputAppId(inputId, this.inputs) });
  }

  /** Opens a TV app, waking the TV first if needed. Retried once: just after waking it can refuse. */
  async launchApp(id) {
    if (!this.isOn) await this.wake();
    for (let attempt = 0; ; attempt++) {
      try {
        await this.#requireOn().request(URI.launch, { id });
        return;
      } catch (err) {
        if (attempt > 0 || ["CLOSED", "OFFLINE", "OFF", "NOT_FOUND"].includes(err.code)) throw err;
        await sleep(1000);
      }
    }
  }

  /**
   * The TV's apps for the App key's list, asked for when a panel wants them. Reading them takes
   * READ_INSTALLED_APPS, once a signed permission; whether webOS 26 grants it to an unsigned
   * pairing isn't known yet. If not, this rejects and `apps` stays null.
   */
  async loadApps() {
    const answer = await this.#requireOnline().request(URI.launchPoints);
    this.apps = parseApps(answer);
    this.#changed("apps");
    return this.apps;
  }

  /** The panel off or on, while the sound plays on. A no-op when it already is. */
  async setScreen(on) {
    const conn = this.#requireOn();
    if (this.screenOff === !on) return;
    try {
      await conn.request(on ? URI.screenOn : URI.screenOff);
    } catch (err) {
      if (err.code !== "NOT_FOUND") throw err;
      // webOS before 5. "active", not "passive": passive can leave the TV unable to light up again.
      await conn.request(on ? URI.screenOnLegacy : URI.screenOffLegacy, { standbyMode: "active" });
    }
  }

  /**
   * Moves the TV's sound to `output` (tv_speaker, external_optical…) by its sound service, the
   * way the sound test found to work on a C6 (sound.js has the others). Just after waking the TV
   * can refuse for a moment, so a refusal is tried once more. The TV's readings say when it is there.
   */
  async setSoundOutput(output) {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.#requireOn().request(SOUND_URI.change, { output });
        return;
      } catch (err) {
        if (attempt > 0 || ["CLOSED", "OFFLINE", "OFF"].includes(err.code)) throw err;
        await sleep(1000);
      }
    }
  }

  /** Where the sound goes now: the TV's sound service if it answers, else the volume reading. */
  async readSoundOutput() {
    const conn = this.#requireOnline();
    try {
      const answer = await conn.request(SOUND_URI.get);
      if (typeof answer?.soundOutput === "string" && answer.soundOutput) return answer.soundOutput;
    } catch (err) {
      this.#log.debug(`getSoundOutput: ${err.message}`);
    }
    return this.volume?.soundOutput ?? null;
  }

  /**
   * The sound test (sound.js): each route in turn until one moves the sound to the other output
   * (TV speakers ↔ optical), then that route puts it back. A route counts only once the TV's own
   * reading has moved. Returns { before, target, results: [{ route, ok, accepted, answer }],
   * working, restored }: `restored` is true once the sound is back, false if it moved and isn't
   * confirmed back, null if it never moved.
   */
  async testSoundSwitching({ waitMs = 4000 } = {}) {
    if (this.#soundTesting) throw new SsapError("BUSY", "A sound test is already running");
    const conn = this.#requireOn();
    this.#soundTesting = true;
    try {
      const before = await this.readSoundOutput();
      if (!before) throw new SsapError("FAILED", "The TV doesn't say where its sound goes");
      const target = testTarget(before);
      this.#log.info(`Sound test: from ${before} to ${target} and back`);
      const results = [];
      let working = null;
      for (const { id } of SOUND_ROUTES) {
        try {
          await this.#soundVia(conn, id, target);
        } catch (err) {
          if (this.#conn !== conn) throw new SsapError("CLOSED", "The connection to the TV went during the test");
          results.push({ route: id, ok: false, accepted: false, answer: err.message });
          this.#log.info(`Sound test, ${id}: refused (${err.message})`);
          continue;
        }
        const moved = await this.#waitForOutput(target, waitMs);
        results.push({ route: id, ok: moved, accepted: true, answer: moved ? `moved it to ${outputName(target)}` : "accepted, but the sound stayed" });
        this.#log.info(`Sound test, ${id}: ${moved ? "works" : "accepted, but nothing changed"}`);
        if (moved) {
          working = id;
          break;
        }
      }
      if (working) return { before, target, results, working, restored: await this.#putSoundBack(conn, working, before, waitMs) };
      // A way the TV accepted may still move the sound after its wait. If one does, putting the
      // sound back by each accepted way in turn finds the one that works, and undoes the move.
      const accepted = results.filter((r) => r.accepted);
      if (!accepted.length || !(await this.#waitForOutput(target, waitMs * 2))) return { before, target, results, working: null, restored: null };
      this.#log.info("Sound test: the sound moved late");
      for (const r of accepted) {
        if (await this.#putSoundBack(conn, r.route, before, waitMs * 2)) {
          Object.assign(r, { ok: true, answer: `moved it to ${outputName(target)}, slowly` });
          return { before, target, results, working: r.route, restored: true };
        }
      }
      return { before, target, results, working: null, restored: false };
    } finally {
      this.#soundTesting = false;
    }
  }

  /** Puts the sound back on `output` by `route`: whether the TV's reading got there in time. */
  async #putSoundBack(conn, route, output, waitMs) {
    try {
      await this.#soundVia(conn, route, output);
      return await this.#waitForOutput(output, waitMs);
    } catch (err) {
      this.#log.warn(`Sound test: putting the sound back by ${route}: ${err.message}`);
      return false;
    }
  }

  /** Asks for the sound on `output` by `route`; whether it moved is the caller's to check. */
  async #soundVia(conn, route, output) {
    const req = soundRequest(route, output);
    if (!req.alert) return void (await conn.request(req.uri, req.payload));
    const alert = await conn.request(SOUND_URI.createAlert, req.alert);
    if (!alert?.alertId) throw new SsapError("PROTOCOL", "The TV raised no alert");
    await conn.request(SOUND_URI.closeAlert, { alertId: alert.alertId }); // closing it runs the call
  }

  async #waitForOutput(output, ms) {
    const until = Date.now() + ms;
    for (;;) {
      if ((await this.readSoundOutput()) === output) return true;
      if (Date.now() >= until) return false;
      await sleep(400);
    }
  }

  /** Presses a remote button (buttons.js has the names). The channel opens on the first press. */
  async press(name) {
    const conn = this.#requireOn();
    try {
      (await this.#buttonChannel(conn)).press(name);
    } catch (err) {
      if (err.code !== "CLOSED" || this.#conn !== conn) throw err;
      (await this.#buttonChannel(conn)).press(name); // it had just gone: once more, on a new one
    }
  }

  /**
   * Play or pause with the remote's own buttons, so it reaches HDMI devices too. Which one: the
   * play state the app in front reports, or for one that reports none, the opposite of the last.
   */
  async playPause() {
    const state = this.playState;
    const name = state === "playing" ? "PAUSE" : state ? "PLAY" : this.#lastPlay === "PAUSE" ? "PLAY" : "PAUSE";
    await this.press(name);
    this.#lastPlay = name;
    return name;
  }

  async setVolume(level) {
    const volume = Math.max(0, Math.min(100, Math.round(level)));
    await this.#setAudio(URI.setVolume, { volume });
  }

  async setMute(muted) {
    await this.#setAudio(URI.setMute, { mute: Boolean(muted) });
  }

  /**
   * A volume or mute request. When the TV turns one down for a sound output that isn't its own
   * speaker, the volume there is set on the device at the other end: that is remembered, so
   * volume.adjustable says so and the dial stops asking.
   */
  async #setAudio(uri, payload) {
    const conn = this.#requireOn();
    try {
      await conn.request(uri, payload);
    } catch (err) {
      const output = this.volume?.soundOutput;
      if (output && !output.startsWith("tv_") && (err.code === "FAILED" || err.code === "NOT_FOUND")) {
        this.#log.info(`The TV can't set the volume with its sound on ${output}: ${err.message}`);
        this.#refused.add(output);
        this.#mergeVolume({ soundOutput: output });
      }
      throw err;
    }
  }

  // ---- Connection ---------------------------------------------------------------

  #requireOn() {
    if (!this.#conn) throw new SsapError("OFFLINE", "The TV is off or out of reach");
    if (!this.isOn) throw new SsapError("OFF", "The TV is in standby");
    return this.#conn;
  }

  /** Connected, on or in Active Standby: enough for questions, not for buttons. */
  #requireOnline() {
    if (!this.#conn) throw new SsapError("OFFLINE", "The TV is off or out of reach");
    return this.#conn;
  }

  /** The button channel for `conn`: the open one, the one being opened, or a new one. */
  #buttonChannel(conn) {
    if (this.#buttons?.conn === conn && !this.#buttons.channel.closed) return Promise.resolve(this.#buttons.channel);
    if (this.#buttonsOpening?.conn === conn) return this.#buttonsOpening.promise;
    const promise = ButtonChannel.open(conn, { log: this.#log, timeouts: this.#timeouts }).then(
      (channel) => {
        if (this.#buttonsOpening?.promise === promise) this.#buttonsOpening = null;
        if (this.#conn !== conn) {
          channel.close(); // the connection it was for has gone meanwhile
          throw new SsapError("CLOSED", "The connection to the TV changed");
        }
        this.#buttons = { conn, channel };
        channel.on("close", () => {
          if (this.#buttons?.channel === channel) this.#buttons = null;
        });
        this.#log.info("Button channel open");
        return channel;
      },
      (err) => {
        if (this.#buttonsOpening?.promise === promise) this.#buttonsOpening = null;
        throw err;
      },
    );
    this.#buttonsOpening = { conn, promise };
    return promise;
  }

  #scheduleConnect(ms) {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.host || !this.clientKey || this.#conn) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#connect();
    }, ms);
    this.#timer.unref?.();
  }

  #connect() {
    if (this.#conn || this.#connecting || this.pairing || !this.host || !this.clientKey) return this.#connecting;
    const generation = this.#generation;
    const attempt = (async () => {
      let conn = null;
      try {
        conn = await SsapConnection.open(this.host, { port: this.port, log: this.#log, timeouts: this.#timeouts });
        const { clientKey, systemInfo } = await conn.handshake({ clientKey: this.clientKey });
        if (generation !== this.#generation) return void conn.close();
        if (clientKey !== this.clientKey) {
          this.clientKey = clientKey; // the TV issued a new key; it is the one that counts now
          this.emit("paired", clientKey);
        }
        this.#attempt = 0;
        this.#adopt(conn, systemInfo);
      } catch (err) {
        conn?.close();
        if (generation !== this.#generation) return;
        if (err.code === "KEY_REJECTED") {
          this.#log.warn("The TV no longer accepts the saved pairing (reset or firmware update?). Press a key to pair again.");
          this.clientKey = null;
          this.problem = problemOf(err);
          this.#setLink("unpaired");
          this.emit("unpaired");
          return;
        }
        if (this.link !== "offline") this.#log.info(`TV not reachable: ${err.message}`);
        this.#setLink("offline");
        this.#scheduleConnect(this.waking ? FAST_RETRY_MS : backoffMs(this.#attempt++));
      } finally {
        if (this.#connecting === attempt) this.#connecting = null;
      }
    })();
    this.#connecting = attempt;
    return attempt;
  }

  /**
   * Takes over a connection that has passed its handshake: what happens when it goes, and the
   * readings, which arrive in the background. Nobody waits for them: one the TV never answers
   * would otherwise hold up "Paired" by a request timeout.
   */
  #adopt(conn, systemInfo) {
    this.#conn = conn;
    if (systemInfo) this.systemInfo = systemInfo;
    this.problem = null;
    conn.on("close", (err) => {
      if (this.#conn !== conn) return;
      this.#conn = null;
      this.#resetReadings();
      this.#log.info(`Disconnected from the TV: ${err?.message ?? "closed"}`);
      this.#setLink("offline");
      this.#scheduleConnect(this.waking ? FAST_RETRY_MS : backoffMs(0));
      this.#changed("link");
    });
    this.#setLink("online");
    this.#log.info(`Connected to ${this.name ?? "the TV"} at ${this.address}`);
    void this.#read(conn);
  }

  /**
   * What the TV pushes from now on. A reading it refuses (a firmware without it, a permission
   * it did not grant) is logged and done without.
   */
  async #read(conn) {
    const results = await Promise.allSettled([
      conn.subscribe(URI.power, {}, (p) => this.#setPower(p)),
      // each answer is the whole status: a flag it no longer carries is unknown, not still true
      conn.subscribe(URI.volume, {}, (p) => this.#mergeVolume({ syncable: undefined, ...parseVolume(p) })),
      conn.subscribe(URI.audioStatus, {}, (p) => typeof p.mute === "boolean" && this.#mergeVolume({ muted: p.mute })),
      // The volume reading has the sound output too, but not every firmware sends it when only the output changes.
      conn.subscribe(SOUND_URI.get, {}, (p) => typeof p.soundOutput === "string" && p.soundOutput && this.#mergeVolume({ soundOutput: p.soundOutput })),
      conn.subscribe(URI.foregroundApp, {}, (p) => {
        this.appId = p.appId || null;
        this.#changed("app");
      }),
      conn.subscribe(URI.media, {}, (p) => {
        this.playState = parsePlayState(p);
        this.#changed("media");
      }),
      conn.request(URI.connectionInfo).then((p) => this.#learnMacs(p)),
      conn.request(URI.inputs).then((p) => {
        this.inputs = Array.isArray(p.devices) ? p.devices : null;
        this.#changed("inputs");
      }),
    ]);
    for (const r of results) {
      if (r.status === "rejected" && r.reason?.code !== "CLOSED") this.#log.warn(`A reading from the TV is not available: ${r.reason?.message ?? r.reason}`);
    }
  }

  #setPower(p) {
    this.power = { state: p?.state ?? null, processing: p?.processing ?? null };
    this.#changed("power");
  }

  #mergeVolume(part) {
    if (Object.keys(part).length === 0) return;
    const volume = { level: null, muted: false, soundOutput: null, ...this.volume, ...part };
    this.volume = { ...volume, adjustable: canSetVolume(volume, this.#refused) };
    this.#changed("volume");
  }

  #learnMacs(info) {
    const found = ["wiredInfo", "wifiInfo"].map((k) => normalizeMac(info?.[k]?.macAddress)).filter(Boolean);
    const merged = [...new Set([...this.macs, ...found])];
    if (merged.length === this.macs.length) return;
    this.macs = merged;
    this.#log.info(`Learned the TV's MAC address${merged.length > 1 ? "es" : ""} for Wake-on-LAN: ${merged.join(", ")}`);
    this.emit("macs", merged);
    this.#changed("macs");
  }

  /** Closes the connection, stops the retry loop and forgets the readings. */
  #drop() {
    this.#generation++;
    clearTimeout(this.#timer);
    this.#timer = null;
    clearTimeout(this.#powerRecheck);
    this.#connecting = null;
    const conn = this.#conn;
    this.#conn = null;
    conn?.close();
    this.#resetReadings();
  }

  #resetReadings() {
    this.power = null;
    this.volume = null;
    this.appId = null;
    this.playState = null;
    this.#refused.clear();
    this.#buttons?.channel.close(); // it belongs to the connection that went
    this.#buttons = null;
    this.#buttonsOpening = null;
  }

  #setLink(link) {
    if (this.link === link) return;
    this.link = link;
    this.#changed("link");
  }

  #changed(what) {
    this.emit("change", what);
  }

  /** Resolves at the next change or after `ms`, whichever comes first. */
  #nextChange(ms) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.off("change", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.on("change", done);
    });
  }
}
