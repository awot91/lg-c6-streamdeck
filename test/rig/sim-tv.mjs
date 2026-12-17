// A simulated LG C6 for the tests: the SSAP service over wss with a self-signed certificate
// (made when the tests start, like the TV's own one it is checked by nobody), webOS 26's
// pairing rules, pushed readings, and Wake-on-LAN on a UDP port.
//
// What it is strict about, because the real TV is:
//   - a signed registration manifest is refused with webOS 26's error, before any prompt
//   - nothing but system info is answered before the registration
//   - a key it doesn't know gets the Allow prompt, never a silent "registered"
//   - while it is off, connections are reset (unless Quick Start+ keeps it in Active Standby)
//   - only a magic packet with one of its own MAC addresses turns it on

import dgram from "node:dgram";
import { randomBytes } from "node:crypto";
import https from "node:https";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../com.awot.lg-c6.sdPlugin/package.json", import.meta.url));
const { WebSocketServer } = require("ws");
const selfsigned = require("selfsigned");

// One certificate per test run: making an RSA key takes a moment, and every SimTv can share it.
let credentials = null;
const tlsCredentials = () => (credentials ??= Promise.resolve(selfsigned.generate([{ name: "commonName", value: "lgwebostv" }], { days: 2, keySize: 2048 })).then((pem) => ({ cert: pem.cert, key: pem.private })));

export const MACS = Object.freeze({ wired: "a8:23:fe:c6:00:01", wifi: "a8:23:fe:c6:00:02" });
export const BLACKLISTED = "403 Pairing rejected: blacklisted certificate detected";
export const DENIED = "403 User denied access";
// The simulator's own words for a refused volume or mute request; the real TV's aren't known yet.
export const REFUSED_VOLUME = "(simulated) volume can't be set on this sound output";

const URIS = {
  sysInfo: "system/getSystemInfo",
  power: "com.webos.service.tvpower/power/getPowerState",
  volume: "audio/getVolume",
  audioStatus: "audio/getStatus",
  foregroundApp: "com.webos.applicationManager/getForegroundAppInfo",
  media: "com.webos.media/getForegroundAppInfo",
};

export const APPS = Object.freeze([
  { id: "youtube.leanback.v4", title: "YouTube" },
  { id: "netflix", title: "Netflix" },
  { id: "com.apple.appletv", title: "Apple TV" },
  { id: "com.webos.app.hdmi2", title: "HDMI 2" }, // inputs are launch points too; the App list leaves them out
]);
export const INSUFFICIENT = "401 insufficient permissions";
export const SOUND_OUTPUTS = Object.freeze(["tv_speaker", "external_optical", "external_arc", "external_speaker", "lineout", "headphone", "tv_external_speaker", "tv_speaker_headphone", "bt_soundbar"]);

export class SimTv {
  // How the TV is set up and what the person at it does.
  on = true;
  quickStart = false; // Quick Start+: "off" is Active Standby and connections stay up
  wakeOnLan = true; // "Turn on via Wi-Fi"
  bootMs = 150; // from the magic packet to accepting connections
  answer = "allow"; // what happens to the Allow prompt: allow | deny | ignore
  answerAfterMs = 80;
  refuseSigned = true; // webOS 26
  helloEchoesId = false; // a real webOS 26 TV answers hello without the id it was sent
  reportSyncable = true; // webOS 22+ says per sound output whether the device on it follows the volume
  silentPings = false; // a TV that vanished without closing the connection
  swallow = new Set(); // URIs never answered
  delays = {}; // URI → ms before it is answered (answers out of order)
  failSwitchInput = 0; // switchInput refused this many more times ("TV booting")
  refuseApps = false; // listLaunchPoints refused, as for a pairing without READ_INSTALLED_APPS
  reportsPlayState = true; // the app in front reports playing/paused (some never do)
  // Which way of switching the sound output works here (bin/sound.js): "direct", "settings",
  // "alert", "alert-settings" or "none". The others are refused, as for a pairing without the
  // permission, except those in soundIgnores: accepted, with nothing happening.
  soundSwitch = "direct";
  soundIgnores = new Set();
  soundDelayMs = 150; // how long the TV takes to switch
  // State
  standby = false;
  volume = 12;
  muted = false;
  soundOutput = "tv_speaker";
  apps = [...APPS]; // the TV's launch points
  volumeReportsOutput = true; // false: a firmware whose volume reading doesn't say where the sound goes
  appId = "com.webos.app.hdmi1";
  inputs = [
    { id: "HDMI_1", label: "PC", appId: "com.webos.app.hdmi1", connected: true },
    { id: "HDMI_2", label: "PlayStation 5", appId: "com.webos.app.hdmi2", connected: true },
    { id: "HDMI_3", label: "HDMI 3", appId: "com.webos.app.hdmi3", connected: false },
    { id: "HDMI_4", label: "HDMI 4", appId: "com.webos.app.hdmi4", connected: false },
  ];
  screenOff = false;
  playState = null;
  keys = new Set();
  grants = new Map(); // key → the permissions its pairing asked for
  // What happened
  buttons = []; // every press on a button channel: { t, name }
  buttonGarbage = []; // frames that were no button press
  buttonChannels = 0; // button channels opened
  soundRequests = []; // every sound-output request: { route, output, result }
  received = []; // every message: { t, type, uri, id, payload }
  registrations = []; // { withKey, signed, outcome }
  prompts = 0;
  magicPackets = 0;
  connections = 0;

  #clients = new Set();
  #buttonSockets = new Set();
  #buttonTokens = new Set();
  #alerts = new Map(); // alertId → the alert's onclose
  #server;
  #wss;
  #udp;

  async start() {
    this.#server = https.createServer(await tlsCredentials());
    this.#server.on("connection", (socket) => {
      if (!this.on && !this.standby) socket.destroy(); // off: nothing listens
    });
    this.#wss = new WebSocketServer({ server: this.#server, autoPong: false });
    this.#wss.on("connection", (ws, req) => this.#onClient(ws, req));
    await new Promise((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    this.#udp = dgram.createSocket("udp4");
    this.#udp.on("message", (packet) => this.#onPacket(packet));
    await new Promise((resolve) => this.#udp.bind(0, "127.0.0.1", resolve));
    return this;
  }

  get port() {
    return this.#server.address().port;
  }

  get address() {
    return `127.0.0.1:${this.port}`;
  }

  get wolTarget() {
    return `127.0.0.1:${this.#udp.address().port}`;
  }

  get powerState() {
    if (this.on) return this.screenOff ? "Screen Off" : "Active";
    return this.standby ? "Active Standby" : "Power Off";
  }

  get clientCount() {
    return this.#clients.size;
  }

  async stop() {
    for (const c of this.#clients) c.ws.terminate();
    for (const ws of this.#buttonSockets) ws.terminate();
    await new Promise((resolve) => this.#wss.close(resolve));
    await new Promise((resolve) => this.#server.close(resolve));
    this.#server.closeAllConnections?.();
    await new Promise((resolve) => this.#udp.close(resolve));
  }

  // ---- What happens at the TV itself -----------------------------------------------

  /** The TV is switched off (remote, or system/turnOff). */
  powerOff() {
    if (!this.on) return;
    this.on = false;
    this.screenOff = false;
    this.playState = null;
    for (const ws of this.#buttonSockets) ws.terminate();
    if (this.quickStart) {
      this.standby = true;
      this.#notify(URIS.power);
      return;
    }
    for (const c of this.#clients) c.ws.terminate();
  }

  /** The TV is switched on (remote, or a magic packet). */
  powerOn() {
    if (this.on) return;
    this.on = true;
    this.standby = false;
    this.#notify(URIS.power);
  }

  /**
   * Whether the device on the sound output follows the TV's volume: the TV's own speaker does,
   * an amplifier on optical doesn't. When it doesn't, this TV turns volume and mute requests
   * down. On a C6 with its sound on optical they didn't take; whether it refuses or ignores
   * them, and in which words, its log will tell.
   */
  get volumeSyncable() {
    return this.soundOutput.startsWith("tv_");
  }

  setVolume(level) {
    this.volume = Math.max(0, Math.min(100, Math.round(level)));
    this.#notify(URIS.volume);
    this.#notify(URIS.audioStatus);
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.#notify(URIS.volume);
    this.#notify(URIS.audioStatus);
  }

  setApp(appId) {
    this.appId = appId;
    this.#notify(URIS.foregroundApp);
  }

  /** A factory reset or a firmware update that drops every pairing. */
  forgetPairings() {
    this.keys.clear();
  }

  /** Drops every connection, as a TV does when it restarts. */
  dropConnections() {
    for (const c of this.#clients) c.ws.terminate();
  }

  // ---- The protocol --------------------------------------------------------------------

  #onClient(ws, req) {
    if (String(req?.url ?? "").startsWith("/resources/")) return this.#onButtonClient(ws, req.url);
    this.connections++;
    const client = { ws, registered: false, key: null, subs: new Map() };
    this.#clients.add(client);
    ws.on("ping", (data) => {
      if (!this.silentPings) ws.pong(data);
    });
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      this.#onMessage(client, msg);
    });
    ws.on("close", () => this.#clients.delete(client));
    ws.on("error", () => {});
  }

  #onMessage(client, msg) {
    const uri = String(msg.uri ?? "").replace(/^ssap:\/\//, "");
    this.received.push({ t: Date.now(), type: msg.type, uri, id: msg.id, payload: msg.payload });
    const send = (type, payload, extra) => {
      if (client.ws.readyState === 1) client.ws.send(JSON.stringify({ type, id: msg.id, payload, ...extra }));
    };
    const delay = this.delays[uri] ?? 0;
    const reply = (type, payload = {}, extra = {}) => (delay ? setTimeout(() => send(type, payload, extra), delay) : send(type, payload, extra));
    if (msg.type === "hello") {
      // As the TV does: {"type":"hello","payload":{…}}, no id (unless told to echo it).
      const hello = { type: "hello", payload: { protocolVersion: 1, deviceType: "tv", deviceOS: "webOS", deviceOSVersion: "4.1.0", deviceOSReleaseVersion: "11.2.0", pairingTypes: ["PIN", "PROMPT", "COMBINED"] } };
      if (this.helloEchoesId) hello.id = msg.id;
      const out = () => client.ws.readyState === 1 && client.ws.send(JSON.stringify(hello));
      return void (delay ? setTimeout(out, delay) : out());
    }
    if (msg.type === "register") return this.#register(client, msg, reply);
    if (msg.type === "unsubscribe") return void client.subs.delete(msg.id);
    if (msg.type !== "request" && msg.type !== "subscribe") return reply("error", {}, { error: "400 bad request" });
    if (this.swallow.has(uri)) return;
    if (!client.registered && uri !== URIS.sysInfo) return reply("error", {}, { error: "401 insufficient permissions" });
    const handler = this.#handlers[uri];
    if (!handler) return reply("error", {}, { error: "404 no such service or method" });
    let result;
    try {
      result = handler(msg.payload ?? {}, client);
    } catch (err) {
      return reply("error", {}, { error: err.message });
    }
    if (msg.type === "subscribe") client.subs.set(msg.id, uri);
    reply("response", { returnValue: true, ...(msg.type === "subscribe" ? { subscribed: true } : {}), ...result });
  }

  #register(client, msg, reply) {
    const p = msg.payload ?? {};
    const signed = Boolean(p.manifest?.signatures || p.manifest?.signed);
    const key = p["client-key"];
    const entry = { withKey: Boolean(key), signed, outcome: null };
    this.registrations.push(entry);
    if (signed && this.refuseSigned) {
      entry.outcome = "refused";
      return reply("error", {}, { error: BLACKLISTED });
    }
    if (key && this.keys.has(key)) {
      entry.outcome = "registered";
      client.registered = true;
      client.key = key;
      return reply("registered", { "client-key": key });
    }
    entry.outcome = "prompt";
    this.prompts++;
    reply("response", { pairingType: "PROMPT", returnValue: true });
    if (this.answer === "ignore") return;
    setTimeout(() => {
      if (client.ws.readyState !== 1) return;
      if (this.answer === "deny") return reply("error", {}, { error: DENIED });
      const newKey = randomBytes(16).toString("hex");
      this.keys.add(newKey);
      // What the pairing asked for is what it gets (a key added by a test has no record: everything).
      this.grants.set(newKey, new Set(Array.isArray(p.manifest?.permissions) ? p.manifest.permissions : []));
      client.registered = true;
      client.key = newKey;
      reply("registered", { "client-key": newKey });
    }, this.answerAfterMs);
  }

  // ---- The button channel ------------------------------------------------------------
  //
  // getPointerInputSocket hands out wss://…/resources/<token>/netinput.pointer.sock on the same
  // server. Frames are "type:button\nname:UP\n\n"; nothing is ever answered, as on the TV.

  #onButtonClient(ws, url) {
    if (!this.#buttonTokens.has(url.split("/")[2])) return void ws.close(1008, "unknown channel");
    this.buttonChannels++;
    this.#buttonSockets.add(ws);
    ws.on("ping", (data) => {
      if (!this.silentPings) ws.pong(data);
    });
    ws.on("message", (raw) => {
      const m = /^type:button\nname:([A-Z0-9_]+)\n\n$/.exec(raw.toString());
      if (!m) return void this.buttonGarbage.push(raw.toString());
      this.#onButton(m[1]);
    });
    ws.on("close", () => this.#buttonSockets.delete(ws));
    ws.on("error", () => {});
  }

  /** What a press does here: enough of what the real TV does for the keys to be checked against. */
  #onButton(name) {
    this.buttons.push({ t: Date.now(), name });
    if (!this.on) return;
    // Like the real TV: any button but volume brings a panel that was turned off back on.
    if (this.screenOff && !["VOLUMEUP", "VOLUMEDOWN", "MUTE"].includes(name)) this.setScreenOff(false);
    if (name === "HOME") this.setApp("com.webos.app.home");
    if (name === "PLAY" && this.reportsPlayState) this.setPlayState("playing");
    if (name === "PAUSE" && this.reportsPlayState) this.setPlayState("paused");
    if (name === "VOLUMEUP" && this.volumeSyncable) this.setVolume(this.volume + 1);
    if (name === "VOLUMEDOWN" && this.volumeSyncable) this.setVolume(this.volume - 1);
    if (name === "MUTE" && this.volumeSyncable) this.setMuted(!this.muted);
  }

  /** Drops the button channels only, as a TV can on its own. */
  dropButtonChannels() {
    for (const ws of this.#buttonSockets) ws.terminate();
  }

  setScreenOff(off) {
    this.screenOff = Boolean(off);
    this.#notify(URIS.power);
  }

  /** The sound output, as the remote or a key moves it. Volume readings follow. */
  setSoundOutput(output) {
    this.soundOutput = output;
    this.#notify(URIS.volume);
    this.#notify("com.webos.service.apiadapter/audio/getSoundOutput");
  }

  /** A sound-output request by `route`: done, refused, or accepted with nothing happening. */
  #soundBy(route, output) {
    const outcome = this.soundSwitch === route ? "works" : this.soundIgnores.has(route) ? "ignored" : "refused";
    this.soundRequests.push({ route, output, result: outcome });
    if (outcome === "refused") throw new Error(INSUFFICIENT);
    if (outcome === "works") {
      if (!SOUND_OUTPUTS.includes(output)) throw new Error(`(simulated) no such sound output: ${output}`);
      setTimeout(() => this.setSoundOutput(output), this.soundDelayMs); // the TV takes a moment
    }
    return {};
  }

  setPlayState(state) {
    this.playState = state;
    this.#notify(URIS.media);
  }

  #handlers = {
    [URIS.sysInfo]: () => ({ modelName: "OLED48C6PUA", features: { "3d": false, dvr: true } }),
    [URIS.power]: () => ({ state: this.powerState }),
    [URIS.volume]: () => ({ volumeStatus: { activeStatus: true, adjustVolume: true, maxVolume: 100, muteStatus: this.muted, volume: this.volume, mode: "normal", ...(this.volumeReportsOutput ? { soundOutput: this.soundOutput } : {}), ...(this.reportSyncable ? { volumeSyncable: this.volumeSyncable } : {}) } }),
    [URIS.audioStatus]: () => ({ mute: this.muted, volume: this.volume, scenario: `mastervolume_${this.soundOutput}` }),
    [URIS.foregroundApp]: () => ({ appId: this.appId, windowId: "", processId: "" }),
    "com.webos.service.connectionmanager/getinfo": () => ({ wiredInfo: { macAddress: MACS.wired }, wifiInfo: { macAddress: MACS.wifi } }),
    "tv/getExternalInputList": () => ({ devices: this.inputs }),
    "system/turnOff": () => {
      setTimeout(() => this.powerOff(), 20);
      return {};
    },
    "tv/switchInput": ({ inputId }) => {
      if (this.failSwitchInput > 0) {
        this.failSwitchInput--;
        throw new Error("500 Application error");
      }
      const input = this.inputs.find((d) => d.id === inputId);
      if (!input) throw new Error(`400 no such input: ${inputId}`);
      this.setApp(input.appId);
      return {};
    },
    "system.launcher/launch": ({ id }) => {
      this.setApp(id);
      return { id };
    },
    "com.webos.service.networkinput/getPointerInputSocket": (_payload, client) => {
      // webOS 26: only for a pairing that asked for both (lgtv2 2.0.2 had to add them).
      const granted = this.grants.get(client.key);
      if (granted && !(granted.has("CONTROL_MOUSE_AND_KEYBOARD") && granted.has("CONTROL_INPUT_TEXT"))) throw new Error(INSUFFICIENT);
      const token = randomBytes(8).toString("hex");
      this.#buttonTokens.add(token);
      return { socketPath: `wss://127.0.0.1:${this.port}/resources/${token}/netinput.pointer.sock` };
    },
    "com.webos.service.apiadapter/audio/getSoundOutput": () => ({ soundOutput: this.soundOutput }),
    "com.webos.service.apiadapter/audio/changeSoundOutput": ({ output }) => this.#soundBy("direct", output),
    "settings/setSystemSettings": ({ category, settings }) => {
      if (category !== "sound" || !settings?.soundOutput) throw new Error(INSUFFICIENT);
      return this.#soundBy("settings", settings.soundOutput);
    },
    "system.notifications/createAlert": (payload) => {
      // Raising an alert takes its own permission: refused unless an alert route works or is ignored.
      const alerts = ["alert", "alert-settings"];
      if (!alerts.includes(this.soundSwitch) && !alerts.some((r) => this.soundIgnores.has(r))) throw new Error(INSUFFICIENT);
      const alertId = `sim-alert-${this.#alerts.size + 1}`;
      this.#alerts.set(alertId, payload?.onclose);
      return { alertId };
    },
    "system.notifications/closeAlert": ({ alertId }) => {
      const onclose = this.#alerts.get(alertId);
      if (!this.#alerts.delete(alertId)) throw new Error("(simulated) no such alert");
      // Closing it runs its onclose, a call into the TV's internal services.
      if (onclose?.uri === "luna://com.webos.service.apiadapter/audio/changeSoundOutput") return this.#soundBy("alert", onclose.params?.output);
      if (onclose?.uri === "luna://com.webos.settingsservice/setSystemSettings") return this.#soundBy("alert-settings", onclose.params?.settings?.soundOutput);
      return {};
    },
    "com.webos.service.tvpower/power/turnOffScreen": () => {
      if (this.screenOff) return { returnValue: false, errorText: "(simulated) the screen is already off" };
      this.setScreenOff(true);
      return {};
    },
    "com.webos.service.tvpower/power/turnOnScreen": () => {
      if (!this.screenOff) return { returnValue: false, errorText: "(simulated) the screen is already on" };
      this.setScreenOff(false);
      return {};
    },
    "com.webos.applicationManager/listLaunchPoints": () => {
      if (this.refuseApps) throw new Error(INSUFFICIENT);
      return { launchPoints: this.apps.map((a) => ({ ...a, icon: "" })) };
    },
    [URIS.media]: () => ({ foregroundAppInfo: this.playState ? [{ appId: this.appId, playState: this.playState, windowId: "_Window_Id_1" }] : [] }),
    "audio/setVolume": ({ volume }) => {
      if (!this.volumeSyncable) throw new Error(REFUSED_VOLUME);
      this.setVolume(volume);
      return {};
    },
    "audio/setMute": ({ mute }) => {
      if (!this.volumeSyncable) throw new Error(REFUSED_VOLUME);
      this.setMuted(mute);
      return {};
    },
  };

  #notify(uri) {
    const handler = this.#handlers[uri];
    for (const c of this.#clients) {
      for (const [id, subUri] of c.subs) {
        if (subUri === uri && c.ws.readyState === 1) c.ws.send(JSON.stringify({ type: "response", id, payload: { returnValue: true, ...handler({}) } }));
      }
    }
  }

  #onPacket(packet) {
    if (packet.length !== 102 || !packet.subarray(0, 6).equals(Buffer.alloc(6, 0xff))) return;
    const mac = packet.subarray(6, 12).toString("hex").match(/../g).join(":");
    for (let i = 1; i < 16; i++) if (!packet.subarray(6 + i * 6, 12 + i * 6).equals(packet.subarray(6, 12))) return;
    if (!Object.values(MACS).includes(mac)) return;
    this.magicPackets++;
    if (!this.on && this.wakeOnLan) setTimeout(() => this.powerOn(), this.bootMs);
  }
}
