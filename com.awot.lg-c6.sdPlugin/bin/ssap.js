// One connection to the TV's SSAP service ("Simple Service Access Protocol"): JSON messages
// over a WebSocket on port 3001. The plugin picks an id for each request and the TV answers
// under that id, in whatever order it likes; a subscription is a request whose id keeps
// receiving answers. This file knows nothing about keys or what the answers mean.
//
// A connection lives through three steps before it is any use (handshake()):
//   1. hello            the TV says who it is. Its answer carries no id (a webOS 26 log shows
//                       {"type":"hello","payload":{…}}), so that one answer goes by its type
//   2. system info      newer webOS wants this asked for before registration
//   3. register         with the client key from an earlier pairing the TV lets us in at once;
//                       without one it shows its Allow prompt, and the answer comes when
//                       somebody presses a button on the remote (or after 120 s, an error)
//
// Errors are SsapError with a `code`, so callers decide by kind, not by message text:
//   UNREACHABLE   could not connect: the TV is off, asleep, or not at that address
//   CLOSED        the connection went away while we were waiting
//   TIMEOUT       the TV did not answer in time
//   NOT_FOUND     "404 no such service or method": this firmware has no such endpoint
//   FAILED        the TV answered with an error or returnValue: false
//   PROTOCOL      an answer that makes no sense here
//   KEY_REJECTED  the TV wants to pair again although we sent a key (reset, firmware update)
//   PAIR_REFUSED  the TV refused the pairing (said no, or refused the manifest)
//   PAIR_TIMEOUT  nobody answered the prompt
//   REGISTRATION  a known key was refused for now; a TV that is still booting does that

import { EventEmitter } from "node:events";
import WebSocket from "ws";
import { REGISTER_ID, registrationMessage } from "./registration.js";

export const SSAP_PORT = 3001;

export const TIMEOUTS = Object.freeze({
  connect: 3000, // a TV in standby does not answer at all; don't wait out the OS's TCP timeout
  handshake: 10_000,
  pairing: 130_000, // longer than the 120 s after which the TV withdraws its prompt with an error
  request: 10_000,
  heartbeat: 10_000, // a ping every 10 s; no pong by the next one and the connection is dropped
});

export class SsapError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SsapError";
    this.code = code;
  }
}

/**
 * Opens a WebSocket to the TV: the SSAP service, or the button channel (buttons.js). Rejects
 * with UNREACHABLE when nothing answers in time: the TV is off or in deep standby, or the
 * address is wrong.
 */
export function openSocket(url, { connectMs = TIMEOUTS.connect, maxPayload = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    // webOS presents a self-signed certificate, so there is nothing to verify it against.
    // The traffic is still encrypted; what that does and does not protect is in docs/design.md.
    const ws = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: connectMs, perMessageDeflate: false, maxPayload });
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.removeAllListeners();
      ws.on("error", () => {});
      ws.terminate();
      reject(new SsapError("UNREACHABLE", `Cannot reach the TV at ${url}: ${err?.message ?? err}`));
    };
    // ws's own handshake timeout starts once a socket exists; this one also covers the connect.
    const timer = setTimeout(() => fail(new Error(`no answer within ${connectMs} ms`)), connectMs + 250);
    ws.once("error", fail);
    ws.once("unexpected-response", (_req, res) => fail(new Error(`HTTP ${res.statusCode} instead of a WebSocket`)));
    ws.once("open", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.removeListener("error", fail);
      resolve(ws);
    });
  });
}

/** The payload of an answer, or the TV's refusal as an SsapError. */
export function parseResponse(msg, uri) {
  if (msg?.type === "error") {
    const text = String(msg.error ?? "error");
    throw new SsapError(/^404\b/.test(text) ? "NOT_FOUND" : "FAILED", `${uri}: ${text}`);
  }
  const payload = msg?.payload ?? {};
  if (payload.returnValue === false) throw new SsapError("FAILED", `${uri}: ${payload.errorText ?? payload.errorCode ?? "refused"}`);
  return payload;
}

export class SsapConnection extends EventEmitter {
  /** @type {WebSocket} */ #ws;
  #log;
  #timeouts;
  #nextId = 1;
  #waiters = new Map(); // id → { message(msg), fail(err) }
  #subscriptions = new Map(); // id → { uri, onUpdate }
  #heartbeat = null;
  #alive = true;
  closed = false;

  /**
   * Opens the WebSocket. Rejects with UNREACHABLE when nothing answers: the TV is off or in
   * deep standby, or the address is wrong.
   */
  static async open(host, { port = SSAP_PORT, log, timeouts = {} } = {}) {
    const t = { ...TIMEOUTS, ...timeouts };
    const url = `wss://${host}:${port}`;
    const ws = await openSocket(url, { connectMs: t.connect, maxPayload: 8 * 1024 * 1024 });
    return new SsapConnection(ws, { url, log, timeouts: t });
  }

  constructor(ws, { url, log, timeouts = TIMEOUTS }) {
    super();
    this.#ws = ws;
    this.url = url;
    this.#log = log;
    this.#timeouts = { ...TIMEOUTS, ...timeouts };
    ws.on("message", (data) => this.#onMessage(data));
    ws.on("pong", () => (this.#alive = true));
    ws.on("error", (err) => this.#log?.warn(`SSAP connection: ${err.message}`)); // "close" follows
    ws.on("close", (code, reason) => this.#onClose(code, String(reason ?? "")));
    // A TV that powers off can vanish without closing the TCP connection; only silence shows it.
    this.#heartbeat = setInterval(() => {
      if (!this.#alive) {
        this.#log?.warn("The TV stopped answering pings; dropping the connection");
        ws.terminate();
        return;
      }
      this.#alive = false;
      try {
        ws.ping();
      } catch {
        // closing already
      }
    }, this.#timeouts.heartbeat);
    this.#heartbeat.unref?.();
  }

  /**
   * Hello, system info, registration. Resolves with { clientKey, systemInfo, hello }.
   * `allowPrompt`: whether the TV may show its Allow prompt. Only an explicit "pair" allows it;
   * a reconnect that meets a prompt fails with KEY_REJECTED instead of putting the prompt up
   * every few seconds from the backoff loop.
   */
  async handshake({ clientKey = null, allowPrompt = false, onPrompt } = {}) {
    const t = this.#timeouts;

    const hello = this.#await("hello", t.handshake, () => new SsapError("TIMEOUT", "No answer to hello"), (msg) => {
      if (msg.type === "hello") return msg.payload ?? {};
      throw new SsapError("PROTOCOL", `Unexpected answer to hello: ${msg.type}${msg.error ? ` ${msg.error}` : ""}`);
    });
    this.#sendOrFail("hello", { id: "hello", type: "hello", payload: {} });
    const helloInfo = await hello;

    let systemInfo = null;
    try {
      systemInfo = await this.request("system/getSystemInfo", {}, { timeoutMs: t.handshake });
    } catch (err) {
      if (err.code === "CLOSED") throw err;
      this.#log?.debug(`System info unavailable before registration: ${err.message}`);
    }

    const registered = this.#await(REGISTER_ID, t.handshake, () => new SsapError("TIMEOUT", "No answer to the registration"), (msg, rearm) => {
      if (msg.type === "registered") {
        const key = msg.payload?.["client-key"] || clientKey; // a TV that sends no new key keeps the old one
        if (!key) throw new SsapError("PAIR_REFUSED", "The TV let us in without a client key");
        return key;
      }
      if (msg.type === "response" && msg.payload?.pairingType === "PROMPT") {
        if (!allowPrompt) throw new SsapError("KEY_REJECTED", clientKey ? "The TV no longer accepts the saved pairing" : "Not paired with the TV");
        rearm(t.pairing, () => new SsapError("PAIR_TIMEOUT", "Nobody answered the prompt on the TV"));
        onPrompt?.();
        return undefined; // the answer comes when somebody presses a button on the remote
      }
      if (msg.type === "error") {
        const text = String(msg.error ?? "registration failed");
        throw new SsapError(clientKey && !allowPrompt ? "REGISTRATION" : "PAIR_REFUSED", text);
      }
      return undefined;
    });
    this.#sendOrFail(REGISTER_ID, registrationMessage(allowPrompt ? null : clientKey));
    const key = await registered;
    return { clientKey: key, systemInfo, hello: helloInfo };
  }

  /** One request, one answer. Resolves with the payload. */
  request(uri, payload = {}, { timeoutMs = this.#timeouts.request } = {}) {
    const id = `r${this.#nextId++}`;
    const answer = this.#await(id, timeoutMs, () => new SsapError("TIMEOUT", `No answer to ${uri} within ${timeoutMs} ms`), (msg) => parseResponse(msg, uri));
    this.#sendOrFail(id, { id, type: "request", uri: `ssap://${uri}`, payload });
    return answer;
  }

  /**
   * Subscribes to `uri`. `onUpdate(payload)` gets the first answer and every later one.
   * Resolves with the first answer; rejects if the TV refuses the subscription.
   */
  async subscribe(uri, payload, onUpdate, { timeoutMs = this.#timeouts.request } = {}) {
    const id = `s${this.#nextId++}`;
    const first = this.#await(id, timeoutMs, () => new SsapError("TIMEOUT", `No answer to the subscription to ${uri}`), (msg) => {
      const answer = parseResponse(msg, uri);
      this.#subscriptions.set(id, { uri, onUpdate }); // before the next message can arrive
      return answer;
    });
    this.#sendOrFail(id, { id, type: "subscribe", uri: `ssap://${uri}`, payload: payload ?? {} });
    const initial = await first;
    onUpdate(initial);
    return initial;
  }

  /**
   * A request whose answer nobody waits for. For turning the TV off: it may close the
   * connection before it answers, or answer after a long while.
   */
  fire(uri, payload = {}) {
    const id = `f${this.#nextId++}`;
    this.#send({ id, type: "request", uri: `ssap://${uri}`, payload });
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
  }

  // ---- Inside ------------------------------------------------------------------

  #send(message) {
    if (this.closed || this.#ws.readyState !== WebSocket.OPEN) throw new SsapError("CLOSED", "Not connected to the TV");
    this.#ws.send(JSON.stringify(message));
  }

  /** Sends, or ends the waiter for `id` with the error if the message cannot go out. */
  #sendOrFail(id, message) {
    try {
      this.#send(message);
    } catch (err) {
      this.#waiters.get(id)?.fail(err);
    }
  }

  /**
   * Waits for messages under `id`. `handle(msg, rearm)` returns a value to finish with, or
   * undefined to keep waiting; it may throw to fail. `rearm(ms, makeError)` restarts the clock.
   */
  #await(id, timeoutMs, makeTimeoutError, handle) {
    return new Promise((resolve, reject) => {
      let timer = null;
      let onTimeout = makeTimeoutError;
      const finish = (err, value) => {
        clearTimeout(timer);
        this.#waiters.delete(id);
        if (err) reject(err);
        else resolve(value);
      };
      const rearm = (ms, makeError = onTimeout) => {
        onTimeout = makeError;
        clearTimeout(timer);
        timer = setTimeout(() => finish(onTimeout()), ms);
      };
      this.#waiters.set(id, {
        message: (msg) => {
          try {
            const out = handle(msg, rearm);
            if (out !== undefined) finish(null, out);
          } catch (err) {
            finish(err);
          }
        },
        fail: (err) => finish(err),
      });
      rearm(timeoutMs);
    });
  }

  #onMessage(data) {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      this.#log?.warn("SSAP: an unreadable message from the TV was ignored");
      return;
    }
    // Every answer comes under the id of its request, except hello's, which comes without one.
    const waiter = msg?.type === "hello" ? this.#waiters.get("hello") : this.#waiters.get(msg?.id);
    if (waiter) return void waiter.message(msg);
    const sub = this.#subscriptions.get(msg?.id);
    if (!sub) return; // the answer to a fire(), or to something we stopped waiting for
    if (msg.type === "error") {
      this.#log?.warn(`Subscription to ${sub.uri} ended: ${msg.error}`);
      this.#subscriptions.delete(msg.id);
      return;
    }
    try {
      sub.onUpdate(msg.payload ?? {});
    } catch (err) {
      this.#log?.error(`Update from ${sub.uri}: ${err?.message ?? err}`);
    }
  }

  #onClose(code, reason) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.#heartbeat);
    const err = new SsapError("CLOSED", `The connection to the TV closed${code ? ` (${code}${reason ? `, ${reason}` : ""})` : ""}`);
    for (const waiter of [...this.#waiters.values()]) waiter.fail(err);
    this.#waiters.clear();
    this.#subscriptions.clear();
    this.emit("close", err);
  }
}
