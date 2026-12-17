// End-to-end checks: the real plugin process, started the way the Stream Deck app starts it,
// between a mock app (rig/mock-streamdeck.mjs) and a simulated LG C6 (rig/sim-tv.mjs).
//
//   node test/e2e.mjs              all of them, a few at a time
//   node test/e2e.mjs input        only those with "input" in the name
//   PLUGIN=path node test/e2e.mjs  another build of the plugin folder

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MockStreamDeck, sleep } from "./rig/mock-streamdeck.mjs";
import { DENIED, MACS, SimTv } from "./rig/sim-tv.mjs";

const PLUGIN = path.resolve(process.env.PLUGIN ?? fileURLToPath(new URL("../com.awot.lg-c6.sdPlugin", import.meta.url)));
const KEY = "paired-before";

const checks = [];
/** check(name, [{ paired: false, wakeTimeoutMs }], run) */
const check = (name, ...rest) => checks.push({ name, run: rest.pop(), options: rest[0] ?? {} });

const label = (deck, key) => deck.face(key)?.label;
const mode = (deck, key) => deck.face(key)?.mode;
const shows = (deck, key, text, ms = 4000) => deck.until(() => label(deck, key) === text, ms, `"${text}" on ${key.context} (it shows "${label(deck, key)}")`);
const strip = (deck, dial, text, ms = 4000) => deck.until(() => deck.strip(dial).value === text, ms, `"${text}" on the strip (it shows "${deck.strip(dial).value}")`);

const laptop = { input: "HDMI_1", label: "Laptop", glyph: "laptop" };
const ps5 = { input: "HDMI_2", label: "PS5", glyph: "gamepad" };

// ---- Setting up and pairing ----------------------------------------------------------------

check("a fresh setup: every key says what it needs, and a press warns instead of acting", { paired: false, address: false }, async ({ sim, deck }) => {
  await deck.launch();
  const power = deck.show("power");
  const dial = deck.show("volume", { column: 0 });
  const input = deck.show("input", { settings: ps5, column: 1 });
  await shows(deck, power, "Set up");
  await strip(deck, dial, "Set up");
  await deck.until(() => mode(deck, input) === "standby", 3000, "the input key dim");
  const t = power.keyDown();
  await deck.until(() => deck.alerts(power, t) === 1, 2000, "a warning");
  assert.equal(sim.connections, 0, "nothing was sent anywhere");
});

check("pairing from the Power key: Allow on TV, Paired, On; the key and the MACs are kept", { paired: false }, async ({ sim, deck }) => {
  sim.answerAfterMs = 400;
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "Pair TV");
  power.keyDown();
  await shows(deck, power, "Allow on TV");
  assert.equal(mode(deck, power), "pending");
  await shows(deck, power, "Paired");
  await shows(deck, power, "On", 5000);
  const record = deck.globalSettings.tv;
  assert.equal(record.address, sim.address);
  assert.ok(sim.keys.has(record.clientKey), "the key the TV gave is the one kept");
  await deck.until(() => deck.globalSettings.tv.macs?.length === 2, 3000, "the MACs in the settings");
  assert.deepEqual(deck.globalSettings.tv.macs, [MACS.wired, MACS.wifi]);
  assert.ok(!(await deck.logText()).includes(record.clientKey), "the key is never logged");
});

check("pairing refused at the TV: Pair failed, a warning, and still unpaired", { paired: false }, async ({ sim, deck }) => {
  sim.answer = "deny";
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "Pair TV");
  const t = power.keyDown();
  await shows(deck, power, "Pair failed");
  assert.equal(mode(deck, power), "error");
  assert.equal(deck.alerts(power, t), 1);
  await shows(deck, power, "Pair TV", 8000);
  assert.equal(deck.globalSettings.tv?.clientKey ?? null, null);
  assert.ok((await deck.logText()).includes(DENIED), "the TV's own words are in the log");
});

check("pairing from a settings panel; the status line follows it", { paired: false }, async ({ sim, deck }) => {
  sim.answerAfterMs = 300;
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "Pair TV"); // the plugin has its settings
  const first = await deck.askPanel(power, { event: "status" });
  assert.match(first.text, /Not paired yet/);
  const from = deck.sent.length;
  void deck.askPanel(power, { event: "pair" }, "status");
  const busy = await deck.waitFor((m) => m.event === "sendToPropertyInspector" && m.payload?.tone === "busy", 3000, "the panel to say it is pairing", from);
  assert.match(busy.payload.text, /Connecting to the TV|Choose Allow on the TV/);
  await deck.waitFor((m) => m.event === "sendToPropertyInspector" && m.payload?.tone === "ok", 5000, "the panel to say connected", from);
  await shows(deck, power, "On");
});

// ---- Using it ------------------------------------------------------------------------------

check("input keys light up for the input on screen, switch on press, and follow the remote", async ({ sim, deck }) => {
  await deck.launch();
  const a = deck.show("input", { settings: laptop, column: 0 });
  const b = deck.show("input", { settings: ps5, column: 1 });
  await deck.until(() => mode(deck, a) === "active" && mode(deck, b) === "idle", 5000, "Laptop lit, PS5 not");
  assert.equal(deck.face(a).sub, "HDMI 1");
  const t = Date.now();
  b.keyDown();
  await deck.until(() => mode(deck, b) === "active" && mode(deck, a) === "idle", 2000, "PS5 lit");
  assert.ok(Date.now() - t < 1000, "at once");
  assert.equal(sim.appId, "com.webos.app.hdmi2");
  await sleep(1800); // past the press's own claim
  sim.setApp("com.webos.app.hdmi1"); // switched with the TV's remote
  await deck.until(() => mode(deck, a) === "active" && mode(deck, b) === "idle", 2000, "Laptop lit again");
  sim.setApp("netflix"); // an app in front: no input is on screen
  await deck.until(() => mode(deck, a) === "idle" && mode(deck, b) === "idle", 2000, "both dark");
});

check("the dial shows the TV's volume, turns it, mutes, and follows the remote", async ({ sim, deck }) => {
  await deck.launch();
  const dial = deck.show("volume");
  await strip(deck, dial, "12");
  dial.rotate(3);
  await strip(deck, dial, "15", 1000);
  await deck.until(() => sim.volume === 15, 2000, "the TV at 15");
  dial.rotate(-1);
  dial.rotate(-1);
  dial.rotate(-1);
  await deck.until(() => sim.volume === 12, 2000, "the TV back at 12");
  dial.press();
  await strip(deck, dial, "Muted");
  assert.equal(sim.muted, true);
  dial.tap();
  await strip(deck, dial, "12");
  assert.equal(sim.muted, false);
  await sleep(1700); // past the dial's own claims
  sim.setVolume(30); // the remote
  await strip(deck, dial, "30");
  sim.soundOutput = "external_optical";
  sim.setVolume(31);
  await strip(deck, dial, "Optical out");
  assert.equal(deck.strip(dial).sub, "Set it on the amp");
});

check("sound on optical: the strip says the volume is set on the amp; turning and pressing send nothing", async ({ sim, deck }) => {
  sim.soundOutput = "external_optical";
  await deck.launch();
  const dial = deck.show("volume");
  await strip(deck, dial, "Optical out");
  assert.equal(deck.strip(dial).sub, "Set it on the amp");
  const t = Date.now();
  const before = sim.received.length;
  dial.rotate(2);
  dial.press();
  dial.tap();
  await sleep(400);
  assert.equal(sim.received.slice(before).filter((m) => m.uri.startsWith("audio/set")).length, 0, "no requests");
  assert.equal(deck.alerts(dial, t), 0, "no warning");
  assert.equal(deck.strip(dial).value, "Optical out");
  sim.soundOutput = "tv_speaker"; // Sound Out back to the TV's speakers
  sim.setVolume(12);
  await strip(deck, dial, "12");
  dial.rotate(1);
  await deck.until(() => sim.volume === 13, 2000, "the TV at 13");
});

check("a TV that doesn't say, but turns the volume down on optical: one try, no warning, then the strip says so", async ({ sim, deck }) => {
  sim.reportSyncable = false;
  sim.soundOutput = "external_optical";
  await deck.launch();
  const dial = deck.show("volume");
  await strip(deck, dial, "12");
  assert.equal(deck.strip(dial).note, "Optical", "where the sound goes, beside the header");
  const t = Date.now();
  dial.rotate(1);
  await strip(deck, dial, "Optical out");
  assert.equal(deck.strip(dial).sub, "Set it on the amp");
  assert.equal(deck.alerts(dial, t), 0, "no warning");
  const before = sim.received.length;
  dial.rotate(1);
  dial.press();
  await sleep(400);
  assert.equal(sim.received.slice(before).filter((m) => m.uri.startsWith("audio/set")).length, 0, "no more requests");
});

check("turning a muted dial unmutes; a fast spin sends only what is needed", async ({ sim, deck }) => {
  await deck.launch();
  const dial = deck.show("volume");
  await strip(deck, dial, "12");
  dial.press();
  await deck.until(() => sim.muted, 2000, "muted");
  const before = sim.received.length;
  for (let i = 0; i < 20; i++) dial.rotate(1);
  await deck.until(() => sim.volume === 32, 3000, "the TV at 32");
  assert.equal(sim.muted, false);
  const sets = sim.received.slice(before).filter((m) => m.uri === "audio/setVolume").length;
  assert.ok(sets < 20, `${sets} requests for 20 ticks`);
  await strip(deck, dial, "32");
});

check("power off from the key: Standby, the inputs dim, the strip says the TV is off", async ({ sim, deck }) => {
  await deck.launch();
  const power = deck.show("power");
  const input = deck.show("input", { settings: ps5, column: 1 });
  const dial = deck.show("volume");
  await shows(deck, power, "On");
  power.keyDown();
  await shows(deck, power, "Standby", 2000);
  await deck.until(() => !sim.on, 2000, "the TV off");
  await deck.until(() => mode(deck, input) === "standby", 2000, "the input key dim");
  await strip(deck, dial, "Off");
  assert.equal(deck.strip(dial).sub, "TV is off");
});

check("power on from the key: Waking…, then On", async ({ sim, deck }) => {
  sim.bootMs = 600;
  sim.powerOff();
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "Standby");
  power.keyDown();
  await shows(deck, power, "Waking…", 1000);
  await shows(deck, power, "On", 8000);
  assert.ok(sim.magicPackets >= 1);
});

check("an input key pressed while the TV is off wakes it, then switches", async ({ sim, deck }) => {
  sim.powerOff();
  await deck.launch();
  const power = deck.show("power");
  const b = deck.show("input", { settings: ps5, column: 1 });
  await shows(deck, power, "Standby");
  b.keyDown();
  await deck.until(() => label(deck, b) === "Waking…", 2000, "Waking… on the PS5 key");
  await deck.until(() => mode(deck, b) === "active", 8000, "PS5 lit");
  assert.equal(sim.appId, "com.webos.app.hdmi2");
  await shows(deck, power, "On");
});

check("a TV that does not wake: Waking…, then Offline and a warning", { wakeTimeoutMs: 1500 }, async ({ sim, deck }) => {
  sim.wakeOnLan = false;
  sim.powerOff();
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "Standby");
  const t = power.keyDown();
  await shows(deck, power, "Waking…", 1000);
  await shows(deck, power, "Offline", 4000);
  assert.equal(deck.alerts(power, t), 1);
});

// ---- Keeping the pairing ---------------------------------------------------------------------

check("a settings panel that writes back an old record does not lose the pairing", async ({ sim, deck }) => {
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "On");
  const stale = { ...deck.globalSettings, tv: { address: sim.address, clientKey: null, macs: [] } };
  deck.changeGlobalSettings(stale); // a panel opened before the pairing, writing back what it saw
  await deck.until(() => deck.globalSettings.tv?.clientKey === KEY, 2000, "the record written back");
  await sleep(400);
  assert.equal(label(deck, power), "On", "still connected");
  assert.equal(sim.prompts, 0);
});

check("a new IP address is a new TV: the pairing does not carry over", async ({ sim, deck }) => {
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "On");
  deck.changeGlobalSettings({ ...deck.globalSettings, host: "127.0.0.1:9" });
  await shows(deck, power, "Pair TV");
  assert.equal(deck.globalSettings.tv.clientKey, null);
  assert.equal(deck.globalSettings.tv.address, "127.0.0.1:9");
});

check("a TV that forgot the pairing: Pair TV, and no prompt every few seconds", async ({ sim, deck }) => {
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "On");
  sim.forgetPairings();
  sim.dropConnections();
  await shows(deck, power, "Pair TV", 5000);
  const prompts = sim.prompts;
  await sleep(3000);
  assert.equal(sim.prompts, prompts, "no prompts while nobody asked for one");
  assert.equal(deck.globalSettings.tv.clientKey, null);
});

check("the Input key's panel lists the TV's inputs with the names it has for them", async ({ sim, deck }) => {
  await deck.launch();
  const power = deck.show("power");
  await shows(deck, power, "On");
  const b = deck.show("input", { settings: ps5, column: 1 });
  const answer = await deck.askPanel(b, { event: "getInputs" });
  assert.deepEqual(
    answer.items.map((i) => i.label),
    ["HDMI 1 · PC", "HDMI 2 · PlayStation 5", "HDMI 3", "HDMI 4"],
  );
});

check("the plugin survives the TV going away mid-request and comes back when it does", async ({ sim, deck }) => {
  await deck.launch();
  const power = deck.show("power");
  const dial = deck.show("volume");
  await strip(deck, dial, "12");
  sim.swallow.add("audio/setVolume");
  dial.rotate(2);
  await sleep(100);
  sim.dropConnections();
  sim.swallow.clear();
  await strip(deck, dial, "Off", 4000);
  await shows(deck, power, "On", 6000); // reconnected by itself
  await strip(deck, dial, "12");
  assert.ok(deck.alive);
});

// ---- v1.1: Screen, App, the remote page, remote buttons, three dials ------------------------

check("Screen: the panel goes off and the key lights; pressed again it comes back; the TV's word wins", async ({ sim, deck }) => {
  await deck.launch();
  const screen = deck.show("screen");
  await shows(deck, screen, "Screen");
  await deck.until(() => mode(deck, screen) === "idle", 4000, "ready once the TV is reached (dim before)");
  screen.keyDown();
  await shows(deck, screen, "Screen off");
  assert.equal(mode(deck, screen), "on");
  await deck.until(() => sim.screenOff, 2000, "the panel off");
  await sleep(300);
  screen.keyDown();
  await deck.until(() => !sim.screenOff, 2000, "the panel on");
  await shows(deck, screen, "Screen");
  sim.setScreenOff(true); // the TV's own menu, or another app
  await shows(deck, screen, "Screen off");
  sim.powerOff();
  await deck.until(() => mode(deck, screen) === "standby", 4000, "dim while the TV is off");
});

check("App: opens its app and is lit while it is in front; the remote switching away darkens it; wakes the TV first", async ({ sim, deck }) => {
  await deck.launch();
  const yt = deck.show("app", { settings: { app: "youtube.leanback.v4" } });
  const nf = deck.show("app", { settings: { app: "netflix" }, column: 1 });
  await shows(deck, yt, "YouTube");
  await shows(deck, nf, "Netflix");
  await deck.until(() => mode(deck, yt) === "idle", 4000, "ready");
  yt.keyDown();
  await deck.until(() => sim.appId === "youtube.leanback.v4", 3000, "YouTube in front");
  await deck.until(() => mode(deck, yt) === "active" && mode(deck, nf) === "idle", 3000, "YouTube's key lit");
  await sleep(2100); // past the key's own claim
  sim.setApp("netflix"); // switched with the remote
  await deck.until(() => mode(deck, nf) === "active" && mode(deck, yt) === "idle", 3000, "Netflix's key lit instead");
  sim.powerOff();
  await deck.until(() => mode(deck, yt) === "standby", 4000, "dim while off");
  yt.keyDown();
  await deck.until(() => sim.on && sim.appId === "youtube.leanback.v4", 9000, "woken, then YouTube");
  await deck.until(() => mode(deck, yt) === "active", 3000, "lit");
  const unset = deck.show("app", { column: 2 });
  await shows(deck, unset, "Pick an app");
  const t = unset.keyDown();
  await deck.until(() => deck.alerts(unset, t) === 1, 2000, "a warning, not a guess");
});

check("App: the panel lists the TV's apps without its inputs, or common ones when the TV won't share", async ({ sim, deck }) => {
  sim.refuseApps = true;
  await deck.launch();
  const power = deck.show("power", { column: 1 });
  const app = deck.show("app");
  await shows(deck, power, "On");
  const common = await deck.askPanel(app, { event: "getApps" });
  assert.ok(common.items.some((i) => i.value === "youtube.leanback.v4" && i.label === "YouTube"), "common apps");
  assert.ok(common.items.length >= 5);
  sim.refuseApps = false;
  const fromTv = await deck.askPanel(app, { event: "getApps" });
  assert.deepEqual(fromTv.items.map((i) => i.label), ["Apple TV", "Netflix", "YouTube"], "the TV's own list, without HDMI 2");
});

check("Remote Page: to the profile that comes with the plugin, and ‹ TV back to the one before", async ({ deck }) => {
  await deck.launch();
  const remote = deck.show("page");
  const back = deck.show("page", { settings: { to: "tv" }, column: 1 });
  await shows(deck, remote, "Remote ›");
  await shows(deck, back, "‹ TV");
  const first = deck.sent.length;
  remote.keyDown();
  await deck.until(() => deck.profileSwitches(first).length === 1, 2000, "a profile switch");
  assert.deepEqual(deck.profileSwitches(first)[0], { device: "rig-streamdeck-plus", profile: "profiles/LG C6 Remote", page: undefined });
  const second = deck.sent.length;
  back.keyDown();
  await deck.until(() => deck.profileSwitches(second).length === 1, 2000, "a switch back");
  assert.equal(deck.profileSwitches(second)[0].profile, undefined, "no name: the profile that was active before");
});

check("Remote buttons: presses go out on the TV's button channel; a held arrow repeats until it comes up", async ({ sim, deck }) => {
  await deck.launch();
  const up = deck.show("button", { settings: { button: "UP" } });
  const ok = deck.show("button", { settings: { button: "ENTER" }, column: 1 });
  const home = deck.show("button", { settings: { button: "HOME" }, column: 2 });
  const back = deck.show("button", { settings: { button: "BACK" }, column: 3 });
  await deck.until(() => mode(deck, up) === "idle", 4000, "ready");
  assert.equal(label(deck, up), "", "an arrow is a symbol only");
  assert.equal(label(deck, home), "Home");
  ok.keyDown();
  home.keyDown();
  back.keyDown();
  await deck.until(() => sim.buttons.length === 3, 3000, "three presses");
  assert.deepEqual(sim.buttons.map((b) => b.name).sort(), ["BACK", "ENTER", "HOME"]);
  assert.equal(sim.buttonChannels, 1, "one channel");
  const release = up.hold();
  await deck.until(() => mode(deck, up) === "on", 2000, "lit while held");
  await sleep(900); // the first press, then repeats after 400 ms, every 110 ms
  release();
  await deck.until(() => mode(deck, up) === "idle", 2000, "dark again");
  const ups = sim.buttons.filter((b) => b.name === "UP").length;
  assert.ok(ups >= 4 && ups <= 9, `${ups} presses for a 0.9 s hold`);
  await sleep(400);
  assert.equal(sim.buttons.filter((b) => b.name === "UP").length, ups, "nothing after the key came up");
});

check("Remote buttons: Play/Pause follows the play state; dim and a warning while the TV is off", async ({ sim, deck }) => {
  await deck.launch();
  const pp = deck.show("button", { settings: { button: "PLAYPAUSE" } });
  await shows(deck, pp, "Play/Pause");
  await deck.until(() => mode(deck, pp) === "idle", 4000, "ready");
  sim.setPlayState("playing");
  await sleep(150);
  pp.keyDown();
  await deck.until(() => sim.buttons.at(-1)?.name === "PAUSE", 2000, "PAUSE while playing");
  await deck.until(() => sim.playState === "paused", 2000, "paused");
  await sleep(150);
  pp.keyDown();
  await deck.until(() => sim.buttons.length === 2 && sim.buttons.at(-1).name === "PLAY", 2000, "PLAY while paused");
  sim.powerOff();
  await deck.until(() => mode(deck, pp) === "standby", 4000, "dim");
  const t = pp.keyDown();
  await deck.until(() => deck.alerts(pp, t) === 1, 2000, "a warning");
  assert.equal(sim.buttons.length, 2, "nothing sent");
});

check("Browse Inputs: what is on screen at rest; turning browses without switching; a press switches, a tap stops", async ({ sim, deck }) => {
  await deck.launch();
  deck.show("input", { settings: laptop, column: 0 });
  deck.show("input", { settings: ps5, column: 1 });
  const dial = deck.show("input-dial");
  await strip(deck, dial, "Laptop");
  assert.equal(deck.strip(dial).sub, "HDMI 1");
  dial.rotate(1);
  await strip(deck, dial, "‹ PS5 ›", 1000);
  assert.equal(deck.strip(dial).sub, "Press to switch");
  dial.rotate(1);
  await strip(deck, dial, "‹ HDMI 3 ›", 1000);
  dial.rotate(-1);
  await strip(deck, dial, "‹ PS5 ›", 1000);
  assert.equal(sim.appId, "com.webos.app.hdmi1", "turning only browses");
  dial.press();
  await deck.until(() => sim.appId === "com.webos.app.hdmi2", 3000, "switched to HDMI 2");
  await strip(deck, dial, "PS5");
  dial.rotate(-1);
  await strip(deck, dial, "‹ Laptop ›", 1000);
  dial.tap();
  await strip(deck, dial, "PS5", 1000);
  assert.equal(sim.appId, "com.webos.app.hdmi2", "a tap only stops browsing");
});

check("Browse Inputs: without Input keys the TV's own names; an app in front is said to be one", async ({ sim, deck }) => {
  await deck.launch();
  const dial = deck.show("input-dial");
  await strip(deck, dial, "PC");
  dial.rotate(1);
  await strip(deck, dial, "‹ PlaySta… ›", 1000); // the TV's name, cut to fit between the arrows at Draft 2's size
  dial.tap();
  sim.setApp("netflix");
  await strip(deck, dial, "An app");
});

check("Navigate: turns become arrow presses, a press is OK and a tap Back; a fast spin stops with the hand", async ({ sim, deck }) => {
  await deck.launch();
  const h = deck.show("navigate");
  const v = deck.show("navigate", { settings: { axis: "vertical" }, column: 1 });
  await strip(deck, h, "Left/Right");
  await strip(deck, v, "Up/Down");
  h.rotate(2);
  h.rotate(-1);
  v.rotate(1);
  v.rotate(-2);
  await deck.until(() => sim.buttons.length === 6, 3000, "six presses");
  const count = (name) => sim.buttons.filter((b) => b.name === name).length;
  assert.deepEqual([count("RIGHT"), count("LEFT"), count("DOWN"), count("UP")], [2, 1, 1, 2], "clockwise is right, or down");
  h.press();
  v.tap();
  await deck.until(() => sim.buttons.length === 8, 2000, "OK and Back");
  assert.deepEqual([count("ENTER"), count("BACK")], [1, 1]);
  const handStopped = Date.now();
  for (let i = 0; i < 30; i++) h.rotate(1);
  await sleep(1500);
  const spun = count("RIGHT") - 2;
  // At most ten wait behind the hand; a few go out while the spin is still arriving.
  assert.ok(spun >= 2 && spun < 20, `${spun} presses for a 30-tick spin, not one per tick`);
  const lastAt = sim.buttons.filter((b) => b.name === "RIGHT").at(-1).t;
  assert.ok(lastAt - handStopped < 900, `the TV stops with the hand (last press ${lastAt - handStopped} ms after)`);
  sim.powerOff();
  await strip(deck, h, "Off");
  const before = sim.buttons.length;
  h.rotate(1);
  await sleep(300);
  assert.equal(sim.buttons.length, before, "nothing while the TV is off");
});

check("Playback: turning seeks with the remote's buttons; press and tap play or pause", async ({ sim, deck }) => {
  await deck.launch();
  const dial = deck.show("playback");
  await strip(deck, dial, "Play/Pause");
  dial.rotate(2);
  dial.rotate(-1);
  await deck.until(() => sim.buttons.length === 3, 2000, "three seeks");
  assert.deepEqual(sim.buttons.map((b) => b.name).sort(), ["FASTFORWARD", "FASTFORWARD", "REWIND"]);
  sim.setPlayState("playing");
  await sleep(150);
  dial.press();
  await deck.until(() => sim.buttons.at(-1)?.name === "PAUSE", 2000, "PAUSE");
  await deck.until(() => sim.playState === "paused", 2000, "paused");
  await sleep(150);
  dial.tap();
  await deck.until(() => sim.buttons.at(-1)?.name === "PLAY", 2000, "PLAY");
});

// ---- 1.1.1: the sound test ------------------------------------------------------------------

check("Test sound switching: the panel hears 'running', then the verdict and each way tried; the sound is back", async ({ sim, deck }) => {
  sim.soundOutput = "external_optical";
  sim.soundSwitch = "alert";
  await deck.launch();
  const dial = deck.show("volume");
  await strip(deck, dial, "Optical out");
  const from = deck.sent.length;
  const first = await deck.askPanel(dial, { event: "soundTest" });
  assert.equal(first.state, "running");
  const done = await deck.waitFor((m) => deck.sent.indexOf(m) >= from && m.event === "sendToPropertyInspector" && m.payload?.event === "soundTest" && m.payload.state !== "running", 8000, "the result");
  assert.equal(done.payload.state, "done");
  assert.equal(done.payload.works, true);
  assert.equal(done.payload.verdict, "Works on this TV, by the alert → sound service. The sound is back on optical.");
  assert.deepEqual(done.payload.lines.map((l) => l.ok), [false, false, true, null]);
  assert.equal(sim.soundOutput, "external_optical");
  await strip(deck, dial, "Optical out"); // and the dial followed the sound there and back
});

check("Test sound switching: with the TV off it says to turn it on, and sends nothing", async ({ sim, deck }) => {
  sim.on = false;
  await deck.launch({ env: {} });
  const key = deck.show("power");
  await shows(deck, key, "Standby");
  const answer = await deck.askPanel(key, { event: "soundTest" });
  assert.deepEqual(answer, { event: "soundTest", state: "error", message: "Turn the TV on first." });
  assert.equal(sim.soundRequests.length, 0);
});

// ---- 1.2: an Input key can put the sound somewhere too ---------------------------------

const game = { input: "HDMI_2", label: "Game", glyph: "arcade", sound: "tv_speaker" };
const pcOnOptical = { input: "HDMI_1", label: "PC", glyph: "pc", sound: "external_optical" };
const outputs = (sim) => sim.soundRequests.map((r) => `${r.route}:${r.output}`);

check("an Input key with a sound: input and sound in one press, lit at once, and only while both are there", async ({ sim, deck }) => {
  sim.soundOutput = "external_optical";
  await deck.launch();
  const gameKey = deck.show("input", { settings: game, column: 0 });
  const pcKey = deck.show("input", { settings: pcOnOptical, column: 1 });
  await deck.until(() => mode(deck, pcKey) === "active" && mode(deck, gameKey) === "idle", 5000, "PC lit (HDMI 1 on optical), Game not");
  assert.equal(deck.face(gameKey).sub, "HDMI 2", "the tag is the port");
  const t = gameKey.keyDown();
  await deck.until(() => mode(deck, gameKey) === "active" && mode(deck, pcKey) === "idle", 1000, "Game lit at once, PC dark");
  await deck.until(() => sim.appId === "com.webos.app.hdmi2" && sim.soundOutput === "tv_speaker", 3000, "HDMI 2 on the TV speakers");
  assert.deepEqual(outputs(sim), ["direct:tv_speaker"], "by the sound service, once");
  assert.equal(deck.alerts(gameKey, t), 0);
  await sleep(2800); // past the key's own claims: the TV's readings decide now
  assert.equal(mode(deck, gameKey), "active");
  sim.setSoundOutput("external_optical"); // the sound moved with the TV's remote
  await deck.until(() => mode(deck, gameKey) === "idle", 2000, "Game dark: its sound isn't there");
  sim.setApp("com.webos.app.hdmi1");
  await deck.until(() => mode(deck, pcKey) === "active", 2000, "PC lit: its input and its sound");
});

check("an Input key whose sound is already there switches only the input; one that leaves the sound never touches it", async ({ sim, deck }) => {
  await deck.launch();
  const gameKey = deck.show("input", { settings: game, column: 0 });
  const laptopKey = deck.show("input", { settings: { ...laptop, sound: "leave" }, column: 1 });
  await deck.until(() => mode(deck, laptopKey) === "active", 5000, "Laptop lit");
  gameKey.keyDown();
  await deck.until(() => sim.appId === "com.webos.app.hdmi2", 3000, "HDMI 2");
  await deck.until(() => mode(deck, gameKey) === "active", 2000, "Game lit");
  sim.setSoundOutput("external_optical");
  laptopKey.keyDown();
  await deck.until(() => sim.appId === "com.webos.app.hdmi1", 3000, "HDMI 1");
  await sleep(300);
  assert.deepEqual(outputs(sim), [], "no sound requests");
  assert.equal(sim.soundOutput, "external_optical");
  await deck.until(() => mode(deck, laptopKey) === "active", 2000, "Laptop lit, wherever the sound is");
});

check("an Input key with a sound pressed while the TV is off: Waking…, then the input, then the sound", async ({ sim, deck }) => {
  sim.soundOutput = "external_optical";
  sim.powerOff();
  await deck.launch();
  const power = deck.show("power");
  const gameKey = deck.show("input", { settings: game, column: 1 });
  await shows(deck, power, "Standby");
  gameKey.keyDown();
  await deck.until(() => label(deck, gameKey) === "Waking…", 2000, "Waking… on the Game key");
  await deck.until(() => sim.on && sim.appId === "com.webos.app.hdmi2" && sim.soundOutput === "tv_speaker", 8000, "on, HDMI 2, TV speakers");
  await deck.until(() => mode(deck, gameKey) === "active" && label(deck, gameKey) === "Game", 3000, "Game lit");
});

check("a TV that refuses the sound: the input still switches, a warning, the key stays dark, the log says why", async ({ sim, deck }) => {
  sim.soundSwitch = "none";
  sim.soundOutput = "external_optical";
  await deck.launch();
  const gameKey = deck.show("input", { settings: game });
  await deck.until(() => mode(deck, gameKey) === "idle", 5000, "Game idle");
  const t = gameKey.keyDown();
  await deck.until(() => deck.alerts(gameKey, t) === 1, 6000, "a warning");
  assert.equal(sim.appId, "com.webos.app.hdmi2", "the input switched");
  assert.equal(sim.soundOutput, "external_optical", "the sound didn't");
  await deck.until(() => mode(deck, gameKey) === "idle", 3000, "not lit: the sound isn't where it puts it");
  assert.match(await deck.logText(), /Sound to TV speakers: .*401 insufficient permissions/);
});

check("Browse Inputs: takes a key's name and symbol, but switches the input only, never the sound", async ({ sim, deck }) => {
  sim.soundOutput = "external_optical";
  await deck.launch();
  deck.show("input", { settings: laptop, column: 0 });
  deck.show("input", { settings: game, column: 1 });
  const dial = deck.show("input-dial");
  await strip(deck, dial, "Laptop");
  dial.rotate(1);
  await strip(deck, dial, "‹ Game ›", 1000);
  assert.equal(deck.strip(dial).glyph, "arcade", "the key's symbol");
  dial.press();
  await deck.until(() => sim.appId === "com.webos.app.hdmi2", 3000, "HDMI 2");
  await strip(deck, dial, "Game");
  await sleep(500);
  assert.equal(sim.soundOutput, "external_optical", "the sound stays where it was, though the Game key would move it");
  assert.deepEqual(outputs(sim), [], "no sound requests from the dial");
});

// ---- 1.2.2: long labels -----------------------------------------------------------------

const preview = (deck, key, settings) => deck.askPanel(key, { event: "labelPreview", settings });
const answer = (shown, cut) => ({ event: "labelPreview", shown, cut });

check("label preview: the panel hears how a label will show on the key, as it is typed", async ({ deck }) => {
  await deck.launch();
  const key = deck.show("input", { settings: { input: "HDMI_2", label: "PS5" } });
  await shows(deck, key, "PS5");
  assert.deepEqual(await preview(deck, key, { label: "PS5" }), answer("PS5", false));
  assert.deepEqual(await preview(deck, key, { label: "PlayStation 5" }), answer("PlayStatio…", true), "typed, not saved yet");
  assert.deepEqual(await preview(deck, key, { label: "", input: "HDMI_3" }), answer("HDMI 3", false), "no label: the port, as just picked");
  assert.deepEqual(await preview(deck, key, undefined), answer("PS5", false), "nothing from the panel: the saved label");
  assert.equal(label(deck, key), "PS5", "the key itself is untouched");
});

check("App: the plugin's short name where the TV's is long; the panel says when a name will be cut", async ({ sim, deck }) => {
  sim.apps = [...sim.apps, { id: "amazon", title: "Amazon Prime Video" }, { id: "com.example.tv", title: "Example Streaming Service" }];
  await deck.launch();
  const power = deck.show("power", { column: 2 });
  const prime = deck.show("app", { settings: { app: "amazon" } });
  const other = deck.show("app", { settings: { app: "com.example.tv" }, column: 1 });
  await shows(deck, power, "On");
  const listed = await deck.askPanel(prime, { event: "getApps" });
  assert.ok(listed.items.some((i) => i.value === "amazon" && i.label === "Amazon Prime Video"), "the list keeps the TV's names");
  await shows(deck, prime, "Prime Video");
  await shows(deck, other, "Example…");
  assert.deepEqual(await preview(deck, prime, { label: "", app: "amazon" }), answer("Prime Video", false));
  assert.deepEqual(await preview(deck, other, { label: "", app: "com.example.tv" }), answer("Example…", true));
  assert.deepEqual(await preview(deck, other, { label: "Example TV", app: "com.example.tv" }), answer("Example TV", false), "a shorter label of your own");
});

// ---- Runner ------------------------------------------------------------------------------------

async function runOne({ name, run, options }) {
  const sim = await new SimTv().start();
  const deck = new MockStreamDeck(PLUGIN);
  await deck.start();
  if (options.address !== false) deck.globalSettings = { host: sim.address };
  if (options.paired !== false && options.address !== false) {
    sim.keys.add(KEY);
    deck.globalSettings.tv = { address: sim.address, clientKey: KEY, macs: [MACS.wired] };
  }
  const env = { LG_C6_WOL_TARGETS: sim.wolTarget, LG_C6_SOUND_WAIT_MS: "800" };
  if (options.wakeTimeoutMs) env.LG_C6_WAKE_TIMEOUT_MS = String(options.wakeTimeoutMs);
  const launch = deck.launch.bind(deck);
  deck.launch = (more = {}) => launch({ ...more, env: { ...env, ...more.env } });
  try {
    await run({ sim, deck });
    assert.ok(deck.alive, `the plugin process ended: ${JSON.stringify(deck.exit)} ${deck.stderr.slice(-400)}`);
    return { name, ok: true };
  } catch (err) {
    const log = (await deck.logText()).trim().split("\n").slice(-14).map((l) => `      ${l.slice(0, 240)}`).join("\n");
    return { name, ok: false, why: `${err.stack}\n    log:\n${log}\n    stderr: ${deck.stderr.slice(-600)}` };
  } finally {
    await deck.stop();
    await sim.stop();
  }
}

const filter = process.argv[2]?.toLowerCase();
const todo = checks.filter(({ name }) => !filter || name.toLowerCase().includes(filter));
let next = 0;
let failed = 0;
const started = Date.now();
await Promise.all(
  Array.from({ length: Number(process.env.JOBS ?? 4) }, async () => {
    while (next < todo.length) {
      const r = await runOne(todo[next++]);
      if (!r.ok) failed++;
      console.log(r.ok ? `ok    ${r.name}` : `FAIL  ${r.name}\n    ${r.why}`);
    }
  }),
);
console.log(`\n${failed ? `${failed} of ` : "all "}${todo.length} checks ${failed ? "failed" : "passed"} in ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failed ? 1 : 0);
