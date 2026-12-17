// The tuning numbers for behavior: breakpoint, zoom, drawer size, motion, timing.
// Sizes that belong to a single component's look (hub disc 124/138px, hover card
// 236px, arc height 148px) live beside that component, in its view module and
// stylesheet, with a note in each pointing at the other.

// Below this width, or this height, the page opens on the List view, the drawer is a
// bottom sheet, and an area's graph frames its hub alone (pinch out for the overview).
// The height catches a phone on its side: most are wider than COMPACT_W that way, and
// the desktop web cannot fit the stage a landscape phone leaves (about 270px tall).
export const COMPACT_W = 820;
export const COMPACT_H = 500;

// Camera zoom bounds. Never zoom out past the overview; Cybersecurity is a single
// node, so an unbounded fit would swallow the screen.
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 2.1;

// Drawer geometry: min(420px, 92vw) on desktop, 58vh as a bottom sheet on compact.
// Written onto :root as --drawer-width at boot and --sheet-height on every measure
// (see app.js). On a short phone the sheet gives way so the band above it stays at
// least SHEET_MIN_BAND tall, room for the 138px hub disc; it never drops below
// SHEET_MIN_VH, which only a landscape phone reaches.
export const DRAWER_MAX_W = 420;
export const DRAWER_VW = 0.92;
export const SHEET_VH = 0.58;
export const SHEET_MIN_BAND = 170;
export const SHEET_MIN_VH = 0.4;

// The simulation steps on a fixed 16ms interval rather than requestAnimationFrame,
// so its speed does not depend on the display's refresh rate. The regression
// harness in tools/regression takes over any 16ms interval; if this changes, change
// the `ms === 16` test in tools/regression/regress.py too.
export const TICK_MS = 16;

// Ambient motion of the graph round its solved layout: "drift", "settled" (a third of
// it) or "static".
export const MOTION = "drift";

// Desktop drift, in stage pixels: the furthest a project wanders by itself, where the
// layout leaves it that much room (js/graph/desktop-layout.js works out each one's
// allowance), and how far a hub wanders, carrying its projects with it on top of that.
export const DRIFT = 14;
export const HUB_DRIFT = 4;

// Desktop places, by hand. The layout puts the most relevant projects (tier, then order
// in the area) nearest the middle of the stage; a project listed here takes the place the
// one it names would have had. Only swaps within one area make sense.
export const PLACES = { dusted: "skyrates", skyrates: "graphics", graphics: "mittens", mittens: "dusted" };

// The scale of the desktop web, in stage pixels: the longest spoke is MAX_REACH of these
// (js/graph/desktop-layout.js), where the stage has the room.
export const LINK_LENGTH = 185;

// A phone's stage is too small to spread the web out, so compact lays it out on a canvas
// scaled up, keeping the stage's shape, until it is at least COMPACT_LAYOUT_W wide and
// COMPACT_LAYOUT_AREA square pixels, in its own layout (js/graph/compact-layout.js). The
// area matters on short and landscape screens, where the width alone leaves too little
// room for 24 pills. An area page frames its hub at full size with the projects further
// out; the overview zooms out to fit the whole canvas.
export const COMPACT_LAYOUT_W = 560;
export const COMPACT_LAYOUT_AREA = 600000;

// The stage size the layout is solved for if the stage cannot be measured at boot.
export const INITIAL_STAGE = { w: 1200, h: 680 };
