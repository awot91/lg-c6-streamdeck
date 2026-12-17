// Key faces, drawn as SVG at Stream Deck's high-DPI key size (144 × 144). One function draws
// every key in every state, so the keys, the action list, the profile and docs/keys.png all
// come from the same drawing.
//
// The look is Draft 2 of the design ("LG C6 Stream Deck button designs, Draft 2"): a dark key
// lit from above (a gradient, a sheen, a hairline edge), Tabler glyphs (glyphs.js), Geist type
// drawn as outlines (text.js). Each state has its colour and a second cue that needs no colour:
// light behind the glyph (on, active), a dimmer key (standby), an amber ring that turns
// (working), a red dot (fault). The label is part of the image, so it follows the state; Stream
// Deck's own title is off for these actions (UserTitleEnabled: false).
//
// The SVG sticks to what every renderer draws the same way: paths, rects, circles, linear and
// radial gradients, opacity. No CSS, no filters, no text elements.

import { GLYPHS, STROKE, SYMBOL_ONLY } from "./glyphs.js";
import { capHeight, fit, textMarkup } from "./text.js";

export const KEY_PX = 144;

export const COLORS = Object.freeze({
  cyan: "#4CD3F7", // active
  amber: "#FFB547", // working
  red: "#FF5C5C", // fault, muted
  white: "#FFFFFF", // label, active
  label: "#E8ECF1", // label, idle
  glyph: "#DCE1E7", // glyph, idle
  tag: "#9199A5", // tags, captions, the strip's second line
  dimText: "#6E7681", // label and tag, standby
  dimGlyph: "#646C77", // glyph, standby
});

/** A surface, top → bottom of its gradient. */
export const SURFACES = Object.freeze({
  key: ["#24282F", "#101215"],
  standby: ["#1A1D22", "#0C0E10"],
  strip: ["#1F2329", "#111316"],
});

/** How each state looks: glyph, label and tag colours, the surface, the second cue. */
const LOOKS = Object.freeze({
  on: { glyph: COLORS.cyan, label: COLORS.white, tag: COLORS.tag, light: true },
  active: { glyph: COLORS.cyan, label: COLORS.white, tag: COLORS.tag, light: true },
  idle: { glyph: COLORS.glyph, label: COLORS.label, tag: COLORS.tag },
  standby: { glyph: COLORS.dimGlyph, label: COLORS.dimText, tag: COLORS.dimText, surface: SURFACES.standby },
  pending: { glyph: COLORS.amber, label: COLORS.amber, tag: COLORS.tag, ring: true },
  offline: { glyph: COLORS.red, label: COLORS.red, tag: COLORS.tag, dot: true },
  error: { glyph: COLORS.red, label: COLORS.red, tag: COLORS.tag, dot: true },
});
export const MODES = Object.freeze(Object.keys(LOOKS));

// Where things go (Draft 2's key geometry). Nothing comes closer than 8 px to an edge.
const LABEL = { y: 116, size: 20, weight: 600, max: 120 };
const TAG = { y: 24, size: 14, weight: 600, tracking: 0.06, max: 96 };
const GLYPH_PX = 48; // its box, centred at (72, 63); without a label at (72, 72)
const RING = { r: 30, width: 3.5, sweep: 110 };
const BODY = { width: KEY_PX, height: KEY_PX, inset: 0.5, radius: 20 };
const DOT = { x: 124, y: 19, r: 5 };

/** The rounded panel's attributes for a <rect>: the key's body, or a strip slice's. */
const panelBox = ({ width, height, inset, radius }) => `x="${inset}" y="${inset}" width="${width - 2 * inset}" height="${height - 2 * inset}" rx="${radius}"`;

/**
 * A lit panel, Draft 2's "Surface" recipe: black outside the corners, a gradient from top to
 * bottom, a sheen from above and a hairline edge. Keys and strip slices share it. `defs`: more
 * gradients for the caller; `over`: what goes on the panel, in order.
 */
export function panelSvg({ width, height, inset, radius, colors, defs = "", over = [] }) {
  const [top, bottom] = colors;
  const box = panelBox({ width, height, inset, radius });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    "<defs>",
    `<linearGradient id="surface" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`,
    `<radialGradient id="sheen" gradientUnits="userSpaceOnUse" cx="${width / 2}" cy="-24" r="118"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.07"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>`,
    '<linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.16"/><stop offset="0.4" stop-color="#FFFFFF" stop-opacity="0.05"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0.03"/></linearGradient>',
    defs,
    "</defs>",
    `<rect width="${width}" height="${height}" fill="#000000"/>`,
    `<rect ${box} fill="url(#surface)"/>`,
    `<rect ${box} fill="url(#sheen)"/>`,
    `<rect ${box} fill="none" stroke="url(#edge)" stroke-width="1"/>`,
    ...over,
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

const point = (cx, cy, r, degrees) => {
  const a = (degrees * Math.PI) / 180;
  return `${(cx + r * Math.sin(a)).toFixed(2)} ${(cy - r * Math.cos(a)).toFixed(2)}`;
};

/** The working ring around the glyph: a track, and an amber arc that turns with `turn` (0..1). */
function ring(cx, cy, turn) {
  const from = ((Number(turn) || 0) % 1) * 360;
  const arc = `M${point(cx, cy, RING.r, from)}A${RING.r} ${RING.r} 0 0 1 ${point(cx, cy, RING.r, from + RING.sweep)}`;
  return [
    `<circle cx="${cx}" cy="${cy}" r="36" fill="url(#warm)"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${RING.r}" fill="none" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="${RING.width}"/>`,
    `<path d="${arc}" fill="none" stroke="${COLORS.amber}" stroke-width="${RING.width}" stroke-linecap="round"/>`,
  ];
}

/**
 * One key face as SVG markup.
 * face = { glyph, label, sub (the tag, e.g. "HDMI 2"), mode, turn (0..1: where the working ring is) }
 * The face is also written into a comment, so a test can read back what a key shows.
 */
export function keySvg(face = {}) {
  const mode = LOOKS[face.mode] ? face.mode : "idle";
  const look = LOOKS[mode];
  const label = fitLabel(face.label);
  const sub = String(face.sub ?? "").trim().toUpperCase();
  const glyph = GLYPHS[face.glyph] ? face.glyph : "tv";
  // Without a label the glyph is centred on the key, as Draft 2 draws the arrows and OK.
  const cy = label ? 63 : 72;
  const record = Buffer.from(JSON.stringify({ glyph: face.glyph, label, sub, mode })).toString("base64");

  const defs = [];
  const over = [];
  if (look.light) {
    defs.push(`<radialGradient id="light" gradientUnits="userSpaceOnUse" cx="72" cy="${cy}" r="54"><stop offset="0" stop-color="${COLORS.cyan}" stop-opacity="0.38"/><stop offset="0.28" stop-color="${COLORS.cyan}" stop-opacity="0.18"/><stop offset="0.6" stop-color="${COLORS.cyan}" stop-opacity="0.05"/><stop offset="1" stop-color="${COLORS.cyan}" stop-opacity="0"/></radialGradient>`);
    over.push(`<rect ${panelBox(BODY)} fill="url(#light)"/>`);
  }
  if (look.ring) {
    defs.push(`<radialGradient id="warm" gradientUnits="userSpaceOnUse" cx="72" cy="${cy}" r="36"><stop offset="0" stop-color="${COLORS.amber}" stop-opacity="0.1"/><stop offset="0.75" stop-color="${COLORS.amber}" stop-opacity="0.05"/><stop offset="1" stop-color="${COLORS.amber}" stop-opacity="0"/></radialGradient>`);
    over.push(...ring(72, cy, face.turn));
  }
  over.push(`<!-- face:${record} -->`);
  if (sub) over.push(textMarkup(fit(sub, TAG.max, TAG), look.tag, { ...TAG, x: 72, anchor: "middle" }));
  over.push(glyphMarkup(glyph, look.glyph, { x: 72 - GLYPH_PX / 2, y: cy - GLYPH_PX / 2, px: GLYPH_PX }));
  if (label) over.push(textMarkup(label, look.label, { ...LABEL, x: 72, anchor: "middle" }));
  if (look.dot) over.push(`<circle cx="${DOT.x}" cy="${DOT.y}" r="${DOT.r}" fill="${COLORS.red}"/>`);

  return panelSvg({ ...BODY, colors: look.surface ?? SURFACES.key, defs: defs.join(""), over });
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
