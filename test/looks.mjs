// Key images, checked as pictures: every symbol in every state is drawn by a real SVG renderer
// (resvg) and the pixels that carry the state are looked at, the cyan bar of a lit input,
// the red dot of Offline, the amber ring of Waking. Also: the committed static images still
// match the drawing code. Run: node test/looks.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { COLORS, GLYPH_NAMES, KEY_PX, MAX_LABEL, MODES, faceOf, glyphSvg, keyImage, keySvg } from "../com.awot.lg-c6.sdPlugin/bin/key-image.js";

const require = createRequire(new URL("../com.awot.lg-c6.sdPlugin/package.json", import.meta.url));
const { Resvg } = require("@resvg/resvg-js");

const render = (svg) => {
  const img = new Resvg(svg, { font: { loadSystemFonts: true } }).render();
  return { width: img.width, height: img.height, px: img.pixels };
};
const pixel = ({ width, px }, x, y) => {
  const i = (Math.round(y) * width + Math.round(x)) * 4;
  return [px[i], px[i + 1], px[i + 2]];
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (a, b, tolerance = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
const describe = (rgb) => `rgb(${rgb.join(", ")})`;

// ---- Every symbol in every state renders, and says what it shows ------------------------------
{
  let count = 0;
  for (const glyph of GLYPH_NAMES) {
    for (const mode of MODES) {
      const face = { glyph, label: "Label", sub: "HDMI 1", mode, progress: 0.4 };
      const img = render(keySvg(face));
      assert.equal(img.width, KEY_PX);
      assert.equal(img.height, KEY_PX);
      assert.deepEqual(faceOf(keyImage(face)), { glyph, label: "Label", sub: "HDMI 1", mode });
      count++;
    }
  }
  console.log(`ok  ${count} key faces render (${GLYPH_NAMES.length} symbols × ${MODES.length} states) and read back`);
}

// ---- The pixels that carry the state ------------------------------------------------------------
{
  // The power symbol's stem runs down the middle of the key, above the label.
  const stem = (mode) => pixel(render(keySvg({ glyph: "power", label: "On", mode })), 72, 48);
  assert.ok(near(stem("on"), hex(COLORS.cyan)), `on: cyan symbol, got ${describe(stem("on"))}`);
  assert.ok(near(stem("pending"), hex(COLORS.amber)), `pending: amber symbol, got ${describe(stem("pending"))}`);
  assert.ok(near(stem("error"), hex(COLORS.red)), `error: red symbol, got ${describe(stem("error"))}`);
  assert.ok(near(stem("standby"), hex(COLORS.dim)), `standby: dim symbol, got ${describe(stem("standby"))}`);

  // A lit input has its bar under the label; an idle one does not.
  const bar = (mode) => pixel(render(keySvg({ glyph: "laptop", label: "Laptop", mode })), 72, 132);
  assert.ok(near(bar("active"), hex(COLORS.cyan)), `active: the bar, got ${describe(bar("active"))}`);
  assert.ok(!near(bar("idle"), hex(COLORS.cyan), 80), "idle: no bar");

  // Offline has a red dot in the corner.
  const dot = (mode) => pixel(render(keySvg({ glyph: "power", label: "Offline", mode })), 125, 21);
  assert.ok(near(dot("offline"), hex(COLORS.red)), `offline: the dot, got ${describe(dot("offline"))}`);
  assert.ok(!near(dot("standby"), hex(COLORS.red), 80), "standby: no dot");

  // The ring of a pending key runs clockwise from the top-left corner: at 40 % it covers the top
  // edge and the upper right side, not the bottom.
  const ring = render(keySvg({ glyph: "power", label: "Waking…", mode: "pending", progress: 0.4 }));
  assert.ok(near(pixel(ring, 72, 4), hex(COLORS.amber)), `ring on top, got ${describe(pixel(ring, 72, 4))}`);
  assert.ok(near(pixel(ring, 140, 50), hex(COLORS.amber)), "ring on the upper right side");
  assert.ok(!near(pixel(ring, 72, 140), hex(COLORS.amber), 60), "not yet along the bottom");

  // The label is drawn: there is bright text where it goes.
  const labelled = render(keySvg({ glyph: "power", label: "Standby", mode: "on" }));
  let bright = 0;
  for (let y = 105; y < 125; y++) for (let x = 30; x < 114; x++) if (pixel(labelled, x, y).every((v) => v > 160)) bright++;
  assert.ok(bright > 40, `the label shows (${bright} bright pixels)`);
  console.log("ok  the state is in the pixels: symbol colour, the input bar, the offline dot, the ring, the label");
}

// ---- Words ------------------------------------------------------------------------------------
{
  const long = faceOf(keyImage({ glyph: "hdmi", label: "Living room streaming box", mode: "idle" })).label;
  assert.ok(long.length <= MAX_LABEL, long);
  assert.equal(long, "Living room…", "cut at the word, no space before the ellipsis");
  const odd = { glyph: "hdmi", label: `A&B <"TV">`, sub: "x&y", mode: "idle" };
  assert.equal(faceOf(keyImage(odd)).label, odd.label, "escaped, and read back as typed");
  render(keySvg(odd));
  assert.equal(faceOf(keyImage({ glyph: "nope", label: "", mode: "nope" })).mode, "idle", "unknown state: idle");
  render(keySvg({ glyph: "nope", label: "", mode: "nope" }));
  render(glyphSvg("speaker", { color: "#3CD3F7", px: 38 }));
  console.log("ok  long labels end in an ellipsis; odd characters are escaped; unknown symbols and states fall back");
}

// ---- The static images ----------------------------------------------------------------------------
{
  const script = fileURLToPath(new URL("./make-images.mjs", import.meta.url));
  execFileSync(process.execPath, [script, "--check"], { stdio: "pipe" });
  console.log("ok  the committed static images match the drawing code");
}
