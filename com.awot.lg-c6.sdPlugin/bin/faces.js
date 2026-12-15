// What each key shows, decided from one snapshot of the TV (tv.snapshot()) and what that key
// itself is doing. No I/O and no clock of their own (the snapshot carries `now`), so the tests
// can walk through every case.
//
// The key's own part, `k`:
//   flash        { kind: "paired" | "pairFailed", until }  a result shown for a moment
//   pairingHere  this key started the pairing that is under way
//   wakingHere   this key's press is waking the TV
//   claim        { input, until }  the input pressed last, shown as on screen until the TV says

import { inputAppId } from "./tv.js";

export const INPUT_GLYPHS = Object.freeze(["hdmi", "laptop", "gamepad", "box"]);
const DEFAULT_INPUT = "HDMI_1";

/** "HDMI_2" → "HDMI 2"; any other id as it is. */
export const inputTag = (id) => {
  const m = /^HDMI_(\d+)$/i.exec(String(id ?? ""));
  return m ? `HDMI ${m[1]}` : String(id ?? "");
};

/** An Input key's settings, with the defaults filled in. */
export function inputSettings(settings = {}) {
  const raw = typeof settings?.input === "string" ? settings.input.trim() : "";
  const input = /^[A-Za-z0-9_]{1,32}$/.test(raw) ? raw : DEFAULT_INPUT;
  const glyph = INPUT_GLYPHS.includes(settings?.glyph) ? settings.glyph : "hdmi";
  const label = String(settings?.label ?? "").trim() || inputTag(input);
  return { input, glyph, label, tag: inputTag(input) };
}

/** How far along an activity { startedAt, until } is, 0..1. */
export function progressOf(activity, now) {
  if (!activity) return 0;
  const span = activity.until - activity.startedAt;
  return span > 0 ? Math.max(0, Math.min(1, (now - activity.startedAt) / span)) : 1;
}

const pairingFace = (s) => ({ glyph: "pairWait", label: "Allow on TV", mode: "pending", progress: progressOf(s.pairing, s.now) });

function flashFace(k, now) {
  if (!k?.flash || k.flash.until <= now) return null;
  if (k.flash.kind === "paired") return { glyph: "pair", label: "Paired", mode: "on" };
  if (k.flash.kind === "pairFailed") return { glyph: "pairFail", label: "Pair failed", mode: "error" };
  return null;
}

/** The Power key: Set up → Pair TV → On / Standby / Waking… / Offline. */
export function powerFace(s, k = {}) {
  const flash = flashFace(k, s.now);
  if (flash) return flash;
  if (!s.configured) return { glyph: "pairWait", label: "Set up", mode: "idle" };
  if (s.pairing && k.pairingHere) return pairingFace(s);
  if (!s.paired) return { glyph: "pairWait", label: "Pair TV", mode: "idle" };
  if (s.waking) return { glyph: "power", label: "Waking…", mode: "pending", progress: progressOf(s.waking, s.now) };
  if (s.isOn) return { glyph: "power", label: "On", mode: "on" };
  if (s.problem?.code === "WAKE_TIMEOUT") return { glyph: "power", label: "Offline", mode: "offline" };
  return { glyph: "power", label: "Standby", mode: "standby" };
}

/** An Input key: lit (cyan bar) while its input is on screen, dim while the TV is off. */
export function inputFace(s, settings, k = {}) {
  const { input, glyph, label, tag } = inputSettings(settings);
  const flash = flashFace(k, s.now);
  if (flash) return { ...flash, sub: tag };
  if (s.pairing && k.pairingHere) return { ...pairingFace(s), sub: tag };
  const base = { glyph, label, sub: tag };
  if (!s.configured || !s.paired) return { ...base, mode: "standby" };
  if (s.waking && k.wakingHere) return { ...base, label: "Waking…", mode: "pending", progress: progressOf(s.waking, s.now) };
  if (!s.isOn) return { ...base, mode: "standby" };
  const claimed = k.claim && k.claim.until > s.now ? k.claim.input === input : null;
  const onScreen = claimed ?? s.appId === inputAppId(input, s.inputs);
  return { ...base, mode: onScreen ? "active" : "idle" };
}
