// Writes the remote page's profile, "LG C6 Remote.streamDeckProfile", from bin/remote-page.js.
//
//   node test/make-profile.mjs [plugin folder]        writes it
//   node test/make-profile.mjs --check [folder]       only compares; exit code 1 on a difference
//
// The format is the Stream Deck app's own (profile version 3.0, the one it reads; 2.0 is
// refused with only "failed to read profile from disk" in its log). A .streamDeckProfile is a
// zip of one folder:
//
//   <PROFILE-ID>.sdProfile/manifest.json                    name, device model, pages
//   <PROFILE-ID>.sdProfile/Profiles/<PAGE-ID>/manifest.json   keys and dials, by "column,row"
//
// Folder names are the ids in capitals, and the page ids inside manifests are in small letters;
// the app refuses the import when either is wrong. The ids are fixed: the app keeps a profile
// whose id it already has and never replaces it, so a later layout change needs new ids (and the
// old profile removed in the app). Every byte is fixed too (dates, order), so --check can
// compare the file in CI.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import zlib from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));

export const PROFILE_ID = "580908e2-6f79-4396-a4bc-0ed0455bf198";
export const PAGE_ID = "6e780941-e5fc-4295-af68-b02562973b00";
const ACTION_IDS = {
  keys: {
    "0,0": "b73b1781-3194-478a-a6df-1a75a194a5e9",
    "1,0": "2a82e9ca-3d01-4909-919b-e67c02057ee4",
    "2,0": "de92aa76-0d1e-40ed-9409-c456f91bda87",
    "3,0": "9e2c2487-d8b1-47f5-8e37-1f986fa0b5c7",
    "0,1": "718c732a-d6c0-4ea4-ab9a-fc0c21ecfe76",
    "1,1": "d83a1a0c-c8c6-488a-ace8-4b8fea8fbb8c",
    "2,1": "b61c7c96-a379-4a4b-8e1c-5d4fa5ff1868",
    "3,1": "fadfe936-5b2c-407b-ab32-3e6cdf83fa65",
  },
  dials: {
    "0,0": "189152aa-6ff1-4a3d-a1de-f788a43973f8",
    "1,0": "de703e50-8124-495a-b489-92c0040aece8",
    "2,0": "af229663-2fdc-4f2d-882f-740926c2cbc0",
    "3,0": "f9ea3c68-3925-4868-8e6a-c886a7e8ae51",
  },
};
export const PLUS_MODEL = "20GBD9901"; // Stream Deck +

/** The profile's files, in order: [path, Buffer | null for a folder]. */
export function profileEntries({ name, page, plugin }) {
  const action = (spec, id) => ({
    ActionID: id,
    LinkedTitle: false,
    Name: spec.name,
    Plugin: { Name: plugin.name, UUID: plugin.uuid, Version: plugin.version },
    Resources: null,
    Settings: spec.settings,
    State: 0,
    States: [{}], // the plugin draws every key and strip itself
    UUID: spec.action,
  });
  const actions = (group) => Object.fromEntries(Object.entries(page[group]).map(([at, spec]) => [at, action(spec, ACTION_IDS[group][at])]));
  const top = {
    AppIdentifier: "*",
    Device: { Model: PLUS_MODEL, UUID: "" },
    Name: name,
    Pages: { Current: PAGE_ID, Default: PAGE_ID, Pages: [PAGE_ID] },
    Version: "3.0",
  };
  const pageManifest = {
    Controllers: [
      { Type: "Keypad", Actions: actions("keys") },
      { Type: "Encoder", Actions: actions("dials") },
    ],
    Icon: "",
    Name: "",
  };
  const root = `${PROFILE_ID.toUpperCase()}.sdProfile`;
  const pageDir = `${root}/Profiles/${PAGE_ID.toUpperCase()}`;
  const json = (v) => Buffer.from(`${JSON.stringify(v, null, 2)}\n`, "utf8");
  return [
    [`${root}/`, null],
    [`${root}/manifest.json`, json(top)],
    [`${root}/Profiles/`, null],
    [`${pageDir}/`, null],
    [`${pageDir}/manifest.json`, json(pageManifest)],
  ];
}

// ---- A zip with stored (uncompressed) entries and fixed dates ---------------------------------

const DOS_TIME = 0; // 00:00
const DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 15; // 15 Dec 2026

export function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const body = data ?? Buffer.alloc(0);
    const crc = data ? zlib.crc32(body) : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // names in UTF-8
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // made by: MS-DOS attributes, version 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // disk
    central.writeUInt16LE(0, 36); // internal attributes
    central.writeUInt32LE(data ? 0 : 0x10, 38); // a folder has the directory attribute
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** Reads back a zip of stored entries (what zip() writes), by its central directory: name → Buffer. */
export function unzip(buf) {
  const endAt = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error("not a zip: no end of central directory");
  const count = buf.readUInt16LE(endAt + 10);
  let at = buf.readUInt32LE(endAt + 16);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error("bad central directory entry");
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const localAt = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    if (method !== 0) throw new Error(`${name}: compressed entries are not expected here`);
    const dataAt = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
    const data = buf.subarray(dataAt, dataAt + size);
    if (zlib.crc32(data) !== crc) throw new Error(`${name}: CRC mismatch`);
    out.set(name, data);
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The profile file for the plugin folder `pluginDir`: its path and its bytes. */
export async function buildProfile(pluginDir) {
  const { REMOTE_PAGE, REMOTE_PROFILE } = await import(pathToFileURL(path.join(pluginDir, "bin", "remote-page.js")).href);
  const manifest = JSON.parse(await readFile(path.join(pluginDir, "manifest.json"), "utf8"));
  const plugin = { name: manifest.Name, uuid: manifest.UUID, version: manifest.Version };
  return { file: path.join(pluginDir, `${REMOTE_PROFILE}.streamDeckProfile`), bytes: zip(profileEntries({ name: REMOTE_PROFILE, page: REMOTE_PAGE, plugin })) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const pluginDir = path.resolve(args.find((a) => !a.startsWith("--")) ?? path.join(here, "..", "com.awot.lg-c6.sdPlugin"));
  const { file, bytes } = await buildProfile(pluginDir);
  const name = path.basename(file);
  if (check) {
    const current = await readFile(file).catch(() => null);
    const same = current !== null && Buffer.compare(current, bytes) === 0;
    console.log(same ? `${name} is up to date` : `out of date: ${name}; run: node test/make-profile.mjs`);
    process.exitCode = same ? 0 : 1;
  } else {
    await writeFile(file, bytes);
    console.log(`wrote ${name} (${bytes.length} bytes)`);
  }
}
