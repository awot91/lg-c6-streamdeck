// The TV's button channel: remote-button presses, as the TV's remote sends them.
//
// The SSAP connection hands out the address of a second WebSocket
// (com.webos.service.networkinput/getPointerInputSocket). On it, a press is a small text frame:
//
//   type:button
//   name:UP
//   (an empty line)
//
// The TV answers nothing on this socket, so a press that went out is sent, not confirmed.
// Buttons reach whatever is on screen: a TV app, or an HDMI device as a CEC command. That is
// why navigation and playback go this way and not as SSAP requests, which only reach TV apps.
//
// webOS 26 hands the address only to a pairing that asked for CONTROL_INPUT_TEXT and
// CONTROL_MOUSE_AND_KEYBOARD, and answers "401 insufficient permissions" otherwise
// (registration.js asks for both).

import { EventEmitter } from "node:events";
import { SsapError, TIMEOUTS, openSocket } from "./ssap.js";

export const POINTER_SOCKET_URI = "com.webos.service.networkinput/getPointerInputSocket";

/** The remote buttons the keys and dials send, by the names the TV knows them by. */
export const BUTTON_NAMES = Object.freeze([
  "UP", "DOWN", "LEFT", "RIGHT", "ENTER", "BACK", "HOME", "EXIT", "MENU", "QMENU",
  "PLAY", "PAUSE", "STOP", "REWIND", "FASTFORWARD",
  "VOLUMEUP", "VOLUMEDOWN", "MUTE",
]);

/** One press, as the TV wants it. Only known names: the TV would ignore anything else in silence. */
export function buttonFrame(name) {
  if (!BUTTON_NAMES.includes(name)) throw new SsapError("PROTOCOL", `No such remote button: ${name}`);
  return `type:button\nname:${name}\n\n`;
}

/**
 * Where to find the channel. The TV names the address; a TV asked over wss that names a ws://
 * address gets the wss twin tried second (port 3000 is plain, 3001 the TLS one), because newer
 * firmware may close the plain port.
 */
export function channelAddresses(socketPath, mainUrl = "") {
  const url = String(socketPath ?? "");
  if (!/^wss?:\/\/[^/]+\//i.test(url)) return [];
  const out = [url];
  if (/^wss:/i.test(mainUrl) && /^ws:/i.test(url)) out.push(url.replace(/^ws:/i, "wss:").replace(/:3000\//, ":3001/"));
  return out;
}

export class ButtonChannel extends EventEmitter {
  /** @type {import("ws").WebSocket} */ #ws;
  #log;
  #heartbeat = null;
  #alive = true;
  closed = false;

  /** Asks the TV over `conn` (an open, registered SsapConnection) for the channel and opens it. */
  static async open(conn, { log, timeouts = {} } = {}) {
    const t = { ...TIMEOUTS, ...timeouts };
    const answer = await conn.request(POINTER_SOCKET_URI, {});
    const addresses = channelAddresses(answer?.socketPath, conn.url);
    if (addresses.length === 0) throw new SsapError("PROTOCOL", "The TV sent no address for its button channel");
    let lastError = null;
    for (const url of addresses) {
      try {
        const ws = await openSocket(url, { connectMs: t.connect, maxPayload: 64 * 1024 });
        return new ButtonChannel(ws, { url, log, timeouts: t });
      } catch (err) {
        lastError = err;
        log?.warn(`Button channel at ${url}: ${err.message}`);
      }
    }
    throw lastError;
  }

  constructor(ws, { url, log, timeouts = TIMEOUTS }) {
    super();
    this.#ws = ws;
    this.url = url;
    this.#log = log;
    ws.on("message", () => {}); // the TV says nothing here; whatever it might is not for us
    ws.on("pong", () => (this.#alive = true));
    ws.on("error", (err) => this.#log?.warn(`Button channel: ${err.message}`)); // "close" follows
    ws.on("close", () => this.#onClose());
    // A press into a channel that died in silence would be lost in silence too: ping it.
    this.#heartbeat = setInterval(() => {
      if (!this.#alive) {
        this.#log?.warn("The button channel stopped answering pings; dropping it");
        ws.terminate();
        return;
      }
      this.#alive = false;
      try {
        ws.ping();
      } catch {
        // closing already
      }
    }, timeouts.heartbeat);
    this.#heartbeat.unref?.();
  }

  /** Sends one press. Throws CLOSED when the channel is gone (the caller opens a new one). */
  press(name) {
    const frame = buttonFrame(name);
    if (this.closed || this.#ws.readyState !== 1) throw new SsapError("CLOSED", "The button channel to the TV is closed");
    this.#ws.send(frame);
  }

  close() {
    if (this.closed) return;
    try {
      this.#ws.close(1000);
    } catch {
      // not open yet or already closing
    }
    const kill = setTimeout(() => this.#ws.terminate(), 1000);
    kill.unref?.();
    this.#onClose();
  }

  #onClose() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.#heartbeat);
    this.emit("close");
  }
}
