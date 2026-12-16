// Key and strip images, checked as pictures: every symbol in every state is drawn by a real SVG
// renderer (resvg) and the pixels that carry the state are looked at: the glyph's colour, the
// light behind an active glyph, the dimmer standby key, the amber ring and where it has turned
// to, the fault dot, the strip's bar and thumb. Also: no words are left to the computer's fonts,
// and the committed static images still match the drawing code. Run: node test/looks.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { GLYPH_NAMES } from "../com.awot.lg-c6.sdPlugin/bin/glyphs.js";
import { COLORS, KEY_PX, MODES, faceOf, glyphSvg, keyImage, keySvg } from "../com.awot.lg-c6.sdPlugin/bin/key-image.js";
import { STRIP_H, STRIP_W, TONE_NAMES, stripOf, stripImage, stripSvg } from "../com.awot.lg-c6.sdPlugin/bin/strip-image.js";

const require = createRequire(new URL("../com.awot.lg-c6.sdPlugin/package.json", import.meta.url));
const { Resvg } = require("@resvg/resvg-js");

// No system fonts: whatever shows was drawn as outlines.
const render = (svg) => {
  const img = new Resvg(svg, { font: { loadSystemFonts: false } }).render();
  return { width: img.width, height: img.height, px: img.pixels };
};
const pixel = ({ width, px }, x, y) => {
  const i = (Math.round(y) * width + Math.round(x)) * 4;
  return [px[i], px[i + 1], px[i + 2]];
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (a, b, tolerance = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
const describe = (rgb) => `rgb(${rgb.join(", ")})`;
const brightness = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// ---- Every symbol in every state renders, says what it shows, and leaves nothing to fonts ------
{
  let count = 0;
  for (const glyph of GLYPH_NAMES) {
    for (const mode of MODES) {
      const face = { glyph, label: "Label", sub: "HDMI 1", mode, turn: 0.4 };
      const svg = keySvg(face);
      assert.ok(!svg.includes("<text"), `${glyph}/${mode}: words are outlines`);
      const img = render(svg);
      assert.equal(img.width, KEY_PX);
      assert.equal(img.height, KEY_PX);
      assert.deepEqual(faceOf(keyImage(face)), { glyph, label: "Label", sub: "HDMI 1", mode });
      count++;
    }
  }
  console.log(`ok  ${count} key faces render (${GLYPH_NAMES.length} symbols × ${MODES.length} states), read back, and need no font`);
}

// ---- The pixels that carry a key's state ------------------------------------------------------------
{
  const key = (face) => render(keySvg({ glyph: "power", label: "On", ...face }));
  // The power symbol's stem runs down the middle, from y 47 to 63.
  const stem = (mode) => pixel(key({ mode }), 72, 53);
  assert.ok(near(stem("on"), hex(COLORS.cyan)), `on: cyan symbol, got ${describe(stem("on"))}`);
  assert.ok(near(stem("active"), hex(COLORS.cyan)), `active: cyan symbol, got ${describe(stem("active"))}`);
  assert.ok(near(stem("idle"), hex(COLORS.glyph)), `idle: light grey symbol, got ${describe(stem("idle"))}`);
  assert.ok(near(stem("pending"), hex(COLORS.amber)), `pending: amber symbol, got ${describe(stem("pending"))}`);
  assert.ok(near(stem("error"), hex(COLORS.red)), `error: red symbol, got ${describe(stem("error"))}`);
  assert.ok(near(stem("offline"), hex(COLORS.red)), `offline: red symbol, got ${describe(stem("offline"))}`);
  assert.ok(near(stem("standby"), hex(COLORS.dimGlyph), 25), `standby: dim symbol, got ${describe(stem("standby"))}`);

  // Light behind an active glyph: inside the power ring, where nothing is drawn, the key is blue.
  const inside = (mode) => pixel(key({ mode }), 64, 70);
  assert.ok(inside("active")[2] - inside("idle")[2] > 25, `active: lit from behind, ${describe(inside("active"))} against ${describe(inside("idle"))}`);
  // No cyan bar under the label any more.
  assert.ok(!near(pixel(key({ mode: "active", glyph: "laptop", label: "Laptop" }), 72, 132), hex(COLORS.cyan), 80), "no bar on an active key");

  // Standby: the whole key is dimmer.
  const corner = (mode) => brightness(pixel(key({ mode }), 18, 128));
  assert.ok(corner("standby") < corner("idle") - 3, `standby: a dimmer key (${corner("standby").toFixed(1)} against ${corner("idle").toFixed(1)})`);

  // Faults have the dot, level with the tag; nothing else does.
  const dot = (mode) => pixel(key({ mode }), 124, 19);
  for (const mode of ["offline", "error"]) assert.ok(near(dot(mode), hex(COLORS.red)), `${mode}: the dot, got ${describe(dot(mode))}`);
  for (const mode of ["idle", "standby", "on", "pending"]) assert.ok(!near(dot(mode), hex(COLORS.red), 80), `${mode}: no dot`);

  // The working ring: a 110° arc round the glyph (r 30 at 72, 63) that turns. At turn 0 it runs
  // from the top clockwise to 110°; half a turn on, it is on the other side.
  const at = (img, degrees) => pixel(img, 72 + 30 * Math.sin((degrees * Math.PI) / 180), 63 - 30 * Math.cos((degrees * Math.PI) / 180));
  const start = key({ mode: "pending", turn: 0 });
  const half = key({ mode: "pending", turn: 0.5 });
  assert.ok(near(at(start, 55), hex(COLORS.amber)), `turn 0: the arc at 55°, got ${describe(at(start, 55))}`);
  assert.ok(!near(at(start, 235), hex(COLORS.amber), 60), "turn 0: not at 235°");
  assert.ok(near(at(half, 235), hex(COLORS.amber)), `turn ½: the arc at 235°, got ${describe(at(half, 235))}`);
  assert.ok(!near(at(half, 55), hex(COLORS.amber), 60), "turn ½: not at 55° any more");
  assert.ok(brightness(at(half, 55)) > brightness(pixel(key({ mode: "idle" }), 72 + 30 * Math.sin(0.96), 63 - 30 * Math.cos(0.96))) + 3, "the track is there where the arc isn't");

  // The label is drawn: bright pixels where it goes.
  const labelled = render(keySvg({ glyph: "power", label: "Standby", mode: "idle" }));
  let bright = 0;
  for (let y = 100; y < 120; y++) for (let x = 30; x < 114; x++) if (brightness(pixel(labelled, x, y)) > 160) bright++;
  assert.ok(bright > 60, `the label shows (${bright} bright pixels)`);
  // So is the tag, above the glyph.
  const tagged = render(keySvg({ glyph: "hdmi", label: "PS5", sub: "HDMI 2", mode: "idle" }));
  let grey = 0;
  for (let y = 12; y < 26; y++) for (let x = 40; x < 104; x++) if (near(pixel(tagged, x, y), hex(COLORS.tag), 30)) grey++;
  assert.ok(grey > 20, `the tag shows (${grey} pixels)`);
  console.log("ok  a key's state is in its pixels: glyph colour, light, dimmer standby, the dot, the ring and its turn, label and tag");
}

// ---- Words ------------------------------------------------------------------------------------
{
  const long = faceOf(keyImage({ glyph: "hdmi", label: "Living room streaming box", mode: "idle" })).label;
  assert.equal(long, "Living…", "cut to fit 120 px, at a word");
  const odd = { glyph: "hdmi", label: `A&B <"TV">`, sub: "x&y", mode: "idle" };
  assert.equal(faceOf(keyImage(odd)).label, odd.label, "read back as typed");
  render(keySvg(odd));
  const foreign = keySvg({ glyph: "hdmi", label: "ትግርኛ", mode: "idle" });
  assert.ok(foreign.includes("<text"), "a script Geist lacks: left to the computer's fonts");
  render(foreign);
  assert.equal(faceOf(keyImage({ glyph: "nope", label: "", mode: "nope" })).mode, "idle", "unknown state: idle");
  render(keySvg({ glyph: "nope", label: "", mode: "nope" }));
  render(glyphSvg("volume", { color: COLORS.cyan, px: 38 }));
  console.log("ok  long labels end in an ellipsis; odd characters are fine; other scripts and unknown symbols and states fall back");
}

// ---- The strip --------------------------------------------------------------------------------
{
  for (const tone of TONE_NAMES) {
    const slice = { header: "TV volume", note: "Optical", glyph: "volume", tone, value: 42, level: 42 };
    const svg = stripSvg(slice);
    assert.ok(!svg.includes("<text"), `${tone}: words are outlines`);
    const img = render(svg);
    assert.equal(img.width, STRIP_W);
    assert.equal(img.height, STRIP_H);
    assert.equal(stripOf(stripImage(slice)).tone, tone);
  }
  const bar = (slice, x) => pixel(render(stripSvg({ header: "TV volume", glyph: "volume", value: 50, level: 50, ...slice })), x, 78);
  assert.ok(near(bar({}, 80), hex(COLORS.label), 30), `resting: a light fill, got ${describe(bar({}, 80))}`);
  assert.ok(brightness(bar({}, 150)) < 60, "and the dark track past it");
  assert.ok(near(bar({ tone: "live" }, 80), hex(COLORS.cyan)), `turning: cyan fill, got ${describe(bar({ tone: "live" }, 80))}`);
  assert.ok(near(bar({ tone: "live" }, 60 + 62), hex(COLORS.cyan)), "and the thumb at the level");
  const muted = bar({ tone: "muted", value: null, primary: "Muted" }, 80);
  assert.ok(brightness(muted) > 50 && brightness(muted) < 120 && Math.max(...muted) - Math.min(...muted) < 20, `muted: a grey fill, got ${describe(muted)}`);
  const glyphAt = (tone) => pixel(render(stripSvg({ header: "Navigate", glyph: "navh", tone, primary: "Left/Right" })), 32, 54.3);
  assert.ok(near(glyphAt("live"), hex(COLORS.cyan)), `live: cyan glyph, got ${describe(glyphAt("live"))}`);
  assert.ok(near(glyphAt("pending"), hex(COLORS.amber)), `pending: amber glyph, got ${describe(glyphAt("pending"))}`);
  console.log("ok  strip slices render in every tone with no font; the bar's fill, thumb and muted grey are in the pixels");
}

// ---- The static images ----------------------------------------------------------------------------
{
  const script = fileURLToPath(new URL("./make-images.mjs", import.meta.url));
  execFileSync(process.execPath, [script, "--check"], { stdio: "pipe" });
  console.log("ok  the committed static images match the drawing code");
}
