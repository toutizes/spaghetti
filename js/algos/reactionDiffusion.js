/**
 * Algorithm #4: Reaction-Diffusion (Gray-Scott Turing Labyrinths) + Topology Repair
 *
 * 1. Simulates a 2D Gray-Scott reaction-diffusion PDE tuned to the labyrinthine stripe
 *    regime (feed F, kill k), scaled so the natural Turing wavelength matches S = w*(1+wallRatio).
 * 2. Thresholds the activator field `v` and extracts a 1-pixel topological skeleton
 *    using Zhang-Suen morphological thinning.
 * 3. Repairs maze topology into a guaranteed planar spanning tree:
 *    - Breaks every closed cycle at chain midpoints with black-wall tip retraction (>= S).
 *    - Bridges disconnected Turing islands across single black walls via Kruskal Union-Find.
 * 4. Resamples chains, applies clearance-safe curve smoothing, attaches flush top-left
 *    entrance & bottom-right exit stubs, and decomposes into smooth Catmull-Rom strands.
 */

import { createRNG, Noise2D } from '../noise.js';
import { SpatialHash } from '../spatialHash.js';
import { extractSolutionPath, computePathLength } from '../svgUtils.js';
import { createRectangleShape } from '../shapes.js';

export const REACTION_DEFAULTS = {
  width: 840,
  height: 600,
  pathWidth: 8,
  wallRatio: 0.35,
  feed: 0.037,          // Gray-Scott feed rate F (0.026 - 0.046: labyrinth stripes)
  kill: 0.060,          // Gray-Scott kill rate k (0.056 - 0.064)
  iterations: 360,      // PDE simulation steps
  wavelengthScale: 1.0, // Fine-tune Turing stripe spacing relative to S
  smoothIterations: 4,  // Post-skeletonization clearance-safe spline smoothing
  seed: 42,
};

/**
 * Zhang-Suen morphological thinning on a binary 0/1 Uint8Array grid (gw x gh).
 * Leaves 1-pixel borders untouched as 0.
 */
function zhangSuenThin(bin, gw, gh) {
  const toRemove = [];
  let changed = true;
  let passCount = 0;

  while (changed && passCount < 40) {
    changed = false;
    passCount++;

    for (let step = 0; step < 2; step++) {
      toRemove.length = 0;

      for (let y = 1; y < gh - 1; y++) {
        const row = y * gw;
        for (let x = 1; x < gw - 1; x++) {
          const idx = row + x;
          if (!bin[idx]) continue;

          // 8-neighbors clockwise from north: p2..p9
          const p2 = bin[idx - gw];
          const p3 = bin[idx - gw + 1];
          const p4 = bin[idx + 1];
          const p5 = bin[idx + gw + 1];
          const p6 = bin[idx + gw];
          const p7 = bin[idx + gw - 1];
          const p8 = bin[idx - 1];
          const p9 = bin[idx - gw - 1];

          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (B < 2 || B > 6) continue;

          // Count 0 -> 1 transitions around the ring
          let A = 0;
          if (p2 === 0 && p3 === 1) A++;
          if (p3 === 0 && p4 === 1) A++;
          if (p4 === 0 && p5 === 1) A++;
          if (p5 === 0 && p6 === 1) A++;
          if (p6 === 0 && p7 === 1) A++;
          if (p7 === 0 && p8 === 1) A++;
          if (p8 === 0 && p9 === 1) A++;
          if (p9 === 0 && p2 === 1) A++;
          if (A !== 1) continue;

          if (step === 0) {
            if (p2 * p4 * p6 !== 0) continue;
            if (p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0) continue;
            if (p2 * p6 * p8 !== 0) continue;
          }

          toRemove.push(idx);
        }
      }

      if (toRemove.length > 0) {
        changed = true;
        for (let i = 0; i < toRemove.length; i++) {
          bin[toRemove[i]] = 0;
        }
      }
    }
  }
}

function distPointToSegSq(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-12) return wx * wx + wy * wy;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2));
  const cx = ax + t * vx - px;
  const cy = ay + t * vy - py;
  return cx * cx + cy * cy;
}

function isSegCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const rX = bx - ax, rY = by - ay;
  const sX = dx - cx, sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-10) return false;
  const qpx = cx - ax, qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  return t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99;
}

export function generateReactionMaze(userParams = {}) {
  const params = { ...REACTION_DEFAULTS, ...userParams };
  const {
    width,
    height,
    pathWidth,
    wallRatio,
    feed,
    kill,
    iterations,
    wavelengthScale,
    smoothIterations,
    seed,
    recordTrace = false,
  } = params;

  const trace = recordTrace ? { pdeSnapshots: [] } : null;

  const t0 = performance.now();
  const rng = createRNG(seed);
  const noise = new Noise2D(seed ^ 0x7f4a7c15);

  const shape = params.shape || createRectangleShape(width, height);
  const entryTarget = params.entryTarget || shape.defaultEntryTarget;
  const exitTarget = params.exitTarget || shape.defaultExitTarget;

  const wallWidth = pathWidth * wallRatio;
  const S = pathWidth + wallWidth;
  const margin = pathWidth * 0.5 + wallWidth;
  const innerW = width - 2 * margin;
  const innerH = height - 2 * margin;

  // =========================================================================
  // STEP 1: Gray-Scott Reaction-Diffusion Simulation
  // =========================================================================
  // With Du=0.075, Dv=0.0375 on the 9-point (0.2 / 0.05 / -1.0) stencil, natural
  // labyrinth wavelength is ~5.2 grid cells. Scale cellPx so 1 wavelength ~ S.
  const cellsPerWave = 5.15 / Math.max(0.65, Math.min(1.5, wavelengthScale));
  const rawCellPx = S / cellsPerWave;
  // Cap grid size so simulation stays responsive (~165k cells max)
  const minCellPx = Math.sqrt((innerW * innerH) / 165000);
  const cellPx = Math.max(rawCellPx, minCellPx);

  const gw = Math.max(48, Math.round(innerW / cellPx) + 2);
  const gh = Math.max(48, Math.round(innerH / cellPx) + 2);
  const size = gw * gh;
  const scaleX = innerW / Math.max(1, gw - 3);
  const scaleY = innerH / Math.max(1, gh - 3);

  // Shape mask on the PDE grid so stripes grow exclusively inside the silhouette
  const inShape = new Uint8Array(size);
  for (let y = 1; y < gh - 1; y++) {
    const py = margin + (y - 1) * scaleY;
    const row = y * gw;
    for (let x = 1; x < gw - 1; x++) {
      const px = margin + (x - 1) * scaleX;
      if (shape.isRect || shape.sdf(px, py) <= -(margin - cellPx * 0.35)) {
        inShape[row + x] = 1;
      }
    }
  }

  let u = new Float32Array(size);
  let v = new Float32Array(size);
  let uNext = new Float32Array(size);
  let vNext = new Float32Array(size);

  // Domain-wide seeded initialization inside `inShape`
  u.fill(1.0);
  v.fill(0.0);
  for (let y = 2; y < gh - 2; y++) {
    const row = y * gw;
    for (let x = 2; x < gw - 2; x++) {
      const idx = row + x;
      if (!inShape[idx]) continue;
      const n = noise.noise(x * 0.28, y * 0.28);
      if (n > 0.10 || rng() < 0.08) {
        u[idx] = 0.50 + (rng() - 0.5) * 0.08;
        v[idx] = 0.25 + (rng() - 0.5) * 0.08;
      }
    }
  }
  // Guarantee active activator seeds near entry & exit points
  const seedPinPts = [
    shape.snapToBoundary(entryTarget.x, entryTarget.y, margin + S * 0.5),
    shape.snapToBoundary(exitTarget.x, exitTarget.y, margin + S * 0.5),
  ];
  for (const sp of seedPinPts) {
    const gx = Math.max(2, Math.min(gw - 3, Math.round((sp.x - margin) / scaleX) + 1));
    const gy = Math.max(2, Math.min(gh - 3, Math.round((sp.y - margin) / scaleY) + 1));
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const idx = (gy + dy) * gw + (gx + dx);
        if (inShape[idx]) { u[idx] = 0.5; v[idx] = 0.28; }
      }
    }
  }

  const Du = 0.075;
  const Dv = 0.0375;
  const dt = 1.65;
  const F = feed;
  const Fk = feed + kill;
  const simSteps = Math.max(120, iterations);

  function capturePDEFrame() {
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < size; i++) {
      if (!inShape[i]) continue;
      const val = v[i];
      if (val < mn) mn = val;
      if (val > mx) mx = val;
    }
    const span = Math.max(1e-4, mx - mn);
    const snap = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      if (!inShape[i]) continue;
      snap[i] = Math.max(1, Math.min(255, Math.round(((v[i] - mn) / span) * 254) + 1));
    }
    trace.pdeSnapshots.push(snap);
  }

  const pdeSnapSteps = trace ? new Set() : null;
  if (trace) {
    trace.gw = gw;
    trace.gh = gh;
    trace.margin = margin;
    trace.scaleX = scaleX;
    trace.scaleY = scaleY;
    capturePDEFrame(); // step 0: initial activator seeds
    // Capture 9 progressive snapshots weighted slightly toward early-mid stripe emergence
    for (let k = 1; k <= 9; k++) {
      const frac = (k / 9) ** 1.15;
      pdeSnapSteps.add(Math.max(1, Math.min(simSteps - 1, Math.round(frac * (simSteps - 1)))));
    }
  }

  for (let step = 0; step < simSteps; step++) {
    for (let y = 1; y < gh - 1; y++) {
      const row = y * gw;
      const rowUp = row - gw;
      const rowDn = row + gw;
      for (let x = 1; x < gw - 1; x++) {
        const idx = row + x;
        if (!inShape[idx]) {
          uNext[idx] = 1.0;
          vNext[idx] = 0.0;
          continue;
        }
        const uc = u[idx];
        const vc = v[idx];

        const lapU =
          0.2 * (u[idx - 1] + u[idx + 1] + u[rowUp + x] + u[rowDn + x]) +
          0.05 * (u[rowUp + x - 1] + u[rowUp + x + 1] + u[rowDn + x - 1] + u[rowDn + x + 1]) -
          uc;
        const lapV =
          0.2 * (v[idx - 1] + v[idx + 1] + v[rowUp + x] + v[rowDn + x]) +
          0.05 * (v[rowUp + x - 1] + v[rowUp + x + 1] + v[rowDn + x - 1] + v[rowDn + x + 1]) -
          vc;

        const uvv = uc * vc * vc;
        let nu = uc + (Du * lapU - uvv + F * (1.0 - uc)) * dt;
        let nv = vc + (Dv * lapV + uvv - Fk * vc) * dt;
        if (nu < 0) nu = 0; else if (nu > 1) nu = 1;
        if (nv < 0) nv = 0; else if (nv > 1) nv = 1;
        uNext[idx] = nu;
        vNext[idx] = nv;
      }
    }

    // Zero-flux (Neumann) boundary reflection on edges
    for (let x = 0; x < gw; x++) {
      uNext[x] = uNext[gw + x];
      vNext[x] = vNext[gw + x];
      uNext[(gh - 1) * gw + x] = uNext[(gh - 2) * gw + x];
      vNext[(gh - 1) * gw + x] = vNext[(gh - 2) * gw + x];
    }
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      uNext[row] = uNext[row + 1];
      vNext[row] = vNext[row + 1];
      uNext[row + gw - 1] = uNext[row + gw - 2];
      vNext[row + gw - 1] = vNext[row + gw - 2];
    }

    let tmp = u; u = uNext; uNext = tmp;
    tmp = v; v = vNext; vNext = tmp;

    if (pdeSnapSteps && pdeSnapSteps.has(step)) {
      capturePDEFrame();
    }
  }

  // =========================================================================
  // STEP 2: Adaptive Thresholding & Zhang-Suen Morphological Skeletonization
  // =========================================================================
  let vMin = Infinity, vMax = -Infinity;
  let insideCells = 0;
  for (let y = 1; y < gh - 1; y++) {
    const row = y * gw;
    for (let x = 1; x < gw - 1; x++) {
      const idx = row + x;
      if (!inShape[idx]) continue;
      insideCells++;
      const val = v[idx];
      if (val < vMin) vMin = val;
      if (val > vMax) vMax = val;
    }
  }
  const thresh = vMin + (vMax - vMin) * 0.42;

  const bin = new Uint8Array(size);
  let whiteCount = 0;
  for (let y = 1; y < gh - 1; y++) {
    const row = y * gw;
    for (let x = 1; x < gw - 1; x++) {
      const idx = row + x;
      if (inShape[idx] && v[idx] > thresh) {
        bin[idx] = 1;
        whiteCount++;
      }
    }
  }

  // If extreme F/k caused inverted polarity (mostly white with black worms), flip inside shape!
  if (whiteCount > insideCells * 0.62) {
    for (let y = 1; y < gh - 1; y++) {
      const row = y * gw;
      for (let x = 1; x < gw - 1; x++) {
        const idx = row + x;
        if (inShape[idx]) bin[idx] = bin[idx] ? 0 : 1;
      }
    }
  }

  // Remove isolated 1-pixel specks before thinning
  for (let y = 1; y < gh - 1; y++) {
    const row = y * gw;
    for (let x = 1; x < gw - 1; x++) {
      const idx = row + x;
      if (!bin[idx]) continue;
      const nb = bin[idx - 1] + bin[idx + 1] + bin[idx - gw] + bin[idx + gw];
      if (nb === 0) bin[idx] = 0;
    }
  }

  if (trace) {
    trace.binGrid = bin.slice();
  }

  zhangSuenThin(bin, gw, gh);

  // =========================================================================
  // STEP 3: Build Planar Skeleton Graph (No Redundant Diagonal Micro-Triangles)
  // =========================================================================
  const pixToVert = new Int32Array(size).fill(-1);
  const verts = []; // { x, y, gx, gy, nbrs: number[], alive: boolean }

  for (let y = 1; y < gh - 1; y++) {
    const row = y * gw;
    for (let x = 1; x < gw - 1; x++) {
      const idx = row + x;
      if (!bin[idx]) continue;
      const vid = verts.length;
      pixToVert[idx] = vid;
      verts.push({
        x: margin + (x - 1) * scaleX,
        y: margin + (y - 1) * scaleY,
        gx: x,
        gy: y,
        nbrs: [],
        alive: true,
      });
    }
  }

  function linkV(a, b) {
    if (!verts[a].nbrs.includes(b)) verts[a].nbrs.push(b);
    if (!verts[b].nbrs.includes(a)) verts[b].nbrs.push(a);
  }

  function unlinkV(a, b) {
    const na = verts[a].nbrs;
    const ia = na.indexOf(b);
    if (ia !== -1) na.splice(ia, 1);
    const nb = verts[b].nbrs;
    const ib = nb.indexOf(a);
    if (ib !== -1) nb.splice(ib, 1);
  }

  // Connect 4-neighbors first, then diagonal neighbors only if no orthogonal bridge exists
  for (let i = 0; i < verts.length; i++) {
    const vx = verts[i].gx;
    const vy = verts[i].gy;
    const idx = vy * gw + vx;

    const rIdx = idx + 1;
    const dIdx = idx + gw;
    const rdIdx = idx + gw + 1;
    const ldIdx = idx + gw - 1;

    const r = pixToVert[rIdx];
    const d = pixToVert[dIdx];
    const l = pixToVert[idx - 1];
    const rd = pixToVert[rdIdx];
    const ld = pixToVert[ldIdx];

    if (r !== -1) linkV(i, r);
    if (d !== -1) linkV(i, d);
    if (rd !== -1 && r === -1 && d === -1) linkV(i, rd);
    if (ld !== -1 && l === -1 && d === -1) linkV(i, ld);
  }

  // Prune tiny 1-2 pixel hairy spurs off junctions
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < verts.length; i++) {
      const v0 = verts[i];
      if (!v0.alive || v0.nbrs.length !== 1) continue;
      const nb = v0.nbrs[0];
      if (verts[nb].nbrs.length >= 3) {
        unlinkV(i, nb);
        v0.alive = false;
      }
    }
  }

  if (trace) {
    const rawEdges = [];
    for (let i = 0; i < verts.length; i++) {
      if (!verts[i].alive) continue;
      const vi = verts[i];
      for (let k = 0; k < vi.nbrs.length; k++) {
        const nb = vi.nbrs[k];
        if (nb > i && verts[nb].alive) {
          rawEdges.push(vi.x, vi.y, verts[nb].x, verts[nb].y);
        }
      }
    }
    trace.rawSkelEdges = new Float32Array(rawEdges);
    trace.cutEdges = [];
    trace.bridgeEdges = [];
  }

  // =========================================================================
  // STEP 4: Topology Repair A — Break All Cycles with Black-Wall Retraction
  // =========================================================================
  // Extract maximal chains between non-degree-2 vertices (plus pure loops).
  // Use randomized Union-Find over chains so every component becomes a tree;
  // for every rejected cycle-closing chain, cut at its midpoint and retract
  // both tips by ~0.55 * S so broken loops show a crisp black wall!
  const edgeVisited = new Set();
  const edgeKey = (a, b) => (a < b ? a * (verts.length + 1) + b : b * (verts.length + 1) + a);

  const chains = []; // Array<{ verts: number[], isPureLoop: boolean }>

  // First trace chains starting from junctions/endpoints (deg != 2)
  for (let i = 0; i < verts.length; i++) {
    if (!verts[i].alive || verts[i].nbrs.length === 2 || verts[i].nbrs.length === 0) continue;
    for (const nb of verts[i].nbrs) {
      const ek = edgeKey(i, nb);
      if (edgeVisited.has(ek)) continue;

      const chain = [i];
      let prev = i;
      let curr = nb;
      edgeVisited.add(ek);

      while (true) {
        chain.push(curr);
        if (verts[curr].nbrs.length !== 2) break;
        const next = verts[curr].nbrs[0] === prev ? verts[curr].nbrs[1] : verts[curr].nbrs[0];
        const nek = edgeKey(curr, next);
        if (edgeVisited.has(nek)) break;
        edgeVisited.add(nek);
        prev = curr;
        curr = next;
      }
      chains.push({ verts: chain, isPureLoop: false });
    }
  }

  // Trace any pure closed rings (all degree-2 cycles)
  for (let i = 0; i < verts.length; i++) {
    if (!verts[i].alive || verts[i].nbrs.length !== 2) continue;
    const nb = verts[i].nbrs[0];
    if (edgeVisited.has(edgeKey(i, nb))) continue;

    const chain = [i];
    let prev = i;
    let curr = nb;
    edgeVisited.add(edgeKey(i, nb));
    while (curr !== i) {
      chain.push(curr);
      const next = verts[curr].nbrs[0] === prev ? verts[curr].nbrs[1] : verts[curr].nbrs[0];
      const nek = edgeKey(curr, next);
      if (edgeVisited.has(nek)) break;
      edgeVisited.add(nek);
      prev = curr;
      curr = next;
    }
    chain.push(i);
    chains.push({ verts: chain, isPureLoop: true });
  }

  // Union-Find over junction/endpoint vertices to detect cycle-closing chains
  const ufParent = new Int32Array(verts.length);
  for (let i = 0; i < verts.length; i++) ufParent[i] = i;
  function ufFind(x) {
    while (ufParent[x] !== x) {
      ufParent[x] = ufParent[ufParent[x]];
      x = ufParent[x];
    }
    return x;
  }
  function ufUnion(a, b) {
    const ra = ufFind(a);
    const rb = ufFind(b);
    if (ra === rb) return false;
    ufParent[ra] = rb;
    return true;
  }

  // Shuffle chains slightly (biasing slightly toward keeping longer chains intact)
  const chainOrder = chains.map((c, idx) => ({
    idx,
    key: c.verts.length * 0.35 + rng() * 12,
  }));
  chainOrder.sort((a, b) => b.key - a.key);

  const retractPixels = Math.max(1, Math.round((S * 0.56) / cellPx));

  function cutChainWithRetraction(chainVerts) {
    const len = chainVerts.length;
    if (len < 2) return;
    if (len === 2) {
      unlinkV(chainVerts[0], chainVerts[1]);
      return;
    }

    // Cut near the middle and remove up to `retractPixels` vertices on each side
    // while never deleting the junction endpoints (indices 0 and len-1)
    const mid = Math.floor(len / 2);
    const startDel = Math.max(1, mid - retractPixels);
    const endDel = Math.min(len - 2, mid + retractPixels);

    // Unlink everything across the gap
    for (let k = startDel - 1; k <= endDel; k++) {
      if (trace) {
        const va = verts[chainVerts[k]];
        const vb = verts[chainVerts[k + 1]];
        trace.cutEdges.push(va.x, va.y, vb.x, vb.y);
      }
      unlinkV(chainVerts[k], chainVerts[k + 1]);
    }
    for (let k = startDel; k <= endDel; k++) {
      const vid = chainVerts[k];
      if (verts[vid].nbrs.length === 0) verts[vid].alive = false;
    }
  }

  for (let i = 0; i < chainOrder.length; i++) {
    const ch = chains[chainOrder[i].idx];
    if (ch.isPureLoop) {
      cutChainWithRetraction(ch.verts);
      continue;
    }
    const startV = ch.verts[0];
    const endV = ch.verts[ch.verts.length - 1];
    if (!ufUnion(startV, endV)) {
      // Closes a cycle! Cut cleanly at midpoint with black-wall retraction
      cutChainWithRetraction(ch.verts);
    }
  }

  // Final safety pass: break any residual micro-cycle (e.g. from adjacent junctions)
  const seenDFS = new Uint8Array(verts.length);
  for (let i = 0; i < verts.length; i++) {
    if (!verts[i].alive || seenDFS[i]) continue;
    const stack = [{ u: i, p: -1 }];
    seenDFS[i] = 1;
    while (stack.length > 0) {
      const { u, p } = stack.pop();
      const nbrsCopy = verts[u].nbrs.slice();
      for (const nb of nbrsCopy) {
        if (nb === p) continue;
        if (seenDFS[nb]) {
          unlinkV(u, nb);
        } else {
          seenDFS[nb] = 1;
          stack.push({ u: nb, p: u });
        }
      }
    }
  }

  if (trace) {
    const postEdges = [];
    for (let i = 0; i < verts.length; i++) {
      if (!verts[i].alive) continue;
      const vi = verts[i];
      for (let k = 0; k < vi.nbrs.length; k++) {
        const nb = vi.nbrs[k];
        if (nb > i && verts[nb].alive) {
          postEdges.push(vi.x, vi.y, verts[nb].x, verts[nb].y);
        }
      }
    }
    trace.postCycleEdges = new Float32Array(postEdges);
    trace.cutEdges = new Float32Array(trace.cutEdges);
  }

  // =========================================================================
  // STEP 5: Topology Repair B — Bridge Disconnected Islands via Kruskal
  // =========================================================================
  // Label connected components and drop tiny isolated dust specks (< 3 pixels)
  const compId = new Int32Array(verts.length).fill(-1);
  const compSizes = [];
  for (let i = 0; i < verts.length; i++) {
    if (!verts[i].alive || compId[i] !== -1) continue;
    const cid = compSizes.length;
    const q = [i];
    compId[i] = cid;
    let count = 0;
    while (q.length > 0) {
      const u = q.pop();
      count++;
      for (const nb of verts[u].nbrs) {
        if (compId[nb] === -1) {
          compId[nb] = cid;
          q.push(nb);
        }
      }
    }
    compSizes.push(count);
  }

  for (let i = 0; i < verts.length; i++) {
    if (verts[i].alive && compSizes[compId[i]] < 3) {
      for (const nb of verts[i].nbrs.slice()) unlinkV(i, nb);
      verts[i].alive = false;
      compId[i] = -1;
    }
  }

  // Build spatial hash of all alive skeleton vertices to find clean single-wall bridges
  const aliveHash = new SpatialHash(S * 1.5);
  for (let i = 0; i < verts.length; i++) {
    if (verts[i].alive) aliveHash.insert(i, verts[i].x, verts[i].y);
  }

  const numComps = compSizes.length;
  const compUF = new Int32Array(numComps);
  for (let i = 0; i < numComps; i++) compUF[i] = i;
  function cFind(x) {
    while (compUF[x] !== x) {
      compUF[x] = compUF[compUF[x]];
      x = compUF[x];
    }
    return x;
  }

  // Collect candidate bridges between different components within 2.4 * S
  const maxBridgeDist = S * 2.4;
  const maxBridgeDist2 = maxBridgeDist * maxBridgeDist;
  const bridges = [];

  for (let i = 0; i < verts.length; i++) {
    if (!verts[i].alive) continue;
    const vi = verts[i];
    const ci = compId[i];
    // Skip overly dense interior sampling for speed (every 2nd degree-2 pixel, always keep endpoints)
    if (vi.nbrs.length === 2 && (i & 1) === 1) continue;

    aliveHash.query(vi.x, vi.y, maxBridgeDist, (j) => {
      if (j <= i || !verts[j].alive) return false;
      if (compId[j] === ci) return false;
      const vj = verts[j];
      const dx = vj.x - vi.x;
      const dy = vj.y - vi.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= maxBridgeDist2 || d2 < 1e-6) return false;

      const d = Math.sqrt(d2);
      // Prefer short bridges and prefer attaching to endpoints (deg 1) over junctions
      const degPenalty =
        (vi.nbrs.length >= 3 ? S * 0.45 : vi.nbrs.length === 1 ? -S * 0.15 : 0) +
        (vj.nbrs.length >= 3 ? S * 0.45 : vj.nbrs.length === 1 ? -S * 0.15 : 0);
      bridges.push({ u: i, v: j, score: d + degPenalty, d });
      return false;
    });
  }

  bridges.sort((a, b) => a.score - b.score);

  /**
   * Verify a proposed bridge (u -> v) does not cross or clip any third skeleton edge.
   */
  function isBridgeClean(u, v) {
    const vu = verts[u];
    const vv = verts[v];
    const mx = (vu.x + vv.x) * 0.5;
    const my = (vu.y + vv.y) * 0.5;
    if (!shape.isRect && shape.sdf(mx, my) > -margin) return false;
    const halfD = Math.hypot(vv.x - vu.x, vv.y - vu.y) * 0.5;
    const minThirdD2 = (S * 0.68) ** 2;

    // Gather local graph neighborhoods of u and v (within 3 hops)
    const exempt = new Set([u, v]);
    for (const seedNode of [u, v]) {
      let frontier = [seedNode];
      for (let h = 0; h < 3; h++) {
        const next = [];
        for (const f of frontier) {
          for (const nb of verts[f].nbrs) {
            if (!exempt.has(nb)) {
              exempt.add(nb);
              next.push(nb);
            }
          }
        }
        frontier = next;
      }
    }

    const blocked = aliveHash.query(mx, my, halfD + S * 1.1, (w) => {
      if (!verts[w].alive || exempt.has(w)) return false;
      const vw = verts[w];
      if (distPointToSegSq(vw.x, vw.y, vu.x, vu.y, vv.x, vv.y) < minThirdD2) {
        return true;
      }
      for (const nb of vw.nbrs) {
        if (nb > w && !exempt.has(nb) && verts[nb].alive) {
          const vnb = verts[nb];
          if (isSegCross(vu.x, vu.y, vv.x, vv.y, vw.x, vw.y, vnb.x, vnb.y)) {
            return true;
          }
        }
      }
      return false;
    });
    return !blocked;
  }

  for (let i = 0; i < bridges.length; i++) {
    const { u, v, d } = bridges[i];
    const ru = cFind(compId[u]);
    const rv = cFind(compId[v]);
    if (ru === rv) continue;
    if (!isBridgeClean(u, v)) continue;

    if (trace) {
      trace.bridgeEdges.push(verts[u].x, verts[u].y, verts[v].x, verts[v].y);
    }

    // Insert bridge (subdivide if longer than 0.6 * S for smooth curves)
    const steps = Math.max(1, Math.round(d / (S * 0.55)));
    let prev = u;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const midId = verts.length;
      const mx = verts[u].x + (verts[v].x - verts[u].x) * t;
      const my = verts[u].y + (verts[v].y - verts[u].y) * t;
      verts.push({ x: mx, y: my, gx: -1, gy: -1, nbrs: [], alive: true });
      aliveHash.insert(midId, mx, my);
      linkV(prev, midId);
      prev = midId;
    }
    linkV(prev, v);
    compUF[ru] = rv;
  }

  if (trace) {
    trace.bridgeEdges = new Float32Array(trace.bridgeEdges);
    trace.islandCount = compSizes.filter((sz) => sz >= 3).length;
  }

  // Prune tiny dead-end spurs (< 0.72 * S) attached to forks so junctions stay crisp & clean
  const minSpurLen = S * 0.72;
  let prunedAny = true;
  let pruneRound = 0;
  while (prunedAny && pruneRound < 4) {
    prunedAny = false;
    pruneRound++;
    for (let i = 0; i < verts.length; i++) {
      if (!verts[i].alive || verts[i].nbrs.length !== 1) continue;
      // Walk from leaf tip up to a junction (deg >= 3) measuring length
      const spur = [i];
      let prev = i;
      let curr = verts[i].nbrs[0];
      let len = Math.hypot(verts[curr].x - verts[prev].x, verts[curr].y - verts[prev].y);
      while (verts[curr].nbrs.length === 2 && len < minSpurLen) {
        spur.push(curr);
        const next = verts[curr].nbrs[0] === prev ? verts[curr].nbrs[1] : verts[curr].nbrs[0];
        len += Math.hypot(verts[next].x - verts[curr].x, verts[next].y - verts[curr].y);
        prev = curr;
        curr = next;
      }
      if (verts[curr].nbrs.length >= 3 && len < minSpurLen) {
        // Delete entire short spur up to junction `curr`
        unlinkV(spur[spur.length - 1], curr);
        for (let k = 0; k < spur.length - 1; k++) unlinkV(spur[k], spur[k + 1]);
        for (let k = 0; k < spur.length; k++) verts[spur[k]].alive = false;
        prunedAny = true;
      }
    }
  }

  // Find the largest connected component (should encompass virtually 100% of the canvas)
  const finalSeen = new Uint8Array(verts.length);
  let mainCompVerts = [];
  for (let i = 0; i < verts.length; i++) {
    if (!verts[i].alive || finalSeen[i]) continue;
    const comp = [];
    const stack = [i];
    finalSeen[i] = 1;
    while (stack.length > 0) {
      const u = stack.pop();
      comp.push(u);
      for (const nb of verts[u].nbrs) {
        if (verts[nb].alive && !finalSeen[nb]) {
          finalSeen[nb] = 1;
          stack.push(nb);
        }
      }
    }
    if (comp.length > mainCompVerts.length) mainCompVerts = comp;
  }

  const inMain = new Uint8Array(verts.length);
  for (const id of mainCompVerts) inMain[id] = 1;

  // =========================================================================
  // STEP 6: Resample Pixel Chains + Clearance-Safe Curve Smoothing
  // =========================================================================
  // Root at vertex closest to entryTarget
  let rootV = mainCompVerts[0];
  let bestRootD2 = Infinity;
  for (const id of mainCompVerts) {
    const d2 = (verts[id].x - entryTarget.x) ** 2 + (verts[id].y - entryTarget.y) ** 2;
    if (d2 < bestRootD2) {
      bestRootD2 = d2;
      rootV = id;
    }
  }

  // Build clean resampled tree (collapsing dense 1-pixel staircase chains to ~0.52 * S spacing)
  const stepTarget = S * 0.52;
  const rNodes = []; // { x, y, parent, children: [] }

  // Entrance node flush through silhouette border
  const entranceId = 0;
  let entX, entY;
  if (shape.isRect && !params.entryTarget) {
    entX = -pathWidth * 0.15;
    entY = verts[rootV].y;
  } else {
    const [nx, ny] = shape.normal(verts[rootV].x, verts[rootV].y);
    const outDist = Math.max(margin, -shape.sdf(verts[rootV].x, verts[rootV].y)) + pathWidth * 0.35;
    entX = verts[rootV].x + nx * outDist;
    entY = verts[rootV].y + ny * outDist;
  }
  rNodes.push({
    id: 0,
    x: entX,
    y: entY,
    parent: null,
    branchId: 0,
    distFromRoot: 0,
    children: [],
  });

  const treeVisited = new Uint8Array(verts.length);
  treeVisited[rootV] = 1;

  function addResampledNode(x, y, parentId) {
    const id = rNodes.length;
    const p = rNodes[parentId];
    const dist = p.distFromRoot + Math.hypot(x - p.x, y - p.y);
    rNodes.push({
      id,
      x,
      y,
      parent: parentId,
      branchId: -1,
      distFromRoot: dist,
      children: [],
    });
    p.children.push(id);
    return id;
  }

  const rootNodeId = addResampledNode(verts[rootV].x, verts[rootV].y, entranceId);
  const workStack = [{ v: rootV, nodeId: rootNodeId }];

  while (workStack.length > 0) {
    const { v, nodeId } = workStack.pop();
    for (const nb of verts[v].nbrs) {
      if (!inMain[nb] || treeVisited[nb]) continue;

      // Follow degree-2 chain until next junction or endpoint
      const chainPts = [verts[v]];
      let prev = v;
      let curr = nb;
      treeVisited[curr] = 1;
      chainPts.push(verts[curr]);

      while (true) {
        const nexts = verts[curr].nbrs.filter((w) => inMain[w] && w !== prev && !treeVisited[w]);
        // Stop at endpoint or fork
        if (verts[curr].nbrs.filter((w) => inMain[w]).length !== 2 || nexts.length !== 1) {
          break;
        }
        prev = curr;
        curr = nexts[0];
        treeVisited[curr] = 1;
        chainPts.push(verts[curr]);
      }

      // Resample chainPts smoothly by arc length ~ stepTarget
      let totalLen = 0;
      const cumLen = [0];
      for (let i = 1; i < chainPts.length; i++) {
        totalLen += Math.hypot(chainPts[i].x - chainPts[i - 1].x, chainPts[i].y - chainPts[i - 1].y);
        cumLen.push(totalLen);
      }

      const segCount = Math.max(1, Math.round(totalLen / stepTarget));
      let curParent = nodeId;
      let scanIdx = 0;
      for (let s = 1; s < segCount; s++) {
        const targetL = (totalLen * s) / segCount;
        while (scanIdx < cumLen.length - 2 && cumLen[scanIdx + 1] < targetL) scanIdx++;
        const segL = cumLen[scanIdx + 1] - cumLen[scanIdx] || 1;
        const frac = (targetL - cumLen[scanIdx]) / segL;
        const px = chainPts[scanIdx].x + (chainPts[scanIdx + 1].x - chainPts[scanIdx].x) * frac;
        const py = chainPts[scanIdx].y + (chainPts[scanIdx + 1].y - chainPts[scanIdx].y) * frac;
        curParent = addResampledNode(px, py, curParent);
      }
      const endPt = chainPts[chainPts.length - 1];
      const endNodeId = addResampledNode(endPt.x, endPt.y, curParent);
      workStack.push({ v: curr, nodeId: endNodeId });
    }
  }

  // Clamp all interior nodes (including dead-end tips & junctions) strictly inside `margin`
  // so no white path cap can ever punch through the outer black silhouette as a fake exit.
  const clampAllInterior = () => {
    for (let i = 1; i < rNodes.length; i++) {
      const nd = rNodes[i];
      if (shape.sdf(nd.x, nd.y) > -margin) {
        const c = shape.clampInside(nd.x, nd.y, margin);
        nd.x = c.x;
        nd.y = c.y;
      }
    }
  };
  clampAllInterior();

  if (trace) {
    const pre = new Float32Array(rNodes.length * 2);
    const sEdges = [];
    for (let i = 0; i < rNodes.length; i++) {
      pre[i * 2] = rNodes[i].x;
      pre[i * 2 + 1] = rNodes[i].y;
      if (i > 1 && rNodes[i].parent != null && rNodes[i].parent >= 1) {
        sEdges.push(rNodes[i].parent, i);
      }
    }
    trace.preSmoothCoords = pre;
    trace.smoothEdges = new Int32Array(sEdges);
  }

  // Clearance-safe Laplacian curve smoothing to eliminate pixel staircase completely
  if (smoothIterations > 0 && rNodes.length > 3) {
    const smoothMinD2 = (S * 0.94) ** 2;
    const isLocalNode = (u, w) => {
      if (u === w) return true;
      // Within 3 hops in rNodes
      const set = new Set([u]);
      let fr = [u];
      for (let h = 0; h < 3; h++) {
        const nx = [];
        for (const f of fr) {
          const nf = rNodes[f];
          if (nf.parent != null && !set.has(nf.parent)) { set.add(nf.parent); nx.push(nf.parent); }
          for (const c of nf.children) if (!set.has(c)) { set.add(c); nx.push(c); }
        }
        fr = nx;
      }
      return set.has(w);
    };

    for (let iter = 0; iter < smoothIterations; iter++) {
      const hash = new SpatialHash(S * 1.4);
      for (let i = 1; i < rNodes.length; i++) hash.insert(i, rNodes[i].x, rNodes[i].y);

      for (let i = 2; i < rNodes.length; i++) {
        const nd = rNodes[i];
        if (nd.children.length !== 1 || nd.parent == null || nd.parent === 0) continue;
        const a = rNodes[nd.parent];
        const b = rNodes[nd.children[0]];
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        const c = shape.clampInside(nd.x + (mx - nd.x) * 0.42, nd.y + (my - nd.y) * 0.42, margin);
        const nx = c.x;
        const ny = c.y;

        let ok = true;
        hash.query(nx, ny, S * 1.15, (j) => {
          if (isLocalNode(i, j)) return false;
          const nj = rNodes[j];
          const dx = nx - nj.x;
          const dy = ny - nj.y;
          if (dx * dx + dy * dy < smoothMinD2) {
            ok = false;
            return true;
          }
          return false;
        });
        if (ok) {
          nd.x = nx;
          nd.y = ny;
        }
      }
    }

    // Gentle non-local repulsion micro-pass so no two Turing walls touch
    const pushMinD2 = (S * 0.96) ** 2;
    for (let pass = 0; pass < 2; pass++) {
      const hash = new SpatialHash(S * 1.2);
      for (let i = 1; i < rNodes.length; i++) hash.insert(i, rNodes[i].x, rNodes[i].y);
      for (let i = 2; i < rNodes.length; i++) {
        const ni = rNodes[i];
        hash.query(ni.x, ni.y, S, (j) => {
          if (j <= i || isLocalNode(i, j)) return false;
          const nj = rNodes[j];
          const dx = ni.x - nj.x;
          const dy = ni.y - nj.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > 1e-6 && d2 < pushMinD2) {
            const d = Math.sqrt(d2);
            const sep = (S * 0.96 - d) * 0.45 / d;
            const ci = shape.clampInside(ni.x + dx * sep, ni.y + dy * sep, margin);
            const cj = shape.clampInside(nj.x - dx * sep, nj.y - dy * sep, margin);
            ni.x = ci.x; ni.y = ci.y;
            nj.x = cj.x; nj.y = cj.y;
          }
          return false;
        });
      }
    }
  }

  clampAllInterior();

  if (trace) {
    const post = new Float32Array(rNodes.length * 2);
    for (let i = 0; i < rNodes.length; i++) {
      post[i * 2] = rNodes[i].x;
      post[i * 2 + 1] = rNodes[i].y;
    }
    trace.postSmoothCoords = post;
  }

  // Recompute exact distFromRoot after smoothing
  rNodes[0].distFromRoot = 0;
  const distStack = [0];
  while (distStack.length > 0) {
    const u = distStack.pop();
    const nu = rNodes[u];
    for (const c of nu.children) {
      const nc = rNodes[c];
      nc.distFromRoot = nu.distFromRoot + Math.hypot(nc.x - nu.x, nc.y - nu.y);
      distStack.push(c);
    }
  }

  // =========================================================================
  // STEP 7: Attach Clean Exit Through Silhouette & Decompose Into Smooth Strands
  // =========================================================================
  const exitCandidates = [];
  for (let i = 1; i < rNodes.length; i++) {
    const nd = rNodes[i];
    if (shape.isOuterBoundary && !shape.isOuterBoundary(nd.x, nd.y)) continue;
    const cd = Math.hypot(nd.x - exitTarget.x, nd.y - exitTarget.y);
    const borderD = Math.max(0, -shape.sdf(nd.x, nd.y) - margin);
    if (cd <= S * 5.0 && borderD <= S * 1.8) {
      exitCandidates.push({ id: i, cd, distFromRoot: nd.distFromRoot });
    }
  }

  let exitAttachId = rNodes.length - 1;
  if (exitCandidates.length > 0) {
    exitCandidates.sort((a, b) => a.cd - b.cd);
    const minCd = exitCandidates[0].cd;
    const nearCorner = exitCandidates.filter((c) => c.cd <= minCd + S * 1.1);
    nearCorner.sort((a, b) => b.distFromRoot - a.distFromRoot);
    exitAttachId = nearCorner[0].id;
  } else {
    let bestD = Infinity;
    for (let i = 1; i < rNodes.length; i++) {
      const d = Math.hypot(rNodes[i].x - exitTarget.x, rNodes[i].y - exitTarget.y);
      if (d < bestD) { bestD = d; exitAttachId = i; }
    }
  }

  const exitAttach = rNodes[exitAttachId];
  let exitX, exitY;
  if (shape.isRect && !params.exitTarget) {
    const exitOutRight = (width - exitAttach.x) <= (height - exitAttach.y) + S * 0.25;
    exitX = exitOutRight ? width + pathWidth * 0.15 : exitAttach.x;
    exitY = exitOutRight ? exitAttach.y : height + pathWidth * 0.15;
  } else {
    const [nx, ny] = shape.normal(exitAttach.x, exitAttach.y);
    const outDist = Math.max(margin, -shape.sdf(exitAttach.x, exitAttach.y)) + pathWidth * 0.35;
    exitX = exitAttach.x + nx * outDist;
    exitY = exitAttach.y + ny * outDist;
  }
  const exitId = addResampledNode(exitX, exitY, exitAttachId);

  // Decompose tree into maximal continuous strands (straightest continuation at forks)
  const branches = [];

  function traceStrand(startNodeId, firstChildId) {
    const branchId = branches.length;
    const strand = [startNodeId];
    let prevId = startNodeId;
    let currId = firstChildId;
    const pendingForks = [];

    while (currId != null) {
      strand.push(currId);
      rNodes[currId].branchId = branchId;
      const kids = rNodes[currId].children;

      if (kids.length === 0) {
        currId = null;
      } else if (kids.length === 1) {
        prevId = currId;
        currId = kids[0];
      } else {
        const prevN = rNodes[prevId];
        const currN = rNodes[currId];
        const vx = currN.x - prevN.x;
        const vy = currN.y - prevN.y;
        const vlen = Math.hypot(vx, vy) || 1;
        const ux = vx / vlen;
        const uy = vy / vlen;

        let bestKid = kids[0];
        let bestDot = -Infinity;
        for (let k = 0; k < kids.length; k++) {
          const kn = rNodes[kids[k]];
          const kx = kn.x - currN.x;
          const ky = kn.y - currN.y;
          const klen = Math.hypot(kx, ky) || 1;
          const dot = (kx * ux + ky * uy) / klen;
          if (dot > bestDot) {
            bestDot = dot;
            bestKid = kids[k];
          }
        }
        for (let k = 0; k < kids.length; k++) {
          if (kids[k] !== bestKid) {
            pendingForks.push({ parent: currId, child: kids[k] });
          }
        }
        prevId = currId;
        currId = bestKid;
      }
    }

    branches.push(strand);
    for (let i = 0; i < pendingForks.length; i++) {
      traceStrand(pendingForks[i].parent, pendingForks[i].child);
    }
  }

  for (const c of rNodes[entranceId].children) {
    traceStrand(entranceId, c);
  }

  const solutionNodeIds = extractSolutionPath(rNodes, entranceId, exitId);
  const solutionLength = computePathLength(rNodes, solutionNodeIds);

  let totalPathLen = 0;
  for (let i = 0; i < branches.length; i++) {
    totalPathLen += computePathLength(rNodes, branches[i]);
  }
  const usableArea = Math.max(100, shape.area);
  const coveragePct = Math.min(100, (totalPathLen * S / usableArea) * 100);
  const elapsedMs = performance.now() - t0;

  return {
    algorithm: 'reaction',
    shapeId: shape.id,
    isRect: shape.isRect,
    outerSVGPath: shape.outerSVGPath,
    width,
    height,
    pathWidth,
    wallRatio,
    spacing: S,
    nodes: rNodes,
    branches,
    entranceId,
    exitId,
    solutionNodeIds,
    renderOptions: {
      subsample: 1,
      tension: 1 / 6,
    },
    stats: {
      branchCount: branches.length,
      nodeCount: rNodes.length,
      solutionLength: Math.round(solutionLength),
      totalPathLength: Math.round(totalPathLen),
      coveragePct: Math.round(coveragePct * 10) / 10,
      elapsedMs: Math.round(elapsedMs),
    },
    ...(trace ? { trace } : {}),
  };
}
