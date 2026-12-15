// Draws docs/keys.png, the picture in the README: every key state and the volume strip, made
// by the plugin's own drawing code (bin/key-image.js, bin/faces.js, bin/strip.js). The strip is
// drawn by the Stream Deck app from layouts/volume.json; here it is imitated from the same
// layout and the same values, close enough to show what it says.
//
//   node test/keys-sheet.mjs [output.png]

import { readFile, writeFile } from "node:fs/promises";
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
const readLayout = async (name) => JSON.parse(await readFile(path.join(pluginDir, "layouts", `${name}.json`), "utf8"));
const layouts = { volume: await readLayout("volume"), input: await readLayout("input"), navigate: await readLayout("navigate"), playback: await readLayout("playback") };
const { Resvg } = createRequire(path.join(pluginDir, "package.json"))("@resvg/resvg-js");

const now = 1_000_000;
const tv = (over) => ({ configured: true, paired: true, isOn: true, online: true, appId: "com.webos.app.hdmi1", inputs: null, volume: { level: 24, muted: false, soundOutput: "tv_speaker" }, pairing: null, waking: null, problem: null, now, ...over });
const laptop = { input: "HDMI_1", label: "Laptop", glyph: "laptop" };
const ps5 = { input: "HDMI_2", label: "PS5", glyph: "gamepad" };

const rows = [
  {
    title: "Power",
    keys: [
      ["On", powerFace(tv())],
      ["Standby", powerFace(tv({ isOn: false, online: false }))],
      ["Waking", powerFace(tv({ isOn: false, waking: { startedAt: now - 15000, until: now + 25000 } }))],
      ["Offline", powerFace(tv({ isOn: false, online: false, problem: { code: "WAKE_TIMEOUT" } }))],
    ],
  },
  {
    title: "Pairing",
    keys: [
      ["Set up", powerFace(tv({ configured: false, paired: false }))],
      ["Not paired", powerFace(tv({ paired: false }))],
      ["Prompt on TV", powerFace(tv({ paired: false, pairing: { startedAt: now - 40000, until: now + 80000 } }), { pairingHere: true })],
      ["Paired", powerFace(tv(), { flash: { kind: "paired", until: now + 1 } })],
      ["Failed", powerFace(tv({ paired: false }), { flash: { kind: "pairFailed", until: now + 1 } })],
    ],
  },
  {
    title: "Inputs",
    keys: [
      ["On screen", inputFace(tv(), laptop)],
      ["Ready", inputFace(tv(), ps5)],
      ["Pressed, TV off", inputFace(tv({ isOn: false, waking: { startedAt: now - 10000, until: now + 30000 } }), ps5, { wakingHere: true })],
      ["TV off", inputFace(tv({ isOn: false, online: false }), ps5)],
    ],
  },
  {
    title: "Screen, apps, the remote page (v1.1)",
    keys: [
      ["Screen on", screenFace(tv())],
      ["Panel off", screenFace(tv({ screenOff: true }))],
      ["App, ready", appFace(tv(), { app: "youtube.leanback.v4" })],
      ["App, in front", appFace(tv({ appId: "youtube.leanback.v4" }), { app: "youtube.leanback.v4" })],
      ["To page 2", pageFace({ to: "remote" })],
    ],
  },
  {
    title: "Page 2: the remote (v1.1)",
    keys: [
      ["To page 1", pageFace({ to: "tv" })],
      ["Up", buttonFace(tv(), { button: "UP" })],
      ["OK", buttonFace(tv(), { button: "ENTER" })],
      ["Home", buttonFace(tv(), { button: "HOME" })],
      ["Back", buttonFace(tv(), { button: "BACK" })],
    ],
  },
  {
    title: "More remote buttons (v1.1)",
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
  { input: "HDMI_2", label: "PS5", glyph: "gamepad", tag: "HDMI 2", appId: "com.webos.app.hdmi2" },
];
const dials = [
  ["Browse Inputs", "input", inputDialFeedback(tv(), { choices })],
  ["Browsing", "input", inputDialFeedback(tv(), { choices, browsing: { index: 1, until: now + 1000 } })],
  ["Navigate", "navigate", navigateFeedback(tv(), { axis: "horizontal" })],
  ["Playback", "playback", playbackFeedback(tv())],
];

const strips = [
  ["Resting", volumeFeedback(tv())],
  ["Turning", volumeFeedback(tv(), { claim: { level: 31, until: now + 1000 } })],
  ["Muted", volumeFeedback(tv({ volume: { level: 31, muted: true, soundOutput: "tv_speaker" } }))],
  ["Sound on optical", volumeFeedback(tv({ volume: { level: 18, muted: false, soundOutput: "external_optical", adjustable: false } }))],
  ["TV off", volumeFeedback(tv({ isOn: false, online: false }))],
];

const KEY = 144;
const GAP = 28;
const PAD = 48;
const LABEL_H = 34;
const ROW_TITLE = 40;
const font = "Inter, Segoe UI, Helvetica Neue, Arial, sans-serif";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// Each picture goes in as a nested <svg> rather than an <image>: an embedded image gets no fonts
// in resvg, and its text would be missing. Ids are made unique, or every key would share the
// first key's glow.
let nested = 0;
function image(svg, x, y, w, h) {
  const n = ++nested;
  return svg
    .replace(/^<svg [^>]*viewBox="([^"]+)">/, (_m, viewBox) => `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${viewBox}">`)
    .replaceAll('id="glow"', `id="glow${n}"`)
    .replaceAll("url(#glow)", `url(#glow${n})`);
}

/** The strip as the Stream Deck app would lay it out from its layout (layouts/*.json). */
function stripSvg(feedback, layout = layouts.volume) {
  const item = (key) => layout.items.find((i) => i.key === key);
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100" fill="#0B0C0F"/>`];
  for (const it of layout.items) {
    const [x, y, w, h] = it.rect;
    const fb = feedback[it.key];
    if (it.type === "text") {
      const value = typeof fb === "object" ? fb?.value ?? it.value : fb ?? it.value;
      const color = (typeof fb === "object" && fb?.color) || it.color;
      const size = (typeof fb === "object" && fb?.font?.size) || it.font.size;
      parts.push(`<text x="${x}" y="${y + h / 2 + size * 0.36}" font-family="${font}" font-size="${size}" font-weight="${it.font.weight}" fill="${color}">${esc(value)}</text>`);
    } else if (it.type === "pixmap" && typeof fb === "string" && fb) {
      parts.push(`<image x="${x}" y="${y}" width="${w}" height="${h}" href="${fb}"/>`);
    } else if (it.type === "bar" && fb?.enabled !== false) {
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${it.bar_bg_c}"/>`);
      parts.push(`<rect x="${x}" y="${y}" width="${(w * (fb?.value ?? 0)) / 100}" height="${h}" rx="3" fill="${fb?.bar_fill_c ?? it.bar_fill_c}"/>`);
    }
  }
  parts.push("</svg>");
  return parts.join("");
}

const width = PAD * 2 + 5 * KEY + 4 * GAP;
const STRIP_W = 200 * 1.2;
let y = PAD;
const body = [];
body.push(`<text x="${PAD}" y="${y + 20}" font-family="${font}" font-size="22" font-weight="700" fill="#F1F4F8">LG C6 for Stream Deck: what the keys show</text>`);
y += 52;
for (const row of rows) {
  body.push(`<text x="${PAD}" y="${y + 18}" font-family="${font}" font-size="15" font-weight="600" fill="#A3ACBA">${esc(row.title)}</text>`);
  y += ROW_TITLE;
  row.keys.forEach(([caption, face], i) => {
    const x = PAD + i * (KEY + GAP);
    body.push(image(keySvg(face), x, y, KEY, KEY));
    body.push(`<text x="${x + KEY / 2}" y="${y + KEY + 22}" text-anchor="middle" font-family="${font}" font-size="13" fill="#9AA3B2">${esc(caption)}</text>`);
  });
  y += KEY + LABEL_H + 12;
}
body.push(`<text x="${PAD}" y="${y + 18}" font-family="${font}" font-size="15" font-weight="600" fill="#A3ACBA">TV Volume dial (touch strip)</text>`);
y += ROW_TITLE;
const stripGap = (width - PAD * 2 - 4 * STRIP_W) / 3;
strips.slice(0, 4).forEach(([caption, fb], i) => {
  const x = PAD + i * (STRIP_W + stripGap);
  body.push(image(stripSvg(fb), x, y, STRIP_W, 120));
  body.push(`<text x="${x + STRIP_W / 2}" y="${y + 120 + 22}" text-anchor="middle" font-family="${font}" font-size="13" fill="#9AA3B2">${esc(caption)}</text>`);
});
y += 120 + LABEL_H + 8;
const offX = PAD;
body.push(image(stripSvg(strips[4][1]), offX, y, STRIP_W, 120));
body.push(`<text x="${offX + STRIP_W / 2}" y="${y + 120 + 22}" text-anchor="middle" font-family="${font}" font-size="13" fill="#9AA3B2">${esc(strips[4][0])}</text>`);
y += 120 + LABEL_H + 8;
body.push(`<text x="${PAD}" y="${y + 18}" font-family="${font}" font-size="15" font-weight="600" fill="#A3ACBA">The v1.1 dials (touch strip)</text>`);
y += ROW_TITLE;
dials.forEach(([caption, layoutName, fb], i) => {
  const x = PAD + i * (STRIP_W + stripGap);
  body.push(image(stripSvg(fb, layouts[layoutName]), x, y, STRIP_W, 120));
  body.push(`<text x="${x + STRIP_W / 2}" y="${y + 120 + 22}" text-anchor="middle" font-family="${font}" font-size="13" fill="#9AA3B2">${esc(caption)}</text>`);
});
y += 120 + LABEL_H + PAD - 10;

const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y}" viewBox="0 0 ${width} ${y}"><rect width="${width}" height="${y}" fill="#15181D"/>${body.join("")}</svg>`;
const png = new Resvg(sheet, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" } }).render().asPng();
await writeFile(out, png);
console.log(`wrote ${path.relative(process.cwd(), out)} (${width} × ${y})`);
