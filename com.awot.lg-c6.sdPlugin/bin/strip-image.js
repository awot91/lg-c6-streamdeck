// A dial's slice of the touch strip, drawn as one 200 × 100 image. Its layout (layouts/strip.json)
// holds only that image, so the strip gets the keys' surface, glyphs and type, which the Stream
// Deck app's own text and bar items can't draw (Draft 3's strip: the header in sentence case,
// and the slice lit, as a key is, while the dial is being turned).
//
// slice = {
//   header              the line at the top ("TV volume")
//   note                small words at the header's right end, if they fit there whole (the
//                       sound output, when it isn't the TV's own speakers)
//   glyph, tone         the symbol, and the state: idle, live (just turned: cyan),
//                       pending (browsing, waking, pairing: amber), off, muted (red); a live
//                       slice is lit across, as a lit key is
//   value               a big number (the volume), in tabular figures so it doesn't jiggle; or
//   primary, secondary  two lines of words
//   level               a bar under the number, 0..100, with a thumb while live
// }

import { COLORS, SURFACES, glyphMarkup, panelSvg, recordOf } from "./key-image.js";
import { fit, measure, textMarkup } from "./text.js";

export const STRIP_W = 200;
export const STRIP_H = 100;

const TONES = Object.freeze({
  idle: { header: COLORS.tag, glyph: COLORS.glyph, value: COLORS.white, primary: COLORS.label, secondary: COLORS.tag, fill: COLORS.bar },
  live: { header: COLORS.tag, glyph: COLORS.lit, value: COLORS.lit, primary: COLORS.lit, secondary: COLORS.litTag, fill: COLORS.cyan, lit: true },
  pending: { header: COLORS.tag, glyph: COLORS.amber, value: COLORS.amber, primary: COLORS.amber, secondary: COLORS.tag, fill: COLORS.amber },
  off: { header: COLORS.dimText, glyph: COLORS.dimGlyph, value: COLORS.dimText, primary: COLORS.dimText, secondary: COLORS.dimText, fill: COLORS.dimGlyph },
  muted: { header: COLORS.tag, glyph: COLORS.red, value: COLORS.red, primary: COLORS.red, secondary: COLORS.tag, fill: "#FFFFFF", fillOpacity: 0.22 },
});
export const TONE_NAMES = Object.freeze(Object.keys(TONES));

// Where things go, in the slice's px.
const HEADER = { x: 16, y: 25, size: 14, weight: 600 };
const NOTE = { x: 184, y: 25, size: 14, weight: 500 };
const GLYPH = { x: 16, y: 45, px: 32 }; // centred at (32, 61)
const COLUMN = 60; // the text column
const VALUE = { y: 64, size: 38, weight: 600, tracking: -0.01, tabular: true };
const PRIMARY = { y: 59, size: 22, weight: 600 };
const SECONDARY = { y: 81, size: 14, weight: 500 };
const WIDTH = 124; // of the text column and the bar
const BAR = { y: 76, height: 6 };

/** One slice as SVG markup. The slice is also written into a comment, for the tests. */
export function stripSvg(slice = {}) {
  const tone = TONES[slice.tone] ? slice.tone : "idle";
  const t = TONES[tone];
  const header = String(slice.header ?? "");
  const headerText = fit(header, 168, HEADER);
  const value = slice.value != null ? String(slice.value) : null;
  const primary = value === null ? fit(slice.primary, WIDTH, PRIMARY) : "";
  const secondary = value === null ? fit(slice.secondary, WIDTH, SECONDARY) : "";
  const level = Number.isFinite(slice.level) ? Math.max(0, Math.min(100, slice.level)) : null;
  // The note goes in what the header leaves, with a gap, whole or not at all: "TV +…" says nothing.
  const noteRoom = NOTE.x - HEADER.x - (headerText ? measure(headerText, HEADER) + 12 : 0);
  const note = slice.note && measure(slice.note, NOTE) <= noteRoom ? String(slice.note) : "";
  const record = { header, glyph: slice.glyph, tone, value: value ?? primary, sub: secondary, note, bar: level };

  const over = [`<!-- strip:${Buffer.from(JSON.stringify(record)).toString("base64")} -->`];
  if (headerText) over.push(textMarkup(headerText, t.header, { ...HEADER }));
  if (note) over.push(textMarkup(note, COLORS.tag, { ...NOTE, anchor: "end" }));
  over.push(glyphMarkup(slice.glyph, t.glyph, GLYPH));
  if (value !== null) over.push(textMarkup(value, t.value, { ...VALUE, x: COLUMN }));
  if (primary) over.push(textMarkup(primary, t.primary, { ...PRIMARY, x: COLUMN }));
  if (secondary) over.push(textMarkup(secondary, t.secondary, { ...SECONDARY, x: COLUMN }));
  if (level !== null) {
    const filled = +((WIDTH * level) / 100).toFixed(2);
    const r = BAR.height / 2;
    over.push(`<rect x="${COLUMN}" y="${BAR.y}" width="${WIDTH}" height="${BAR.height}" rx="${r}" fill="#FFFFFF" fill-opacity="0.1"/>`);
    if (filled > 0) over.push(`<rect x="${COLUMN}" y="${BAR.y}" width="${filled}" height="${BAR.height}" rx="${Math.min(r, filled / 2)}" fill="${t.fill}"${t.fillOpacity ? ` fill-opacity="${t.fillOpacity}"` : ""}/>`);
    if (tone === "live") over.push(`<circle cx="${COLUMN + filled}" cy="${BAR.y + r}" r="6" fill="${COLORS.lit}"/>`);
  }
  // Turning lights the slice, as an active key is lit: brightest at the symbol and the figure.
  const defs = t.lit ? `<radialGradient id="light" gradientUnits="userSpaceOnUse" cx="70" cy="62" r="150"><stop offset="0" stop-color="${COLORS.cyan}" stop-opacity="0.3"/><stop offset="0.5" stop-color="${COLORS.cyan}" stop-opacity="0.12"/><stop offset="1" stop-color="${COLORS.cyan}" stop-opacity="0.04"/></radialGradient>` : "";
  if (t.lit) over.unshift(`<rect x="0.5" y="0.5" width="${STRIP_W - 1}" height="${STRIP_H - 1}" rx="14" fill="url(#light)"/>`);
  return panelSvg({ width: STRIP_W, height: STRIP_H, inset: 0.5, radius: 14, colors: SURFACES.strip, defs, over, sheen: 0 });
}

/** Words for the primary line, fitted, keeping what goes around them whole (the browse arrows ‹ ›). */
export function fitPrimary(text, [before, after] = ["", ""]) {
  const room = WIDTH - measure(`${before}${after}`, PRIMARY);
  return `${before}${fit(text, room, PRIMARY)}${after}`;
}

/** A slice as the image for setFeedback({ canvas }). */
export const stripImage = (slice) => `data:image/svg+xml;base64,${Buffer.from(stripSvg(slice)).toString("base64")}`;

/** Reads back what a slice shows (tests): { header, glyph, tone, value, sub, note, bar }. */
export const stripOf = (image) => recordOf(image, "strip");
