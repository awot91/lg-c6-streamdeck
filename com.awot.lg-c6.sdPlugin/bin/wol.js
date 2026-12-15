// Wake-on-LAN. A TV in standby has no SSAP server to talk to; it listens only for a "magic
// packet": six 0xFF bytes and then its MAC address sixteen times, sent as a UDP broadcast.
// Nothing answers it, so whether it worked shows only when the TV turns up on the network.
//
// Where the packet goes matters on a PC with more than one network adapter (VPN, Hyper-V,
// a second NIC): Windows sends 255.255.255.255 out of one adapter only, not always the one the
// TV is on. So the packet also goes to the broadcast address of every local network and to
// the TV's own address. Extra copies are harmless; a TV that wakes once ignores the rest.

import dgram from "node:dgram";
import net from "node:net";
import os from "node:os";

export const WOL_PORT = 9;
const ROUNDS = 3; // a TV in deep standby or a dozing Wi-Fi access point can miss one packet
const ROUND_GAP_MS = 100;

/** A MAC address in any common spelling, as "aa:bb:cc:dd:ee:ff"; null if it is none. */
export function normalizeMac(text) {
  const s = String(text ?? "").trim().toLowerCase();
  const plain = /^[0-9a-f]{2}([:-]?)[0-9a-f]{2}(?:\1[0-9a-f]{2}){4}$/.test(s);
  const dotted = /^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/.test(s);
  if (!plain && !dotted) return null;
  const hex = s.replace(/[^0-9a-f]/g, "");
  if (hex === "000000000000" || hex === "ffffffffffff") return null;
  return hex.match(/../g).join(":");
}

/** The 102-byte magic packet for one MAC address. */
export function magicPacket(mac) {
  const normal = normalizeMac(mac);
  if (!normal) throw new Error(`Not a MAC address: ${mac}`);
  const bytes = Buffer.from(normal.replace(/:/g, ""), "hex");
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) bytes.copy(packet, 6 + i * 6);
  return packet;
}

const toInt = (ip) => ip.split(".").reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
const toIp = (n) => [24, 16, 8, 0].map((shift) => (n >>> shift) & 255).join(".");

/** The broadcast address of the network `address`/`netmask` is on, e.g. 192.168.1.255. */
export function directedBroadcast(address, netmask) {
  if (!net.isIPv4(address) || !net.isIPv4(netmask)) return null;
  const mask = toInt(netmask);
  if (mask === 0xffffffff) return null; // a single host, no network to broadcast on
  return toIp((toInt(address) & mask) | (~mask >>> 0));
}

/**
 * Where a wake-up goes: the limited broadcast, every local network's own broadcast and the TV's
 * last known address. Each entry is { address, port }.
 */
export function wakeTargets(tvHost, interfaces = os.networkInterfaces()) {
  const addresses = new Set(["255.255.255.255"]);
  for (const list of Object.values(interfaces ?? {})) {
    for (const nic of list ?? []) {
      if (nic.internal || !(nic.family === "IPv4" || nic.family === 4)) continue;
      const broadcast = directedBroadcast(nic.address, nic.netmask);
      if (broadcast) addresses.add(broadcast);
    }
  }
  if (net.isIPv4(tvHost ?? "")) addresses.add(tvHost);
  return [...addresses].map((address) => ({ address, port: WOL_PORT }));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends a few rounds of magic packets for each MAC to each target. Resolves with how many went
 * out; rejects only if none did. A packet that went out may still not wake the TV.
 */
export async function wake(macs, targets, { rounds = ROUNDS, gapMs = ROUND_GAP_MS } = {}) {
  const packets = macs.map(magicPacket);
  if (packets.length === 0) throw Object.assign(new Error("No MAC address to wake"), { code: "NO_MAC" });
  const socket = dgram.createSocket({ type: "udp4" });
  socket.on("error", () => {}); // send errors arrive in the send callbacks
  await new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(0, () => {
      socket.off("error", reject);
      resolve();
    });
  });
  let sent = 0;
  let failed = 0;
  let lastError = null;
  try {
    socket.setBroadcast(true);
    for (let round = 0; round < rounds; round++) {
      if (round) await sleep(gapMs);
      for (const packet of packets) {
        for (const { address, port } of targets) {
          try {
            await new Promise((resolve, reject) => socket.send(packet, port, address, (err) => (err ? reject(err) : resolve())));
            sent++;
          } catch (err) {
            failed++;
            lastError = err;
          }
        }
      }
    }
  } finally {
    socket.close();
  }
  if (sent === 0) throw Object.assign(new Error(`Wake-on-LAN packets could not be sent: ${lastError?.message ?? "no target"}`), { code: "WAKE_SEND_FAILED" });
  return { sent, failed };
}
