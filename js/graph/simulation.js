// What moves the graph: three area hubs and the projects linked to them, in layout
// pixels (the stage's on desktop, a scaled-up canvas on compact; see App#layout). The
// camera (camera.js) never changes these coordinates.
//
// Nothing is simulated on screen. A layout is solved once per canvas size and pill size,
// by desktop-layout.js or compact-layout.js, which give every hub and project a home
// (tx, ty). Each step then only eases a node toward its home plus a small ambient drift,
// so the drift can never push the layout around and no constraint is ever fought live.
//
// Nodes carry hw/hh, the measured half-extents of their label pills, which
// GraphView#measure writes. Until measured the layouts fall back to 70/17.

import { solveCompact } from "./compact-layout.js";
import { hubSites, solveDesktop } from "./desktop-layout.js";
import { hash } from "../lib/hash.js";

// Compact's ambient drift, in canvas pixels either way on each axis. compact-layout.js
// leaves GAP between pills, enough that drifting never makes two touch.
const DRIFT = 3;
// How fast a node closes on its home plus drift: a share of the distance per step. It is
// what turns a new solve (a resize, a web font arriving) into a glide.
const EASE = 0.1;

// Each node drifts on its own rhythm: three sine waves an axis, with
// these periods in seconds, stretched per node to between RHYTHM_MIN and RHYTHM_MAX of
// them, and these shares of the movement. No two nodes keep time, and one node's path
// does not repeat for hours.
const PERIODS = { x: [11, 17, 29], y: [13, 19, 31] };
const SHARES = [0.5, 0.3, 0.2];
const RHYTHM_MIN = 0.7;
const RHYTHM_MAX = 1.3;

export class Simulation {
  // `drift` is the furthest a project wanders by itself on desktop, where it has the
  // room (the layout gives each its own allowance, `roam`); `hubDrift` is how far a hub
  // wanders, which its projects ride along with on top of their own.
  constructor({ areas, projects, width, height, linkLength, motion, drift = 0, hubDrift = 0, places = {}, compact = false }) {
    this.places = places;
    this.linkLength = linkLength;
    this.motion = motion;
    this.drift = drift;
    this.hubDrift = hubDrift;
    this.compact = compact;
    this.frame = 0;
    this.layoutKey = null;
    this.solved = null;   // which layout the homes came from: "desktop", "compact", or null before the first
    this.seed(areas, projects, width, height);
  }

  get all() {
    return this.hubs.concat(this.nodes);
  }

  // The hubs and nodes themselves. Their positions here only stand in until the first
  // solve, which places every node outright.
  seed(areas, projects, w, h) {
    const sites = hubSites(w, h);
    this.hubs = areas.map((a, i) => ({
      id: a.id, area: a, hub: true, r: 69, ph: i * 2.1, beat: beatOf(a.id),
      x: sites[i].x, y: sites[i].y
    }));
    this.nodes = projects.map((p, i) => {
      const hubs = [...new Set(p.areas.map(id => this.hubs.find(hb => hb.id === id)).filter(Boolean))];
      return {
        id: p.id, p, areas: p.areas, hubs, beat: beatOf(p.id),
        x: hubs.reduce((s, hb) => s + hb.x, 0) / (hubs.length || 1) || w / 2,
        y: hubs.reduce((s, hb) => s + hb.y, 0) / (hubs.length || 1) || h / 2
      };
    });
  }

  // Solve the layout for this canvas if anything it depends on has changed: the mode, the
  // canvas size, or a pill's measured size. The first solve, and any before the first
  // step, places the nodes at their homes outright; a later one (a resize, a rotation, a
  // web font arriving) leaves them where they are, to glide to the new homes.
  solve(w, h) {
    const key = (this.compact ? "c" : "d") + Math.round(w) + "x" + Math.round(h) + ":" +
      this.nodes.map(n => Math.round(n.hw || 0) + "," + Math.round(n.hh || 0)).join(";");
    // a stage with no size (hidden, or not laid out yet) has no layout to solve
    if (key === this.layoutKey || !(w > 0 && h > 0 && Number.isFinite(w + h))) return;
    this.layoutKey = key;
    if (this.compact) {
      solveCompact({ hubs: this.hubs, nodes: this.nodes, w, h });
    } else {
      // Once the web is on screen a new solve starts from it, so it shifts rather than
      // reshuffles. Homes from the compact layout are no start for this one.
      solveDesktop({
        hubs: this.hubs, nodes: this.nodes, w, h,
        linkLength: this.linkLength, hubDrift: this.hubDrift, places: this.places,
        warm: this.solved === "desktop" && this.frame > 0
      });
    }
    if (!this.solved || !this.frame) for (const n of this.all) { n.x = n.tx; n.y = n.ty; }
    this.solved = this.compact ? "compact" : "desktop";
  }

  // One step. `frozen` holds the ids (hovered, selected, focused area) whose own drift
  // stops, so a card or panel does not chase its node. A frozen hub holds still; a frozen
  // project still rides its hub's few slow pixels unless the hub is frozen too. All of
  // them still follow their homes if a new solve moves them.
  step(w, h, frozen) {
    this.solve(w, h);
    if (!this.solved) return;   // no stage to lay out on yet
    const scale = this.motion === "drift" ? 1 : this.motion === "settled" ? 0.3 : 0;
    // each node keeps its own clock, stopped while it is frozen, so that on release it
    // carries on from where it held instead of darting to where it would have been
    for (const n of this.all) if (!frozen.has(n.id)) n.clock = (n.clock || 0) + 1 / 60;
    if (this.compact) this.sway(scale, frozen);
    else this.wander(scale, frozen);
    for (const n of this.all) {
      n.x += (n.tx + (n.driftX || 0) - n.x) * EASE;
      n.y += (n.ty + (n.driftY || 0) - n.y) * EASE;
    }
  }

  // Compact's drift: every node on its own rhythm, within DRIFT either way on each axis
  // (a hub, 0.6 of it). Its layout leaves the same clearance everywhere, so there is no
  // allowance to read and nothing rides anything.
  sway(scale, frozen) {
    // wave() stays within 1 / sqrt(2), so this is the reach that makes an axis' limit DRIFT
    const reach = DRIFT * Math.SQRT2 * scale;
    for (const n of this.all) {
      // a frozen node's clock is stopped, so this holds it; and it brings a drift held
      // from the desktop layout inside this one's limit
      n.driftX = wave(n.beat.x, n.clock) * reach * (n.hub ? 0.6 : 1);
      n.driftY = wave(n.beat.y, n.clock) * reach * (n.hub ? 0.6 : 1);
    }
  }

  // Desktop's drift. A hub wanders a little and its projects ride along with it, the way
  // things on one tether move together; each project adds a wander of its own, as far as
  // the layout found room for round it (roam), so no two can ever touch. A frozen project
  // holds its own wander but goes on riding its hub (a few slow pixels at most): the
  // layout's allowances count on a hub's projects moving as one.
  wander(scale, frozen) {
    for (const hb of this.hubs) {
      const reach = (hb.roam || 0) * scale;
      hb.driftX = wave(hb.beat.x, hb.clock) * reach;
      hb.driftY = wave(hb.beat.y, hb.clock) * reach;
    }
    for (const n of this.nodes) {
      const reach = Math.min(n.roam || 0, this.drift) * scale;
      // (a frozen project's clock is stopped; if a new solve left it less room, the same
      // point of its rhythm is simply nearer home)
      n.ownX = wave(n.beat.x, n.clock) * reach;
      n.ownY = wave(n.beat.y, n.clock) * reach;
      let rideX = 0, rideY = 0;
      for (const hb of n.hubs) { rideX += hb.driftX || 0; rideY += hb.driftY || 0; }
      n.driftX = (n.ownX || 0) + rideX / (n.hubs.length || 1);
      n.driftY = (n.ownY || 0) + rideY / (n.hubs.length || 1);
    }
  }

  // Union box of a hub and every project hanging off it, in layout pixels. It measures
  // the homes rather than the drifting positions, so a camera framed on it holds still.
  areaBox(id) {
    const hub = this.hubs.find(x => x.id === id);
    if (!hub) return null;
    const home = !!this.solved;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (n, dy, hw, hh) => {
      const cx = home ? n.tx : n.x, cy = (home ? n.ty : n.y) + dy;
      x0 = Math.min(x0, cx - hw); x1 = Math.max(x1, cx + hw);
      y0 = Math.min(y0, cy - hh); y1 = Math.max(y1, cy + hh);
    };
    add(hub, 0, hub.r + 8, hub.r + 8);
    for (const n of this.nodes) {
      if (!n.areas.includes(id)) continue;
      // the pill sits 15px above the node's own point, which the vertical offset accounts for
      add(n, -15, (n.hw || 70) + 8, (n.hh || 17) + 10);
    }
    return { x0, y0, x1, y1 };
  }
}

// A node's own rhythm: for each axis, three waves as [angular speed, phase, share], fixed
// by its id.
function beatOf(id) {
  const axis = (periods, salt) => periods.map((seconds, k) => [
    2 * Math.PI / (seconds * (RHYTHM_MIN + (RHYTHM_MAX - RHYTHM_MIN) * hash(id, salt + k * 2))),
    2 * Math.PI * hash(id, salt + k * 2 + 1),
    SHARES[k]
  ]);
  return { x: axis(PERIODS.x, 10), y: axis(PERIODS.y, 20) };
}

// One axis of a wander at time t (seconds), within 1 / sqrt(2) either way, so that the
// two axes together never leave the unit circle.
function wave(waves, t) {
  let v = 0;
  for (const [speed, phase, share] of waves) v += Math.sin(t * speed + phase) * share;
  return v * Math.SQRT1_2;
}
