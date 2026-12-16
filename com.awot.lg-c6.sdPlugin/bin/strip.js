// What each dial's strip shows, decided from one snapshot of the TV, like the keys (faces.js),
// and drawn as one image per slice (strip-image.js). Each function returns the setFeedback
// payload: { canvas }.
//
// The dial's own part, `k`:
//   claim        { level?, muted?, until }  what was just turned or pressed, shown until the
//                TV's reading catches up; a level in the claim is drawn live (cyan)
//   pairingHere  this dial started the pairing that is under way

import { fitPrimary, stripImage } from "./strip-image.js";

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

// Shorter names for the note beside the header, where there is little room (it is left out when
// a name doesn't fit there whole).
const NOTE_NAMES = Object.freeze({ external_optical: "Optical", external_speaker: "Speaker", tv_external_speaker: "TV + speaker", tv_speaker_headphone: "TV + phones" });
const noteFor = (id) => NOTE_NAMES[id] ?? soundOutputLabel(id);

const feedback = (slice) => ({ canvas: stripImage(slice) });

/** What every dial shows before it can do its job, or null when it can. */
function notReady(s, k, header, glyph) {
  if (!s.configured) return feedback({ header, glyph: "pairWait", primary: "Set up", secondary: "Enter the TV’s IP" });
  if (s.pairing && k.pairingHere) return feedback({ header, glyph: "pairWait", tone: "pending", primary: "Allow", secondary: "on the TV" });
  if (!s.paired) return feedback({ header, glyph: "pairWait", primary: "Pair", secondary: "Press to pair" });
  if (s.waking && !k.browsing) return feedback({ header, glyph, tone: "pending", primary: "Waking…" });
  if (!s.isOn) return feedback({ header, glyph, tone: "off", primary: "Off", secondary: "TV is off" });
  return null;
}

/** TV Volume: the TV's own level, live while turning; Muted in red; where the sound goes. */
export function volumeFeedback(s, k = {}) {
  const header = "TV volume";
  const early = notReady(s, k, header, "volume");
  if (early) return early;

  // The sound goes to a device that doesn't follow the TV's volume (an amplifier on optical):
  // the TV can't change what you hear, so the dial doesn't pretend to.
  const output = s.volume?.soundOutput;
  if (s.volume?.adjustable === false) {
    const glyph = output === "external_optical" ? "optical" : "volume";
    return feedback({ header, glyph, primary: soundOutputLabel(output) || "External", secondary: "Set it on the amp" });
  }

  const claim = k.claim && k.claim.until > s.now ? k.claim : null;
  const level = claim?.level ?? s.volume?.level ?? null;
  const muted = claim?.muted ?? s.volume?.muted ?? false;
  const note = noteFor(output);
  if (level === null) return feedback({ header, note, glyph: "volume", value: "—" });
  if (muted) return feedback({ header, note, glyph: "muted", tone: "muted", primary: "Muted", level });
  const live = claim !== null && claim.level !== undefined;
  return feedback({ header, note, glyph: "volume", tone: live ? "live" : "idle", value: level, level });
}

/**
 * Browse Inputs. Resting, it shows what is on screen; turning browses ("‹ PS5 ›", amber) and
 * nothing switches until a press. `k.choices`: [{ input, label, glyph, tag }] in browsing order;
 * `k.browsing`: { index, until } while browsing.
 */
export function inputDialFeedback(s, k = {}) {
  const header = "Input";
  const choices = k.choices ?? [];
  const browsing = k.browsing && k.browsing.until > s.now ? choices[k.browsing.index] : null;
  if (browsing && s.configured && s.paired && !(s.pairing && k.pairingHere)) {
    return feedback({ header, glyph: browsing.glyph, tone: "pending", primary: fitPrimary(browsing.label, ["‹ ", " ›"]), secondary: "Press to switch" });
  }
  const early = notReady(s, k, header, "hdmi");
  if (early) return early;
  const claimed = k.claim && k.claim.until > s.now ? choices.find((c) => c.input === k.claim.input) : null;
  const onScreen = claimed ?? choices.find((c) => c.appId === s.appId);
  if (onScreen) return feedback({ header, glyph: onScreen.glyph, primary: onScreen.label, secondary: onScreen.tag });
  const app = (s.apps ?? []).find((a) => a.id === s.appId);
  return feedback({ header, glyph: "apps", primary: app?.title ?? "An app", secondary: "Turn to browse" });
}

/** Navigate: left and right, or up and down (settings.axis); press for OK, tap for Back. */
export function navigateFeedback(s, settings, k = {}) {
  const header = "Navigate";
  const vertical = settings?.axis === "vertical";
  const glyph = vertical ? "navv" : "navh";
  const early = notReady(s, k, header, glyph);
  if (early) return early;
  const live = k.activeUntil > s.now;
  return feedback({ header, glyph, tone: live ? "live" : "idle", primary: vertical ? "Up/Down" : "Left/Right", secondary: "Press: OK" });
}

/** Playback: turn to rewind or fast-forward, press or tap for play or pause. */
export function playbackFeedback(s, k = {}) {
  const header = "Playback";
  const early = notReady(s, k, header, "playpause");
  if (early) return early;
  const live = k.activeUntil > s.now;
  return feedback({ header, glyph: "playpause", tone: live ? "live" : "idle", primary: "Play/Pause", secondary: "Turn: seek" });
}
