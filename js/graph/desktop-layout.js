// The desktop layout. Like compact (compact-layout.js) it is solved, not simulated on
// screen: the forces below run to rest once per stage size and pill size and give every
// hub and project a home (tx, ty). The simulation then only eases each node toward its
// home plus its ambient drift (Simulation#step), so nothing on screen is ever part-way
// through settling, and drift can never push the layout around.
//
// The solve:
//
// 1. Hubs. Pinned to a triangle that fits the stage. Each hub then owns a convex cell:
//    the stage cut by a border toward each other hub, placed nearer the hub with fewer
//    projects. A project stays inside its hub's cell, so spokes of different hubs cannot
//    cross; a shared project sits on the border between its two.
// 2. Seeds. Each hub's projects are dealt round it by how much room each direction has
//    (to the stage edge or the cell border), so most go where the space is and none are
//    aimed at a wall. The most relevant take the places facing the middle of the stage.
// 3. Lengths. Every project has its own share of the room in its direction (`frac`),
//    lower for a featured tier and spread by a per-project offset, so spokes come out at
//    many lengths and shorten toward a wall on their own.
// 4. Forces. A spring to that length, and repulsion measured between the real pill
//    shapes (stadiums) and hub discs, from the stage edge and cell borders, and off
//    other projects' spokes. They are smooth, so pills come to rest at uneven, natural
//    spacings instead of stacked in rows.
// 5. Clean-up. Hard passes guarantee the clearances the forces aimed for, and measure how
//    far each project may drift (`roam`) without touching anything.

import { hash } from "../lib/hash.js";

// .node__pill sits 15px above its node's point (top: -15px in css/views/graph.css).
const PILL_TOP = -15;
// Least clearance after the solve: pill to pill, pill to hub disc, pill to stage edge.
const GAP = 12;
const HUB_GAP = 14;
const EDGE = 10;
// Repulsion reaches this far past the clearance, fading to nothing.
const RANGE = 64;
// A spoke is never longer than this many link lengths, however big the stage.
const MAX_REACH = 2.8;
// Where in its direction's room a project aims to sit, by tier (0 at the hub, 1 at the
// far end), and how far a project's own offset can move it either way.
const TIER_FRAC = { 1: 0.16, 2: 0.48, 3: 0.72 };
const FRAC_SPREAD = 0.34;
// Force strengths, per iteration: spring, contact (inside the clearance), repulsion
// (at the clearance, fading over RANGE), spokes, walls.
const K_SPRING = 0.07;
const K_CONTACT = 0.3;
const K_REPEL = 1.1;
const K_SPOKE = 0.3;
const K_WALL = 0.3;
// The forces are applied STEP times over each round (the stiffest, contact, stays stable
// well past this) until nothing moves REST pixels in a round. A freshly dealt web gets
// DEAL_ROUNDS to take shape, which is enough to judge it by; the one that is kept is then
// run on to rest, for at most REST_ROUNDS. It has to reach rest: a later solve starts from
// these homes, and anything still creeping would carry on from there in plain sight.
const STEP = 3;
const DEAL_ROUNDS = 400;
const REST_ROUNDS = 3000;
const REST = 0.03;
// Drift keeps at least this much between two pills (see `roam`).
const DRIFT_GAP = 4;
// How many differently dealt webs a solve may try before it keeps the cleanest, and what
// two touching pills count for in that judgement (a pill on a spoke counts 1).
const ATTEMPTS = 6;
const CLASH = 10;
const SETTLE = 3;
const WINDOW = 60;
const STILL = 0.3;
// How much the dealing leans toward the middle of the stage: 0 spreads a hub's projects
// by room alone, 1 would leave the side facing away from the middle empty.
const LEAN = 0.5;
// The top two hubs sit at least this far either side of the stage's middle (see hubSites).
const HUB_SPREAD = 260;

const hwOf = n => n.hw || 70;
const hhOf = n => n.hh || 17;

// The three hubs: an equilateral triangle sized to the shorter axis, each vertex then
// held inside the stage (the bottom vertex lands on that limit whenever the height is
// what sizes the triangle). A short stage
// would draw the triangle small and leave its sides empty, so the top pair is never
// closer than HUB_SPREAD either side of the middle while the width allows it.
export function hubSites(w, h, r = 69) {
  const cx = w / 2, cy = h / 2;
  const R = Math.min(w * 0.36, (h - Math.min(168, h * 0.26)) / 1.5);
  const padX = Math.min(90, w * 0.1);
  const padY = Math.max(r + 6, Math.min(84, h * 0.13));
  const half = Math.max(R * Math.cos(Math.PI / 6), Math.min(HUB_SPREAD, w * 0.36 * Math.cos(Math.PI / 6)));
  return [[-half, -R / 2], [half, -R / 2], [0, R]].map(([dx, dy]) => ({
    x: Math.max(padX, Math.min(w - padX, cx + dx)),
    y: Math.max(padY, Math.min(h - padY, cy + dy))
  }));
}

// Solve the layout: writes a home (tx, ty) and a drift allowance (roam) onto every hub and
// project. `warm` starts from the homes already there instead of dealing the web afresh,
// for when the stage or the pills only changed size: each project keeps its place beside
// its hub and the forces adjust it, so a resize shifts the web rather than reshuffling it.
// `hubDrift` is how far the hubs will drift, which `roam` has to leave room for.
export function solveDesktop({ hubs, nodes, w, h, linkLength, hubDrift = 0, warm = false, places = {} }) {
  const was = hubs.map(hb => ({ x: hb.tx, y: hb.ty }));
  const sites = hubSites(w, h, hubs[0].r);
  hubs.forEach((hb, i) => { hb.tx = sites[i].x; hb.ty = sites[i].y; });
  const H = hubs.map((hb, i) => ({ i, id: hb.id, x: hb.tx, y: hb.ty, r: hb.r, borders: [] }));
  const hubIndex = {};
  H.forEach(hb => { hubIndex[hb.id] = hb; });

  // a project named in `places` is laid out as the one it names: that one's relevance
  // and spoke length, so it lands where the other would have
  const byId = {};
  nodes.forEach(n => { byId[n.id] = n; });
  const pts = nodes.map(n => {
    const hw = hwOf(n), hh = hhOf(n);
    const as = byId[places[n.id]] || n;
    const mine = [...new Set(n.areas.map(id => hubIndex[id]).filter(Boolean))];
    const tier = (as.p && as.p.tier) || 3;
    const frac = Math.max(0.02, Math.min(1, (TIER_FRAC[tier] ?? TIER_FRAC[3]) + (hash(as.id) - 0.5) * 2 * FRAC_SPREAD));
    return { n, as, hw, hh, half: Math.max(0, hw - hh), off: PILL_TOP + hh, hubs: mine, own: mine.length === 1, tier, frac, x: 0, y: 0, vx: 0, vy: 0, rest: [] };
  });

  cells(H, pts);
  const ctx = { H, pts, w, h, reach: linkLength * MAX_REACH, hubDrift };
  const keep = () => pts.map(p => [p.x, p.y]);
  const put = at => pts.forEach((p, k) => { [p.x, p.y] = at[k]; p.vx = p.vy = 0; });
  let iterations = 0, best = null;
  if (warm && nodes.every(n => Number.isFinite(n.tx) && Number.isFinite(n.ty)) && was.every(p => Number.isFinite(p.x))) {
    for (const p of pts) {
      // carried with its hub (a shared project, with the middle of its hubs)
      let dx = 0, dy = 0;
      for (const hb of p.hubs) { dx += hb.x - was[hb.i].x; dy += hb.y - was[hb.i].y; }
      p.x = p.n.tx + dx / (p.hubs.length || 1); p.y = p.n.ty + dy / (p.hubs.length || 1);
    }
    restShared(ctx);
    iterations = relax(ctx, REST_ROUNDS);
    cleanUp(ctx);
    best = { flaws: defects(ctx), at: keep() };
  }
  // Cold, or a warm start that ended with pills touching (CLASH each; a pill left on a
  // spoke is not worth a reshuffle). A tight stage can leave either; dealing the seeds from
  // a different start gives a different web, so try a few and keep the cleanest, the
  // warm one included.
  if (!best || best.flaws >= CLASH) {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      seed(ctx, attempt);
      iterations += relax(ctx, DEAL_ROUNDS);
      cleanUp(ctx);
      const flaws = defects(ctx);
      if (!best || flaws < best.flaws) best = { flaws, at: keep(), fresh: true };
      if (!flaws) break;
    }
    put(best.at);
    if (best.fresh && best.flaws < CLASH) {
      // Run the chosen web on to rest (a web with pills still touching is on a stage too
      // small for it, and has no rest to find). The clean-up can nudge a rested web off
      // balance, so rest it again, a few times at most. The rested web is the one to
      // keep even if a pill ended on a spoke: an unrested one would slide at the next solve.
      for (let pass = 0; pass < SETTLE; pass++) {
        const rounds = relax(ctx, REST_ROUNDS);
        iterations += rounds;
        cleanUp(ctx);
        if (rounds <= 2 * WINDOW) break;
      }
      const flaws = defects(ctx);
      if (flaws < CLASH) best = { flaws, at: keep() };
      else put(best.at);
    }
  }
  for (const p of pts) { p.n.tx = p.x; p.n.ty = p.y; }
  roam(ctx, hubs);
  return { iterations, flaws: best.flaws };
}

// ---- Cells ------------------------------------------------------------------

// The border between hubs i and j is a line across the one joining them, nearer the hub
// with fewer projects. A point p is on i's side when p . u <= c.
function cells(H, pts) {
  const count = H.map(hb => 2 + pts.filter(p => p.hubs.includes(hb)).length);
  for (const a of H) {
    for (const b of H) {
      if (a === b) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
      const share = Math.max(0.34, Math.min(0.66, 0.5 + 0.4 * (count[a.i] - count[b.i]) / (count[a.i] + count[b.i])));
      // a border never comes closer to a hub than its disc and a pill's height
      const t = Math.max(Math.min(a.r + 44, len / 2), Math.min(len - Math.min(b.r + 44, len / 2), len * share));
      a.borders.push({ to: b, ux, uy, c: a.x * ux + a.y * uy + t, px: a.x + ux * t, py: a.y + uy * t });
    }
  }
}

// How far a ray from hub hb runs before it meets the stage edge (inset by EDGE) or one of
// the hub's borders.
function rayReach(ctx, hb, ux, uy) {
  const { w, h } = ctx;
  let t = Infinity;
  for (const b of hb.borders) {
    const along = ux * b.ux + uy * b.uy;
    if (along > 1e-9) t = Math.min(t, (b.c - (hb.x * b.ux + hb.y * b.uy)) / along);
  }
  if (ux > 1e-9) t = Math.min(t, (w - EDGE - hb.x) / ux);
  if (ux < -1e-9) t = Math.min(t, (EDGE - hb.x) / ux);
  if (uy > 1e-9) t = Math.min(t, (h - EDGE - hb.y) / uy);
  if (uy < -1e-9) t = Math.min(t, (EDGE - hb.y) / uy);
  return Math.max(0, t);
}

// The spoke length a project aims for in direction (ux, uy) from its hub: its share of
// the room between the nearest it can sit (clear of the disc) and the furthest (clear of
// the edge or border, and no more than the longest spoke).
function restLength(ctx, p, hb, ux, uy) {
  // the pill's extent along the spoke
  const ext = Math.abs(ux) * p.hw + Math.abs(uy) * p.hh;
  const lo = hb.r + HUB_GAP + ext;
  const hi = Math.max(lo, Math.min(rayReach(ctx, hb, ux, uy) - ext - 4, ctx.reach));
  return lo + p.frac * (hi - lo);
}

// ---- Seeds ------------------------------------------------------------------

// A shared project's spring holds it at the distance of its hubs' border from each (or,
// with three hubs, of the point between them); `anchor` is that point and the way along
// the border.
function restShared(ctx) {
  const groups = {};
  for (const p of ctx.pts) if (!p.own && p.hubs.length) (groups[p.hubs.map(hb => hb.i).join(":")] ||= []).push(p);
  for (const list of Object.values(groups)) {
    const hs = list[0].hubs;
    let px, py, tx, ty;
    if (hs.length === 2) {
      const bd = hs[0].borders.find(x => x.to === hs[1]);
      px = bd.px; py = bd.py; tx = -bd.uy; ty = bd.ux;
    } else {
      px = hs.reduce((s, hb) => s + hb.x, 0) / hs.length;
      py = hs.reduce((s, hb) => s + hb.y, 0) / hs.length;
      tx = 1; ty = 0;
    }
    for (const p of list) p.rest = hs.map(hb => Math.hypot(px - hb.x, py - hb.y));
    list.anchor = { px, py, tx, ty };
  }
  return Object.values(groups);
}

function seed(ctx, attempt) {
  const { H, pts, w, h } = ctx;
  for (const p of pts) { p.vx = 0; p.vy = 0; }
  // shared projects first: spread along the border between their hubs, about its middle
  for (const list of restShared(ctx)) {
    const { px, py, tx, ty } = list.anchor;
    list.forEach((p, k) => {
      const s = (k - (list.length - 1) / 2) * 86;
      p.x = px + tx * s; p.y = py + ty * s - p.off;
    });
  }

  for (const hb of H) {
    const list = pts.filter(p => p.own && p.hubs[0] === hb).sort((p, q) => p.tier - q.tier);
    const n = list.length;
    if (!n) continue;
    // the room in each direction, as the area of the wedge a project could sit in; the
    // directions toward a shared project's spoke are left clear
    const STEPS = 360, weight = new Float64Array(STEPS);
    const blocked = pts.filter(p => !p.own && p.hubs.includes(hb)).map(p => Math.atan2(p.y + p.off - hb.y, p.x - hb.x));
    const lo = hb.r + 34;
    const toMiddle = Math.atan2(h / 2 - hb.y, w / 2 - hb.x);
    let total = 0;
    for (let s = 0; s < STEPS; s++) {
      const a = (s + 0.5) / STEPS * Math.PI * 2;
      const far = Math.min(rayReach(ctx, hb, Math.cos(a), Math.sin(a)), ctx.reach);
      let wgt = Math.max(0, far * far - lo * lo);
      for (const ba of blocked) {
        const d = Math.abs(Math.atan2(Math.sin(a - ba), Math.cos(a - ba)));
        if (d < 0.26) wgt *= d / 0.26 * 0.5;
      }
      wgt *= 1 + LEAN * Math.cos(a - toMiddle);
      weight[s] = wgt; total += wgt;
    }
    const place = (p, s) => {
      const a = (s % STEPS + 0.5) / STEPS * Math.PI * 2;
      const ux = Math.cos(a), uy = Math.sin(a);
      const len = restLength(ctx, p, hb, ux, uy);
      p.x = hb.x + ux * len; p.y = hb.y + uy * len;
    };
    if (n <= 2) {
      // one or two projects go to the middle of the roomiest quarter-turns, not to the
      // halfway point between two roomy sides; a later attempt takes them in the other order
      const roomiest = not => {
        let best = 0, most = -1;
        for (let s = 0; s < STEPS; s++) {
          if (not !== null && Math.min(Math.abs(s - not), STEPS - Math.abs(s - not)) < 90) continue;
          let sum = 0;
          for (let d = -45; d <= 45; d++) sum += weight[(s + d + STEPS) % STEPS];
          if (sum > most + 1e-6) { most = sum; best = s; }
        }
        return best;
      };
      const first = roomiest(null), sides = [first, roomiest(first)];
      list.forEach((p, k) => place(p, sides[(k + attempt) % 2]));
      continue;
    }
    // start the dealing at the emptiest direction, so the first and last project don't
    // meet across the seam
    let start = 0;
    for (let s = 1; s < STEPS; s++) if (weight[s] < weight[start]) start = s;
    // the places round the hub: one per project, spaced by the room
    const slots = [];
    let acc = 0, s = 0;
    for (let k = 0; k < n; k++) {
      const want = (k + 0.5) / n * total;
      while (s < STEPS - 1 && acc + weight[(start + s) % STEPS] < want) { acc += weight[(start + s) % STEPS]; s++; }
      slots.push(start + s);
    }
    // The most relevant projects sit nearest the middle of the stage, where the eye
    // starts. Relevance is the tier, then the project's authored place in the area's
    // list (a later attempt reshuffles within tiers). Each in turn takes the free place
    // that puts it, at its own spoke length, closest to the middle.
    const rank = p => p.tier * 1000 + (attempt ? hash(p.as.id, attempt) * 999 : (p.as.p && p.as.p.order && p.as.p.order[hb.id]) ?? 999);
    list.sort((p, q) => rank(p) - rank(q));
    for (const p of list) {
      let pick = 0, least = Infinity;
      for (let k = 0; k < slots.length; k++) {
        place(p, slots[k]);
        const d = Math.hypot(p.x - w / 2, p.y + p.off - h / 2);
        if (d < least) { least = d; pick = k; }
      }
      place(p, slots[pick]);
      slots.splice(pick, 1);
    }
  }
}

// ---- Forces -----------------------------------------------------------------

// The gap between two pills, as stadium shapes, and the unit direction from p to q.
function pillGap(p, q, out) {
  const dx = q.x - p.x;
  const ax = Math.max(0, Math.abs(dx) - p.half - q.half) * (dx < 0 ? -1 : 1);
  const ay = (q.y + q.off) - (p.y + p.off);
  const d = Math.hypot(ax, ay);
  if (d < 1e-6) { out.ux = dx < 0 ? -1 : 1; out.uy = 0; } else { out.ux = ax / d; out.uy = ay / d; }
  return d - p.hh - q.hh;
}

// The gap between a pill and a hub's disc, and the unit direction from the hub to the pill.
function hubGap(p, hb, out) {
  const dx = p.x - hb.x;
  const ax = Math.max(0, Math.abs(dx) - p.half) * (dx < 0 ? -1 : 1);
  const ay = p.y + p.off - hb.y;
  const d = Math.hypot(ax, ay);
  if (d < 1e-6) { out.ux = 0; out.uy = -1; } else { out.ux = ax / d; out.uy = ay / d; }
  return d - p.hh - hb.r;
}

// Push for a gap g against a clearance: stiff inside it, fading to nothing over RANGE.
function push(g, clear) {
  if (g < clear) return K_REPEL + (clear - g) * K_CONTACT;
  const t = 1 - (g - clear) / RANGE;
  return t > 0 ? K_REPEL * t * t : 0;
}

function relax(ctx, rounds) {
  const { H, pts, w, h } = ctx;
  const dir = { ux: 0, uy: 0 };
  const alpha = STEP, sp = { nx: 0, ny: 0, depth: 0, t: 0 };
  const spokes = spokesOf(pts);
  const mark = new Float64Array(pts.length * 2);
  let it = 0;
  for (; it < rounds; it++) {
    for (const p of pts) {
      // spring to each hub, at the project's own length for the direction it lies in
      p.hubs.forEach((hb, k) => {
        const dx = p.x - hb.x, dy = p.y - hb.y;
        const d = Math.hypot(dx, dy) || 1;
        const rest = p.own ? restLength(ctx, p, hb, dx / d, dy / d) : p.rest[k];
        const f = (rest - d) * K_SPRING;
        p.vx += (dx / d) * f * alpha; p.vy += (dy / d) * f * alpha;
      });
      // hub discs
      for (const hb of H) {
        const f = push(hubGap(p, hb, dir), HUB_GAP);
        if (f) { p.vx += dir.ux * f * alpha; p.vy += dir.uy * f * alpha; }
      }
      // stage edges
      const cy = p.y + p.off;
      const l = p.x - p.hw - EDGE, r = w - EDGE - p.x - p.hw, t = cy - p.hh - EDGE, b = h - EDGE - cy - p.hh;
      if (l < GAP) p.vx += (GAP - l) * K_WALL * alpha;
      if (r < GAP) p.vx -= (GAP - r) * K_WALL * alpha;
      if (t < GAP) p.vy += (GAP - t) * K_WALL * alpha;
      if (b < GAP) p.vy -= (GAP - b) * K_WALL * alpha;
      // its hub's borders
      if (p.own) {
        for (const bd of p.hubs[0].borders) {
          const need = Math.abs(bd.ux) * p.hw + Math.abs(bd.uy) * p.hh + GAP / 2;
          const s = bd.c - (p.x * bd.ux + cy * bd.uy);
          if (s < need) { p.vx -= bd.ux * (need - s) * K_WALL * alpha; p.vy -= bd.uy * (need - s) * K_WALL * alpha; }
        }
      }
    }
    // pill on pill
    for (let i = 0; i < pts.length; i++) {
      for (let k = i + 1; k < pts.length; k++) {
        const p = pts[i], q = pts[k];
        if (Math.abs(q.x - p.x) > p.hw + q.hw + GAP + RANGE || Math.abs(q.y - p.y) > 80 + GAP + RANGE) continue;
        const f = push(pillGap(p, q, dir), GAP) * alpha;
        if (!f) continue;
        p.vx -= dir.ux * f; p.vy -= dir.uy * f;
        q.vx += dir.ux * f; q.vy += dir.uy * f;
      }
    }
    // a pill off another project's spoke: the pill steps aside and the spoke swings away
    spokes.forEach(aim);
    for (const p of pts) {
      for (const sk of spokes) {
        if (sk.q === p || !spokeOverlap(p, sk, GAP / 2, sp)) continue;
        const f = sp.depth * K_SPOKE * alpha;
        // the spoke's end has to swing further than the pill is deep, by the lever 1 / t
        const lever = Math.min(2.5, 1 / sp.t);
        p.vx += sp.nx * f * 0.5; p.vy += sp.ny * f * 0.5;
        sk.q.vx -= sp.nx * f * lever; sk.q.vy -= sp.ny * f * lever;
      }
    }
    let moved = 0;
    for (const p of pts) {
      p.vx *= 0.6; p.vy *= 0.6;
      const v = Math.hypot(p.vx, p.vy);
      if (v > 16) { p.vx *= 16 / v; p.vy *= 16 / v; }
      p.x += p.vx; p.y += p.vy;
      moved = Math.max(moved, v);
    }
    if (it > 60 && moved < REST) break;
    // Two pills pressed between stiffer things can go on trading a fraction of a pixel
    // for good. That is rest too: nothing has gone anywhere since the last look.
    if (it % WINDOW === WINDOW - 1) {
      let gone = 0;
      for (let k = 0; k < pts.length; k++) {
        gone = Math.max(gone, Math.abs(pts[k].x - mark[2 * k]), Math.abs(pts[k].y - mark[2 * k + 1]));
        mark[2 * k] = pts[k].x; mark[2 * k + 1] = pts[k].y;
      }
      if (it > WINDOW && gone < STILL) break;
    }
  }
  return it;
}

// Every spoke: a project, one of its hubs, and (filled in as the pills move) the spoke's
// length and unit direction.
function spokesOf(pts) {
  const out = [];
  for (const q of pts) for (const hb of q.hubs) out.push({ q, hb, len: 1, ux: 1, uy: 0 });
  return out;
}

function aim(sk) {
  const dx = sk.q.x - sk.hb.x, dy = sk.q.y - sk.hb.y;
  sk.len = Math.hypot(dx, dy) || 1; sk.ux = dx / sk.len; sk.uy = dy / sk.len;
}

// Whether p's pill (grown by pad) lies over the spoke sk, and if so the way off it: a unit
// normal, how deep, and how far along the spoke (0 at the hub, 1 at its project).
function spokeOverlap(p, sk, pad, out) {
  const hb = sk.hb, ux = sk.ux, uy = sk.uy;
  const cx = p.x - hb.x, cy = p.y + p.off - hb.y;
  const along = cx * ux + cy * uy;
  // past the spoke's end the pills themselves keep apart; inside the disc nothing shows
  if (along < hb.r * 0.9 || along > sk.len) return false;
  const off = cx * -uy + cy * ux;
  const reach = Math.abs(uy) * p.hw + Math.abs(ux) * p.hh + pad;
  if (Math.abs(off) >= reach) return false;
  const side = off < 0 ? -1 : 1;
  out.nx = -uy * side; out.ny = ux * side; out.depth = reach - Math.abs(off); out.t = along / sk.len;
  return true;
}

// ---- Hard constraints ---------------------------------------------------------

// Guarantee what the forces aimed for: every pill clear of every other pill and hub by the
// clearances above, inside the stage and inside its hub's cell. Then step pills off any
// spoke still under them, but only by moves that land somewhere free.
function cleanUp(ctx) {
  const { H, pts, w, h } = ctx;
  const dir = { ux: 0, uy: 0 }, sp = { nx: 0, ny: 0, depth: 0, t: 0 };
  const confine = p => {
    const cy = () => p.y + p.off;
    if (p.own) {
      for (const bd of p.hubs[0].borders) {
        const need = Math.abs(bd.ux) * p.hw + Math.abs(bd.uy) * p.hh + GAP / 2;
        const s = bd.c - (p.x * bd.ux + cy() * bd.uy);
        if (s < need) { p.x -= bd.ux * (need - s); p.y -= bd.uy * (need - s); }
      }
    }
    p.x = Math.max(EDGE + p.hw, Math.min(w - EDGE - p.hw, p.x));
    p.y = Math.max(EDGE + p.hh - p.off, Math.min(h - EDGE - p.hh - p.off, p.y));
  };
  const clashes = p => pts.some(q => q !== p && pillGap(p, q, dir) < GAP) || H.some(hb => hubGap(p, hb, dir) < HUB_GAP);

  for (let round = 0; round < 80; round++) {
    let moved = 0;
    for (let i = 0; i < pts.length; i++) {
      for (let k = i + 1; k < pts.length; k++) {
        const p = pts[i], q = pts[k];
        const g = pillGap(p, q, dir);
        if (g >= GAP) continue;
        const s = (GAP - g) / 2 + 0.2;
        p.x -= dir.ux * s; p.y -= dir.uy * s; q.x += dir.ux * s; q.y += dir.uy * s;
        moved = Math.max(moved, s);
      }
    }
    for (const p of pts) {
      for (const hb of H) {
        const g = hubGap(p, hb, dir);
        if (g >= HUB_GAP) continue;
        const s = HUB_GAP - g + 0.2;
        p.x += dir.ux * s; p.y += dir.uy * s;
        moved = Math.max(moved, s);
      }
      confine(p);
    }
    if (moved < 0.05) break;
  }
  const spokes = spokesOf(pts);
  for (let round = 0; round < 12; round++) {
    let moved = false;
    for (const p of pts) {
      spokes.forEach(aim);
      let nx = 0, ny = 0;
      for (const sk of spokes) {
        if (sk.q !== p && spokeOverlap(p, sk, GAP / 2, sp)) { nx += sp.nx * sp.depth; ny += sp.ny * sp.depth; }
      }
      if (Math.abs(nx) + Math.abs(ny) < 0.05) continue;
      const x = p.x, y = p.y;
      p.x += nx; p.y += ny;
      confine(p);
      if (clashes(p)) { p.x = x; p.y = y; } else moved = true;
    }
    if (!moved) break;
  }
}

// What is wrong with a finished web, as one number: pills closer than their clearance
// count most, then pills left on a spoke.
function defects(ctx) {
  const { H, pts } = ctx;
  const dir = { ux: 0, uy: 0 }, sp = { nx: 0, ny: 0, depth: 0, t: 0 };
  let flaws = 0;
  for (let i = 0; i < pts.length; i++) {
    for (let k = i + 1; k < pts.length; k++) if (pillGap(pts[i], pts[k], dir) < GAP - 0.5) flaws += CLASH;
    for (const hb of H) if (hubGap(pts[i], hb, dir) < HUB_GAP - 0.5) flaws += CLASH;
  }
  const spokes = spokesOf(pts);
  spokes.forEach(aim);
  for (const p of pts) for (const sk of spokes) if (sk.q !== p && spokeOverlap(p, sk, 0, sp)) flaws++;
  return flaws;
}

// How far each project may drift from its home without coming within DRIFT_GAP of
// anything. A project wanders by its own roam and rides its hub's drift (hubDrift) on top.
// Two projects of one hub ride together, so they can only close by their own roams, and
// each takes half the slack between them; a project and its own hub's disc likewise.
// Against anything else (another hub's projects or disc, a shared project, an edge) the
// hubs' drift comes off first.
function roam(ctx, hubs) {
  const { H, pts, w, h, hubDrift } = ctx;
  const dir = { ux: 0, uy: 0 };
  for (const p of pts) {
    let free = Infinity;
    for (const q of pts) {
      if (q === p) continue;
      const together = p.own && q.own && p.hubs[0] === q.hubs[0];
      free = Math.min(free, (pillGap(p, q, dir) - DRIFT_GAP) / 2 - (together ? 0 : hubDrift));
    }
    for (const hb of H) {
      const slack = hubGap(p, hb, dir) - DRIFT_GAP;
      free = Math.min(free, p.own && p.hubs[0] === hb ? slack : slack - 2 * hubDrift);
    }
    const cy = p.y + p.off;
    free = Math.min(free, Math.min(p.x - p.hw, w - p.x - p.hw, cy - p.hh, h - cy - p.hh) - 2 - hubDrift);
    p.n.roam = Math.max(0, free);
  }
  for (const hb of hubs) hb.roam = hubDrift;
}
