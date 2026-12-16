// Switching the TV's sound output, the four ways a client can ask for it, and the test that
// finds out which of them this TV allows this pairing.
//
// Clients have used four routes over the years, and which one a given TV allows depends on
// its webOS version and on what the pairing was granted (an unsigned pairing, as webOS 26
// requires, may not get everything it asked for):
//
//   direct           ssap://com.webos.service.apiadapter/audio/changeSoundOutput {output}
//                    what Home Assistant's library sends today
//   settings         ssap://settings/setSystemSettings {category: "sound", settings: {soundOutput}}
//                    the TV's settings service; needs WRITE_SETTINGS
//   alert            a TV alert whose close action is luna://…/audio/changeSoundOutput, closed
//                    at once: the TV runs the internal call itself (bscpylgtv's "luna request")
//   alert-settings   the same trick with luna://com.webos.settingsservice/setSystemSettings
//
// Output names are the TV's own: tv_speaker, external_optical, external_arc… ("optical" is
// refused). A route can be refused outright, or accepted with nothing happening, so a route
// only counts once the TV's own reading of its output has changed.

export const SOUND_ROUTES = Object.freeze([
  { id: "direct", name: "Sound service" },
  { id: "settings", name: "Settings service" },
  { id: "alert", name: "Alert → sound service" },
  { id: "alert-settings", name: "Alert → settings service" },
]);

export const SOUND_URI = Object.freeze({
  get: "com.webos.service.apiadapter/audio/getSoundOutput",
  change: "com.webos.service.apiadapter/audio/changeSoundOutput",
  setSettings: "settings/setSystemSettings",
  createAlert: "system.notifications/createAlert",
  closeAlert: "system.notifications/closeAlert",
});

const LUNA_CHANGE = "luna://com.webos.service.apiadapter/audio/changeSoundOutput";
const LUNA_SETTINGS = "luna://com.webos.settingsservice/setSystemSettings";

/** What to send for `route` to move the sound to `output`: { uri, payload }, or, for an alert route, the alert to raise. */
export function soundRequest(route, output) {
  const settings = { category: "sound", settings: { soundOutput: output } };
  switch (route) {
    case "direct":
      return { uri: SOUND_URI.change, payload: { output } };
    case "settings":
      return { uri: SOUND_URI.setSettings, payload: settings };
    case "alert":
      return { alert: alertPayload(LUNA_CHANGE, { output }) };
    case "alert-settings":
      return { alert: alertPayload(LUNA_SETTINGS, settings) };
    default:
      throw new Error(`No such sound route: ${route}`);
  }
}

/**
 * An alert that runs `uri` however it ends: clicked, failed or closed. It is closed straight
 * away, so on screen it is at most a flash.
 */
function alertPayload(uri, params) {
  return {
    message: " ",
    buttons: [{ label: "", onClick: uri, params }],
    onclose: { uri, params },
    onfail: { uri, params },
  };
}

/** Where the sound goes for the test: the other of the TV speakers and optical. */
export function testTarget(current) {
  return current === "tv_speaker" ? "external_optical" : "tv_speaker";
}

const OUTPUT_NAMES = { tv_speaker: "the TV speakers", external_optical: "optical" };
export const outputName = (id) => OUTPUT_NAMES[id] ?? id;

/**
 * The test's result in words for the settings panel: a verdict and one line per route tried.
 * `report`: tv.js testSoundSwitching's { before, target, results: [{ route, ok, answer }], working, restored }.
 */
export function summarizeSoundTest(report) {
  const nameOf = (id) => SOUND_ROUTES.find((r) => r.id === id)?.name ?? id;
  const lines = report.results.map((r) => ({ route: nameOf(r.route), ok: r.ok, text: r.answer }));
  for (const r of SOUND_ROUTES.slice(report.results.length)) lines.push({ route: r.name, ok: null, text: "not needed" });
  let verdict;
  if (report.working) {
    verdict = `Works on this TV, by the ${nameOf(report.working).toLowerCase()}.`;
    verdict += report.restored ? ` The sound is back on ${outputName(report.before)}.` : ` Putting the sound back on ${outputName(report.before)} didn't confirm: check it.`;
  } else if (report.restored === false) {
    verdict = `The sound moved to ${outputName(report.target)} late, and no way put it back: set it to ${outputName(report.before)} in the TV's sound settings.`;
  } else {
    verdict = `None of the four ways moved the sound, so keys can't switch it on this TV. It stayed on ${outputName(report.before)}.`;
  }
  return { verdict, works: Boolean(report.working), lines };
}
