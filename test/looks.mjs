// Key and strip images, checked as pictures: every symbol in every state is drawn by a real SVG
// renderer (resvg) and the pixels that carry the state are looked at: the glyph's colour, the
// light across a lit key, the black standby key, the amber run round the key's edge and where it
// has gone, the fault dot, the strip's bar and thumb. Also: no words are left to the computer's fonts,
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
  // The power symbol's stem runs down the middle, from y 44 to 62.
  const stem = (mode) => pixel(key({ mode }), 72, 53);
  assert.ok(near(stem("on"), hex(COLORS.lit)), `on: a light symbol on the lit key, got ${describe(stem("on"))}`);
  assert.ok(near(stem("active"), hex(COLORS.lit)), `active: a light symbol on the lit key, got ${describe(stem("active"))}`);
  assert.ok(near(stem("idle"), hex(COLORS.glyph)), `idle: light grey symbol, got ${describe(stem("idle"))}`);
  assert.ok(near(stem("pending"), hex(COLORS.amber)), `pending: amber symbol, got ${describe(stem("pending"))}`);
  assert.ok(near(stem("error"), hex(COLORS.red)), `error: red symbol, got ${describe(stem("error"))}`);
  assert.ok(near(stem("offline"), hex(COLORS.red)), `offline: red symbol, got ${describe(stem("offline"))}`);
  assert.ok(near(stem("standby"), hex(COLORS.dimGlyph), 25), `standby: dim symbol, got ${describe(stem("standby"))}`);

  // A lit key: light across the key, brightest behind the symbol. Inside the power ring, where
  // nothing is drawn, the key is blue; so is it towards the corners, less so; and the rim is lit.
  const inside = (mode) => pixel(key({ mode }), 64, 70);
  assert.ok(inside("active")[2] - inside("idle")[2] > 60, `active: lit behind the symbol, ${describe(inside("active"))} against ${describe(inside("idle"))}`);
  const towardsCorner = (mode) => pixel(key({ mode }), 26, 112);
  assert.ok(towardsCorner("active")[2] - towardsCorner("idle")[2] > 10, `active: lit across the key, ${describe(towardsCorner("active"))} against ${describe(towardsCorner("idle"))}`);
  assert.ok(inside("active")[2] - towardsCorner("active")[2] > 40, "brightest behind the symbol");
  const rim = (mode) => pixel(key({ mode }), 72, 0);
  assert.ok(rim("active")[2] - rim("idle")[2] > 60, `active: a lit rim, ${describe(rim("active"))} against ${describe(rim("idle"))}`);
  // No cyan bar under the label any more.
  assert.ok(!near(pixel(key({ mode: "active", glyph: "laptop", label: "Laptop" }), 72, 132), hex(COLORS.cyan), 80), "no bar on an active key");

  // Standby: the key goes black.
  const corner = (mode) => brightness(pixel(key({ mode }), 18, 128));
  assert.ok(corner("standby") < corner("idle") - 5 && corner("standby") < 12, `standby: a black key (${corner("standby").toFixed(1)} against ${corner("idle").toFixed(1)})`);
  // Idle symbols are quieter than their labels, so a lit key also stands apart by brightness.
  assert.ok(brightness(hex(COLORS.lit)) - brightness(hex(COLORS.glyph)) > 40, "a lit symbol is brighter than an idle one");

  // Faults have the dot, level with the tag; nothing else does.
  const dot = (mode) => pixel(key({ mode }), 122, 22);
  for (const mode of ["offline", "error"]) assert.ok(near(dot(mode), hex(COLORS.red)), `${mode}: the dot, got ${describe(dot(mode))}`);
  for (const mode of ["idle", "standby", "on", "pending"]) assert.ok(!near(dot(mode), hex(COLORS.red), 80), `${mode}: no dot`);

  // Working: an amber run along the key's own edge (2.25 px in), 30 % of the way round, that goes
  // round. At turn 0 it runs from the top centre clockwise, over the top right corner and down
  // the right side; half a turn on, from the bottom centre over the bottom left and up the left.
  const start = key({ mode: "pending", turn: 0 });
  const half = key({ mode: "pending", turn: 0.5 });
  const top = [100, 2.25], right = [141.75, 60], bottom = [40, 141.75], left = [2.25, 80];
  const amberAt = (img, [x, y]) => near(pixel(img, x, y), hex(COLORS.amber));
  assert.ok(amberAt(start, top) && amberAt(start, right), `turn 0: along the top and down the right, got ${describe(pixel(start, ...top))}, ${describe(pixel(start, ...right))}`);
  assert.ok(!near(pixel(start, ...bottom), hex(COLORS.amber), 60) && !near(pixel(start, ...left), hex(COLORS.amber), 60), "turn 0: not along the bottom or the left");
  assert.ok(amberAt(half, bottom) && amberAt(half, left), `turn ½: along the bottom and up the left, got ${describe(pixel(half, ...bottom))}, ${describe(pixel(half, ...left))}`);
  assert.ok(!near(pixel(half, ...top), hex(COLORS.amber), 60) && !near(pixel(half, ...right), hex(COLORS.amber), 60), "turn ½: not along the top or the right any more");
  assert.ok(brightness(pixel(start, ...left)) > brightness(pixel(key({ mode: "idle" }), ...left)) + 3, "the track is there where the run isn't");
  // The symbol stays clear: nothing amber around it but its own lines.
  assert.ok(!near(pixel(start, 72 + 30 * Math.sin(0.96), 62 - 30 * Math.cos(0.96)), hex(COLORS.amber), 60), "no ring round the symbol");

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
  console.log("ok  a key's state is in its pixels: symbol colour, the lit key and rim, black standby, the dot, the run and where it has gone, label and tag");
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
  assert.ok(near(bar({}, 80), hex(COLORS.bar), 30), `resting: a light fill, got ${describe(bar({}, 80))}`);
  assert.ok(brightness(bar({}, 150)) < 60, "and the dark track past it");
  assert.ok(near(bar({ tone: "live" }, 80), hex(COLORS.cyan)), `turning: cyan fill, got ${describe(bar({ tone: "live" }, 80))}`);
  assert.ok(near(bar({ tone: "live" }, 60 + 62), hex(COLORS.lit)), "and the thumb at the level");
  // Turning lights the slice as a lit key is: blue where nothing is drawn.
  const field = (tone) => pixel(render(stripSvg({ header: "TV volume", glyph: "volume", value: 50, level: 50, tone })), 150, 40);
  assert.ok(field("live")[2] - field("idle")[2] > 20, `live: the slice is lit, ${describe(field("live"))} against ${describe(field("idle"))}`);
  const muted = bar({ tone: "muted", value: null, primary: "Muted" }, 80);
  assert.ok(brightness(muted) > 50 && brightness(muted) < 120 && Math.max(...muted) - Math.min(...muted) < 20, `muted: a grey fill, got ${describe(muted)}`);
  const glyphAt = (tone) => pixel(render(stripSvg({ header: "Navigate", glyph: "navh", tone, primary: "Left/Right" })), 32, 54.3);
  assert.ok(near(glyphAt("live"), hex(COLORS.lit)), `live: a light glyph on the lit slice, got ${describe(glyphAt("live"))}`);
  assert.ok(near(glyphAt("pending"), hex(COLORS.amber)), `pending: amber glyph, got ${describe(glyphAt("pending"))}`);
  console.log("ok  strip slices render in every tone with no font; the bar's fill, thumb and muted grey are in the pixels");
}

// ---- The static images ----------------------------------------------------------------------------
{
  const script = fileURLToPath(new URL("./make-images.mjs", import.meta.url));
  execFileSync(process.execPath, [script, "--check"], { stdio: "pipe" });
  console.log("ok  the committed static images match the drawing code");
}
