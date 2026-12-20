// What each key shows, decided from one snapshot of the TV (tv.snapshot()) and what that key
// itself is doing. No I/O and no clock of their own (the snapshot carries `now`), so the tests
// can walk through every case.
//
// The key's own part, `k`:
//   flash        { kind: "paired" | "pairFailed", until }  a result shown for a moment
//   pairingHere  this key started the pairing that is under way
//   wakingHere   this key's press is waking the TV
//   claim        { input, until }  the input pressed last, shown as on screen until the TV says
//   soundClaim   { output, until }  the sound output an Input key moved to, the same way

import { inputAppId } from "./tv.js";

/** The symbols an Input key can have, in the settings' order. */
export const INPUT_GLYPHS = Object.freeze(["hdmi", "laptop", "pc", "gamepad", "arcade", "box"]);
/** Where an Input key can put the sound, as webOS names the outputs. Anything else: leave it. */
export const SOUND_CHOICES = Object.freeze({ tv_speaker: "TV speakers", external_optical: "optical" });
const DEFAULT_INPUT = "HDMI_1";

/** "HDMI_2" → "HDMI 2"; any other id as it is. */
export const inputTag = (id) => {
  const m = /^HDMI_(\d+)$/i.exec(String(id ?? ""));
  return m ? `HDMI ${m[1]}` : String(id ?? "");
};

/**
 * An Input key's settings, with the defaults filled in. An Input key is also what other remotes
 * call a scene: besides the input it can put the sound somewhere (`sound`, "" to leave it).
 */
export function inputSettings(settings = {}) {
  const raw = typeof settings?.input === "string" ? settings.input.trim() : "";
  const input = /^[A-Za-z0-9_]{1,32}$/.test(raw) ? raw : DEFAULT_INPUT;
  const glyph = INPUT_GLYPHS.includes(settings?.glyph) ? settings.glyph : "hdmi";
  const label = String(settings?.label ?? "").trim() || inputTag(input);
  const sound = Object.hasOwn(SOUND_CHOICES, settings?.sound) ? settings.sound : "";
  return { input, glyph, label, sound, tag: inputTag(input) };
}

/** How long the working run takes to go round the key once. */
export const TURN_MS = 1200;

/** Where the working run is at `now`, 0..1 of a turn: it goes round while something is under way. */
export const turnOf = (now) => (now % TURN_MS) / TURN_MS;

const pairingFace = (s) => ({ glyph: "pairWait", label: "Allow on TV", mode: "pending", turn: turnOf(s.now) });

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
  if (s.waking) return { glyph: "power", label: "Waking…", mode: "pending", turn: turnOf(s.now) };
  if (s.isOn) return { glyph: "power", label: "On", mode: "on" };
  if (s.problem?.code === "WAKE_TIMEOUT") return { glyph: "power", label: "Offline", mode: "offline" };
  return { glyph: "power", label: "Standby", mode: "standby" };
}

/**
 * An Input key: lit while its input is on screen, and, when the key sets the sound, while the
 * sound is there too; dim while the TV is off.
 */
export function inputFace(s, settings, k = {}) {
  const { input, glyph, label, sound, tag } = inputSettings(settings);
  const flash = flashFace(k, s.now);
  if (flash) return { ...flash, sub: tag };
  if (s.pairing && k.pairingHere) return { ...pairingFace(s), sub: tag };
  const base = { glyph, label, sub: tag };
  if (!s.configured || !s.paired) return { ...base, mode: "standby" };
  if (s.waking && k.wakingHere) return { ...base, label: "Waking…", mode: "pending", turn: turnOf(s.now) };
  if (!s.isOn) return { ...base, mode: "standby" };
  const claimed = k.claim && k.claim.until > s.now ? k.claim.input === input : null;
  const onScreen = claimed ?? s.appId === inputAppId(input, s.inputs);
  const output = k.soundClaim && k.soundClaim.until > s.now ? k.soundClaim.output : s.volume?.soundOutput;
  const soundThere = !sound || output === sound;
  return { ...base, mode: onScreen && soundThere ? "active" : "idle" };
}

// ---- v1.1 ------------------------------------------------------------------------------

/** The Screen key: "Screen" while the panel is on, lit "Screen off" while it is off. */
export function screenFace(s, k = {}) {
  const flash = flashFace(k, s.now);
  if (flash) return flash;
  if (s.pairing && k.pairingHere) return pairingFace(s);
  if (!s.configured || !s.paired || !s.isOn) return { glyph: "screen", label: "Screen", mode: "standby" };
  const claim = k.screenClaim && k.screenClaim.until > s.now ? k.screenClaim.off : undefined;
  return (claim ?? s.screenOff) ? { glyph: "screenOff", label: "Screen off", mode: "on" } : { glyph: "screen", label: "Screen", mode: "idle" };
}

/**
 * Common apps and their ids, for when the TV won't share its own list (reading it takes a
 * permission an unsigned pairing may not get). Anything else can be typed as an app id.
 */
export const COMMON_APPS = Object.freeze([
  { id: "youtube.leanback.v4", title: "YouTube" },
  { id: "netflix", title: "Netflix" },
  { id: "amazon", title: "Prime Video" },
  { id: "com.disney.disneyplus-prod", title: "Disney+" },
  { id: "com.apple.appletv", title: "Apple TV" },
  { id: "cdp-30", title: "Plex" },
  { id: "spotify-beehive", title: "Spotify" },
]);

const APP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * An App key's settings: the app (typed id first, then the one picked), and its label. Without a
 * typed label the key goes by the app's name: the plugin's own short one for the common apps
 * ("Prime Video", where a TV may say "Amazon Prime Video"), else the TV's, else the id.
 */
export function appSettings(settings = {}, known = []) {
  const typed = String(settings?.customApp ?? "").trim();
  const picked = String(settings?.app ?? "").trim();
  const id = APP_ID.test(typed) ? typed : APP_ID.test(picked) ? picked : "";
  const title = [...COMMON_APPS, ...(known ?? [])].find((a) => a.id === id)?.title ?? id;
  const label = String(settings?.label ?? "").trim() || title || "App";
  return { id, label };
}

/** An App key: lit while its app is in front, dim while the TV is off. */
export function appFace(s, settings, k = {}) {
  const { id, label } = appSettings(settings, s.apps);
  const flash = flashFace(k, s.now);
  if (flash) return flash;
  if (s.pairing && k.pairingHere) return pairingFace(s);
  if (!id) return { glyph: "apps", label: "Pick an app", mode: "idle" };
  const base = { glyph: "apps", label };
  if (!s.configured || !s.paired) return { ...base, mode: "standby" };
  if (s.waking && k.wakingHere) return { ...base, label: "Waking…", mode: "pending", turn: turnOf(s.now) };
  if (!s.isOn) return { ...base, mode: "standby" };
  const claimed = k.appClaim && k.appClaim.until > s.now ? k.appClaim.id === id : null;
  return { ...base, mode: (claimed ?? s.appId === id) ? "active" : "idle" };
}

/** A page key's settings: where it goes. */
export const pageSettings = (settings = {}) => ({ to: settings?.to === "tv" ? "tv" : "remote" });

/** A page key looks the same whatever the TV is doing: it only moves the deck. */
export function pageFace(settings) {
  return pageSettings(settings).to === "tv" ? { glyph: "tvback", label: "‹ TV", mode: "idle" } : { glyph: "remote", label: "Remote ›", mode: "idle" };
}

/**
 * The Remote button key's choices, by the TV's button name. Arrows and OK are symbol only, so
 * they read at a glance; PLAYPAUSE is one key for two buttons (tv.playPause picks).
 */
export const REMOTE_BUTTONS = Object.freeze({
  UP: { glyph: "up", label: "" },
  DOWN: { glyph: "down", label: "" },
  LEFT: { glyph: "left", label: "" },
  RIGHT: { glyph: "right", label: "" },
  ENTER: { glyph: "ok", label: "" },
  BACK: { glyph: "back", label: "Back" },
  HOME: { glyph: "home", label: "Home" },
  QMENU: { glyph: "sliders", label: "Settings" },
  PLAYPAUSE: { glyph: "playpause", label: "Play/Pause" },
});
/** Held down, these repeat like the remote's own. */
export const REPEATING_BUTTONS = Object.freeze(["UP", "DOWN", "LEFT", "RIGHT"]);

export const buttonSettings = (settings = {}) => ({ button: Object.hasOwn(REMOTE_BUTTONS, settings?.button) ? settings.button : "HOME" });

/** A Remote button key: lit while held, dim while the TV is off. */
export function buttonFace(s, settings, k = {}) {
  const look = REMOTE_BUTTONS[buttonSettings(settings).button];
  const flash = flashFace(k, s.now);
  if (flash) return flash;
  if (s.pairing && k.pairingHere) return pairingFace(s);
  if (!s.configured || !s.paired || !s.isOn) return { ...look, mode: "standby" };
  return { ...look, mode: k.held ? "on" : "idle" };
}
