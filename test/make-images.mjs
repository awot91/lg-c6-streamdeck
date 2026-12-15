// Writes the plugin's static images from the same drawing code the plugin uses at run time
// (bin/key-image.js), so the action list, the keys' first look and the live keys cannot drift
// apart. test/looks.mjs fails when a committed image no longer matches what this would write.
//
//   node test/make-images.mjs [plugin folder]        writes the images
//   node test/make-images.mjs --check [folder]       only compares; exit code 1 on a difference

import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const check = args.includes("--check");
const pluginDir = path.resolve(args.find((a) => !a.startsWith("--")) ?? path.join(here, "..", "com.awot.lg-c6.sdPlugin"));
const { glyphSvg, keySvg } = await import(pathToFileURL(path.join(pluginDir, "bin", "key-image.js")).href);

// The plugin icon has to be a PNG (the Stream Deck app and Marketplace ask for one), at 256 px
// and @2x. It has no text, so the rendering is the same on every system.
const PLUGIN_ICON = keySvg({ glyph: "power", label: "", mode: "on" });
const PNGS = { "imgs/plugin/marketplace.png": 256, "imgs/plugin/marketplace@2x.png": 512 };

/** Every static image: path under the plugin folder → SVG text. */
export function staticImages() {
  const white = (glyph) => glyphSvg(glyph, { color: "#FFFFFF", px: 20 });
  return {
    // Action list: the symbol in white on transparent, as Elgato's guidelines ask.
    "imgs/actions/power/icon.svg": white("power"),
    "imgs/actions/input/icon.svg": white("hdmi"),
    "imgs/actions/volume/icon.svg": white("speaker"),
    "imgs/actions/volume/encoder.svg": white("speaker"),
    "imgs/actions/screen/icon.svg": white("screen"),
    "imgs/actions/app/icon.svg": white("apps"),
    "imgs/actions/page/icon.svg": white("remote"),
    "imgs/actions/button/icon.svg": white("ok"),
    "imgs/actions/input-dial/icon.svg": white("hdmi"),
    "imgs/actions/input-dial/encoder.svg": white("hdmi"),
    "imgs/actions/navigate/icon.svg": white("navh"),
    "imgs/actions/navigate/encoder.svg": white("navh"),
    "imgs/actions/playback/icon.svg": white("playpause"),
    "imgs/actions/playback/encoder.svg": white("playpause"),
    // What a key shows before the plugin has painted it.
    "imgs/actions/power/key.svg": keySvg({ glyph: "power", label: "Standby", mode: "standby" }),
    "imgs/actions/input/key.svg": keySvg({ glyph: "hdmi", label: "HDMI 1", sub: "HDMI 1", mode: "idle" }),
    "imgs/actions/volume/key.svg": keySvg({ glyph: "speaker", label: "TV Volume", mode: "idle" }),
    "imgs/actions/screen/key.svg": keySvg({ glyph: "screen", label: "Screen", mode: "standby" }),
    "imgs/actions/app/key.svg": keySvg({ glyph: "apps", label: "App", mode: "idle" }),
    "imgs/actions/page/key.svg": keySvg({ glyph: "remote", label: "Remote ›", mode: "idle" }),
    "imgs/actions/button/key.svg": keySvg({ glyph: "home", label: "Home", mode: "idle" }),
    "imgs/actions/input-dial/key.svg": keySvg({ glyph: "hdmi", label: "Inputs", mode: "idle" }),
    "imgs/actions/navigate/key.svg": keySvg({ glyph: "navh", label: "Navigate", mode: "idle" }),
    "imgs/actions/playback/key.svg": keySvg({ glyph: "playpause", label: "Playback", mode: "idle" }),
    // The plugin's category in the action list.
    "imgs/plugin/category-icon.svg": glyphSvg("tv", { color: "#FFFFFF", px: 28 }),
  };
}

const images = staticImages();
let differences = 0;
for (const [file, svg] of Object.entries(images)) {
  const target = path.join(pluginDir, file);
  if (check) {
    const current = await readFile(target, "utf8").catch(() => null);
    if (current !== svg) {
      differences++;
      console.log(`out of date: ${file}`);
    }
    continue;
  }
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, svg);
  console.log(`wrote ${file}`);
}
if (check) {
  // The PNGs are compared by their existence only: PNG encoders differ in the bytes they write.
  for (const file of Object.keys(PNGS)) {
    if (!(await access(path.join(pluginDir, file)).then(() => true, () => false))) {
      differences++;
      console.log(`missing: ${file}`);
    }
  }
  const total = Object.keys(images).length + Object.keys(PNGS).length;
  console.log(differences ? `${differences} image(s) out of date; run: node test/make-images.mjs` : `all ${total} images up to date`);
  process.exitCode = differences ? 1 : 0;
} else {
  const { Resvg } = createRequire(path.join(pluginDir, "package.json"))("@resvg/resvg-js");
  for (const [file, px] of Object.entries(PNGS)) {
    const png = new Resvg(PLUGIN_ICON, { fitTo: { mode: "width", value: px } }).render().asPng();
    await writeFile(path.join(pluginDir, file), png);
    console.log(`wrote ${file}`);
  }
}
