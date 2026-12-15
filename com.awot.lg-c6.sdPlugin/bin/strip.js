// What the TV Volume dial's strip shows (layouts/volume.json): caption, icon, value, a line
// under it and the level bar. Decided from one snapshot of the TV, like the keys (faces.js).
//
// The dial's own part, `k`:
//   claim        { level?, muted?, until }  what was just turned or pressed, shown until the
//                TV's reading catches up; a level in the claim is drawn cyan ("live")
//   pairingHere  this dial started the pairing that is under way

import { COLORS, glyphImage } from "./key-image.js";

const SUBTLE = "#8E97A6";
const DIMMED = "#7D8697";
const AMBER_TEXT = "#FFC978";
const RED_TEXT = "#FF8D97";
const BAR_MUTED = "#4A505B";

// What webOS calls its sound outputs. The TV's own speakers need no word.
const SOUND_OUTPUTS = Object.freeze({
  tv_speaker: "",
  external_optical: "Optical out",
  external_speaker: "External speaker",
  external_arc: "HDMI ARC",
  bt_soundbar: "Bluetooth",
  headphone: "Headphones",
  lineout: "Line out",
  tv_external_speaker: "TV + external",
  tv_speaker_headphone: "TV + headphones",
});

/** A sound output as the strip says it; unknown ones are spelled out from their id. */
export function soundOutputLabel(id) {
  if (!id) return "";
  if (id in SOUND_OUTPUTS) return SOUND_OUTPUTS[id];
  const words = String(id).replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function strip({ icon, iconColor, value, valueColor = COLORS.text, size, sub = "", subColor = SUBTLE, level = null, barColor = COLORS.cyan }) {
  return {
    icon: glyphImage(icon, { color: iconColor, px: 38 }),
    value: { value, color: valueColor, font: { size, weight: 600 } },
    sub: { value: sub, color: subColor },
    indicator: level === null ? { value: 0, enabled: false } : { value: Math.max(0, Math.min(100, level)), bar_fill_c: barColor, enabled: true },
  };
}

/** The setFeedback payload for the TV Volume dial. */
export function volumeFeedback(s, k = {}) {
  const claim = k.claim && k.claim.until > s.now ? k.claim : null;
  if (!s.configured) return strip({ icon: "pairWait", iconColor: COLORS.idle, value: "Set up", size: 20, sub: "Add the TV's IP address" });
  if (s.pairing && k.pairingHere) return strip({ icon: "pairWait", iconColor: COLORS.amber, value: "Allow", valueColor: AMBER_TEXT, size: 24, sub: "on the TV", subColor: COLORS.amber });
  if (!s.paired) return strip({ icon: "pairWait", iconColor: COLORS.idle, value: "Pair", size: 24, sub: "Press to pair" });
  if (s.waking) return strip({ icon: "speaker", iconColor: COLORS.amber, value: "Waking…", valueColor: AMBER_TEXT, size: 20 });
  if (!s.isOn) return strip({ icon: "speaker", iconColor: COLORS.dim, value: "Off", valueColor: DIMMED, size: 24, sub: "TV is off", subColor: DIMMED });

  // The sound goes to a device that doesn't follow the TV's volume (an amplifier on optical):
  // the TV can't change what you hear, so the dial doesn't pretend to.
  if (s.volume?.adjustable === false) {
    const optical = s.volume.soundOutput === "external_optical";
    return strip({ icon: optical ? "optical" : "speaker", iconColor: COLORS.idle, value: soundOutputLabel(s.volume.soundOutput) || "External", size: 20, sub: "Set it on the amp" });
  }

  const level = claim?.level ?? s.volume?.level ?? null;
  const muted = claim?.muted ?? s.volume?.muted ?? false;
  const sub = soundOutputLabel(s.volume?.soundOutput);
  if (level === null) return strip({ icon: "speaker", iconColor: COLORS.idle, value: "—", size: 32, sub });
  if (muted) return strip({ icon: "mute", iconColor: COLORS.red, value: "Muted", valueColor: RED_TEXT, size: 24, sub, level, barColor: BAR_MUTED });
  const live = claim?.level !== undefined && claim !== null;
  return strip({ icon: "speaker", iconColor: live ? COLORS.cyan : COLORS.idle, value: String(level), valueColor: live ? COLORS.cyan : COLORS.text, size: 32, sub, level });
}
