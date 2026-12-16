// Draws docs/keys.png, the picture in the README: every key state and the dials' strips, made by
// the plugin's own drawing code (bin/key-image.js, bin/strip-image.js, bin/faces.js,
// bin/strip.js), so it shows exactly what the deck will.
//
//   node test/keys-sheet.mjs [output.png]

import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginDir = path.join(here, "..", "com.awot.lg-c6.sdPlugin");
const out = path.resolve(process.argv[2] ?? path.join(here, "..", "docs", "keys.png"));
const load = (file) => import(pathToFileURL(path.join(pluginDir, "bin", file)).href);
const { keySvg } = await load("key-image.js");
const { appFace, buttonFace, inputFace, pageFace, powerFace, screenFace } = await load("faces.js");
const { inputDialFeedback, navigateFeedback, playbackFeedback, volumeFeedback } = await load("strip.js");
const { Resvg } = createRequire(path.join(pluginDir, "package.json"))("@resvg/resvg-js");

const now = 1_000_000;
const tv = (over) => ({ configured: true, paired: true, isOn: true, online: true, appId: "com.webos.app.hdmi1", inputs: null, volume: { level: 24, muted: false, soundOutput: "tv_speaker", adjustable: true }, pairing: null, waking: null, problem: null, now, ...over });
const onHdmi2 = (soundOutput) => tv({ appId: "com.webos.app.hdmi2", volume: { level: 24, muted: false, soundOutput, adjustable: true } });
const laptop = { input: "HDMI_1", label: "Laptop", glyph: "laptop" };
const ps5 = { input: "HDMI_2", label: "PS5", glyph: "gamepad" };
const game = { input: "HDMI_2", label: "Game", glyph: "arcade", sound: "tv_speaker" };
const at = (turn) => now - (now % 1200) + turn * 1200; // a moment when the working ring has turned that far

const rows = [
  {
    title: "Power",
    keys: [
      ["On", powerFace(tv())],
      ["Standby", powerFace(tv({ isOn: false, online: false }))],
      ["Waking", powerFace(tv({ isOn: false, waking: { startedAt: now - 15000, until: now + 25000 }, now: at(0.05) }))],
      ["Offline", powerFace(tv({ isOn: false, online: false, problem: { code: "WAKE_TIMEOUT" } }))],
    ],
  },
  {
    title: "Pairing",
    keys: [
      ["Set up", powerFace(tv({ configured: false, paired: false }))],
      ["Not paired", powerFace(tv({ paired: false }))],
      ["Prompt on TV", powerFace(tv({ paired: false, pairing: { startedAt: now - 40000, until: now + 80000 }, now: at(0.55) }), { pairingHere: true })],
      ["Paired", powerFace(tv(), { flash: { kind: "paired", until: now + 1 } })],
      ["Failed", powerFace(tv({ paired: false }), { flash: { kind: "pairFailed", until: now + 1 } })],
    ],
  },
  {
    title: "Inputs: the input, and the sound if you choose",
    keys: [
      ["On screen", inputFace(tv(), laptop)],
      ["Ready", inputFace(tv(), ps5)],
      ["HDMI 2 + speakers", inputFace(onHdmi2("tv_speaker"), game)],
      ["Sound elsewhere", inputFace(onHdmi2("external_optical"), game)],
      ["Pressed, TV off", inputFace(tv({ isOn: false, waking: { startedAt: now - 10000, until: now + 30000 }, now: at(0.3) }), game, { wakingHere: true })],
    ],
  },
  {
    title: "Screen, apps, the remote page",
    keys: [
      ["Screen on", screenFace(tv())],
      ["Panel off", screenFace(tv({ screenOff: true }))],
      ["App, ready", appFace(tv(), { app: "youtube.leanback.v4" })],
      ["App, in front", appFace(tv({ appId: "youtube.leanback.v4" }), { app: "youtube.leanback.v4" })],
      ["To page 2", pageFace({ to: "remote" })],
    ],
  },
  {
    title: "Page 2: the remote",
    keys: [
      ["To page 1", pageFace({ to: "tv" })],
      ["Up", buttonFace(tv(), { button: "UP" })],
      ["OK", buttonFace(tv(), { button: "ENTER" })],
      ["Home", buttonFace(tv(), { button: "HOME" })],
      ["Back", buttonFace(tv(), { button: "BACK" })],
    ],
  },
  {
    title: "More remote buttons",
    keys: [
      ["Left", buttonFace(tv(), { button: "LEFT" })],
      ["Down, held", buttonFace(tv(), { button: "DOWN" }, { held: true })],
      ["Right", buttonFace(tv(), { button: "RIGHT" })],
      ["Quick settings", buttonFace(tv(), { button: "QMENU" })],
      ["Play or pause", buttonFace(tv(), { button: "PLAYPAUSE" })],
    ],
  },
];

const choices = [
  { input: "HDMI_1", label: "Laptop", glyph: "laptop", tag: "HDMI 1", appId: "com.webos.app.hdmi1" },
  { input: "HDMI_2", label: "Game", glyph: "arcade", tag: "HDMI 2", appId: "com.webos.app.hdmi2" },
];
const stripRows = [
  {
    title: "TV Volume dial (touch strip)",
    strips: [
      ["Resting", volumeFeedback(tv())],
      ["Turning", volumeFeedback(tv(), { claim: { level: 31, until: now + 1000 } })],
      ["Muted", volumeFeedback(tv({ volume: { level: 31, muted: true, soundOutput: "tv_speaker", adjustable: true } }))],
      ["Sound on optical", volumeFeedback(tv({ volume: { level: 18, muted: false, soundOutput: "external_optical", adjustable: false } }))],
    ],
  },
  {
    title: "The other dials",
    strips: [
      ["Browse Inputs", inputDialFeedback(tv(), { choices })],
      ["Browsing", inputDialFeedback(tv(), { choices, browsing: { index: 1, until: now + 1000 } })],
      ["Navigate", navigateFeedback(tv(), { axis: "horizontal" })],
      ["Playback", playbackFeedback(tv())],
    ],
  },
];

const KEY = 144;
const GAP = 28;
const PAD = 48;
const LABEL_H = 34;
const ROW_TITLE = 40;
const STRIP_W = 200; // a slice at its real size, like the keys
const STRIP_H = 100;
const font = "Geist";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// Each picture goes in as a nested <svg>, with its gradient ids made its own: in one document,
// every key would otherwise take the first key's gradients.
let nested = 0;
function picture(svg, x, y, w, h) {
  const n = ++nested;
  return svg
    .replace(/^<svg [^>]*viewBox="([^"]+)">/, (_m, viewBox) => `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${viewBox}">`)
    .replace(/id="([A-Za-z]+)"/g, `id="$1-${n}"`)
    .replace(/url\(#([A-Za-z]+)\)/g, `url(#$1-${n})`);
}
const stripSvg = (feedback) => Buffer.from(feedback.canvas.split(",")[1], "base64").toString("utf8");
const caption = (text, x, y) => `<text x="${x}" y="${y}" text-anchor="middle" font-family="${font}" font-size="13" font-weight="500" fill="#9AA3B2">${esc(text)}</text>`;
const heading = (text, y) => `<text x="${PAD}" y="${y}" font-family="${font}" font-size="15" font-weight="600" fill="#A3ACBA">${esc(text)}</text>`;

const width = PAD * 2 + 5 * KEY + 4 * GAP;
let y = PAD;
const body = [];
body.push(`<text x="${PAD}" y="${y + 20}" font-family="${font}" font-size="22" font-weight="600" fill="#F1F4F8">LG C6 for Stream Deck: what the keys show</text>`);
y += 52;
for (const row of rows) {
  body.push(heading(row.title, y + 18));
  y += ROW_TITLE;
  row.keys.forEach(([text, face], i) => {
    const x = PAD + i * (KEY + GAP);
    body.push(picture(keySvg(face), x, y, KEY, KEY));
    body.push(caption(text, x + KEY / 2, y + KEY + 22));
  });
  y += KEY + LABEL_H + 12;
}
const stripGap = (width - PAD * 2 - 4 * STRIP_W) / 3;
for (const row of stripRows) {
  body.push(heading(row.title, y + 18));
  y += ROW_TITLE;
  row.strips.forEach(([text, feedback], i) => {
    const x = PAD + i * (STRIP_W + stripGap);
    body.push(picture(stripSvg(feedback), x, y, STRIP_W, STRIP_H));
    body.push(caption(text, x + STRIP_W / 2, y + STRIP_H + 22));
  });
  y += STRIP_H + LABEL_H + 12;
}
y += PAD - 22;

const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y}" viewBox="0 0 ${width} ${y}"><rect width="${width}" height="${y}" fill="#0E1013"/>${body.join("")}</svg>`;
const fontFiles = ["Geist-SemiBold.ttf", "Geist-Medium.ttf"].map((f) => path.join(pluginDir, "fonts", f));
const png = new Resvg(sheet, { fitTo: { mode: "width", value: width }, font: { fontFiles, loadSystemFonts: false, defaultFontFamily: "Geist" } }).render().asPng();
await writeFile(out, png);
console.log(`wrote ${path.relative(process.cwd(), out)} (${width} × ${y})`);
