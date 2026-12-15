// The registration message: how the plugin asks the TV to be let in ("pairing").
//
// Every third-party SSAP client since 2014 sent the same signed manifest, signed with an LG
// test certificate (appId "com.lge.test"). webOS 26 firmware, from about August 2026, refuses
// it before any prompt appears: "403 Pairing rejected: blacklisted certificate detected". It
// accepts the manifest without its "signed" block and "signatures", and then shows the usual
// Allow prompt.
//
// The price of going unsigned: the TV no longer grants the permissions only a signature
// unlocks, WRITE_SETTINGS above all (picture and sound settings). Nothing in v1 needs them.
// Asking for them anyway costs nothing and keeps the list identical to the one Home
// Assistant's client sends to webOS 26 sets, which is known to pair.
//
// Why ask for more than v1 uses? The TV shows its prompt again when the list changes, so
// asking for what the planned keys (screen off, remote buttons, apps) will need means one
// pairing now instead of one per release. And an endpoint whose permission is missing fails
// only on a real TV, where the tests can't see it.

/** Permissions requested from the TV; unsigned, so the TV decides which it grants. */
export const PERMISSIONS = Object.freeze(
  [
    "APP_TO_APP",
    "CLOSE",
    "CONTROL_AUDIO",
    "CONTROL_DISPLAY",
    "CONTROL_INPUT_JOYSTICK",
    "CONTROL_INPUT_MEDIA_PLAYBACK",
    "CONTROL_INPUT_MEDIA_RECORDING",
    "CONTROL_INPUT_TEXT",
    "CONTROL_INPUT_TV",
    "CONTROL_MOUSE_AND_KEYBOARD",
    "CONTROL_POWER",
    "CONTROL_TV_SCREEN",
    "LAUNCH",
    "LAUNCH_WEBAPP",
    "READ_APP_STATUS",
    "READ_COUNTRY_INFO",
    "READ_CURRENT_CHANNEL",
    "READ_INPUT_DEVICE_LIST",
    "READ_INSTALLED_APPS",
    "READ_LGE_SDX",
    "READ_LGE_TV_INPUT_EVENTS",
    "READ_NETWORK_STATE",
    "READ_NOTIFICATIONS",
    "READ_POWER_STATE",
    "READ_RUNNING_APPS",
    "READ_SETTINGS",
    "READ_TV_CHANNEL_LIST",
    "READ_TV_CURRENT_TIME",
    "READ_UPDATE_INFO",
    "SEARCH",
    "TEST_OPEN",
    "TEST_PROTECTED",
    "TEST_SECURE",
    "UPDATE_FROM_REMOTE_APP",
    "WRITE_NOTIFICATION_ALERT",
    "WRITE_NOTIFICATION_TOAST",
    "WRITE_SETTINGS",
  ].sort(),
);

export const REGISTER_ID = "register";

/**
 * The message that registers the plugin. With a client key from an earlier pairing the TV lets
 * it in at once; without one it shows its Allow prompt.
 */
export function registrationMessage(clientKey) {
  return {
    id: REGISTER_ID,
    type: "register",
    payload: {
      forcePairing: false,
      pairingType: "PROMPT",
      manifest: { manifestVersion: 1, appVersion: "1.1", permissions: [...PERMISSIONS] },
      ...(clientKey ? { "client-key": clientKey } : {}),
    },
  };
}
