/**
 * Algorithm #3: Elastic Curve Packing (Differential Growth of a Planar Tree)
 *
 * Starts with a simple meandering spine connecting top-left to bottom-right,
 * then iteratively grows and relaxes the tree under physical forces:
 *   1. Elastic edge springs keeping adjacent tree nodes evenly spaced (~0.58 * S).
 *   2. Bending stiffness along chains so strands form smooth, sweeping spaghetti curves.
 *   3. Short-range repulsion between non-local nodes (and borders) to enforce uniform
 *      black walls of width wallRatio * pathWidth and prevent overlaps.
 *   4. Adaptive edge subdivision (elastic buckling in open space), tip extension into
 *      unfilled pockets, and tangential Y-fork budding into empty voids.
 *   5. Final elastic settling + strict segment-clearance projection.
 */

import { createRNG, Noise2D } from '../noise.js';
import { SpatialHash } from '../spatialHash.js';
import { extractSolutionPath, computePathLength } from '../svgUtils.js';
import { createRectangleShape, findInteriorPath } from '../shapes.js';

export const ELASTIC_DEFAULTS = {
  width: 840,
  height: 600,
  pathWidth: 8,
  wallRatio: 0.35,
  growthSteps: 130,     // Differential growth & buckling iterations
  stiffness: 0.55,      // Bending stiffness along strands (higher = smoother sweeps)
  branchRate: 0.55,     // Rate of sprouting new Y-forks into empty space
  buckleForce: 0.65,    // Tendency of edges in open space to elongate & fold
  settleSteps: 28,      // Final physics settling passes without new growth
  seed: 42,
};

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

export function generateElasticMaze(userParams = {}) {
  const params = { ...ELASTIC_DEFAULTS, ...userParams };
  const {
    width,
    height,
    pathWidth,
    wallRatio,
    growthSteps,
    stiffness,
    branchRate,
    buckleForce,
    settleSteps,
    seed,
    recordTrace = false,
  } = params;

  const trace = recordTrace ? { snapshots: [] } : null;

  const t0 = performance.now();
  const rng = createRNG(seed);
  const noise = new Noise2D(seed ^ 0x2c1b3c6d);

  const shape = params.shape || createRectangleShape(width, height);
  const entryTarget = params.entryTarget || shape.defaultEntryTarget;
  const exitTarget = params.exitTarget || shape.defaultExitTarget;

  const wallWidth = pathWidth * wallRatio;
  const S = pathWidth + wallWidth;
  const margin = pathWidth * 0.5 + wallWidth;

  // Target spacing between consecutive polyline nodes along a strand
  const restLen = S * 0.64;
  const splitLen = S * 0.84;
  const repRadius = S * 1.22;
  const maxStepMove = S * 0.20; // Strictly < S/2 so strands never tunnel across each other

  // Target node cap based on usable shape area to keep simulation fast & crisp
  const usableArea = Math.max(100, shape.area);
  const maxNodes = Math.min(12000, Math.floor((usableArea / (S * restLen)) * 1.04));

  // Graph representation: undirected tree with adjacency list `nbrs`
  // Nodes 0 and 1 are pinned corner anchors (top-left, bottom-right)
  const pts = []; // { x, y, pinned, nbrs: number[], age: number }

  function addVertex(x, y, pinned = false) {
    const id = pts.length;
    pts.push({ x, y, pinned, nbrs: [], age: 0 });
    return id;
  }

  function link(a, b) {
    pts[a].nbrs.push(b);
    pts[b].nbrs.push(a);
  }

  function unlink(a, b) {
    const na = pts[a].nbrs;
    const ia = na.indexOf(b);
    if (ia !== -1) na.splice(ia, 1);
    const nb = pts[b].nbrs;
    const ib = nb.indexOf(a);
    if (ib !== -1) nb.splice(ib, 1);
  }

  // =========================================================================
  // STEP 1: Seed Initial Sinuous Interior Spine (Entry -> Exit) + Seed Arms
  // =========================================================================
  const entryPin = shape.snapToBoundary(entryTarget.x, entryTarget.y, margin, false);
  const exitPin = shape.snapToBoundary(exitTarget.x, exitTarget.y, margin, true);

  const pinExit = !params.freeExit;
  const spineIds = [];
  if (shape.isRect && !params.entryTarget && !params.exitTarget) {
    const startX = entryPin.x, startY = entryPin.y;
    const endX = exitPin.x, endY = exitPin.y;
    const diag = Math.hypot(endX - startX, endY - startY);
    const spineCount = Math.max(18, Math.round(diag / (S * 2.2)));
    const perpX = -(endY - startY) / diag;
    const perpY = (endX - startX) / diag;
    const waveAmp = Math.min(width, height) * 0.22;
    const waveFreq = 1.5 + rng() * 1.2;
    const wavePhase = rng() * Math.PI * 2;

    for (let i = 0; i <= spineCount; i++) {
      const t = i / spineCount;
      const env = Math.sin(t * Math.PI);
      const offset = Math.sin(t * Math.PI * waveFreq + wavePhase) * waveAmp * env;
      const jitter = (rng() - 0.5) * S * 0.5 * env;
      const c = shape.clampInside(
        startX + (endX - startX) * t + perpX * (offset + jitter),
        startY + (endY - startY) * t + perpY * (offset + jitter),
        margin
      );
      const id = addVertex(c.x, c.y, i === 0 || (pinExit && i === spineCount));
      spineIds.push(id);
      if (i > 0) link(spineIds[i - 1], id);
    }
  } else {
    // Trace an interior centerline path inside arbitrary/concave shapes
    const rawPath = findInteriorPath(shape, entryPin, exitPin, margin, Math.max(4, S * 1.3));
    let totalL = 0;
    const cumL = [0];
    for (let i = 1; i < rawPath.length; i++) {
      totalL += Math.hypot(rawPath[i].x - rawPath[i - 1].x, rawPath[i].y - rawPath[i - 1].y);
      cumL.push(totalL);
    }
    const segs = Math.max(10, Math.round(totalL / (S * 1.8)));
    let scan = 0;
    for (let i = 0; i <= segs; i++) {
      const target = (totalL * i) / segs;
      while (scan < cumL.length - 2 && cumL[scan + 1] < target) scan++;
      const d = cumL[scan + 1] - cumL[scan] || 1;
      const frac = (target - cumL[scan]) / d;
      const px = rawPath[scan].x + (rawPath[scan + 1].x - rawPath[scan].x) * frac;
      const py = rawPath[scan].y + (rawPath[scan + 1].y - rawPath[scan].y) * frac;
      const c = shape.clampInside(px, py, margin);
      const id = addVertex(c.x, c.y, i === 0 || (pinExit && i === segs));
      spineIds.push(id);
      if (i > 0) link(spineIds[i - 1], id);
    }
  }
  const rootVertex = spineIds[0];
  const exitVertex = spineIds[spineIds.length - 1];

  // Add initial seed branches into open areas of the shape
  const seedBranchCount = Math.max(4, Math.round(6 * (0.4 + branchRate)));
  for (let b = 0; b < seedBranchCount && spineIds.length > 4; b++) {
    const idx = Math.floor(((b + 0.5) / seedBranchCount) * (spineIds.length - 4)) + 2;
    const baseId = spineIds[idx];
    const base = pts[baseId];
    const side = b % 2 === 0 ? 1 : -1;
    const prev = pts[spineIds[idx - 1]];
    const next = pts[spineIds[idx + 1]];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tlen = Math.hypot(tx, ty) || 1;
    const nx = (-ty / tlen) * side;
    const ny = (tx / tlen) * side;

    let prevId = baseId;
    for (let s = 1; s <= 3; s++) {
      const px = base.x + nx * restLen * s;
      const py = base.y + ny * restLen * s;
      if (!shape.contains(px, py, margin + S * 0.25)) break;
      const nid = addVertex(px, py, false);
      link(prevId, nid);
      prevId = nid;
    }
  }

  /**
   * Check whether two nodes u, v are within 2 graph hops (immediate local chain)
   * so we don't apply non-local repulsion between directly connected neighbors.
   */
  function isGraphLocal(u, v) {
    if (u === v) return true;
    const nu = pts[u].nbrs;
    for (let i = 0; i < nu.length; i++) {
      const a = nu[i];
      if (a === v) return true;
      const na = pts[a].nbrs;
      for (let j = 0; j < na.length; j++) {
        if (na[j] === v) return true;
      }
    }
    return false;
  }

  /**
   * Check if a point (x, y) is clear of all nodes NOT in exemptSet by at least minD.
   */
  function isPointClear(x, y, hash, exemptSet, minD) {
    if (!shape.contains(x, y, margin)) return false;
    const minD2 = minD * minD;
    return !hash.query(x, y, minD, (id) => {
      if (exemptSet && exemptSet.has(id)) return false;
      const p = pts[id];
      const dx = x - p.x;
      const dy = y - p.y;
      return dx * dx + dy * dy < minD2;
    });
  }

  // Reusable force buffers
  let fx = new Float64Array(maxNodes + 64);
  let fy = new Float64Array(maxNodes + 64);

  function ensureForceBuffers(n) {
    if (fx.length < n) {
      fx = new Float64Array(n * 2);
      fy = new Float64Array(n * 2);
    }
  }

  /**
   * Run one physics relaxation step (springs + bending stiffness + short-range repulsion + bounds).
   */
  function physicsStep(hash, strongRepel = false) {
    const n = pts.length;
    ensureForceBuffers(n);
    fx.fill(0, 0, n);
    fy.fill(0, 0, n);

    const kSpring = 0.32;
    const kBend = 0.08 + stiffness * 0.16;
    const kRepel = strongRepel ? 0.52 : 0.42;
    const minRepD = strongRepel ? S * 1.03 : S * 1.06;

    // 1. Elastic edge springs & bending stiffness
    for (let i = 0; i < n; i++) {
      const pi = pts[i];
      const nbrs = pi.nbrs;
      const deg = nbrs.length;

      // Edge springs (process each undirected edge once: j > i)
      for (let k = 0; k < deg; k++) {
        const j = nbrs[k];
        if (j <= i) continue;
        const pj = pts[j];
        const dx = pj.x - pi.x;
        const dy = pj.y - pi.y;
        const d = Math.hypot(dx, dy) || 1e-6;
        const diff = (d - restLen) * kSpring / d;
        const sx = dx * diff;
        const sy = dy * diff;
        fx[i] += sx;
        fy[i] += sy;
        fx[j] -= sx;
        fy[j] -= sy;
      }

      // Bending stiffness (smooth curves on degree-2 chains, gentle centering on forks)
      if (!pi.pinned) {
        if (deg === 2) {
          const a = pts[nbrs[0]];
          const b = pts[nbrs[1]];
          const mx = (a.x + b.x) * 0.5;
          const my = (a.y + b.y) * 0.5;
          fx[i] += (mx - pi.x) * kBend;
          fy[i] += (my - pi.y) * kBend;
        } else if (deg === 3) {
          const a = pts[nbrs[0]];
          const b = pts[nbrs[1]];
          const c = pts[nbrs[2]];
          const mx = (a.x + b.x + c.x) / 3;
          const my = (a.y + b.y + c.y) / 3;
          fx[i] += (mx - pi.x) * (kBend * 0.35);
          fy[i] += (my - pi.y) * (kBend * 0.35);
        }
      }
    }

    // 2. Non-local short-range repulsion (enforces uniform walls & zero crossings)
    const softR = strongRepel ? S * 1.12 : repRadius;
    const softR2 = softR * softR;

    for (let i = 0; i < n; i++) {
      const pi = pts[i];
      hash.query(pi.x, pi.y, softR, (j) => {
        if (j <= i) return false;
        if (isGraphLocal(i, j)) return false;
        const pj = pts[j];
        const dx = pi.x - pj.x;
        const dy = pi.y - pj.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1e-9 && d2 < softR2) {
          const d = Math.sqrt(d2);
          // Smooth quadratic core repulsion when closer than minRepD, gentle halo outside
          let mag;
          if (d < minRepD) {
            mag = (minRepD - d) * kRepel;
          } else {
            const t = 1 - (d - minRepD) / (softR - minRepD);
            mag = t * t * S * 0.055;
          }
          const rx = (dx / d) * mag;
          const ry = (dy / d) * mag;
          fx[i] += rx;
          fy[i] += ry;
          fx[j] -= rx;
          fy[j] -= ry;
        }
        return false;
      });
    }

    // 3. Apply clamped displacements and keep inside borders
    for (let i = 0; i < n; i++) {
      const pi = pts[i];
      if (pi.pinned) continue;
      let dx = fx[i];
      let dy = fy[i];
      const mag = Math.hypot(dx, dy);
      if (mag > maxStepMove) {
        const scale = maxStepMove / mag;
        dx *= scale;
        dy *= scale;
      }
      const clamped = shape.clampInside(pi.x + dx, pi.y + dy, margin);
      pi.x = clamped.x;
      pi.y = clamped.y;
      pi.age++;
    }
  }

  function captureElasticSnapshot(stepNum, tag, prevCount) {
    const n = pts.length;
    const coords = new Float32Array(n * 2);
    const edges = [];
    const newTips = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      coords[i * 2] = p.x;
      coords[i * 2 + 1] = p.y;
      if (i >= prevCount && p.nbrs.length === 1) {
        newTips.push(p.x, p.y);
      }
      for (let k = 0; k < p.nbrs.length; k++) {
        if (p.nbrs[k] > i) edges.push(i, p.nbrs[k]);
      }
    }
    trace.snapshots.push({
      step: stepNum,
      tag,
      coords,
      edges: new Int32Array(edges),
      newTips: new Float32Array(newTips),
      nodeCount: n,
    });
  }

  // =========================================================================
  // STEP 2: Differential Growth Loop (Buckle + Extend Tips + Bud Forks + Relax)
  // =========================================================================
  const totalSteps = Math.max(20, growthSteps);
  const tipAngles = [0, 0.35, -0.35, 0.72, -0.72, 1.08, -1.08];
  const snapInterval = Math.max(1, Math.floor(totalSteps / 12));
  let lastSnapCount = pts.length;

  if (trace) captureElasticSnapshot(0, 'spine', pts.length);

  for (let step = 0; step < totalSteps; step++) {
    const hash = new SpatialHash(repRadius);
    for (let i = 0; i < pts.length; i++) hash.insert(i, pts[i].x, pts[i].y);

    // 2A. Steered tip extension into open space (tips snake smoothly into unfilled pockets)
    if (pts.length < maxNodes) {
      const currentCount = pts.length;
      for (let i = 0; i < currentCount && pts.length < maxNodes; i++) {
        const p = pts[i];
        if (p.pinned || p.nbrs.length !== 1) continue;
        const parent = pts[p.nbrs[0]];
        let dx = p.x - parent.x;
        let dy = p.y - parent.y;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len;
        dy /= len;

        // Organic noise steering preference
        const nVal = noise.fbm(p.x * 0.009, p.y * 0.009, 2);
        const baseTurn = nVal * 0.42 + (rng() - 0.5) * 0.22;

        // Exempt only immediate tail (3 hops back)
        const exempt = new Set([i, p.nbrs[0]]);
        for (const gp of pts[p.nbrs[0]].nbrs) {
          exempt.add(gp);
          for (const ggp of pts[gp].nbrs) exempt.add(ggp);
        }

        for (let a = 0; a < tipAngles.length; a++) {
          const turn = baseTurn + tipAngles[a];
          const ct = Math.cos(turn);
          const st = Math.sin(turn);
          const gx = dx * ct - dy * st;
          const gy = dx * st + dy * ct;

          const nx = p.x + gx * restLen;
          const ny = p.y + gy * restLen;

          if (isPointClear(nx, ny, hash, exempt, S * 1.04)) {
            const nid = addVertex(nx, ny, false);
            link(i, nid);
            hash.insert(nid, nx, ny);
            break;
          }
        }
      }
    }

    // 2B. Edge subdivision / elastic buckling in open regions
    if (pts.length < maxNodes && step < totalSteps - 6) {
      const currentCount = pts.length;
      const buckleProb = 0.10 + buckleForce * 0.26;
      for (let i = 0; i < currentCount && pts.length < maxNodes; i++) {
        const pi = pts[i];
        const nbrs = pi.nbrs;
        for (let k = 0; k < nbrs.length && pts.length < maxNodes; k++) {
          const j = nbrs[k];
          if (j <= i) continue;
          const pj = pts[j];
          const dx = pj.x - pi.x;
          const dy = pj.y - pi.y;
          const d = Math.hypot(dx, dy);

          // Always split stretched edges; also split edges in open space to drive elastic buckling
          let shouldSplit = d > splitLen;
          if (!shouldSplit && d > restLen * 0.66 && rng() < buckleProb) {
            const mx = (pi.x + pj.x) * 0.5;
            const my = (pi.y + pj.y) * 0.5;
            let nearbyNonLocal = 0;
            hash.query(mx, my, S * 1.48, (q) => {
              if (q !== i && q !== j && !isGraphLocal(i, q) && !isGraphLocal(j, q)) {
                const pq = pts[q];
                if ((pq.x - mx) ** 2 + (pq.y - my) ** 2 < (S * 1.45) ** 2) {
                  nearbyNonLocal++;
                  if (nearbyNonLocal >= 2) return true;
                }
              }
              return false;
            });
            if (nearbyNonLocal < 2) shouldSplit = true;
          }

          if (shouldSplit) {
            const mx = (pi.x + pj.x) * 0.5;
            const my = (pi.y + pj.y) * 0.5;
            const invD = 1 / (d || 1);
            const perp = ((rng() - 0.5) * 0.24 + noise.noise(mx * 0.015, my * 0.015) * 0.18) * restLen;
            const clamped = shape.clampInside(mx - dy * invD * perp, my + dx * invD * perp, margin);
            const nx = clamped.x;
            const ny = clamped.y;

            unlink(i, j);
            const midId = addVertex(nx, ny, false);
            link(i, midId);
            link(midId, j);
            hash.insert(midId, nx, ny);
            break;
          }
        }
      }
    }

    // 2C. Bud new Y-forks into empty voids (every 2 steps)
    if (pts.length < maxNodes && step % 2 === 0 && step < totalSteps - 8) {
      const currentCount = pts.length;
      const budChance = 0.06 + branchRate * 0.22;
      for (let i = 0; i < currentCount && pts.length < maxNodes - 2; i++) {
        const p = pts[i];
        if (p.pinned || p.nbrs.length !== 2 || p.age < 3) continue;
        if (rng() > budChance) continue;

        const a = pts[p.nbrs[0]];
        const b = pts[p.nbrs[1]];
        if (a.nbrs.length >= 3 || b.nbrs.length >= 3) continue;

        const tx = b.x - a.x;
        const ty = b.y - a.y;
        const tlen = Math.hypot(tx, ty) || 1;
        const ux = tx / tlen;
        const uy = ty / tlen;

        const firstSide = rng() < 0.5 ? 1 : -1;
        const exempt = new Set([i, p.nbrs[0], p.nbrs[1]]);
        for (const x of a.nbrs) exempt.add(x);
        for (const x of b.nbrs) exempt.add(x);

        for (const side of [firstSide, -firstSide]) {
          // Angled ~68 deg Y-bud
          const nx = (-uy * side) * 0.92 + ux * 0.38;
          const ny = (ux * side) * 0.92 + uy * 0.38;

          const p1x = p.x + nx * restLen;
          const p1y = p.y + ny * restLen;
          const p2x = p.x + nx * (restLen * 1.75);
          const p2y = p.y + ny * (restLen * 1.75);

          if (
            isPointClear(p1x, p1y, hash, exempt, S * 1.02) &&
            isPointClear(p2x, p2y, hash, null, S * 1.05)
          ) {
            const id1 = addVertex(p1x, p1y, false);
            const id2 = addVertex(p2x, p2y, false);
            link(i, id1);
            link(id1, id2);
            hash.insert(id1, p1x, p1y);
            hash.insert(id2, p2x, p2y);
            break;
          }
        }
      }
    }

    // 2D. Elastic physics relaxation step
    physicsStep(hash, false);

    if (trace && ((step + 1) % snapInterval === 0 || step === totalSteps - 1)) {
      captureElasticSnapshot(step + 1, 'grow', lastSnapCount);
      lastSnapCount = pts.length;
    }
  }

  // =========================================================================
  // STEP 3: Final Pocket Fill + Elastic Settling (Crisp Uniform Walls)
  // =========================================================================
  // One quick pocket-budding sweep for any remaining empty gaps
  if (pts.length < maxNodes) {
    const hash = new SpatialHash(repRadius);
    for (let i = 0; i < pts.length; i++) hash.insert(i, pts[i].x, pts[i].y);
    const currentCount = pts.length;
    for (let i = 0; i < currentCount && pts.length < maxNodes - 2; i++) {
      const p = pts[i];
      if (p.pinned || p.nbrs.length !== 2) continue;
      const a = pts[p.nbrs[0]];
      const b = pts[p.nbrs[1]];
      if (a.nbrs.length >= 3 || b.nbrs.length >= 3) continue;
      const tx = b.x - a.x;
      const ty = b.y - a.y;
      const tlen = Math.hypot(tx, ty) || 1;
      for (const side of [1, -1]) {
        const nx = (-ty / tlen) * side;
        const ny = (tx / tlen) * side;
        const p1x = p.x + nx * restLen;
        const p1y = p.y + ny * restLen;
        const p2x = p.x + nx * (restLen * 1.8);
        const p2y = p.y + ny * (restLen * 1.8);
        const exempt = new Set([i, p.nbrs[0], p.nbrs[1]]);
        for (const x of a.nbrs) exempt.add(x);
        for (const x of b.nbrs) exempt.add(x);
        if (
          isPointClear(p1x, p1y, hash, exempt, S * 1.02) &&
          isPointClear(p2x, p2y, hash, null, S * 1.12)
        ) {
          const id1 = addVertex(p1x, p1y, false);
          const id2 = addVertex(p2x, p2y, false);
          link(i, id1);
          link(id1, id2);
          hash.insert(id1, p1x, p1y);
          hash.insert(id2, p2x, p2y);
          break;
        }
      }
    }
  }

  if (trace) {
    captureElasticSnapshot(totalSteps, 'preSettle', pts.length);
  }

  // Final elastic settling without adding nodes so every black line equilibrates cleanly
  for (let s = 0; s < Math.max(5, settleSteps); s++) {
    const hash = new SpatialHash(repRadius);
    for (let i = 0; i < pts.length; i++) hash.insert(i, pts[i].x, pts[i].y);
    physicsStep(hash, true);
  }

  // Hard minimum non-local clearance projection (2 micro-passes)
  const minD2 = (S * 0.995) ** 2;
  for (let pass = 0; pass < 3; pass++) {
    const hash = new SpatialHash(S * 1.1);
    for (let i = 0; i < pts.length; i++) hash.insert(i, pts[i].x, pts[i].y);
    for (let i = 0; i < pts.length; i++) {
      const pi = pts[i];
      hash.query(pi.x, pi.y, S * 1.05, (j) => {
        if (j <= i || isGraphLocal(i, j)) return false;
        const pj = pts[j];
        const dx = pi.x - pj.x;
        const dy = pi.y - pj.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1e-9 && d2 < minD2) {
          const d = Math.sqrt(d2);
          const sep = (S - d) * 0.52 / d;
          if (!pi.pinned) {
            const ci = shape.clampInside(pi.x + dx * sep, pi.y + dy * sep, margin);
            pi.x = ci.x;
            pi.y = ci.y;
          }
          if (!pj.pinned) {
            const cj = shape.clampInside(pj.x - dx * sep, pj.y - dy * sep, margin);
            pj.x = cj.x;
            pj.y = cj.y;
          }
        }
        return false;
      });
    }
  }

  if (trace) {
    captureElasticSnapshot(totalSteps + settleSteps, 'postSettle', pts.length);
  }

  // =========================================================================
  // STEP 4: Convert Rooted Tree to Standard Maze Format + Flush Entry & Exit
  // =========================================================================
  const nodes = [];
  const vToNode = new Int32Array(pts.length).fill(-1);

  // Flush entrance node through silhouette outline
  const entranceId = 0;
  let entX, entY;
  if (shape.isRect && !params.entryTarget) {
    entX = -pathWidth * 0.15;
    entY = pts[rootVertex].y;
  } else {
    const [nx, ny] = shape.normal(pts[rootVertex].x, pts[rootVertex].y);
    const outDist = Math.max(margin, -shape.sdf(pts[rootVertex].x, pts[rootVertex].y)) + pathWidth * 0.35;
    entX = pts[rootVertex].x + nx * outDist;
    entY = pts[rootVertex].y + ny * outDist;
  }
  nodes.push({
    id: 0,
    x: entX,
    y: entY,
    parent: null,
    branchId: 0,
    distFromRoot: 0,
    children: [],
  });

  // BFS from rootVertex to build directed parent/children tree
  const visited = new Uint8Array(pts.length);
  visited[rootVertex] = 1;
  const q = [{ v: rootVertex, parentNodeId: entranceId }];

  while (q.length > 0) {
    const { v, parentNodeId } = q.shift();
    const id = nodes.length;
    const pv = pts[v];
    const pNode = nodes[parentNodeId];
    const dist = pNode.distFromRoot + Math.hypot(pv.x - pNode.x, pv.y - pNode.y);
    nodes.push({
      id,
      x: pv.x,
      y: pv.y,
      parent: parentNodeId,
      branchId: -1,
      distFromRoot: dist,
      children: [],
    });
    pNode.children.push(id);
    vToNode[v] = id;

    for (const nb of pv.nbrs) {
      if (!visited[nb]) {
        visited[nb] = 1;
        q.push({ v: nb, parentNodeId: id });
      }
    }
  }

  // Append flush exit stub through silhouette outline
  const exitAttachId = vToNode[exitVertex] !== -1 ? vToNode[exitVertex] : nodes.length - 1;
  const exitAttach = nodes[exitAttachId];
  const exitId = nodes.length;
  let exitX, exitY;
  if (shape.isRect && !params.exitTarget) {
    exitX = width + pathWidth * 0.15;
    exitY = exitAttach.y;
  } else {
    const [nx, ny] = shape.normal(exitAttach.x, exitAttach.y);
    const outDist = Math.max(margin, -shape.sdf(exitAttach.x, exitAttach.y)) + pathWidth * 0.35;
    exitX = exitAttach.x + nx * outDist;
    exitY = exitAttach.y + ny * outDist;
  }
  nodes.push({
    id: exitId,
    x: exitX,
    y: exitY,
    parent: exitAttachId,
    branchId: -1,
    distFromRoot: exitAttach.distFromRoot + Math.hypot(exitX - exitAttach.x, exitY - exitAttach.y),
    children: [],
  });
  exitAttach.children.push(exitId);

  // Decompose into maximal smooth continuous strands (straightest continuation at forks)
  const branches = [];

  function traceStrand(startNodeId, firstChildId) {
    const branchId = branches.length;
    const strand = [startNodeId];
    let prevId = startNodeId;
    let currId = firstChildId;
    const pendingForks = [];

    while (currId != null) {
      strand.push(currId);
      nodes[currId].branchId = branchId;
      const kids = nodes[currId].children;

      if (kids.length === 0) {
        currId = null;
      } else if (kids.length === 1) {
        prevId = currId;
        currId = kids[0];
      } else {
        const prevN = nodes[prevId];
        const currN = nodes[currId];
        const vx = currN.x - prevN.x;
        const vy = currN.y - prevN.y;
        const vlen = Math.hypot(vx, vy) || 1;
        const ux = vx / vlen;
        const uy = vy / vlen;

        let bestKid = kids[0];
        let bestDot = -Infinity;
        for (let k = 0; k < kids.length; k++) {
          const kn = nodes[kids[k]];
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

  for (const c of nodes[entranceId].children) {
    traceStrand(entranceId, c);
  }

  const solutionNodeIds = extractSolutionPath(nodes, entranceId, exitId);
  const solutionLength = computePathLength(nodes, solutionNodeIds);

  let totalPathLen = 0;
  for (let i = 0; i < branches.length; i++) {
    totalPathLen += computePathLength(nodes, branches[i]);
  }
  const coveragePct = Math.min(100, (totalPathLen * S / usableArea) * 100);
  const elapsedMs = performance.now() - t0;

  return {
    algorithm: 'elastic',
    shapeId: shape.id,
    isRect: shape.isRect,
    outerSVGPath: shape.outerSVGPath,
    width,
    height,
    pathWidth,
    wallRatio,
    spacing: S,
    nodes,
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
      nodeCount: nodes.length,
      solutionLength: Math.round(solutionLength),
      totalPathLength: Math.round(totalPathLen),
      coveragePct: Math.round(coveragePct * 10) / 10,
      elapsedMs: Math.round(elapsedMs),
    },
    ...(trace ? { trace } : {}),
  };
}
