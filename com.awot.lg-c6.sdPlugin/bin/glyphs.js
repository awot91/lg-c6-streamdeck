// The symbols on the keys and the strip: Draft 2's set ("LG C6 Stream Deck button designs,
// Draft 2"). Each is outline paths on a 24-unit grid, drawn with a 1.75 stroke, round caps and
// joins, no fills. Keys draw them in a 48 px box, the strip in a 32 px box.
//
// Most are Tabler Icons (MIT, licenses/Tabler-Icons-MIT.txt), named in the comments as Tabler
// names them; the paths are Tabler 3.59's own. The others are drawn here in the same style: the
// flat TV and the marks drawn inside it, the arcade stick, the optical plug, the chevrons, and
// the HDMI port and the streaming box.

const TV = '<path d="M2 5.5a1.5 1.5 0 0 1 1.5 -1.5h17a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1 -1.5 1.5h-17a1.5 1.5 0 0 1 -1.5 -1.5z"/><path d="M12 17v3.5"/><path d="M9 20.5h6"/>';

/** name → SVG markup in grid units. `{text}` marks where a glyph has letters (OK), drawn by the caller. */
export const GLYPHS = Object.freeze({
  power: '<path d="M7 6a7.75 7.75 0 1 0 10 0"/><path d="M12 4l0 8"/>', // power
  tv: TV, // flat TV
  screen: TV,
  screenOff: `${TV}<path d="M12 6.9h.157a3 3 0 0 0 3.168 4.978a3.6 3.6 0 1 1 -3.325 -4.981"/>`, // flat TV + moon
  pairWait: `${TV}<path d="M8.5 10.5h.01"/><path d="M12 10.5h.01"/><path d="M15.5 10.5h.01"/>`, // flat TV + dots
  pair: `${TV}<path d="M9.25 10.6l1.9 1.9l3.6 -3.9"/>`, // flat TV + check
  pairFail: `${TV}<path d="M12 7.7v3.3"/><path d="M12 13.5v.01"/>`, // flat TV + !
  tvback: `${TV}<path d="M13.1 8.1l-2.4 2.4l2.4 2.4"/>`, // flat TV + ‹

  // The symbols an Input key can have.
  hdmi: '<path d="M3 8h18v4.6l-3 3.4h-12l-3 -3.4z"/><path d="M7.5 11.5h9"/>', // HDMI port
  laptop: '<path d="M3 19l18 0"/><path d="M5 7a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1l0 -8"/>', // device-laptop
  pc: '<path d="M3 5h6v14h-6l0 -14"/><path d="M12 9h10v7h-10l0 -7"/><path d="M14 19h6"/><path d="M17 16v3"/><path d="M6 13v.01"/><path d="M6 16v.01"/>', // devices-pc
  gamepad: '<path d="M12 5h3.5a5 5 0 0 1 0 10h-5.5l-4.015 4.227a2.3 2.3 0 0 1 -3.923 -2.035l1.634 -8.173a5 5 0 0 1 4.904 -4.019h3.4"/><path d="M14 15l4.07 4.284a2.3 2.3 0 0 0 3.925 -2.023l-1.6 -8.232"/><path d="M8 9v2"/><path d="M7 10h2"/><path d="M14 10h2"/>', // device-gamepad-2
  arcade: '<path d="M3 17.5a2.5 2.5 0 0 1 2.5 -2.5h13a2.5 2.5 0 0 1 2.5 2.5v.5a2.5 2.5 0 0 1 -2.5 2.5h-13a2.5 2.5 0 0 1 -2.5 -2.5z"/><path d="M12 15v-6.5"/><path d="M9.5 6a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0"/><path d="M16 12.25h2.5"/>', // arcade stick
  box: '<path d="M3 9a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z"/><path d="M10.5 10v4l3.5 -2z"/>', // streaming box

  // Sound
  volume: '<path d="M15 8a5 5 0 0 1 0 8"/><path d="M17.7 5a9 9 0 0 1 0 14"/><path d="M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5"/>', // volume
  muted: '<path d="M15 8a5 5 0 0 1 1.912 4.934m-1.377 2.602a5 5 0 0 1 -.535 .464"/><path d="M17.7 5a9 9 0 0 1 2.362 11.086m-1.676 2.299a9 9 0 0 1 -.686 .615"/><path d="M9.069 5.054l.431 -.554a.8 .8 0 0 1 1.5 .5v2m0 4v8a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l1.294 -1.664"/><path d="M3 3l18 18"/>', // volume-off
  optical: '<path d="M7 9a2 2 0 0 1 2 -2h6a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2z"/><path d="M9.5 7v-2.5a1 1 0 0 1 1 -1h3a1 1 0 0 1 1 1v2.5"/><path d="M12 5.25v.01"/><path d="M12 15v6"/>', // optical plug

  // Apps, pages and the remote
  apps: '<path d="M4 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4"/><path d="M14 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4"/><path d="M4 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4"/><path d="M14 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4"/>', // layout-grid
  remote: '<path d="M10 10a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M7 5a2 2 0 0 1 2 -2h6a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2l0 -14"/><path d="M12 3v2"/><path d="M10 15v.01"/><path d="M10 18v.01"/><path d="M14 18v.01"/><path d="M14 15v.01"/>', // device-remote
  home: '<path d="M5 12l-2 0l9 -9l9 9l-2 0"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7"/><path d="M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6"/>', // home
  back: '<path d="M9 14l-4 -4l4 -4"/><path d="M5 10h11a4 4 0 1 1 0 8h-1"/>', // arrow-back-up
  sliders: '<path d="M12 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M4 6l8 0"/><path d="M16 6l4 0"/><path d="M6 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M4 12l2 0"/><path d="M10 12l10 0"/><path d="M15 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M4 18l11 0"/><path d="M19 18l1 0"/>', // adjustments-horizontal
  playpause: '<path d="M4 6.5v11l8 -5.5l-8 -5.5"/><path d="M15.5 6.5v11"/><path d="M19.5 6.5v11"/>', // play + pause
  ok: '<path d="M2.5 12a9.5 9.5 0 1 0 19 0a9.5 9.5 0 1 0 -19 0"/>{text}', // circle + OK
  up: '<path d="M3.5 16.25l8.5 -8.5l8.5 8.5"/>', // chevrons
  down: '<path d="M3.5 7.75l8.5 8.5l8.5 -8.5"/>',
  left: '<path d="M16.25 3.5l-8.5 8.5l8.5 8.5"/>',
  right: '<path d="M7.75 3.5l8.5 8.5l-8.5 8.5"/>',
  navh: '<path d="M21 17l-18 0"/><path d="M6 10l-3 -3l3 -3"/><path d="M3 7l18 0"/><path d="M18 20l3 -3l-3 -3"/>', // arrows-left-right
  navv: '<path d="M7 3l0 18"/><path d="M10 6l-3 -3l-3 3"/><path d="M20 18l-3 3l-3 -3"/><path d="M17 21l0 -18"/>', // arrows-up-down
});

export const GLYPH_NAMES = Object.freeze(Object.keys(GLYPHS));

/** Keys that show only their symbol, centred on the key: the arrows and OK. */
export const SYMBOL_ONLY = Object.freeze(new Set(["up", "down", "left", "right", "ok"]));

/** The stroke every glyph is drawn with, in grid units. */
export const STROKE = 1.75;
