// The remote page ("Page 2 — Remote" in the design), as a profile that comes with the plugin.
//
// A plugin can switch the deck only to a profile it brings along (Stream Deck's rule), so the
// remote page is one: the Remote key goes there, and its "‹ TV" key goes back to whichever
// profile was active before, so your own page 1 stays exactly as you set it up.
//
// test/make-profile.mjs writes "profiles/LG C6 Remote.streamDeckProfile" from this; manifest.json
// lists it under "Profiles" by its path without the extension, which is also what the Remote key
// asks Stream Deck for. (Up to 1.2.2 it lay beside the manifest, in a layout the app read as an
// empty profile; the new path makes the app install the corrected one as a new profile.)

const NS = "com.awot.lg-c6";

/** The plugin's name for the profile: its path in the plugin folder, without .streamDeckProfile. */
export const REMOTE_PROFILE = "profiles/LG C6 Remote";

/** What Stream Deck's list of profiles calls it. */
export const REMOTE_PROFILE_NAME = "LG C6 Remote";

/** Stream Deck + (model 20GBD9901): four keys by two, four dials. "column,row". */
export const REMOTE_PAGE = Object.freeze({
  keys: Object.freeze({
    "0,0": { action: `${NS}.page`, name: "‹ TV", settings: { to: "tv" } },
    "1,0": { action: `${NS}.button`, name: "Up", settings: { button: "UP" } },
    "2,0": { action: `${NS}.button`, name: "OK", settings: { button: "ENTER" } },
    "3,0": { action: `${NS}.button`, name: "Home", settings: { button: "HOME" } },
    "0,1": { action: `${NS}.button`, name: "Left", settings: { button: "LEFT" } },
    "1,1": { action: `${NS}.button`, name: "Down", settings: { button: "DOWN" } },
    "2,1": { action: `${NS}.button`, name: "Right", settings: { button: "RIGHT" } },
    "3,1": { action: `${NS}.button`, name: "Back", settings: { button: "BACK" } },
  }),
  dials: Object.freeze({
    "0,0": { action: `${NS}.volume`, name: "TV Volume", settings: {} },
    "1,0": { action: `${NS}.navigate`, name: "Navigate", settings: { axis: "horizontal" } },
    "2,0": { action: `${NS}.navigate`, name: "Navigate", settings: { axis: "vertical" } },
    "3,0": { action: `${NS}.playback`, name: "Playback", settings: {} },
  }),
});
