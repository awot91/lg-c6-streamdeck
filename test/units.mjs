// The small parts on their own: the registration message, Wake-on-LAN, address and reading
// parsers, and what the keys and the strip show in each situation. Run: node test/units.mjs

import assert from "node:assert/strict";
import dgram from "node:dgram";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { BUTTON_NAMES, buttonFrame, channelAddresses } from "../com.awot.lg-c6.sdPlugin/bin/buttons.js";
import {
  COMMON_APPS,
  INPUT_GLYPHS,
  REMOTE_BUTTONS,
  TURN_MS,
  appFace,
  appSettings,
  buttonFace,
  buttonSettings,
  inputFace,
  inputSettings,
  pageFace,
  pageSettings,
  powerFace,
  screenFace,
  turnOf,
} from "../com.awot.lg-c6.sdPlugin/bin/faces.js";
import { GLYPH_NAMES } from "../com.awot.lg-c6.sdPlugin/bin/glyphs.js";
import { fitLabel } from "../com.awot.lg-c6.sdPlugin/bin/key-image.js";
import { stripOf } from "../com.awot.lg-c6.sdPlugin/bin/strip-image.js";
import { fit, measure, textMarkup } from "../com.awot.lg-c6.sdPlugin/bin/text.js";
import { REMOTE_PAGE, REMOTE_PROFILE, REMOTE_PROFILE_NAME } from "../com.awot.lg-c6.sdPlugin/bin/remote-page.js";
import { SOUND_ROUTES, soundRequest, summarizeSoundTest, testTarget } from "../com.awot.lg-c6.sdPlugin/bin/sound.js";
import { PERMISSIONS, registrationMessage } from "../com.awot.lg-c6.sdPlugin/bin/registration.js";
import { parseResponse } from "../com.awot.lg-c6.sdPlugin/bin/ssap.js";
import { inputDialFeedback, navigateFeedback, playbackFeedback, soundOutputLabel, volumeFeedback } from "../com.awot.lg-c6.sdPlugin/bin/strip.js";
import { backoffMs, canSetVolume, inputAppId, isOnByPower, normalizeAddress, parseAddress, parseApps, parsePlayState, parseVolume } from "../com.awot.lg-c6.sdPlugin/bin/tv.js";
import { directedBroadcast, magicPacket, normalizeMac, wake, wakeTargets } from "../com.awot.lg-c6.sdPlugin/bin/wol.js";
import { NO_PAGE, PAGE_ID, PLUS_MODEL, PROFILE_ID, buildProfile, unzip } from "./make-profile.mjs";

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
  // v1.1: webOS 26 hands the button channel only to a pairing that asked for both of these.
  for (const p of ["CONTROL_MOUSE_AND_KEYBOARD", "CONTROL_INPUT_TEXT", "CONTROL_TV_SCREEN", "READ_INSTALLED_APPS"]) assert.ok(PERMISSIONS.includes(p), p);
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

  assert.equal(turnOf(0), 0);
  assert.equal(turnOf(TURN_MS / 4), 0.25);
  assert.equal(turnOf(TURN_MS * 3 + TURN_MS / 2), 0.5, "round and round");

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
  assert.equal(powerFace(tv({ isOn: false, waking }), {}).turn, turnOf(now), "the ring turns while waking");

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

  assert.deepEqual(inputSettings({}), { input: "HDMI_1", glyph: "hdmi", label: "HDMI 1", sound: "", tag: "HDMI 1" });
  assert.deepEqual(inputSettings({ input: "HDMI_3", label: "  ", glyph: "rocket" }), { input: "HDMI_3", glyph: "hdmi", label: "HDMI 3", sound: "", tag: "HDMI 3" });
  assert.equal(inputSettings({ input: "HDMI_1; drop table" }).input, "HDMI_1", "a setting that is no input id");

  // 1.2: one symbol list for every Input key, and the sound an Input key can set.
  assert.deepEqual(INPUT_GLYPHS, ["hdmi", "laptop", "pc", "gamepad", "arcade", "box"]);
  for (const g of INPUT_GLYPHS) assert.ok(GLYPH_NAMES.includes(g), `${g} is drawn`);
  assert.equal(inputSettings({ sound: "tv_speaker" }).sound, "tv_speaker");
  assert.equal(inputSettings({ sound: "external_optical" }).sound, "external_optical");
  for (const other of ["leave", "", "external_arc", null, 3]) assert.equal(inputSettings({ sound: other }).sound, "", `${other}: leave the sound`);
  const game = { input: "HDMI_2", label: "Game", glyph: "arcade", sound: "tv_speaker" };
  const onHdmi2 = (soundOutput, over) => tv({ appId: "com.webos.app.hdmi2", volume: { level: 20, muted: false, soundOutput }, ...over });
  assert.equal(input(onHdmi2("tv_speaker"), game), "Game/HDMI 2/active", "input and sound both there: lit");
  assert.equal(input(onHdmi2("external_optical"), game), "Game/HDMI 2/idle", "the input but not the sound: not lit");
  assert.equal(input(tv({ volume: { level: 20, soundOutput: "tv_speaker" } }), game), "Game/HDMI 2/idle", "the sound but not the input: not lit");
  assert.equal(input(onHdmi2(null), game), "Game/HDMI 2/idle", "the sound not known: not lit");
  assert.equal(input(onHdmi2("external_optical"), game, { soundClaim: { output: "tv_speaker", until: now + 1 } }), "Game/HDMI 2/active", "pressed: lit before the TV says where its sound is");
  assert.equal(input(onHdmi2("external_optical"), game, { soundClaim: { output: "tv_speaker", until: now } }), "Game/HDMI 2/idle", "after the claim, the TV's word");
  assert.equal(input(onHdmi2("external_optical"), { ...game, sound: "leave" }), "Game/HDMI 2/active", "a key that leaves the sound: the input is enough");

  // The strip is one image; its record says what it shows (strip-image.js).
  const shown = (fb) => stripOf(fb.canvas);
  const strip = (s, k) => {
    const r = shown(volumeFeedback(s, k));
    return `${r.value}|${r.sub}|${r.note}|${r.bar ?? "-"}`;
  };
  assert.equal(strip(tv({ configured: false, paired: false })), "Set up|Enter the TV’s IP||-");
  assert.equal(strip(tv({ paired: false })), "Pair|Press to pair||-");
  assert.equal(strip(tv({ paired: false, pairing }), { pairingHere: true }), "Allow|on the TV||-");
  assert.equal(strip(tv({ isOn: false })), "Off|TV is off||-");
  assert.equal(strip(tv({ isOn: false, waking })), "Waking…|||-");
  assert.equal(strip(tv()), "20|||20");
  assert.equal(strip(tv({ volume: { level: 20, muted: true } })), "Muted|||20");
  assert.equal(strip(tv({ volume: { level: 18, muted: false, soundOutput: "external_optical" } })), "18||Optical|18", "optical, nothing known against it yet: said beside the header");
  assert.equal(strip(tv({ volume: { level: 18, muted: true, soundOutput: "external_optical", adjustable: false } })), "Optical out|Set it on the amp||-", "a device that doesn't follow the TV: no level, no Muted");
  assert.equal(strip(tv({ volume: { level: 18, soundOutput: "external_optical", adjustable: false } }), { claim: { level: 19, until: now + 1 } }), "Optical out|Set it on the amp||-", "not even while turning");
  assert.equal(strip(tv({ volume: { level: 18, soundOutput: "external_arc", adjustable: false } })), "HDMI ARC|Set it on the amp||-");
  const glyphFor = (soundOutput) => shown(volumeFeedback(tv({ volume: { level: 18, soundOutput, adjustable: false } }))).glyph;
  assert.equal(glyphFor("external_optical"), "optical", "the optical plug for optical");
  assert.equal(glyphFor("external_arc"), "volume", "the speaker for the rest");
  assert.equal(strip(tv({ volume: null })), "—|||-", "on, but no reading yet");
  assert.equal(strip(tv(), { claim: { level: 31, until: now + 1 } }), "31|||31", "what was turned, before the TV confirms it");
  assert.equal(shown(volumeFeedback(tv(), { claim: { level: 31, until: now + 1 } })).tone, "live", "drawn cyan while turning");
  assert.equal(shown(volumeFeedback(tv())).tone, "idle");
  assert.equal(shown(volumeFeedback(tv({ volume: { level: 20, muted: true } }))).tone, "muted", "Muted in red");
  assert.equal(shown(volumeFeedback(tv({ isOn: false }))).tone, "off");
  assert.equal(strip(tv(), { claim: { muted: true, until: now + 1 } }), "Muted|||20");
  assert.equal(strip(tv(), { claim: { level: 31, until: now } }), "20|||20", "a claim ends");
  assert.equal(strip(tv({ volume: { level: 9, soundOutput: "external_arc" } })), "9||HDMI ARC|9");
  assert.equal(strip(tv({ volume: { level: 9, soundOutput: "headphone" } })), "9||Headphones|9", "beside the header in sentence case, there is room for Headphones (1.3)");
  assert.equal(strip(tv({ volume: { level: 9, soundOutput: "some_new_output" } })), "9|||9", "a name that doesn't fit beside the header is left out, not cut");
  assert.equal(soundOutputLabel("tv_speaker"), "");
  assert.equal(soundOutputLabel("external_arc"), "HDMI ARC");
  assert.equal(soundOutputLabel("some_new_output"), "Some new output");
  console.log("ok  faces and strip: every state of Power, Input and the dial, claims and flashes");
}

// ---- The settings panels and the manifest ------------------------------------------------
{
  const section = (html) => html.slice(html.indexOf("<!-- tv:start"), html.indexOf("<!-- tv:end -->"));
  const key = await readFile(plugin("ui/key.html"), "utf8");
  const volume = await readFile(plugin("ui/dial.html"), "utf8");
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
  for (const action of manifest.Actions) {
    const suffix = action.UUID.split(".").pop();
    const panel = await readFile(plugin(action.PropertyInspectorPath), "utf8");
    assert.ok(panel.includes(`data-for="${suffix}"`), `${action.PropertyInspectorPath} has a section for ${suffix}`);
    if (action.Encoder) assert.equal(action.Encoder.layout, "layouts/strip.json", `${action.Name}: the strip is one image`);
  }
  const layout = JSON.parse(await readFile(plugin("layouts/strip.json"), "utf8"));
  assert.deepEqual(layout.items.map((i) => [i.key, i.type, i.rect.join(" ")]), [["canvas", "pixmap", "0 0 200 100"]], "one image over the whole slice");
  const pkg = JSON.parse(await readFile(plugin("package.json"), "utf8"));
  assert.equal(`${pkg.version}.0`, manifest.Version, "package.json and manifest.json have the same version");
  console.log("ok  panels share one TV section; manifest, plugin.js and package.json agree");
}

// ---- v1.1: the button channel, the new keys and dials, the remote page -----------------
{
  assert.equal(buttonFrame("UP"), "type:button\nname:UP\n\n");
  assert.throws(() => buttonFrame("up"), /No such remote button/, "the TV would ignore it in silence");
  assert.throws(() => buttonFrame("UP\nname:HOME"), /No such remote button/);
  for (const name of Object.keys(REMOTE_BUTTONS)) if (name !== "PLAYPAUSE") assert.ok(BUTTON_NAMES.includes(name), name);
  assert.deepEqual(channelAddresses("wss://10.0.0.5:3001/resources/ab/netinput.pointer.sock", "wss://10.0.0.5:3001"), ["wss://10.0.0.5:3001/resources/ab/netinput.pointer.sock"]);
  assert.deepEqual(channelAddresses("ws://10.0.0.5:3000/resources/ab/netinput.pointer.sock", "wss://10.0.0.5:3001"), ["ws://10.0.0.5:3000/resources/ab/netinput.pointer.sock", "wss://10.0.0.5:3001/resources/ab/netinput.pointer.sock"], "asked over wss, a ws:// address gets its wss twin second");
  assert.deepEqual(channelAddresses("nonsense"), []);
  assert.deepEqual(channelAddresses(undefined), []);

  assert.deepEqual(
    parseApps({ launchPoints: [{ id: "netflix", title: "Netflix" }, { id: "com.webos.app.hdmi2", title: "HDMI 2" }, { id: "amazon", title: "" }, { id: "netflix", title: "Again" }, { title: "No id" }] }),
    [{ id: "amazon", title: "amazon" }, { id: "netflix", title: "Netflix" }],
    "no inputs, no duplicates, by title",
  );
  assert.deepEqual(parseApps(null), []);
  assert.equal(parsePlayState({ foregroundAppInfo: [{ appId: "netflix", playState: "Playing" }] }), "playing");
  assert.equal(parsePlayState({ foregroundAppInfo: [] }), null);
  assert.equal(parsePlayState({}), null);

  const now = 1_000_000;
  const tv = (over = {}) => ({ configured: true, paired: true, isOn: true, screenOff: false, appId: "netflix", apps: null, now, ...over });
  const face = (f) => `${f.glyph}/${f.label}/${f.mode}`;

  assert.equal(face(screenFace(tv())), "screen/Screen/idle");
  assert.equal(face(screenFace(tv({ screenOff: true }))), "screenOff/Screen off/on");
  assert.equal(face(screenFace(tv(), { screenClaim: { off: true, until: now + 1 } })), "screenOff/Screen off/on", "pressed: lit before the TV says so");
  assert.equal(face(screenFace(tv({ isOn: false }))), "screen/Screen/standby");

  assert.deepEqual(appSettings({ app: "netflix" }), { id: "netflix", label: "Netflix" }, "named from the common list");
  assert.deepEqual(appSettings({ app: "netflix", customApp: "cdp-30" }), { id: "cdp-30", label: "Plex" }, "a typed id wins");
  assert.deepEqual(appSettings({ app: "x.y", label: "Mine" }, [{ id: "x.y", title: "XY" }]), { id: "x.y", label: "Mine" });
  assert.deepEqual(appSettings({ app: "x.y" }, [{ id: "x.y", title: "XY" }]), { id: "x.y", label: "XY" }, "named as the TV names it");
  assert.equal(appSettings({ customApp: "bad id; rm" }).id, "", "no app id is that");
  assert.ok(COMMON_APPS.every((a) => appSettings({ app: a.id }).label === a.title));
  assert.equal(appSettings({ app: "amazon" }, [{ id: "amazon", title: "Amazon Prime Video" }]).label, "Prime Video", "the plugin's short name before the TV's long one");
  assert.equal(appSettings({ app: "amazon", label: "Amazon" }, [{ id: "amazon", title: "Amazon Prime Video" }]).label, "Amazon", "a typed label still wins");
  assert.equal(face(appFace(tv(), { app: "netflix" })), "apps/Netflix/active", "in front: lit");
  assert.equal(face(appFace(tv({ appId: "com.webos.app.hdmi1" }), { app: "netflix" })), "apps/Netflix/idle");
  assert.equal(face(appFace(tv({ isOn: false }), { app: "netflix" })), "apps/Netflix/standby");
  assert.equal(face(appFace(tv(), {})), "apps/Pick an app/idle");
  assert.equal(face(appFace(tv({ appId: "x" }), { app: "netflix" }, { appClaim: { id: "netflix", until: now + 1 } })), "apps/Netflix/active");

  assert.deepEqual(pageSettings({}), { to: "remote" });
  assert.equal(face(pageFace({})), "remote/Remote ›/idle");
  assert.equal(face(pageFace({ to: "tv" })), "tvback/‹ TV/idle");

  assert.deepEqual(buttonSettings({ button: "toString" }), { button: "HOME" }, "only its own choices");
  assert.equal(face(buttonFace(tv(), { button: "UP" })), "up//idle", "arrows are symbol only");
  assert.equal(face(buttonFace(tv(), { button: "ENTER" })), "ok//idle");
  assert.equal(face(buttonFace(tv(), { button: "QMENU" })), "sliders/Settings/idle");
  assert.equal(face(buttonFace(tv(), { button: "LEFT" }, { held: true })), "left//on", "lit while held");
  assert.equal(face(buttonFace(tv({ isOn: false }), { button: "BACK" })), "back/Back/standby");

  const strip = (f) => {
    const r = stripOf(f.canvas);
    return `${r.value}|${r.sub}`;
  };
  const tone = (f) => stripOf(f.canvas).tone;
  const choices = [
    { input: "HDMI_1", label: "Laptop", glyph: "laptop", tag: "HDMI 1", appId: "com.webos.app.hdmi1" },
    { input: "HDMI_2", label: "PS5", glyph: "gamepad", tag: "HDMI 2", appId: "com.webos.app.hdmi2" },
  ];
  assert.equal(strip(inputDialFeedback(tv({ appId: "com.webos.app.hdmi1" }), { choices })), "Laptop|HDMI 1", "at rest: what is on screen");
  assert.equal(strip(inputDialFeedback(tv(), { choices, browsing: { index: 1, until: now + 1 } })), "‹ PS5 ›|Press to switch");
  assert.equal(tone(inputDialFeedback(tv(), { choices, browsing: { index: 1, until: now + 1 } })), "pending", "browsing is amber");
  assert.equal(strip(inputDialFeedback(tv(), { choices, browsing: { index: 1, until: now } })), "An app|Turn to browse", "browsing ends");
  assert.equal(strip(inputDialFeedback(tv({ apps: [{ id: "netflix", title: "Netflix" }] }), { choices })), "Netflix|Turn to browse");
  const long = strip(inputDialFeedback(tv(), { choices: [{ input: "HDMI_3", label: "Streaming box in the den", glyph: "box", tag: "HDMI 3" }], browsing: { index: 0, until: now + 1 } }));
  assert.match(long, /^‹ Stream.*… ›\|Press to switch$/, `a long name is cut inside the arrows: ${long}`);
  assert.equal(strip(inputDialFeedback(tv({ isOn: false }), { choices })), "Off|TV is off");
  assert.equal(strip(inputDialFeedback(tv({ isOn: false }), { choices, browsing: { index: 0, until: now + 1 } })), "‹ Laptop ›|Press to switch", "browsing works while the TV is off");
  assert.equal(strip(inputDialFeedback(tv({ appId: "x" }), { choices, claim: { input: "HDMI_2", until: now + 1 } })), "PS5|HDMI 2", "switched: shown before the TV says so");
  assert.equal(strip(inputDialFeedback(tv({ paired: false }), { choices })), "Pair|Press to pair");
  assert.equal(strip(navigateFeedback(tv(), {})), "Left/Right|Press: OK");
  assert.equal(strip(navigateFeedback(tv(), { axis: "vertical" })), "Up/Down|Press: OK");
  assert.equal(tone(navigateFeedback(tv(), {}, { activeUntil: now + 1 })), "live", "just used: cyan");
  assert.equal(strip(navigateFeedback(tv({ isOn: false }), {})), "Off|TV is off");
  assert.equal(strip(playbackFeedback(tv())), "Play/Pause|Turn: seek");
  assert.equal(strip(playbackFeedback(tv({ configured: false }))), "Set up|Enter the TV’s IP");
  console.log("ok  v1.1: button frames, apps and play state, Screen, App, page and remote-button keys, three dials");
}

// ---- The remote page, as the profile that ships with the plugin ------------------------
{
  const dir = new URL("../com.awot.lg-c6.sdPlugin/", import.meta.url);
  const manifest = JSON.parse(await readFile(plugin("manifest.json"), "utf8"));
  assert.deepEqual(manifest.Profiles, [{ Name: REMOTE_PROFILE, DeviceType: 7, Readonly: false, DontAutoSwitchWhenInstalled: false, AutoInstall: false }], "listed for Stream Deck + under the name the Remote key asks for");
  const file = await readFile(plugin(`${REMOTE_PROFILE}.streamDeckProfile`));
  const built = await buildProfile(fileURLToPath(dir));
  assert.ok(Buffer.compare(file, built.bytes) === 0, "the committed profile is what make-profile.mjs writes");

  // The layout the Stream Deck app exports (7.2 to 7.6 checked): package.json, then the profile
  // inside Profiles/. 1.2.2's file lacked both, and the app made an empty profile of it.
  const entries = unzip(file);
  const root = `Profiles/${PROFILE_ID.toUpperCase()}.sdProfile`;
  const pageDir = `${root}/Profiles/${PAGE_ID.toUpperCase()}`;
  assert.deepEqual([...entries.keys()], ["package.json", "Profiles/", `${root}/`, `${root}/manifest.json`, `${root}/Profiles/`, `${pageDir}/`, `${pageDir}/Images/`, `${pageDir}/manifest.json`]);
  const pkg = JSON.parse(entries.get("package.json"));
  assert.deepEqual(Object.keys(pkg), ["AppVersion", "DeviceModel", "DeviceSettings", "FormatVersion", "OSType", "OSVersion", "RequiredPlugins"], "the app's own fields");
  assert.equal(pkg.FormatVersion, 1);
  assert.equal(pkg.DeviceModel, PLUS_MODEL);
  assert.deepEqual(pkg.RequiredPlugins, [manifest.UUID]);
  assert.match(pkg.AppVersion, /^7\.\d+\.\d+\.\d+$/);
  const top = JSON.parse(entries.get(`${root}/manifest.json`));
  assert.equal(top.Version, "3.0", "the version Stream Deck 7 reads");
  assert.equal(top.Name, REMOTE_PROFILE_NAME, "what the profile list shows");
  assert.equal(REMOTE_PROFILE, `profiles/${REMOTE_PROFILE_NAME}`, "a new path from 1.2.3 on, so the app installs the corrected file as a new profile");
  assert.equal(top.Device.Model, PLUS_MODEL);
  assert.deepEqual(top.Pages, { Current: NO_PAGE, Default: PAGE_ID, Pages: [PAGE_ID] }, "page ids in small letters, folders in capitals; the page is the default and the only one");
  const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(PROFILE_ID, uuid4);
  assert.match(PAGE_ID, uuid4);
  assert.notEqual(PROFILE_ID, "580908e2-6f79-4396-a4bc-0ed0455bf198", "not 1.2.2's id: the app keeps a profile whose id it has");

  const page = JSON.parse(entries.get(`${pageDir}/manifest.json`));
  const [keypad, encoder] = page.Controllers;
  assert.equal(keypad.Type, "Keypad");
  assert.equal(encoder.Type, "Encoder");
  const byUuid = new Map(manifest.Actions.map((a) => [a.UUID, a]));
  const ids = new Set();
  for (const [controller, group, positions] of [[keypad, "Keypad", ["0,0", "1,0", "2,0", "3,0", "0,1", "1,1", "2,1", "3,1"]], [encoder, "Encoder", ["0,0", "1,0", "2,0", "3,0"]]]) {
    assert.deepEqual(Object.keys(controller.Actions).sort(), [...positions].sort(), `every ${group} slot is filled`);
    for (const [at, a] of Object.entries(controller.Actions)) {
      assert.ok(byUuid.get(a.UUID)?.Controllers.includes(group), `${at}: ${a.UUID} is a ${group} action of this plugin`);
      assert.deepEqual(a.Plugin, { Name: manifest.Name, UUID: manifest.UUID, Version: manifest.Version });
      assert.match(a.ActionID, uuid4);
      assert.ok(!ids.has(a.ActionID), "ActionIDs are unique");
      ids.add(a.ActionID);
    }
  }
  // The layout is the design's: ‹ TV, Up, OK, Home over Left, Down, Right, Back; volume, two Navigates, Playback.
  const k = (at) => keypad.Actions[at];
  assert.deepEqual(pageSettings(k("0,0").Settings), { to: "tv" });
  assert.deepEqual(["1,0", "2,0", "3,0", "0,1", "1,1", "2,1", "3,1"].map((at) => buttonSettings(k(at).Settings).button), ["UP", "ENTER", "HOME", "LEFT", "DOWN", "RIGHT", "BACK"]);
  assert.deepEqual(["0,0", "1,0", "2,0", "3,0"].map((at) => encoder.Actions[at].UUID.split(".").pop()), ["volume", "navigate", "navigate", "playback"]);
  assert.deepEqual([encoder.Actions["1,0"].Settings.axis, encoder.Actions["2,0"].Settings.axis], ["horizontal", "vertical"]);
  assert.equal(Object.keys(REMOTE_PAGE.keys).length, 8);
  console.log("ok  the remote page profile: the layout the Stream Deck app exports, the design's keys and dials, all of them this plugin's");
}

// ---- The sound test (1.1.1) ---------------------------------------------------------------
{
  assert.deepEqual(SOUND_ROUTES.map((r) => r.id), ["direct", "settings", "alert", "alert-settings"]);
  assert.deepEqual(soundRequest("direct", "tv_speaker"), { uri: "com.webos.service.apiadapter/audio/changeSoundOutput", payload: { output: "tv_speaker" } });
  assert.deepEqual(soundRequest("settings", "external_optical"), { uri: "settings/setSystemSettings", payload: { category: "sound", settings: { soundOutput: "external_optical" } } });
  const alert = soundRequest("alert", "tv_speaker").alert;
  const luna = { uri: "luna://com.webos.service.apiadapter/audio/changeSoundOutput", params: { output: "tv_speaker" } };
  assert.deepEqual(alert.onclose, luna, "closing the alert runs the call");
  assert.deepEqual(alert.onfail, luna);
  assert.deepEqual(alert.buttons, [{ label: "", onClick: luna.uri, params: luna.params }]);
  assert.equal(soundRequest("alert-settings", "tv_speaker").alert.onclose.uri, "luna://com.webos.settingsservice/setSystemSettings");
  assert.throws(() => soundRequest("teleport", "tv_speaker"), /No such sound route/);
  assert.equal(testTarget("external_optical"), "tv_speaker");
  assert.equal(testTarget("tv_speaker"), "external_optical");
  assert.equal(testTarget("external_arc"), "tv_speaker");

  const works = summarizeSoundTest({
    before: "external_optical",
    target: "tv_speaker",
    results: [
      { route: "direct", ok: false, answer: "401 insufficient permissions" },
      { route: "settings", ok: false, answer: "accepted, but the sound stayed" },
      { route: "alert", ok: true, answer: "moved it to the TV speakers" },
    ],
    working: "alert",
    restored: true,
  });
  assert.equal(works.works, true);
  assert.equal(works.verdict, "Works on this TV, by the alert → sound service. The sound is back on optical.");
  assert.deepEqual(works.lines.map((l) => [l.route, l.ok, l.text]), [
    ["Sound service", false, "401 insufficient permissions"],
    ["Settings service", false, "accepted, but the sound stayed"],
    ["Alert → sound service", true, "moved it to the TV speakers"],
    ["Alert → settings service", null, "not needed"],
  ]);
  const none = summarizeSoundTest({ before: "tv_speaker", target: "external_optical", results: SOUND_ROUTES.map((r) => ({ route: r.id, ok: false, answer: "401 insufficient permissions" })), working: null, restored: null });
  assert.equal(none.works, false);
  assert.match(none.verdict, /^None of the four ways moved the sound/);
  assert.match(none.verdict, /stayed on the TV speakers\.$/);
  const unsure = summarizeSoundTest({ before: "external_optical", target: "tv_speaker", results: [{ route: "direct", ok: true, answer: "moved it to the TV speakers" }], working: "direct", restored: false });
  assert.match(unsure.verdict, /didn't confirm: check it\.$/, "never claims the sound is back without the TV's word");
  const stuck = summarizeSoundTest({ before: "external_optical", target: "tv_speaker", results: [{ route: "direct", ok: false, answer: "accepted, but the sound stayed" }], working: null, restored: false });
  assert.equal(stuck.works, false);
  assert.equal(stuck.verdict, "The sound moved to the TV speakers late, and no way put it back: set it to optical in the TV's sound settings.");
  console.log("ok  the sound test: the four ways and what is sent for each, the target, the verdict in words");
}

// ---- 1.2: words drawn as Geist outlines (text.js) ----------------------------------------
{
  const LABEL = { size: 20, weight: 600 };
  assert.ok(Math.abs(measure("Allow on TV", LABEL) - 112.5) < 0.1, `"Allow on TV" measures what Draft 2 says (${measure("Allow on TV", LABEL).toFixed(2)})`);
  assert.equal(fit("Allow on TV", 120, LABEL), "Allow on TV");
  assert.equal(fit("Living room", 120, LABEL), "Living room", "110.9 px: fits");
  assert.equal(fit("Living room streaming box", 120, LABEL), "Living…", "cut at a word (Living room… would be 124 px), no space before the ellipsis");
  assert.equal(fit("Supercalifragilistic", 120, LABEL).endsWith("…"), true, "one long word: cut within it");
  assert.ok(measure(fit("Supercalifragilistic", 120, LABEL), LABEL) <= 120);
  const VALUE = { size: 36, weight: 600, tabular: true };
  assert.equal(measure("11", VALUE), measure("88", VALUE), "the volume in tabular figures: the number doesn't jiggle");
  assert.notEqual(measure("11", { size: 36 }), measure("88", { size: 36 }), "(the font's own figures are proportional)");
  const drawn = textMarkup("PS5", "#FFFFFF", { x: 72, y: 116, anchor: "middle", ...LABEL });
  assert.match(drawn, /^<path d="M[^"]+" fill="#FFFFFF"\/>$/, "outlines, not text");
  const other = textMarkup("ትግርኛ 🎮", "#FFFFFF", { x: 72, y: 116, anchor: "middle", ...LABEL });
  assert.match(other, /^<text [^>]*>ትግርኛ 🎮<\/text>$/, "characters Geist doesn't have: SVG text in the computer's font");
  assert.match(textMarkup(`A&B <"x">`, "#FFF", { x: 0, y: 0, size: 20, weight: 600 }), /^<path /, "markup characters are just letters");
  assert.match(textMarkup("😀 <b>", "#FFF", { x: 0, y: 0, size: 20 }), /&lt;b&gt;/, "and escaped in the fallback");
  assert.equal(textMarkup("   ", "#FFF", { x: 0, y: 0, size: 20 }), "", "nothing to draw");
  assert.equal(fitLabel("PlayStation"), "PlayStation", "110.6 px");
  assert.equal(fitLabel("PlayStation 5"), "PlayStatio…", "PlayStation… would be 125 px");
  assert.equal(fitLabel("Xbox Series X"), "Xbox…");
  assert.equal(fitLabel(""), "");
  console.log("ok  text: Geist's measures as in Draft 2, fitting with an ellipsis, tabular figures, outlines, a fallback for other scripts");
}
