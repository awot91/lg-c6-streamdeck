// The protocol layer (bin/ssap.js) and the TV layer (bin/tv.js) against the simulated TV
// (rig/sim-tv.mjs), with no Stream Deck involved. Run: node test/ssap.mjs [filter]

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SsapConnection } from "../com.awot.lg-c6.sdPlugin/bin/ssap.js";
import { Tv } from "../com.awot.lg-c6.sdPlugin/bin/tv.js";
import { APPS, BLACKLISTED, DENIED, INSUFFICIENT, MACS, SimTv } from "./rig/sim-tv.mjs";
import { ButtonChannel } from "../com.awot.lg-c6.sdPlugin/bin/buttons.js";
import { PERMISSIONS } from "../com.awot.lg-c6.sdPlugin/bin/registration.js";

const require = createRequire(new URL("../com.awot.lg-c6.sdPlugin/package.json", import.meta.url));
const WebSocket = require("ws");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const open = (sim, timeouts) => SsapConnection.open("127.0.0.1", { port: sim.port, log: quiet, timeouts });
async function until(check, ms = 3000, what = "the condition") {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

const checks = [];
const check = (name, run) => checks.push({ name, run });

// ---- ssap.js ------------------------------------------------------------------------------

check("handshake: hello, then system info, then an unsigned registration; the prompt; the key", async (sim) => {
  const conn = await open(sim);
  let prompts = 0;
  const { clientKey, systemInfo } = await conn.handshake({ allowPrompt: true, onPrompt: () => prompts++ });
  assert.equal(prompts, 1);
  assert.ok(sim.keys.has(clientKey), "the TV knows the key it gave");
  assert.equal(systemInfo.modelName, "OLED48C6PUA");
  assert.deepEqual(sim.received.slice(0, 3).map((m) => m.type === "request" ? m.uri : m.type), ["hello", "system/getSystemInfo", "register"]);
  assert.deepEqual(sim.registrations, [{ withKey: false, signed: false, outcome: "prompt" }]);
  conn.close();
});

check("hello: the TV answers without an id (as webOS 26 does); an answer that carries it works too", async (sim) => {
  const ws = new WebSocket(`wss://127.0.0.1:${sim.port}`, { rejectUnauthorized: false });
  await new Promise((r) => ws.once("open", r));
  const answer = new Promise((r) => ws.once("message", (m) => r(JSON.parse(m))));
  ws.send(JSON.stringify({ id: "hello", type: "hello", payload: {} }));
  const raw = await answer;
  assert.equal(raw.type, "hello");
  assert.equal("id" in raw, false, "the simulated TV answers hello the way the real one does");
  ws.close();
  for (const echo of [false, true]) {
    sim.helloEchoesId = echo;
    const conn = await open(sim);
    const { hello, clientKey } = await conn.handshake({ allowPrompt: true });
    assert.equal(hello.deviceOS, "webOS", `hello ${echo ? "with" : "without"} its id`);
    assert.ok(sim.keys.has(clientKey));
    conn.close();
  }
});

check("the simulator is as strict as webOS 26: a signed manifest is refused before any prompt", async (sim) => {
  const ws = new WebSocket(`wss://127.0.0.1:${sim.port}`, { rejectUnauthorized: false });
  await new Promise((r) => ws.once("open", r));
  const answer = new Promise((r) => ws.once("message", (m) => r(JSON.parse(m))));
  ws.send(JSON.stringify({ id: "register", type: "register", payload: { pairingType: "PROMPT", manifest: { manifestVersion: 1, permissions: ["CONTROL_POWER"], signatures: [{ signature: "x", signatureVersion: 1 }], signed: { appId: "com.lge.test" } } } }));
  const msg = await answer;
  assert.equal(msg.type, "error");
  assert.equal(msg.error, BLACKLISTED);
  assert.equal(sim.prompts, 0);
  ws.close();
});

check("a key the TV knows gets in without a prompt", async (sim) => {
  sim.keys.add("known-key");
  const conn = await open(sim);
  const { clientKey } = await conn.handshake({ clientKey: "known-key" });
  assert.equal(clientKey, "known-key");
  assert.equal(sim.prompts, 0);
  conn.close();
});

check("a reconnect that meets the prompt (the TV forgot us) fails with KEY_REJECTED", async (sim) => {
  const conn = await open(sim);
  await assert.rejects(conn.handshake({ clientKey: "forgotten-key" }), { code: "KEY_REJECTED" });
  conn.close();
});

check("a refused pairing brings back the TV's own words", async (sim) => {
  sim.answer = "deny";
  const conn = await open(sim);
  await assert.rejects(conn.handshake({ allowPrompt: true }), { code: "PAIR_REFUSED", message: DENIED });
  conn.close();
});

check("a prompt nobody answers ends in PAIR_TIMEOUT", async (sim) => {
  sim.answer = "ignore";
  const conn = await open(sim, { pairing: 300 });
  const t0 = Date.now();
  await assert.rejects(conn.handshake({ allowPrompt: true }), { code: "PAIR_TIMEOUT" });
  assert.ok(Date.now() - t0 < 2000);
  conn.close();
});

check("answers that come back out of order reach the right callers", async (sim) => {
  sim.keys.add("k");
  const conn = await open(sim);
  await conn.handshake({ clientKey: "k" });
  sim.delays["tv/getExternalInputList"] = 120; // the first request answers last
  const [inputs, info] = await Promise.all([conn.request("tv/getExternalInputList"), conn.request("com.webos.service.connectionmanager/getinfo")]);
  assert.equal(inputs.devices.length, 4);
  assert.equal(info.wiredInfo.macAddress, MACS.wired);
  conn.close();
});

check("a subscription gets the first answer and every later change", async (sim) => {
  sim.keys.add("k");
  const conn = await open(sim);
  await conn.handshake({ clientKey: "k" });
  const seen = [];
  const first = await conn.subscribe("audio/getVolume", {}, (p) => seen.push(p.volumeStatus.volume));
  assert.equal(first.volumeStatus.volume, 12);
  sim.setVolume(30);
  sim.setVolume(31);
  await until(() => seen.length === 3, 2000, "two updates");
  assert.deepEqual(seen, [12, 30, 31]);
  conn.close();
});

check("errors by kind: an endpoint the firmware lacks, a refusal, a request nobody answers", async (sim) => {
  sim.keys.add("k");
  const conn = await open(sim, { request: 200 });
  await conn.handshake({ clientKey: "k" });
  await assert.rejects(conn.request("no/such/thing"), { code: "NOT_FOUND" });
  await assert.rejects(conn.request("tv/switchInput", { inputId: "HDMI_9" }), { code: "FAILED" });
  sim.swallow.add("audio/getStatus");
  await assert.rejects(conn.request("audio/getStatus"), { code: "TIMEOUT" });
  conn.close();
});

check("nothing is answered before the registration (why the handshake comes first)", async (sim) => {
  const conn = await open(sim);
  await assert.rejects(conn.request("audio/getVolume"), { code: "FAILED", message: /401/ });
  conn.close();
});

check("a dropped connection ends what is waiting with CLOSED and says so", async (sim) => {
  sim.keys.add("k");
  const conn = await open(sim);
  await conn.handshake({ clientKey: "k" });
  sim.swallow.add("audio/getStatus");
  const waiting = conn.request("audio/getStatus");
  const closed = new Promise((r) => conn.once("close", r));
  sim.dropConnections();
  await assert.rejects(waiting, { code: "CLOSED" });
  assert.equal((await closed).code, "CLOSED");
  assert.throws(() => conn.fire("system/turnOff"), { code: "CLOSED" });
});

check("a TV that stops answering pings is dropped", async (sim) => {
  sim.keys.add("k");
  const conn = await open(sim, { heartbeat: 80 });
  await conn.handshake({ clientKey: "k" });
  sim.silentPings = true;
  const closed = new Promise((r) => conn.once("close", r));
  const t0 = Date.now();
  await closed;
  assert.ok(Date.now() - t0 < 1000, "within about two heartbeats");
});

check("a TV that is off is UNREACHABLE, quickly", async (sim) => {
  sim.powerOff();
  const t0 = Date.now();
  await assert.rejects(open(sim), { code: "UNREACHABLE" });
  assert.ok(Date.now() - t0 < 1500);
});

// ---- tv.js --------------------------------------------------------------------------------

const newTv = (sim, options = {}) => new Tv({ log: quiet, wakeTargets: [{ address: "127.0.0.1", port: Number(sim.wolTarget.split(":")[1]) }], ...options });

check("tv: pairs, then has its readings and learns the MAC addresses", async (sim) => {
  const tv = newTv(sim);
  const events = [];
  tv.on("paired", (key) => events.push(["paired", key]));
  tv.on("macs", (macs) => events.push(["macs", macs]));
  tv.configure({ address: sim.address });
  assert.equal(tv.link, "unpaired");
  const key = await tv.pair();
  assert.ok(sim.keys.has(key));
  await until(() => tv.volume?.level === 12 && tv.appId && tv.power, 2000, "the readings");
  assert.equal(tv.isOn, true);
  assert.equal(tv.name, "LG OLED48C6PUA");
  assert.deepEqual(events[0], ["paired", key]);
  await until(() => events.some(([e]) => e === "macs"), 2000, "the MACs");
  assert.deepEqual(tv.macs, [MACS.wired, MACS.wifi]);
  tv.configure({ address: null });
});

check("tv: readings follow the TV, and go when the connection goes", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn && tv.volume, 3000, "connected");
  sim.setVolume(40);
  sim.setMuted(true);
  sim.setApp("com.webos.app.hdmi2");
  await until(() => tv.volume.level === 40 && tv.volume.muted && tv.appId === "com.webos.app.hdmi2", 2000, "the changes");
  sim.powerOff();
  await until(() => tv.link === "offline", 2000, "offline");
  assert.equal(tv.volume, null);
  assert.equal(tv.appId, null);
  assert.equal(tv.isOn, false);
  tv.configure({ address: null });
});

check("tv: sound on optical: the volume isn't the TV's to set, by its word or by its refusal", async (sim) => {
  sim.keys.add("k");
  sim.soundOutput = "external_optical";
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.volume?.level === 12, 3000, "the reading");
  assert.equal(tv.volume.syncable, false, "the TV says the device on optical doesn't follow");
  assert.equal(tv.volume.adjustable, false);
  sim.soundOutput = "tv_speaker"; // Sound Out back to the TV's speakers
  sim.setVolume(20);
  await until(() => tv.volume.level === 20 && tv.volume.adjustable, 2000, "adjustable on the TV's speakers");
  await tv.setVolume(22);
  await until(() => sim.volume === 22, 2000, "set");
  // A firmware that doesn't say: the first request it turns down tells.
  sim.reportSyncable = false;
  sim.soundOutput = "external_optical";
  sim.setVolume(21);
  await until(() => tv.volume.level === 21 && tv.volume.soundOutput === "external_optical", 2000, "optical again");
  assert.equal(tv.volume.syncable, undefined, "a flag the answer no longer carries is unknown, not still true");
  assert.equal(tv.volume.adjustable, true, "nothing known against it yet");
  await assert.rejects(tv.setMute(true), (err) => err.code === "FAILED");
  assert.equal(tv.volume.adjustable, false, "known now, for this output");
  sim.soundOutput = "tv_speaker";
  sim.setVolume(23);
  await until(() => tv.volume.level === 23 && tv.volume.adjustable, 2000, "and the TV's speakers are unaffected");
  tv.configure({ address: null });
});

check("button channel: asked for once, opened on the first press, frames as the TV takes them, back after a drop", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  assert.equal(sim.buttonChannels, 0, "not before the first press");
  await tv.press("UP");
  await tv.press("ENTER");
  await until(() => sim.buttons.length === 2, 2000, "two presses");
  assert.deepEqual(sim.buttons.map((b) => b.name), ["UP", "ENTER"]);
  assert.equal(sim.buttonChannels, 1, "one channel for both");
  assert.deepEqual(sim.buttonGarbage, []);
  sim.dropButtonChannels();
  await sleep(50);
  await tv.press("BACK");
  await until(() => sim.buttons.length === 3, 2000, "a press after the drop");
  assert.equal(sim.buttonChannels, 2, "a new channel");
  await assert.rejects(tv.press("POWER"), /No such remote button/);
  sim.powerOff();
  await until(() => !tv.isOn, 2000, "off");
  await assert.rejects(tv.press("UP"), (err) => ["OFFLINE", "OFF"].includes(err.code), "no buttons for a TV that is off");
  tv.configure({ address: null });
});

check("button channel: webOS 26 refuses it to a pairing that didn't ask for the input permissions", async (sim) => {
  const conn = await open(sim);
  // Pair the way an older client would, without CONTROL_MOUSE_AND_KEYBOARD and CONTROL_INPUT_TEXT.
  const ws = new WebSocket(`wss://127.0.0.1:${sim.port}`, { rejectUnauthorized: false });
  await new Promise((r) => ws.once("open", r));
  const lacking = PERMISSIONS.filter((p) => p !== "CONTROL_MOUSE_AND_KEYBOARD" && p !== "CONTROL_INPUT_TEXT");
  const registered = new Promise((resolve) => ws.on("message", (m) => JSON.parse(m).type === "registered" && resolve(JSON.parse(m).payload["client-key"])));
  ws.send(JSON.stringify({ id: "register", type: "register", payload: { pairingType: "PROMPT", manifest: { manifestVersion: 1, permissions: lacking } } }));
  const key = await registered;
  ws.close();
  conn.close();
  const again = await open(sim);
  await again.handshake({ clientKey: key });
  await assert.rejects(ButtonChannel.open(again, { log: quiet }), (err) => err.code === "FAILED" && err.message.includes(INSUFFICIENT));
  again.close();
  // Our own pairing asks for both, so it gets the channel.
  const ours = await open(sim);
  const { clientKey } = await ours.handshake({ allowPrompt: true });
  assert.ok(clientKey);
  const channel = await ButtonChannel.open(ours, { log: quiet });
  channel.press("HOME");
  await until(() => sim.buttons.some((b) => b.name === "HOME"), 2000, "HOME");
  channel.close();
  ours.close();
});

check("tv: screen off and on by the power reading; asking for the state it is in is no error", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  await tv.setScreen(false);
  await until(() => tv.screenOff, 2000, "Screen Off");
  assert.equal(tv.isOn, true, "with the panel off the TV is still on");
  await tv.setScreen(false); // already off: nothing sent
  await tv.press("RIGHT"); // any button but volume lights the panel, as on the TV
  await until(() => !tv.screenOff, 2000, "lit again by a button");
  await tv.setScreen(false);
  await until(() => tv.screenOff, 2000, "off again");
  await tv.setScreen(true);
  await until(() => !tv.screenOff, 2000, "on again");
  assert.equal(sim.received.filter((m) => m.uri.endsWith("turnOffScreen")).length, 2, "the no-op went nowhere");
  tv.configure({ address: null });
});

check("tv: the TV's apps without its inputs; a TV that won't share leaves the list empty", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  const apps = await tv.loadApps();
  assert.deepEqual(apps.map((a) => a.id), APPS.filter((a) => !a.id.startsWith("com.webos.app.hdmi")).map((a) => a.id).sort((x, y) => APPS.find((a) => a.id === x).title.localeCompare(APPS.find((a) => a.id === y).title)));
  assert.equal(tv.apps, apps);
  sim.refuseApps = true;
  await assert.rejects(tv.loadApps(), /401/);
  await tv.launchApp("netflix");
  await until(() => tv.appId === "netflix", 2000, "Netflix in front");
  tv.configure({ address: null });
});

check("tv: play or pause follows the play state the app reports, and takes turns when it reports none", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  sim.setPlayState("playing");
  await until(() => tv.playState === "playing", 2000, "playing");
  assert.equal(await tv.playPause(), "PAUSE");
  await until(() => tv.playState === "paused", 2000, "paused");
  assert.equal(await tv.playPause(), "PLAY");
  sim.reportsPlayState = false;
  sim.setPlayState(null);
  await until(() => tv.playState === null, 2000, "no state");
  assert.equal(await tv.playPause(), "PAUSE", "the opposite of the last one sent");
  assert.equal(await tv.playPause(), "PLAY");
  await until(() => sim.buttons.length === 4, 2000, "four presses");
  assert.deepEqual(sim.buttons.map((b) => b.name), ["PAUSE", "PLAY", "PAUSE", "PLAY"]);
  tv.configure({ address: null });
});

check("sound test: tries each way until one moves the sound, then puts it back the same way", async (sim) => {
  sim.keys.add("k");
  sim.soundOutput = "external_optical"; // as in Awot's setup: optical to the Element IV
  sim.soundSwitch = "alert";
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  const report = await tv.testSoundSwitching({ waitMs: 800 });
  assert.equal(report.before, "external_optical");
  assert.equal(report.target, "tv_speaker");
  assert.deepEqual(report.results.map((r) => [r.route, r.ok]), [["direct", false], ["settings", false], ["alert", true]]);
  assert.match(report.results[0].answer, /401/);
  assert.equal(report.working, "alert");
  assert.equal(report.restored, true);
  assert.equal(sim.soundOutput, "external_optical", "back where it was");
  assert.deepEqual(sim.soundRequests.map((r) => `${r.route}:${r.output}:${r.result}`), ["direct:tv_speaker:refused", "settings:tv_speaker:refused", "alert:tv_speaker:works", "alert:external_optical:works"]);
  tv.configure({ address: null });
});

check("sound test: a way the TV accepts but that moves nothing doesn't count", async (sim) => {
  sim.keys.add("k");
  sim.soundSwitch = "settings";
  sim.soundIgnores = new Set(["direct"]);
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  const report = await tv.testSoundSwitching({ waitMs: 600 });
  assert.deepEqual(report.results.map((r) => [r.route, r.ok, r.answer]), [["direct", false, "accepted, but the sound stayed"], ["settings", true, "moved it to optical"]]);
  assert.equal(report.restored, true);
  assert.equal(sim.soundOutput, "tv_speaker");
  tv.configure({ address: null });
});

check("sound test: a TV that switches after the wait is caught, and the sound still goes back", async (sim) => {
  sim.keys.add("k");
  sim.soundOutput = "external_optical";
  sim.soundSwitch = "direct";
  sim.soundDelayMs = 600; // longer than the 300 ms the test waits per way
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  const report = await tv.testSoundSwitching({ waitMs: 300 });
  assert.equal(report.working, "direct");
  assert.equal(report.restored, true);
  assert.deepEqual(report.results.map((r) => [r.route, r.ok, /\b401\b/.test(r.answer) ? "401" : r.answer]), [
    ["direct", true, "moved it to the TV speakers, slowly"],
    ["settings", false, "401"],
    ["alert", false, "401"],
    ["alert-settings", false, "401"],
  ]);
  assert.equal(sim.soundOutput, "external_optical", "not left on the speakers");
  tv.configure({ address: null });
});

check("sound test: when no way works it says so, and the sound is left alone; one test at a time", async (sim) => {
  sim.keys.add("k");
  sim.soundOutput = "external_optical";
  sim.soundSwitch = "none";
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  const running = tv.testSoundSwitching({ waitMs: 300 });
  await assert.rejects(tv.testSoundSwitching(), (err) => err.code === "BUSY");
  const report = await running;
  assert.equal(report.working, null);
  assert.equal(report.restored, null);
  assert.deepEqual(report.results.map((r) => r.ok), [false, false, false, false]);
  assert.equal(sim.soundOutput, "external_optical");
  assert.equal(sim.soundRequests.length, 2, "only the two ways that need no alert reached the sound; raising an alert was refused");
  tv.configure({ address: null });
});

check("tv: comes back by itself when the TV is turned on with its remote", async (sim) => {
  sim.keys.add("k");
  sim.powerOff();
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await sleep(300);
  assert.equal(tv.isOn, false);
  sim.powerOn();
  await until(() => tv.isOn, 6000, "reconnected"); // the backoff is 1 s, 2 s, ... at the start
  tv.configure({ address: null });
});

check("tv: wakes the TV with its learned MAC and resolves once it is on", async (sim) => {
  sim.keys.add("k");
  sim.powerOff();
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k", macs: [MACS.wired] });
  await tv.wake();
  assert.equal(tv.isOn, true);
  assert.ok(sim.magicPackets >= 1);
  assert.equal(tv.waking, null);
  tv.configure({ address: null });
});

check("tv: Quick Start+ — connected in Active Standby is off, and waking turns it on", async (sim) => {
  sim.keys.add("k");
  sim.quickStart = true;
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k", macs: [MACS.wired] });
  await until(() => tv.isOn, 3000, "on");
  sim.powerOff();
  await until(() => tv.power?.state === "Active Standby", 2000, "standby");
  assert.equal(tv.online, true);
  assert.equal(tv.isOn, false);
  await tv.wake();
  assert.equal(tv.isOn, true);
  tv.configure({ address: null });
});

check("tv: a TV that does not wake ends in WAKE_TIMEOUT, with packets sent again meanwhile", async (sim) => {
  sim.keys.add("k");
  sim.wakeOnLan = false;
  sim.powerOff();
  const tv = newTv(sim, { wakeTimeoutMs: 1200 });
  tv.configure({ address: sim.address, clientKey: "k", macs: [MACS.wired] });
  await assert.rejects(tv.wake(), { code: "WAKE_TIMEOUT" });
  assert.equal(tv.problem.code, "WAKE_TIMEOUT");
  assert.ok(sim.magicPackets >= 3, "one round of three at least");
  tv.configure({ address: null });
});

check("tv: no MAC known, no wake-up, and a reason", async (sim) => {
  sim.keys.add("k");
  sim.powerOff();
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await assert.rejects(tv.wake(), { code: "NO_MAC" });
  tv.configure({ address: null });
});

check("tv: a TV that forgot the pairing: unpaired, once, and no prompt loop", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  let unpaired = 0;
  tv.on("unpaired", () => unpaired++);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  sim.forgetPairings();
  sim.dropConnections();
  await until(() => tv.link === "unpaired", 4000, "unpaired");
  const prompts = sim.prompts;
  await sleep(2500); // the backoff would have tried again by now
  assert.equal(unpaired, 1);
  assert.equal(sim.prompts, prompts, "no further prompts");
  assert.equal(tv.clientKey, null);
  tv.configure({ address: null });
});

check("tv: power off, switch inputs (retrying a TV that refuses for a moment), volume and mute", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn && tv.volume, 3000, "on");
  sim.failSwitchInput = 1;
  await tv.switchInput("HDMI_2");
  assert.equal(sim.appId, "com.webos.app.hdmi2");
  await tv.setVolume(33);
  await tv.setMute(true);
  assert.equal(sim.volume, 33);
  assert.equal(sim.muted, true);
  assert.equal(await tv.powerOff(), true);
  assert.equal(tv.isOn, false, "off at once, before the TV has gone");
  await assert.rejects(tv.setVolume(10), { code: "OFF" }, "connected, but off: nothing to change");
  await until(() => tv.link === "offline", 2000, "the TV gone");
  assert.equal(await tv.powerOff(), false, "off already: nothing to do");
  await assert.rejects(tv.setVolume(10), { code: "OFFLINE" });
  tv.configure({ address: null });
});

check("tv: sets the sound output by the sound service, and hears where it is from either reading", async (sim) => {
  sim.keys.add("k");
  sim.soundOutput = "external_optical";
  sim.volumeReportsOutput = false; // only the sound-output subscription says where the sound goes
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn && tv.volume?.soundOutput === "external_optical", 3000, "the output, from the sound-output reading");
  await tv.setSoundOutput("tv_speaker");
  assert.deepEqual(sim.soundRequests.map((r) => `${r.route}:${r.output}:${r.result}`), ["direct:tv_speaker:works"]);
  await until(() => tv.volume.soundOutput === "tv_speaker", 2000, "the TV's word that it moved");
  sim.setSoundOutput("external_optical"); // moved with the TV's own remote
  await until(() => tv.volume.soundOutput === "external_optical", 2000, "followed");
  tv.configure({ address: null });
});

check("tv: a sound output the TV refuses is asked for once more (it can refuse just after waking), then fails", async (sim) => {
  sim.keys.add("k");
  sim.soundSwitch = "none";
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  const t0 = Date.now();
  await assert.rejects(tv.setSoundOutput("external_optical"), /401 insufficient permissions/);
  assert.equal(sim.soundRequests.length, 2, "twice");
  assert.ok(Date.now() - t0 >= 900, "a second apart");
  assert.equal(sim.soundOutput, "tv_speaker");
  tv.configure({ address: null });
  await assert.rejects(tv.setSoundOutput("tv_speaker"), { code: "OFFLINE" });
});

check("tv: switching an input that keeps being refused opens the input's app instead", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  sim.failSwitchInput = 5;
  await tv.switchInput("HDMI_2");
  assert.equal(sim.appId, "com.webos.app.hdmi2");
  assert.ok(sim.received.some((m) => m.uri === "system.launcher/launch"));
  tv.configure({ address: null });
});

check("tv: changing the address drops the old TV and its readings", async (sim) => {
  sim.keys.add("k");
  const tv = newTv(sim);
  tv.configure({ address: sim.address, clientKey: "k" });
  await until(() => tv.isOn, 3000, "on");
  tv.configure({ address: "127.0.0.1:1", clientKey: null });
  assert.equal(tv.link, "unpaired");
  assert.equal(tv.isOn, false);
  await until(() => sim.clientCount === 0, 2000, "the old connection closed");
  tv.configure({ address: null });
});

// ---- Runner -------------------------------------------------------------------------------

const filter = process.argv[2]?.toLowerCase();
let failed = 0;
const started = Date.now();
for (const { name, run } of checks.filter((c) => !filter || c.name.toLowerCase().includes(filter))) {
  const sim = await new SimTv().start();
  try {
    await run(sim);
    console.log(`ok    ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}\n    ${err.stack}`);
  } finally {
    await sim.stop();
  }
}
console.log(`\n${failed ? `${failed} failed` : "all passed"} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
