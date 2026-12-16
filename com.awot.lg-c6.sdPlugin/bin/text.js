// Words on the keys and the strip, drawn as the outlines of Geist's letters rather than as SVG
// text. The Stream Deck app draws SVG text in a font the computer has, and Geist is on none of
// them, so text would come out in whatever font that is; outlines look the same everywhere.
//
// Geist (SIL Open Font License, licenses/Geist-OFL.txt) ships in fonts/: SemiBold (600) for
// labels, tags and values, Medium (500) for the strip's second line. opentype.js reads the
// fonts and does what a browser would: kerning, ligatures, and tabular figures when asked for.
// A line with a character Geist doesn't have (an emoji, a script it doesn't cover) is drawn as
// SVG text instead, so it still shows, in the computer's font.

import { readFileSync } from "node:fs";
import opentype from "opentype.js";

function load(file) {
  const bytes = readFileSync(new URL(`../fonts/${file}`, import.meta.url));
  return opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** Tabular figures: the font's own substitution for each digit (all the same width). */
function tabularMap(font) {
  try {
    return new Map(font.substitution.getSingle("tnum", "latn", "dflt").map(({ sub, by }) => [sub, by]));
  } catch {
    return new Map();
  }
}

const FONTS = Object.freeze(
  Object.fromEntries(
    [
      [500, "Geist-Medium.ttf"],
      [600, "Geist-SemiBold.ttf"],
    ].map(([weight, file]) => {
      const font = load(file);
      return [weight, { font, tnum: tabularMap(font) }];
    }),
  ),
);

const FALLBACK_FONTS = "Geist, Segoe UI, SF Pro Text, Helvetica Neue, Arial, sans-serif";

/**
 * Lays out one line: each glyph with its x from the line's start, in px, and the line's width.
 * `tracking` is extra space between letters in em (Draft 2's +0.06em tags). Null when the font
 * lacks a character.
 */
function layout(text, { size, weight = 600, tracking = 0, tabular = false }) {
  const { font, tnum } = FONTS[weight] ?? FONTS[600];
  const scale = size / font.unitsPerEm;
  let glyphs = font.stringToGlyphs(text);
  if (glyphs.some((g) => g.index === 0)) return null; // .notdef: a character Geist doesn't have
  if (tabular) glyphs = glyphs.map((g) => (tnum.has(g.index) ? font.glyphs.get(tnum.get(g.index)) : g));
  const placed = [];
  let x = 0;
  glyphs.forEach((glyph, i) => {
    placed.push({ glyph, x });
    x += glyph.advanceWidth * scale;
    if (i < glyphs.length - 1) x += font.getKerningValue(glyph, glyphs[i + 1]) * scale + tracking * size;
  });
  return { placed, width: x };
}

/** How wide `text` is, in px, as it would be drawn. */
export function measure(text, opts) {
  const s = String(text ?? "");
  const line = layout(s, opts);
  return line ? line.width : s.length * opts.size * 0.56; // the computer's font: a fair guess
}

/**
 * `text` as it fits in `max` px: whole, or cut with an ellipsis (…), at a word when that leaves
 * a word or more, else within the word.
 */
export function fit(text, max, opts) {
  const s = String(text ?? "").trim();
  if (measure(s, opts) <= max) return s;
  const words = s.split(/\s+/);
  for (let n = words.length - 1; n > 0; n--) {
    const cut = `${words.slice(0, n).join(" ")}…`;
    if (measure(cut, opts) <= max) return cut;
  }
  const chars = [...s];
  while (chars.length > 1 && measure(`${chars.join("").trimEnd()}…`, opts) > max) chars.pop();
  return `${chars.join("").trimEnd()}…`;
}

const escapeXml = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch]);

const cache = new Map(); // a key's words are drawn on every repaint; most never change
const CACHE_MAX = 500;

/**
 * One line of text as SVG markup, filled with `color`. `x`, `y`: where it starts (or its middle,
 * or its end, by `anchor`) on its baseline. Other options as for measure().
 */
export function textMarkup(text, color, { x, y, anchor = "start", ...opts }) {
  const s = String(text ?? "");
  if (!s.trim()) return "";
  const key = JSON.stringify([s, color, x, y, anchor, opts]);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const line = layout(s, opts);
  let markup;
  if (line) {
    const start = anchor === "middle" ? x - line.width / 2 : anchor === "end" ? x - line.width : x;
    const d = line.placed.map(({ glyph, x: dx }) => glyph.getPath(start + dx, y, opts.size).toPathData(2)).join("");
    markup = d ? `<path d="${d}" fill="${color}"/>` : "";
  } else {
    const spacing = opts.tracking ? ` letter-spacing="${(opts.tracking * opts.size).toFixed(2)}"` : "";
    markup = `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${FALLBACK_FONTS}" font-size="${opts.size}" font-weight="${opts.weight ?? 600}"${spacing} fill="${color}">${escapeXml(s)}</text>`;
  }
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, markup);
  return markup;
}

/** The height of Geist's capitals at `size` px, for centring capitals on a point (the OK key). */
export function capHeight(size, weight = 600) {
  const { font } = FONTS[weight] ?? FONTS[600];
  return (font.tables.os2.sCapHeight * size) / font.unitsPerEm;
}
