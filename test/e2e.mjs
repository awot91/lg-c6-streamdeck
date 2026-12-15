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
  assert.equal(deck.strip(dial).sub, "Optical out");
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
  const env = { LG_C6_WOL_TARGETS: sim.wolTarget };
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
