// The small parts on their own: the registration message, Wake-on-LAN, address and reading
// parsers, and what the keys and the strip show in each situation. Run: node test/units.mjs

import assert from "node:assert/strict";
import dgram from "node:dgram";
import { readFile } from "node:fs/promises";
import { inputFace, inputSettings, powerFace, progressOf } from "../com.awot.lg-c6.sdPlugin/bin/faces.js";
import { PERMISSIONS, registrationMessage } from "../com.awot.lg-c6.sdPlugin/bin/registration.js";
import { parseResponse } from "../com.awot.lg-c6.sdPlugin/bin/ssap.js";
import { soundOutputLabel, volumeFeedback } from "../com.awot.lg-c6.sdPlugin/bin/strip.js";
import { backoffMs, canSetVolume, inputAppId, isOnByPower, normalizeAddress, parseAddress, parseVolume } from "../com.awot.lg-c6.sdPlugin/bin/tv.js";
import { directedBroadcast, magicPacket, normalizeMac, wake, wakeTargets } from "../com.awot.lg-c6.sdPlugin/bin/wol.js";

const plugin = (file) => new URL(`../com.awot.lg-c6.sdPlugin/${file}`, import.meta.url);

// ---- registration.js -------------------------------------------------------------------
{
  const msg = registrationMessage(null);
  assert.equal(msg.type, "register");
  assert.equal(msg.payload.pairingType, "PROMPT");
  assert.equal(msg.payload.manifest.signed, undefined, "no signed block: webOS 26 refuses it");
  assert.equal(msg.payload.manifest.signatures, undefined, "no signatures");
  assert.equal("client-key" in msg.payload, false, "no key: the TV prompts");
  assert.equal(registrationMessage("abc").payload["client-key"], "abc");
  assert.deepEqual(PERMISSIONS, [...new Set(PERMISSIONS)].sort(), "sorted, no duplicates");
  // What v1 calls needs these.
  for (const p of ["CONTROL_POWER", "READ_POWER_STATE", "CONTROL_AUDIO", "READ_INPUT_DEVICE_LIST", "READ_RUNNING_APPS", "READ_NETWORK_STATE", "LAUNCH"]) assert.ok(PERMISSIONS.includes(p), p);
  assert.notEqual(registrationMessage(null).payload.manifest.permissions, registrationMessage(null).payload.manifest.permissions, "each message has its own copy");
  console.log("ok  registration: unsigned, with the key only when there is one, asks for what v1 uses");
}

// ---- wol.js ----------------------------------------------------------------------------
{
  for (const text of ["A8:23:FE:C6:00:01", "a8-23-fe-c6-00-01", "a823fec60001", "a823.fec6.0001", "  a8:23:fe:c6:00:01 "]) assert.equal(normalizeMac(text), "a8:23:fe:c6:00:01", text);
  for (const text of ["", "a8:23:fe:c6:00", "a8:23:fe:c6:00:01:02", "a8:23-fe:c6:00:01", "zz:23:fe:c6:00:01", "00:00:00:00:00:00", "ff:ff:ff:ff:ff:ff", null, undefined]) assert.equal(normalizeMac(text), null, String(text));

  const packet = magicPacket("a8:23:fe:c6:00:01");
  assert.equal(packet.length, 102);
  assert.ok(packet.subarray(0, 6).equals(Buffer.alloc(6, 0xff)));
  for (let i = 0; i < 16; i++) assert.equal(packet.subarray(6 + i * 6, 12 + i * 6).toString("hex"), "a823fec60001", `copy ${i}`);
  assert.throws(() => magicPacket("nope"));

  assert.equal(directedBroadcast("192.168.1.50", "255.255.255.0"), "192.168.1.255");
  assert.equal(directedBroadcast("10.1.2.3", "255.255.0.0"), "10.1.255.255");
  assert.equal(directedBroadcast("192.168.68.61", "255.255.252.0"), "192.168.71.255");
  assert.equal(directedBroadcast("10.0.0.5", "255.255.255.255"), null, "a single host");
  assert.equal(directedBroadcast("fe80::1", "ffff::"), null);

  const nics = {
    Ethernet: [{ family: "IPv4", address: "192.168.68.61", netmask: "255.255.252.0", internal: false }, { family: "IPv6", address: "fe80::1", netmask: "ffff:ffff:ffff:ffff::", internal: false }],
    "vEthernet (WSL)": [{ family: "IPv4", address: "172.24.32.1", netmask: "255.255.240.0", internal: false }],
    Loopback: [{ family: "IPv4", address: "127.0.0.1", netmask: "255.0.0.0", internal: true }],
  };
  const targets = wakeTargets("192.168.68.50", nics).map((t) => t.address);
  assert.deepEqual(targets, ["255.255.255.255", "192.168.71.255", "172.24.47.255", "192.168.68.50"], "limited broadcast, every network's broadcast, the TV; no loopback, no IPv6");
  assert.ok(wakeTargets("192.168.68.50", nics).every((t) => t.port === 9));
  assert.deepEqual(wakeTargets("lgtv.local", {}).map((t) => t.address), ["255.255.255.255"], "a host name is not an address to send to");

  // Real packets, over loopback.
  const rx = dgram.createSocket("udp4");
  const got = [];
  rx.on("message", (m) => got.push(m));
  await new Promise((r) => rx.bind(0, "127.0.0.1", r));
  const result = await wake(["a8:23:fe:c6:00:01", "a8:23:fe:c6:00:02"], [{ address: "127.0.0.1", port: rx.address().port }], { rounds: 2, gapMs: 5 });
  await new Promise((r) => setTimeout(r, 50));
  rx.close();
  assert.equal(result.sent, 4, "2 rounds × 2 MACs");
  assert.equal(got.length, 4);
  assert.ok(got.every((m) => m.length === 102));
  await assert.rejects(wake([], [{ address: "127.0.0.1", port: 9 }]), { code: "NO_MAC" });
  console.log("ok  wol: MAC spellings, the packet, where it goes (also on a multi-homed PC), sent for real");
}

// ---- tv.js: addresses and readings --------------------------------------------------------
{
  assert.deepEqual(parseAddress("192.168.1.50"), { host: "192.168.1.50", port: 3001 });
  assert.deepEqual(parseAddress(" 192.168.1.50:4001 "), { host: "192.168.1.50", port: 4001 });
  assert.deepEqual(parseAddress(""), { host: null, port: 3001 });
  assert.deepEqual(parseAddress("http://192.168.1.50"), { host: null, port: 3001 }, "not a bare address");
  assert.deepEqual(parseAddress("tv:99999"), { host: "tv", port: 3001 }, "no such port");
  assert.equal(normalizeAddress("192.168.1.50:3001"), "192.168.1.50");
  assert.equal(normalizeAddress("127.0.0.1:4100"), "127.0.0.1:4100");
  assert.equal(normalizeAddress("  "), null);

  const on = (state, processing, appId) => isOnByPower(state === undefined ? null : { state, processing }, appId);
  assert.equal(on("Active"), true);
  assert.equal(on("Screen Off"), true, "the screen is off, the TV is not: sound still plays");
  assert.equal(on("Active Standby"), false, "Quick Start+: connected but off");
  assert.equal(on("Suspend"), false);
  assert.equal(on("Power Off"), false);
  assert.equal(on("Active", "Request Power Off"), false, "a shutdown is announced while the state still says Active");
  assert.equal(on("Active", "Prepare Active Standby"), false);
  assert.equal(on("Active", "Request Screen Saver"), true);
  assert.equal(on(null), false, "a power reading without a state");
  assert.equal(on(undefined, undefined, "com.webos.app.hdmi1"), true, "no power reading at all: on while an app is in front");
  assert.equal(on(undefined, undefined, null), false);

  assert.deepEqual(parseVolume({ volumeStatus: { volume: 14, muteStatus: true, soundOutput: "tv_speaker" } }), { level: 14, muted: true, soundOutput: "tv_speaker" }, "newer webOS");
  assert.deepEqual(parseVolume({ volume: 9, muted: false, scenario: "mastervolume_tv_speaker" }), { level: 9, muted: false }, "older webOS");
  assert.deepEqual(parseVolume({ mute: true }), { muted: true }, "audio/getStatus");
  assert.deepEqual(parseVolume({ volumeStatus: { volume: "x" } }), {}, "no number, no level");
  assert.deepEqual(parseVolume(null), {});
  assert.deepEqual(parseVolume({ volumeStatus: { volume: 25, soundOutput: "external_optical", volumeSyncable: false } }), { level: 25, soundOutput: "external_optical", syncable: false }, "webOS 22+ says whether the device follows");
  assert.deepEqual(parseVolume({ volume: 9, supportvolume: true }), { level: 9, syncable: true }, "webOS 4 calls it supportvolume");

  // canSetVolume: whether turning the dial can change what you hear
  assert.equal(canSetVolume({ soundOutput: "tv_speaker" }), true);
  assert.equal(canSetVolume({ soundOutput: null }), true, "no output named: the TV's speaker, as on older webOS");
  assert.equal(canSetVolume({ soundOutput: "external_optical", syncable: false }), false, "an amplifier on optical");
  assert.equal(canSetVolume({ soundOutput: "tv_external_speaker", syncable: false }), true, "the TV's speaker is part of it, and that one follows");
  assert.equal(canSetVolume({ soundOutput: "external_arc", syncable: true }), true, "an LG soundbar that follows");
  assert.equal(canSetVolume({ soundOutput: "external_optical" }), true, "a firmware that doesn't say: try");
  assert.equal(canSetVolume({ soundOutput: "external_optical" }, new Set(["external_optical"])), false, "until the TV turns a request down");
  assert.equal(canSetVolume({ soundOutput: "tv_speaker" }, new Set(["external_optical"])), true, "per output");
  assert.equal(canSetVolume(null), false);

  assert.equal(inputAppId("HDMI_2"), "com.webos.app.hdmi2");
  assert.equal(inputAppId("HDMI_2", [{ id: "HDMI_2", appId: "com.webos.app.hdmi2-custom" }]), "com.webos.app.hdmi2-custom", "the TV's own list wins");

  assert.equal(backoffMs(0), 1000);
  for (let i = 1; i < 20; i++) assert.ok(backoffMs(i) >= backoffMs(i - 1), "never shorter");
  assert.equal(backoffMs(50), 30000, "at most 30 s");

  assert.throws(() => parseResponse({ type: "error", error: "404 no such service or method" }, "x/y"), { code: "NOT_FOUND" });
  assert.throws(() => parseResponse({ type: "error", error: "401 insufficient permissions" }, "x/y"), { code: "FAILED" });
  assert.throws(() => parseResponse({ type: "response", payload: { returnValue: false, errorText: "nope" } }, "x/y"), { code: "FAILED", message: "x/y: nope" });
  assert.deepEqual(parseResponse({ type: "response", payload: { returnValue: true, a: 1 } }, "x/y"), { returnValue: true, a: 1 });
  console.log("ok  tv: addresses, power rules (Quick Start+, announced shutdowns), both volume shapes, input apps, backoff, answers");
}

// ---- faces.js and strip.js: what the deck shows ------------------------------------------
{
  const now = 50_000;
  const tv = (over = {}) => ({ configured: true, paired: true, isOn: true, online: true, appId: "com.webos.app.hdmi1", inputs: null, volume: { level: 20, muted: false, soundOutput: "tv_speaker" }, pairing: null, waking: null, problem: null, now, ...over });
  const pairing = { startedAt: now - 30_000, until: now + 90_000 };
  const waking = { startedAt: now - 10_000, until: now + 30_000 };

  assert.equal(progressOf(pairing, now), 0.25);
  assert.equal(progressOf({ startedAt: 0, until: 0 }, 5), 1);
  assert.equal(progressOf(null, now), 0);

  const power = (s, k) => {
    const f = powerFace(s, k);
    return `${f.label}/${f.mode}`;
  };
  assert.equal(power(tv({ configured: false, paired: false })), "Set up/idle");
  assert.equal(power(tv({ paired: false, isOn: false })), "Pair TV/idle");
  assert.equal(power(tv({ paired: false, pairing }), { pairingHere: true }), "Allow on TV/pending");
  assert.equal(power(tv({ paired: false, pairing }), { pairingHere: false }), "Pair TV/idle", "the prompt shows on the key that asked for it");
  assert.equal(power(tv()), "On/on");
  assert.equal(power(tv({ isOn: false })), "Standby/standby");
  assert.equal(power(tv({ isOn: false, waking })), "Waking…/pending");
  assert.equal(power(tv({ isOn: false, problem: { code: "WAKE_TIMEOUT" } })), "Offline/offline");
  assert.equal(power(tv(), { flash: { kind: "paired", until: now + 1 } }), "Paired/on");
  assert.equal(power(tv(), { flash: { kind: "paired", until: now } }), "On/on", "a flash ends");
  assert.equal(power(tv({ paired: false }), { flash: { kind: "pairFailed", until: now + 1 } }), "Pair failed/error");
  assert.equal(powerFace(tv({ isOn: false, waking }), {}).progress, 0.25);

  const laptop = { input: "HDMI_1", label: "Laptop", glyph: "laptop" };
  const ps5 = { input: "HDMI_2", label: "PS5", glyph: "gamepad" };
  const input = (s, settings, k) => {
    const f = inputFace(s, settings, k);
    return `${f.label}/${f.sub}/${f.mode}`;
  };
  assert.equal(input(tv(), laptop), "Laptop/HDMI 1/active", "on screen");
  assert.equal(input(tv(), ps5), "PS5/HDMI 2/idle");
  assert.equal(input(tv({ appId: "youtube.leanback.v4" }), laptop), "Laptop/HDMI 1/idle", "an app in front: no input is");
  assert.equal(input(tv(), ps5, { claim: { input: "HDMI_2", until: now + 1 } }), "PS5/HDMI 2/active", "pressed: lit before the TV says so");
  assert.equal(input(tv(), laptop, { claim: { input: "HDMI_2", until: now + 1 } }), "Laptop/HDMI 1/idle", "and the other one goes dark at once");
  assert.equal(input(tv(), laptop, { claim: { input: "HDMI_2", until: now } }), "Laptop/HDMI 1/active", "after the claim, the TV's word");
  assert.equal(input(tv({ isOn: false }), ps5), "PS5/HDMI 2/standby");
  assert.equal(input(tv({ isOn: false, waking }), ps5, { wakingHere: true }), "Waking…/HDMI 2/pending");
  assert.equal(input(tv({ isOn: false, waking }), laptop, { wakingHere: false }), "Laptop/HDMI 1/standby", "only the key that was pressed says Waking");
  assert.equal(input(tv({ paired: false }), ps5), "PS5/HDMI 2/standby");
  assert.equal(input(tv({ paired: false, pairing }), ps5, { pairingHere: true }), "Allow on TV/HDMI 2/pending");
  assert.equal(input(tv({ inputs: [{ id: "HDMI_1", appId: "com.webos.app.hdmi1x" }], appId: "com.webos.app.hdmi1x" }), laptop), "Laptop/HDMI 1/active", "by the TV's own app id");

  assert.deepEqual(inputSettings({}), { input: "HDMI_1", glyph: "hdmi", label: "HDMI 1", tag: "HDMI 1" });
  assert.deepEqual(inputSettings({ input: "HDMI_3", label: "  ", glyph: "rocket" }), { input: "HDMI_3", glyph: "hdmi", label: "HDMI 3", tag: "HDMI 3" });
  assert.equal(inputSettings({ input: "HDMI_1; drop table" }).input, "HDMI_1", "a setting that is no input id");

  const strip = (s, k) => {
    const f = volumeFeedback(s, k);
    return `${f.value.value}|${f.sub.value}|${f.indicator.enabled === false ? "-" : f.indicator.value}`;
  };
  assert.equal(strip(tv({ configured: false, paired: false })), "Set up|Add the TV's IP address|-");
  assert.equal(strip(tv({ paired: false })), "Pair|Press to pair|-");
  assert.equal(strip(tv({ paired: false, pairing }), { pairingHere: true }), "Allow|on the TV|-");
  assert.equal(strip(tv({ isOn: false })), "Off|TV is off|-");
  assert.equal(strip(tv({ isOn: false, waking })), "Waking…||-");
  assert.equal(strip(tv()), "20||20");
  assert.equal(strip(tv({ volume: { level: 20, muted: true } })), "Muted||20");
  assert.equal(strip(tv({ volume: { level: 18, muted: false, soundOutput: "external_optical" } })), "18|Optical out|18", "optical, nothing known against it yet");
  assert.equal(strip(tv({ volume: { level: 18, muted: true, soundOutput: "external_optical", adjustable: false } })), "Optical out|Set it on the amp|-", "a device that doesn't follow the TV: no level, no Muted");
  assert.equal(strip(tv({ volume: { level: 18, soundOutput: "external_optical", adjustable: false } }), { claim: { level: 19, until: now + 1 } }), "Optical out|Set it on the amp|-", "not even while turning");
  assert.equal(strip(tv({ volume: { level: 18, soundOutput: "external_arc", adjustable: false } })), "HDMI ARC|Set it on the amp|-");
  const iconFor = (soundOutput) => volumeFeedback(tv({ volume: { level: 18, soundOutput, adjustable: false } })).icon;
  assert.notEqual(iconFor("external_optical"), iconFor("external_arc"), "the optical symbol for optical, the speaker for the rest");
  assert.equal(strip(tv({ volume: null })), "—||-", "on, but no reading yet");
  assert.equal(strip(tv(), { claim: { level: 31, until: now + 1 } }), "31||31", "what was turned, before the TV confirms it");
  assert.equal(volumeFeedback(tv(), { claim: { level: 31, until: now + 1 } }).value.color, "#3CD3F7", "drawn cyan while turning");
  assert.equal(volumeFeedback(tv()).value.color, "#F1F4F8");
  assert.equal(strip(tv(), { claim: { muted: true, until: now + 1 } }), "Muted||20");
  assert.equal(strip(tv(), { claim: { level: 31, until: now } }), "20||20", "a claim ends");
  assert.equal(soundOutputLabel("tv_speaker"), "");
  assert.equal(soundOutputLabel("external_arc"), "HDMI ARC");
  assert.equal(soundOutputLabel("some_new_output"), "Some new output");
  console.log("ok  faces and strip: every state of Power, Input and the dial, claims and flashes");
}

// ---- The settings panels and the manifest ------------------------------------------------
{
  const section = (html) => html.slice(html.indexOf("<!-- tv:start"), html.indexOf("<!-- tv:end -->"));
  const key = await readFile(plugin("ui/key.html"), "utf8");
  const volume = await readFile(plugin("ui/volume.html"), "utf8");
  assert.ok(section(key).length > 200);
  assert.equal(section(key), section(volume), "the TV section is the same in both panels");

  const manifest = JSON.parse(await readFile(plugin("manifest.json"), "utf8"));
  const source = await readFile(plugin("bin/plugin.js"), "utf8");
  for (const action of manifest.Actions) {
    const suffix = action.UUID.split(".").pop();
    assert.ok(action.UUID.startsWith(`${manifest.UUID}.`));
    assert.ok(source.includes("`${PLUGIN_UUID}." + suffix + "`"), `plugin.js knows ${action.UUID}`);
  }
  assert.match(source, new RegExp(`const PLUGIN_UUID = "${manifest.UUID}"`));
  const pkg = JSON.parse(await readFile(plugin("package.json"), "utf8"));
  assert.equal(`${pkg.version}.0`, manifest.Version, "package.json and manifest.json have the same version");
  console.log("ok  panels share one TV section; manifest, plugin.js and package.json agree");
}
