// Key faces, drawn as SVG at Stream Deck's high-DPI key size (144 × 144). One function draws
// every key in every state, so the keys, the action list, the strip icons and docs/keys.png
// all come from the same drawing.
//
// The look is the one approved on the design canvas ("LG C6 Stream Deck button designs"):
// near-black keys, one cyan for "on, or on screen now", amber while something is in progress
// (waking, pairing), red for faults. The label is part of the image, so it follows the state;
// Stream Deck's own title is off for these actions (UserTitleEnabled: false).
//
// The SVG sticks to what every renderer draws the same way: paths, rects, circles, text and a
// radial gradient. No CSS, no filters, no pathLength (the progress ring's dash is computed
// here). Fonts are the system's: Segoe UI on Windows, the system font on a Mac.

export const KEY_PX = 144;

export const COLORS = Object.freeze({
  cyan: "#3CD3F7",
  amber: "#FFB547",
  red: "#FF6170",
  text: "#F1F4F8",
  idle: "#DCE1E9",
  dim: "#5F6775",
  muted: "#7D8697",
  bg: "#0F1116",
  bgOff: "#0B0C0F",
});

/** How each state looks. `glow`: [colour, opacity] behind the symbol. */
const LOOKS = Object.freeze({
  on: { glyph: COLORS.cyan, label: COLORS.text, sub: "#7FDDF5", bg: COLORS.bg, glow: [COLORS.cyan, 0.24] },
  active: { glyph: COLORS.cyan, label: COLORS.text, sub: "#7FDDF5", bg: COLORS.bg, glow: [COLORS.cyan, 0.24], bar: true },
  idle: { glyph: COLORS.idle, label: "#B3BBC7", sub: COLORS.muted, bg: COLORS.bg },
  standby: { glyph: COLORS.dim, label: COLORS.muted, sub: COLORS.muted, bg: COLORS.bgOff },
  pending: { glyph: COLORS.amber, label: "#FFC978", sub: "#E0A548", bg: COLORS.bg, glow: [COLORS.amber, 0.16], ring: true },
  offline: { glyph: COLORS.dim, label: "#FF8D97", sub: COLORS.muted, bg: COLORS.bgOff, dot: true },
  error: { glyph: COLORS.red, label: "#FF8D97", sub: COLORS.muted, bg: COLORS.bg, glow: [COLORS.red, 0.16] },
});
export const MODES = Object.freeze(Object.keys(LOOKS));

// Symbols on a 24-unit grid, drawn with a 2-unit round stroke. {c} is the symbol's colour
// (for the few filled parts), {bg} the key's background (for "holes").
const GLYPHS = Object.freeze({
  power: '<path d="M12 3v8"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>',
  screen: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><rect x="5" y="6.5" width="14" height="8" rx="0.8" fill="{c}" stroke="none" opacity="0.32"/><path d="M8 20.5h8"/>',
  screenOff: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 20.5h8"/><path transform="translate(7.7 6.2) scale(0.36)" d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" fill="{c}" stroke="none"/>',
  laptop: '<rect x="4.5" y="4.5" width="15" height="10.5" rx="1.5"/><path d="M2.5 18.5h19"/>',
  gamepad: '<path d="M7.5 7h9a4.5 4.5 0 0 1 4.4 3.6l.9 4.6a2.5 2.5 0 0 1-4.3 2.1l-1.9-1.8H8.4l-1.9 1.8a2.5 2.5 0 0 1-4.3-2.1l.9-4.6A4.5 4.5 0 0 1 7.5 7z"/><path d="M7.5 9.9v3.2M5.9 11.5h3.2"/><path d="M16 10.4h.01M18 12.6h.01"/>',
  box: '<rect x="3.5" y="8.5" width="17" height="7.5" rx="2"/><path d="M7 19.5h10"/><path d="M7.5 12.25h.01"/>',
  hdmi: '<path d="M3 8.5h18v4.2l-2.2 2.8H5.2L3 12.7z"/><path d="M7 11.5h10"/>',
  speaker: '<path d="M4 9.5h3.2L11.5 6v12l-4.3-3.5H4z"/><path d="M15.2 9.2a4 4 0 0 1 0 5.6"/><path d="M17.9 6.6a7.6 7.6 0 0 1 0 10.8"/>',
  mute: '<path d="M4 9.5h3.2L11.5 6v12l-4.3-3.5H4z"/><path d="m15.5 9.5 5 5M20.5 9.5l-5 5"/>',
  optical: '<rect x="6.5" y="8" width="11" height="9" rx="1.6"/><path d="M9.5 8V5.5h5V8"/><path d="M12 17v3.5"/><circle cx="12" cy="12.5" r="1.7" fill="{c}" stroke="none"/>',
  apps: '<rect x="4" y="4" width="7" height="7" rx="1.8"/><rect x="13" y="4" width="7" height="7" rx="1.8"/><rect x="4" y="13" width="7" height="7" rx="1.8"/><rect x="13" y="13" width="7" height="7" rx="1.8"/>',
  home: '<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5.5h4V20"/>',
  back: '<path d="M9.5 14.5 4.5 9.5l5-5"/><path d="M4.5 9.5h10a5 5 0 0 1 0 10H11"/>',
  ok: '<circle cx="12" cy="12" r="9"/><text x="12" y="15" text-anchor="middle" font-size="8" font-weight="700" font-family="Segoe UI, Helvetica Neue, Arial, sans-serif" fill="{c}" stroke="none">OK</text>',
  up: '<path d="M5.5 15.5 12 9l6.5 6.5"/>',
  down: '<path d="M5.5 8.5 12 15l6.5-6.5"/>',
  left: '<path d="M15.5 5.5 9 12l6.5 6.5"/>',
  right: '<path d="M8.5 5.5 15 12l-6.5 6.5"/>',
  sliders: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2.2" fill="{bg}"/><circle cx="15.5" cy="12" r="2.2" fill="{bg}"/><circle cx="8" cy="17" r="2.2" fill="{bg}"/>',
  playpause: '<path d="M4.5 6.5v11l8-5.5z" fill="{c}"/><path d="M16 6.5v11M20 6.5v11"/>',
  remote: '<rect x="7" y="2.5" width="10" height="19" rx="3"/><circle cx="12" cy="8" r="2.2"/><path d="M10 13.5h.01M14 13.5h.01M10 17h.01M14 17h.01"/>',
  tv: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 20.5h8"/>',
  tvback: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 20.5h8"/><path d="M13.6 7.6 10.4 10.5l3.2 2.9"/>',
  pair: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 20.5h8"/><path d="m8.6 10.6 2.3 2.3 4.5-4.6"/>',
  pairWait: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 20.5h8"/><path d="M8 10.5h.01M12 10.5h.01M16 10.5h.01"/>',
  pairFail: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 20.5h8"/><path d="M12 7.4v4"/><path d="M12 14.1h.01"/>',
  navh: '<path d="M7 7.5 2.5 12 7 16.5M17 7.5l4.5 4.5-4.5 4.5M3 12h18"/>',
  navv: '<path d="M7.5 7 12 2.5 16.5 7M7.5 17l4.5 4.5 4.5-4.5M12 3v18"/>',
});
export const GLYPH_NAMES = Object.freeze(Object.keys(GLYPHS));
const ARROWS = new Set(["up", "down", "left", "right"]);

const LABEL_FONT = "Segoe UI, Inter, SF Pro Text, Helvetica Neue, Arial, sans-serif";
const TAG_FONT = "Cascadia Mono, Consolas, JetBrains Mono, Menlo, monospace";

const escapeXml = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch]);

/** A key label is drawn on one line; anything longer than this gets an ellipsis. */
export const MAX_LABEL = 13;
const fitLabel = (label) => {
  const s = String(label ?? "").trim();
  return s.length > MAX_LABEL ? `${s.slice(0, MAX_LABEL - 1).trimEnd()}…` : s;
};

/** The symbol's markup in its colour, in the grid's own units. */
function glyphMarkup(name, color, bg) {
  const body = GLYPHS[name] ?? GLYPHS.tv;
  return body.replaceAll("{c}", color).replaceAll("{bg}", bg);
}

// The progress ring follows the key's edge: a rounded square inset 4 px, corner radius 19.
const RING = { x: 4, y: 4, size: 136, r: 19, width: 3.5 };
const RING_LENGTH = 4 * (RING.size - 2 * RING.r) + 2 * Math.PI * RING.r;

/**
 * One key face as SVG markup.
 * face = { glyph, label, sub, mode, progress (0..1, for "pending"), beta, macro }
 * The face is also written into a comment, so a test can read back what a key shows.
 */
export function keySvg(face = {}) {
  const mode = LOOKS[face.mode] ? face.mode : "idle";
  const look = LOOKS[mode];
  const label = fitLabel(face.label);
  const sub = String(face.sub ?? "").trim().toUpperCase();
  const hasLabel = label.length > 0;
  // With a label the symbol sits higher and a little smaller; arrows and OK fill the key.
  const size = hasLabel ? 56 : 64;
  const x = hasLabel ? 44 : 40;
  const y = hasLabel ? 34 : 40;
  const scale = (size / 24).toFixed(4);
  const strokeWidth = ARROWS.has(face.glyph) ? 2.2 : 2;
  const fontSize = label.length <= 7 ? 20 : label.length <= 9 ? 18 : 16;
  const record = Buffer.from(JSON.stringify({ glyph: face.glyph, label, sub, mode })).toString("base64");

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${KEY_PX}" height="${KEY_PX}" viewBox="0 0 ${KEY_PX} ${KEY_PX}">`,
    `<!-- face:${record} -->`,
    `<rect width="${KEY_PX}" height="${KEY_PX}" fill="${look.bg}"/>`,
  ];
  if (look.glow) {
    const [color, opacity] = look.glow;
    parts.push(
      `<defs><radialGradient id="glow" cx="72" cy="60" r="71" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>`,
      `<rect width="${KEY_PX}" height="${KEY_PX}" fill="url(#glow)"/>`,
    );
  }
  if (look.ring) {
    const progress = Math.max(0.03, Math.min(1, Number(face.progress ?? 0.5) || 0));
    const dash = (RING_LENGTH * progress).toFixed(2);
    const box = `x="${RING.x}" y="${RING.y}" width="${RING.size}" height="${RING.size}" rx="${RING.r}" fill="none" stroke-width="${RING.width}"`;
    parts.push(`<rect ${box} stroke="${COLORS.amber}" stroke-opacity="0.2"/>`);
    parts.push(`<rect ${box} stroke="${COLORS.amber}" stroke-linecap="round" stroke-dasharray="${dash} ${RING_LENGTH.toFixed(2)}"/>`);
  }
  if (sub) parts.push(`<text x="14" y="25" font-family="${TAG_FONT}" font-size="11" font-weight="600" letter-spacing="0.9" fill="${look.sub}">${escapeXml(sub)}</text>`);
  if (face.beta) {
    parts.push(`<rect x="100" y="12.5" width="31" height="15" rx="5" fill="none" stroke="${COLORS.amber}" stroke-opacity="0.75" stroke-width="1.5"/>`);
    parts.push(`<text x="115.5" y="23.6" text-anchor="middle" font-family="${TAG_FONT}" font-size="9.5" font-weight="600" letter-spacing="0.8" fill="${COLORS.amber}">BETA</text>`);
  }
  if (look.dot) parts.push(`<circle cx="125" cy="21" r="8" fill="${COLORS.red}" fill-opacity="0.2"/><circle cx="125" cy="21" r="5" fill="${COLORS.red}"/>`);
  parts.push(`<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="${look.glyph}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${glyphMarkup(face.glyph, look.glyph, look.bg)}</g>`);
  if (face.macro) {
    parts.push(`<g transform="translate(89 70)"><path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z" fill="${look.glyph}" stroke="${look.bg}" stroke-width="1.6" stroke-linejoin="round"/></g>`);
  }
  if (hasLabel) {
    const baseline = Math.round(113 + fontSize * 0.36);
    parts.push(`<text x="72" y="${baseline}" text-anchor="middle" font-family="${LABEL_FONT}" font-size="${fontSize}" font-weight="600" fill="${look.label}">${escapeXml(label)}</text>`);
  }
  if (look.bar) parts.push(`<rect x="50" y="130" width="44" height="5" rx="2.5" fill="${COLORS.cyan}"/>`);
  parts.push("</svg>");
  return parts.join("");
}

const dataUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

/** A key face as an image for setImage(). */
export const keyImage = (face) => dataUrl(keySvg(face));

/** Reads back the face a key image was drawn from (tests). */
export function faceOf(image) {
  const svg = image.startsWith("data:") ? Buffer.from(image.split(",")[1], "base64").toString("utf8") : image;
  const m = /<!-- face:([A-Za-z0-9+/=]+) -->/.exec(svg);
  return m ? JSON.parse(Buffer.from(m[1], "base64").toString("utf8")) : null;
}

/** A symbol alone, `px` square, on transparent: the action-list icons and the strip's icon. */
export function glyphSvg(name, { color = "#FFFFFF", px = 24, stroke = 2 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 24 24"><g fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${glyphMarkup(name, color, "none")}</g></svg>`;
}

export const glyphImage = (name, options) => dataUrl(glyphSvg(name, options));
