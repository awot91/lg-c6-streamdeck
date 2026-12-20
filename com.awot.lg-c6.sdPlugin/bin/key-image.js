// Key faces, drawn as SVG at Stream Deck's high-DPI key size (144 × 144). One function draws
// every key in every state, so the keys, the action list, the profile and docs/keys.png all
// come from the same drawing.
//
// The look is Draft 3 of the design ("LG C6 Stream Deck button designs, Draft 3"), which
// evolves Draft 2's: a dark key (a gradient, a faint sheen, a hairline edge), Tabler glyphs
// (glyphs.js), Geist type drawn as outlines (text.js). A key that is on lights up the way the
// TV's panel does: light across the whole key, brightest behind the symbol, and a lit rim. Each
// state has its colour and a second cue that needs no colour: that light (on, active), a black
// key (standby), an amber stretch of the key's edge that goes round (working), a red dot
// (fault). Symbols of keys that aren't lit are a shade quieter than their labels, so a lit key
// also stands apart by brightness. The label is part of the image, so it follows the state;
// Stream Deck's own title is off for these actions (UserTitleEnabled: false).
//
// The SVG sticks to what every renderer draws the same way: paths, rects, circles, linear and
// radial gradients, opacity. No CSS, no filters, no dashes, no text elements.

import { GLYPHS, STROKE, SYMBOL_ONLY } from "./glyphs.js";
import { capHeight, fit, textMarkup } from "./text.js";

export const KEY_PX = 144;

export const COLORS = Object.freeze({
  cyan: "#3FCFF6", // the light of a lit key; the strip's bar while turning
  lit: "#DDF7FF", // symbol, figures and words on a lit key or strip
  litTag: "#A9E9F8", // a lit key's tag, a lit strip's second line
  amber: "#FFB547", // working
  red: "#FF5C5C", // fault, muted
  white: "#FFFFFF", // label, lit
  label: "#E8ECF1", // label, idle
  glyph: "#B4BCC6", // symbol, idle: quieter than the label
  bar: "#D5DAE0", // the strip's bar at rest
  tag: "#8E97A3", // tags, the strip's header and second line
  dimText: "#6E7681", // label and tag, standby
  dimGlyph: "#5A616B", // symbol, standby
});

/** A surface, top → bottom of its gradient. */
export const SURFACES = Object.freeze({
  key: ["#1C1F24", "#0E1013"],
  standby: ["#0B0C0E", "#060708"], // off is black, as the TV's panel is
  strip: ["#1C1F24", "#0E1013"],
});

/** How each state looks: symbol, label and tag colours, the surface, the second cue. */
const LOOKS = Object.freeze({
  on: { glyph: COLORS.lit, label: COLORS.white, tag: COLORS.litTag, lit: true },
  active: { glyph: COLORS.lit, label: COLORS.white, tag: COLORS.litTag, lit: true },
  idle: { glyph: COLORS.glyph, label: COLORS.label, tag: COLORS.tag },
  standby: { glyph: COLORS.dimGlyph, label: COLORS.dimText, tag: COLORS.dimText, surface: SURFACES.standby },
  pending: { glyph: COLORS.amber, label: COLORS.amber, tag: COLORS.tag, run: true },
  offline: { glyph: COLORS.red, label: COLORS.red, tag: COLORS.tag, dot: true },
  error: { glyph: COLORS.red, label: COLORS.red, tag: COLORS.tag, dot: true },
});
export const MODES = Object.freeze(Object.keys(LOOKS));

// Where things go (Draft 3's key geometry). Nothing but the working run comes closer than 8 px
// to an edge.
const LABEL = { y: 117, size: 20, weight: 600, max: 120 };
const TAG = { y: 24, size: 14, weight: 600, tracking: 0.05, max: 100 };
const GLYPH = { px: 54, cy: 62, alone: 60 }; // the symbol's box, centred at (72, cy); without a label, `alone` px at (72, 72)
const RUN = { inset: 2.25, radius: 17.75, width: 3.5, share: 0.3 }; // working: a stretch of the key's edge, 30 % of it
const BODY = { width: KEY_PX, height: KEY_PX, inset: 0.5, radius: 20 };
const DOT = { x: 122, y: 22, r: 6 };

/** The rounded panel's attributes for a <rect>: the key's body, or a strip slice's. */
const panelBox = ({ width, height, inset, radius }) => `x="${inset}" y="${inset}" width="${width - 2 * inset}" height="${height - 2 * inset}" rx="${radius}"`;

/**
 * A panel, Draft 3's surface: black outside the corners, a gradient from top to bottom, a faint
 * sheen from above (`sheen`, its strength; 0 for none) and an edge (`rim`): a hairline lighter at
 * the top ("plain"), fainter on a black key ("dim"), or a rim in the key's own light ("lit").
 * Keys and strip slices share it. `defs`: more gradients for the caller; `over`: what goes on
 * the panel, in order. The edge goes on last, over everything.
 */
export function panelSvg({ width, height, inset, radius, colors, defs = "", over = [], sheen = 0.05, rim = "plain" }) {
  const [top, bottom] = colors;
  const box = panelBox({ width, height, inset, radius });
  const edge =
    rim === "lit"
      ? `<linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9BE9FC" stop-opacity="0.75"/><stop offset="0.5" stop-color="${COLORS.cyan}" stop-opacity="0.3"/><stop offset="1" stop-color="${COLORS.cyan}" stop-opacity="0.22"/></linearGradient>`
      : `<linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="${rim === "dim" ? 0.06 : 0.13}"/><stop offset="0.4" stop-color="#FFFFFF" stop-opacity="0.05"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0.03"/></linearGradient>`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    "<defs>",
    `<linearGradient id="surface" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`,
    sheen ? `<radialGradient id="sheen" gradientUnits="userSpaceOnUse" cx="${width / 2}" cy="-24" r="118"><stop offset="0" stop-color="#FFFFFF" stop-opacity="${sheen}"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>` : "",
    edge,
    defs,
    "</defs>",
    `<rect width="${width}" height="${height}" fill="#000000"/>`,
    `<rect ${box} fill="url(#surface)"/>`,
    sheen ? `<rect ${box} fill="url(#sheen)"/>` : "",
    ...over,
    `<rect ${box} fill="none" stroke="url(#edge)" stroke-width="1"/>`,
    "</svg>",
  ].join("");
}

/** A label as a key shows it: whole, or cut with an ellipsis to fit the 120 px between the margins. */
export const fitLabel = (label) => fit(label, LABEL.max, LABEL);

/** A glyph's markup in grid units, in `color`; OK gets its letters, as outlines. */
function glyphBody(name, color) {
  const body = GLYPHS[name] ?? GLYPHS.tv;
  if (!body.includes("{text}")) return body;
  const letters = textMarkup("OK", color, { x: 12, y: 12 + capHeight(8) / 2, anchor: "middle", size: 8, tracking: 0.02 });
  return body.replace("{text}", `<g stroke="none">${letters}</g>`);
}

/** A glyph drawn `px` square with its top-left corner at (x, y). */
export function glyphMarkup(name, color, { x, y, px }) {
  const scale = px / 24;
  return `<g transform="translate(${x} ${y}) scale(${+scale.toFixed(4)})" fill="none" stroke="${color}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round">${glyphBody(name, color)}</g>`;
}

const num = (v) => +v.toFixed(2);

/**
 * The key's edge as a track for the working run, from the top centre clockwise: straight pieces
 * and quarter circles (an arc's angles count clockwise from straight up), each with its length.
 */
const TRACK = (() => {
  const { inset: i, radius: r } = RUN;
  const lo = i + r;
  const hi = KEY_PX - i - r;
  const far = KEY_PX - i;
  const side = hi - lo;
  const quarter = (Math.PI * r) / 2;
  const line = (x0, y0, x1, y1, len) => ({ line: true, x0, y0, x1, y1, len });
  const arc = (cx, cy, from) => ({ cx, cy, from, len: quarter });
  const pieces = [
    line(72, i, hi, i, side / 2),
    arc(hi, lo, 0),
    line(far, lo, far, hi, side),
    arc(hi, hi, 90),
    line(hi, far, lo, far, side),
    arc(lo, hi, 180),
    line(i, hi, i, lo, side),
    arc(lo, lo, 270),
    line(lo, i, 72, i, side / 2),
  ];
  let start = 0;
  for (const p of pieces) {
    p.start = start;
    start += p.len;
  }
  return { pieces, total: start, r, outline: panelBox({ width: KEY_PX, height: KEY_PX, inset: i, radius: r }) };
})();

/** The point `d` along a piece of the track. */
function along(piece, d) {
  if (piece.line) {
    const t = piece.len ? d / piece.len : 0;
    return [num(piece.x0 + (piece.x1 - piece.x0) * t), num(piece.y0 + (piece.y1 - piece.y0) * t)];
  }
  const a = ((piece.from + (d / piece.len) * 90) * Math.PI) / 180;
  return [num(piece.cx + TRACK.r * Math.sin(a)), num(piece.cy - TRACK.r * Math.cos(a))];
}

/** The run's path: `share` of the track, starting where `turn` (0..1) has brought it. */
export function runPath(turn) {
  const { pieces, total } = TRACK;
  let at = ((((Number(turn) || 0) % 1) + 1) % 1) * total;
  let left = total * RUN.share;
  let d = "";
  while (left > 1e-6) {
    if (at >= total) at -= total;
    const piece = pieces.find((p) => at < p.start + p.len - 1e-9) ?? pieces[0];
    const from = at - piece.start;
    const take = Math.min(left, piece.len - from);
    if (!d) d = `M${along(piece, from).join(" ")}`;
    const [x, y] = along(piece, from + take);
    d += piece.line ? `L${x} ${y}` : `A${TRACK.r} ${TRACK.r} 0 0 1 ${x} ${y}`;
    at += take;
    left -= take;
  }
  return d;
}

/** Working: the faint track all round the key, and the amber run on it. */
const edgeRun = (turn) => [
  `<rect ${TRACK.outline} fill="none" stroke="#FFFFFF" stroke-opacity="0.07" stroke-width="${RUN.width}"/>`,
  `<path d="${runPath(turn)}" fill="none" stroke="${COLORS.amber}" stroke-width="${RUN.width}" stroke-linecap="round" stroke-linejoin="round"/>`,
];

/**
 * One key face as SVG markup.
 * face = { glyph, label, sub (the tag, e.g. "HDMI 2"), mode, turn (0..1: where the working run is) }
 * The face is also written into a comment, so a test can read back what a key shows.
 */
export function keySvg(face = {}) {
  const mode = LOOKS[face.mode] ? face.mode : "idle";
  const look = LOOKS[mode];
  const label = fitLabel(face.label);
  const sub = String(face.sub ?? "").trim().toUpperCase();
  const glyph = GLYPHS[face.glyph] ? face.glyph : "tv";
  // Without a label the symbol is larger and centred on the key: the arrows and OK.
  const px = label ? GLYPH.px : GLYPH.alone;
  const cy = label ? GLYPH.cy : 72;
  const record = Buffer.from(JSON.stringify({ glyph: face.glyph, label, sub, mode })).toString("base64");

  const defs = [];
  const over = [];
  if (look.lit) {
    // Lit the way the TV's panel is: light across the key, brightest behind the symbol.
    defs.push(`<radialGradient id="light" gradientUnits="userSpaceOnUse" cx="72" cy="${cy + 2}" r="96"><stop offset="0" stop-color="#6FE0FB" stop-opacity="0.58"/><stop offset="0.32" stop-color="${COLORS.cyan}" stop-opacity="0.3"/><stop offset="0.75" stop-color="${COLORS.cyan}" stop-opacity="0.1"/><stop offset="1" stop-color="${COLORS.cyan}" stop-opacity="0.04"/></radialGradient>`);
    over.push(`<rect ${panelBox(BODY)} fill="url(#light)"/>`);
  }
  over.push(`<!-- face:${record} -->`);
  if (sub) over.push(textMarkup(fit(sub, TAG.max, TAG), look.tag, { ...TAG, x: 72, anchor: "middle" }));
  over.push(glyphMarkup(glyph, look.glyph, { x: 72 - px / 2, y: cy - px / 2, px }));
  if (label) over.push(textMarkup(label, look.label, { ...LABEL, x: 72, anchor: "middle" }));
  if (look.run) over.push(...edgeRun(face.turn));
  if (look.dot) over.push(`<circle cx="${DOT.x}" cy="${DOT.y}" r="${DOT.r}" fill="${COLORS.red}"/>`);

  const rim = look.lit ? "lit" : look.surface ? "dim" : "plain";
  return panelSvg({ ...BODY, colors: look.surface ?? SURFACES.key, defs: defs.join(""), over, rim });
}

export const dataUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

/** A key face as an image for setImage(). */
export const keyImage = (face) => dataUrl(keySvg(face));

/** Reads back a record an image was drawn with (`face` for keys, `strip` for strip slices). */
export function recordOf(image, kind = "face") {
  const svg = image.startsWith("data:") ? Buffer.from(image.split(",")[1], "base64").toString("utf8") : image;
  const m = new RegExp(`<!-- ${kind}:([A-Za-z0-9+/=]+) -->`).exec(svg);
  return m ? JSON.parse(Buffer.from(m[1], "base64").toString("utf8")) : null;
}

/** Reads back the face a key image was drawn from (tests). */
export const faceOf = (image) => recordOf(image, "face");

/** A glyph alone, `px` square, on transparent: the action-list icons. */
export function glyphSvg(name, { color = "#FFFFFF", px = 24 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 24 24">${glyphMarkup(name, color, { x: 0, y: 0, px: 24 })}</svg>`;
}
