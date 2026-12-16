/**
 * Algorithm #2: Poisson-Disk / Relaxed Delaunay Graph + Flow & Momentum Spanning Tree
 *
 * 1. Packs the canvas evenly with Bridson's Poisson-disk sampling (spacing S = w * (1 + wallRatio))
 *    plus light relaxation to remove voids without crystallizing into a regular grid.
 * 2. Builds the planar Delaunay triangulation via fast x-sorted Bowyer-Watson.
 * 3. Carves a spanning tree using a Growing-Tree algorithm biased by directional
 *    momentum and a smooth 2D flow field so adjacent strands flow in long organic curves.
 * 4. Runs clearance-safe Laplacian smoothing on the tree vertices (strictly checking
 *    segment-to-segment clearance >= S) and decomposes the tree into maximal smooth
 *    continuous strands for silky Catmull-Rom SVG rendering.
 */

import { createRNG, Noise2D } from '../noise.js';
import { SpatialHash } from '../spatialHash.js';
import { extractSolutionPath, computePathLength } from '../svgUtils.js';
import { createRectangleShape } from '../shapes.js';

export const VORONOI_DEFAULTS = {
  width: 840,
  height: 600,
  pathWidth: 8,
  wallRatio: 0.35,      // Black wall thickness as fraction of pathWidth
  relaxIterations: 4,   // Tight packing & spacing equalization (0 = loose Poisson, 6 = ultra-tight)
  parallelism: 1.50,    // Local parallel-lane alignment & strand hugging
  momentum: 0.90,       // Preference for continuing straight / gentle bends over sharp turns
  flowStrength: 1.25,   // Alignment with smooth 2D noise flow field (sweeping parallel rivers)
  noiseScale: 0.0045,   // Spatial frequency of flow field
  winding: 0.97,        // Growing-tree DFS bias (high = long winding parallel corridors)
  smoothIterations: 5,  // Clearance-safe curve smoothing passes on carved tree
  seed: 42,
};

/**
 * Bridson's fast Poisson-disk sampling inside `shape` (with boundary inset `margin`).
 * Optionally takes an existing array of points to refill any gaps opened by relaxation.
 */
function samplePoissonDisk(shape, margin, minDist, rng, anchors = [], existing = null) {
  const minX = 0;
  const minY = 0;
  const maxX = shape.width;
  const maxY = shape.height;
  const cellSize = minDist / Math.SQRT2;
  const cols = Math.ceil((maxX - minX) / cellSize) + 1;
  const rows = Math.ceil((maxY - minY) / cellSize) + 1;
  const grid = new Int32Array(cols * rows).fill(-1);
  const points = [];
  const active = [];
  const minDist2 = minDist * minDist;

  function gridIdx(x, y) {
    const gx = Math.max(0, Math.min(cols - 1, Math.floor((x - minX) / cellSize)));
    const gy = Math.max(0, Math.min(rows - 1, Math.floor((y - minY) / cellSize)));
    return { gx, gy, idx: gy * cols + gx };
  }

  function fits(x, y) {
    if (!shape.contains(x, y, margin)) return false;
    const { gx, gy } = gridIdx(x, y);
    const x0 = Math.max(0, gx - 2);
    const x1 = Math.min(cols - 1, gx + 2);
    const y0 = Math.max(0, gy - 2);
    const y1 = Math.min(rows - 1, gy + 2);

    for (let cy = y0; cy <= y1; cy++) {
      const rowOff = cy * cols;
      for (let cx = x0; cx <= x1; cx++) {
        const pid = grid[rowOff + cx];
        if (pid === -1) continue;
        const p = points[pid];
        const dx = x - p.x;
        const dy = y - p.y;
        if (dx * dx + dy * dy < minDist2) return false;
      }
    }
    return true;
  }

  function addPt(x, y, pinned = false) {
    const id = points.length;
    points.push({ x, y, pinned });
    const { idx } = gridIdx(x, y);
    grid[idx] = id;
    active.push(id);
    return id;
  }

  if (existing && existing.length > 0) {
    for (let i = 0; i < existing.length; i++) {
      addPt(existing[i].x, existing[i].y, !!existing[i].pinned);
    }
  } else {
    for (const a of anchors) {
      if (fits(a.x, a.y)) addPt(a.x, a.y, !!a.pinned);
    }
    // Fallback seed if shape had no fitting anchor
    if (points.length === 0) {
      for (let attempt = 0; attempt < 500; attempt++) {
        const rx = rng() * shape.width;
        const ry = rng() * shape.height;
        if (fits(rx, ry)) {
          addPt(rx, ry, false);
          break;
        }
      }
    }
  }

  const k = 40;
  while (active.length > 0) {
    const aIdx = Math.floor(rng() * active.length);
    const base = points[active[aIdx]];
    let found = false;

    for (let attempt = 0; attempt < k; attempt++) {
      const angle = rng() * Math.PI * 2;
      const rad = minDist * (1 + rng() * 0.85);
      const nx = base.x + Math.cos(angle) * rad;
      const ny = base.y + Math.sin(angle) * rad;
      if (fits(nx, ny)) {
        addPt(nx, ny, false);
        found = true;
        break;
      }
    }

    if (!found) {
      active[aIdx] = active[active.length - 1];
      active.pop();
    }
  }

  return points;
}

/**
 * Tight uniform repulsion equalization:
 * Evenly distributes densely seeded points toward ideal hex-like spacing (~1.14 * S)
 * so perpendicular spacing between parallel strands hits ~1.00 * S without voids,
 * while staying organic (non-grid). Ends with a hard minimum-distance clamp >= hardMinDist.
 */
function relaxPoints(points, shape, margin, idealDist, iterations, hardMinDist) {
  const n = points.length;
  const maxRange = idealDist * 1.45;
  const maxRange2 = maxRange * maxRange;
  const fx = new Float64Array(n);
  const fy = new Float64Array(n);

  for (let iter = 0; iter < iterations; iter++) {
    const hash = new SpatialHash(maxRange);
    for (let i = 0; i < n; i++) hash.insert(i, points[i].x, points[i].y);
    fx.fill(0);
    fy.fill(0);

    for (let i = 0; i < n; i++) {
      const pi = points[i];
      hash.query(pi.x, pi.y, maxRange, (j) => {
        if (j <= i) return false;
        const pj = points[j];
        const dx = pi.x - pj.x;
        const dy = pi.y - pj.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1e-9 && d2 < maxRange2) {
          const d = Math.sqrt(d2);
          let force;
          if (d < idealDist) {
            force = (idealDist - d) * 0.30 / d;
          } else {
            const falloff = 1 - (d - idealDist) / (maxRange - idealDist);
            force = -(d - idealDist) * 0.04 * falloff / d;
          }
          const px = dx * force;
          const py = dy * force;
          fx[i] += px;
          fy[i] += py;
          fx[j] -= px;
          fy[j] -= py;
        }
        return false;
      });
    }

    for (let i = 0; i < n; i++) {
      if (points[i].pinned) continue;
      const clamped = shape.clampInside(points[i].x + fx[i], points[i].y + fy[i], margin);
      points[i].x = clamped.x;
      points[i].y = clamped.y;
    }
  }

  // Enforce strict minimum spacing >= hardMinDist so walls never pinch
  const minD2 = hardMinDist * hardMinDist;
  for (let pass = 0; pass < 5; pass++) {
    const hash = new SpatialHash(hardMinDist);
    for (let i = 0; i < n; i++) hash.insert(i, points[i].x, points[i].y);
    for (let i = 0; i < n; i++) {
      const pi = points[i];
      hash.query(pi.x, pi.y, hardMinDist, (j) => {
        if (j <= i) return false;
        const pj = points[j];
        const dx = pi.x - pj.x;
        const dy = pi.y - pj.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1e-9 && d2 < minD2) {
          const d = Math.sqrt(d2);
          const sep = (hardMinDist - d) * 0.52 / d;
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
}

/**
 * Fast x-sorted Bowyer-Watson Delaunay Triangulation with exact edge-clearance filtering.
 * Rejects any skinny/diagonal Delaunay edge (a, b) that passes closer than `minEdgeClear`
 * to a third site c, preventing diagonal wall-pinching across squares/rhombuses while
 * preserving full graph connectivity (MST is always retained).
 */
function buildDelaunayAdjacency(points, maxEdgeLen, minEdgeClear = 0, shape = null, shapeInset = 0) {
  const n = points.length;
  if (n < 3) return Array.from({ length: n }, () => []);

  // Sort indices by x ascending
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => (points[a].x - points[b].x) || (points[a].y - points[b].y));

  // Bounding box for super-triangle
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const span = Math.max(maxX - minX, maxY - minY, 1) * 20;
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;

  // Coordinates array including 3 super-triangle vertices at indices n, n+1, n+2
  const px = new Float64Array(n + 3);
  const py = new Float64Array(n + 3);
  for (let i = 0; i < n; i++) {
    px[i] = points[i].x;
    py[i] = points[i].y;
  }
  px[n]     = midX - 2 * span; py[n]     = midY - span;
  px[n + 1] = midX;            py[n + 1] = midY + 2 * span;
  px[n + 2] = midX + 2 * span; py[n + 2] = midY - span;

  function makeTri(a, b, c) {
    const ax = px[a], ay = py[a];
    const bx = px[b] - ax, by = py[b] - ay;
    const cx = px[c] - ax, cy = py[c] - ay;
    const D = 2 * (bx * cy - by * cx);
    if (Math.abs(D) < 1e-10) return null;
    const b2 = bx * bx + by * by;
    const c2 = cx * cx + cy * cy;
    const ux = (cy * b2 - by * c2) / D;
    const uy = (bx * c2 - cx * b2) / D;
    const r2 = ux * ux + uy * uy;
    const ccx = ax + ux;
    const ccy = ay + uy;
    return { a, b, c, cx: ccx, cy: ccy, r2, maxX: ccx + Math.sqrt(r2) };
  }

  const open = [makeTri(n, n + 1, n + 2)];
  const done = [];
  const edgeMap = new Map();
  const edgeU = [];
  const edgeV = [];
  const edgeCount = [];

  for (let idx = 0; idx < n; idx++) {
    const pi = order[idx];
    const x = px[pi];
    const y = py[pi];

    edgeMap.clear();
    edgeU.length = 0;
    edgeV.length = 0;
    edgeCount.length = 0;

    function addEdge(u, v) {
      const a = u < v ? u : v;
      const b = u < v ? v : u;
      const key = a * (n + 4) + b;
      const existing = edgeMap.get(key);
      if (existing === undefined) {
        edgeMap.set(key, edgeU.length);
        edgeU.push(a);
        edgeV.push(b);
        edgeCount.push(1);
      } else {
        edgeCount[existing]++;
      }
    }

    for (let i = open.length - 1; i >= 0; i--) {
      const t = open[i];
      if (t.maxX < x - 1e-7) {
        done.push(t);
        open[i] = open[open.length - 1];
        open.pop();
        continue;
      }
      const dx = x - t.cx;
      const dy = y - t.cy;
      if (dx * dx + dy * dy <= t.r2 + 1e-7) {
        addEdge(t.a, t.b);
        addEdge(t.b, t.c);
        addEdge(t.c, t.a);
        open[i] = open[open.length - 1];
        open.pop();
      }
    }

    for (let e = 0; e < edgeU.length; e++) {
      if (edgeCount[e] === 1) {
        const tri = makeTri(edgeU[e], edgeV[e], pi);
        if (tri) open.push(tri);
      }
    }
  }

  for (let i = 0; i < open.length; i++) done.push(open[i]);

  // Extract unique planar edges, rejecting diagonals that pass too close to a third site
  const adj = Array.from({ length: n }, () => []);
  const allAdj = Array.from({ length: n }, () => []);
  const seen = new Set();
  const maxEdgeLen2 = maxEdgeLen * maxEdgeLen;
  const minClear2 = minEdgeClear * minEdgeClear;

  let siteHash = null;
  if (minEdgeClear > 0) {
    siteHash = new SpatialHash(Math.max(minEdgeClear * 1.5, 4));
    for (let i = 0; i < n; i++) siteHash.insert(i, px[i], py[i]);
  }

  function isEdgeClearOfThirdSite(a, b) {
    if (!siteHash) return true;
    const ax = px[a], ay = py[a];
    const bx = px[b], by = py[b];
    const mx = (ax + bx) * 0.5;
    const my = (ay + by) * 0.5;
    const searchR = Math.hypot(bx - ax, by - ay) * 0.5 + minEdgeClear;
    return !siteHash.query(mx, my, searchR, (c) => {
      if (c === a || c === b) return false;
      return distPointToSegSq(px[c], py[c], ax, ay, bx, by) < minClear2;
    });
  }

  function isEdgeInsideShape(a, b) {
    if (!shape || shape.isRect) return true;
    const ax = px[a], ay = py[a];
    const bx = px[b], by = py[b];
    const limit = -shapeInset * 0.45;
    if (shape.sdf(ax + (bx - ax) * 0.5, ay + (by - ay) * 0.5) > limit) return false;
    if (shape.sdf(ax + (bx - ax) * 0.25, ay + (by - ay) * 0.25) > limit) return false;
    if (shape.sdf(ax + (bx - ax) * 0.75, ay + (by - ay) * 0.75) > limit) return false;
    return true;
  }

  function registerEdge(u, v) {
    if (u >= n || v >= n) return;
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = a * n + b;
    if (seen.has(key)) return;
    seen.add(key);
    if (!isEdgeInsideShape(a, b)) return;
    const dx = px[a] - px[b];
    const dy = py[a] - py[b];
    const d2 = dx * dx + dy * dy;
    allAdj[a].push(b);
    allAdj[b].push(a);
    if (d2 <= maxEdgeLen2 && isEdgeClearOfThirdSite(a, b)) {
      adj[a].push(b);
      adj[b].push(a);
    }
  }

  for (let i = 0; i < done.length; i++) {
    const t = done[i];
    if (t.a >= n || t.b >= n || t.c >= n) continue;
    registerEdge(t.a, t.b);
    registerEdge(t.b, t.c);
    registerEdge(t.c, t.a);
  }

  // Ensure full graph connectivity via shortest Delaunay fallback if any component split
  const comp = new Int32Array(n).fill(-1);
  let numComps = 0;
  for (let i = 0; i < n; i++) {
    if (comp[i] !== -1) continue;
    const cid = numComps++;
    const stack = [i];
    comp[i] = cid;
    while (stack.length > 0) {
      const u = stack.pop();
      for (const nb of adj[u]) {
        if (comp[nb] === -1) {
          comp[nb] = cid;
          stack.push(nb);
        }
      }
    }
  }
  if (numComps > 1) {
    const uf = new Int32Array(numComps);
    for (let i = 0; i < numComps; i++) uf[i] = i;
    const find = (x) => { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; };
    const bridges = [];
    for (let u = 0; u < n; u++) {
      for (const v of allAdj[u]) {
        if (v > u && comp[u] !== comp[v]) {
          const d2 = (px[u] - px[v]) ** 2 + (py[u] - py[v]) ** 2;
          bridges.push({ u, v, d2 });
        }
      }
    }
    bridges.sort((a, b) => a.d2 - b.d2);
    for (const br of bridges) {
      const ra = find(comp[br.u]);
      const rb = find(comp[br.v]);
      if (ra !== rb) {
        uf[ra] = rb;
        adj[br.u].push(br.v);
        adj[br.v].push(br.u);
      }
    }
  }

  return adj;
}

/**
 * Squared distance from point (px, py) to segment (ax, ay)-(bx, by).
 */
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

/**
 * Minimum squared distance between two line segments AB and CD.
 */
function distSegToSegSq(ax, ay, bx, by, cx, cy, dx, dy) {
  // Check intersection first
  const rX = bx - ax, rY = by - ay;
  const sX = dx - cx, sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) > 1e-12) {
    const qpx = cx - ax, qpy = cy - ay;
    const t = (qpx * sY - qpy * sX) / denom;
    const u = (qpx * rY - qpy * rX) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(
    distPointToSegSq(ax, ay, cx, cy, dx, dy),
    distPointToSegSq(bx, by, cx, cy, dx, dy),
    distPointToSegSq(cx, cy, ax, ay, bx, by),
    distPointToSegSq(dx, dy, ax, ay, bx, by)
  );
}

export function generateVoronoiMaze(userParams = {}) {
  const params = { ...VORONOI_DEFAULTS, ...userParams };
  const {
    width,
    height,
    pathWidth,
    wallRatio,
    relaxIterations,
    parallelism,
    momentum,
    flowStrength,
    noiseScale,
    winding,
    smoothIterations,
    seed,
    recordTrace = false,
  } = params;

  const trace = recordTrace ? {} : null;

  const t0 = performance.now();
  const rng = createRNG(seed);
  const noise = new Noise2D(seed ^ 0x517cc1b7);

  const shape = params.shape || createRectangleShape(width, height);
  const wallWidth = pathWidth * wallRatio;
  const S = pathWidth + wallWidth;
  const margin = pathWidth * 0.5 + wallWidth;

  const entryTarget = params.entryTarget || shape.defaultEntryTarget;
  const exitTarget = params.exitTarget || shape.defaultExitTarget;

  // =========================================================================
  // STEP 1: Tight Organic Packing (Dense Poisson Seed + Hex-Target Relaxation)
  // =========================================================================
  const relaxFrac = Math.min(1, relaxIterations / 4);
  const seedMinDist = S * (1.00 - 0.11 * relaxFrac);
  const idealDist = S * 1.14;
  const hardMinDist = S * 1.01;

  // Seed crisp silhouette-hugging contour anchors + pinned entry/exit anchors
  const entryPin = shape.snapToBoundary(entryTarget.x, entryTarget.y, margin, false);
  const exitPin = shape.snapToBoundary(exitTarget.x, exitTarget.y, margin, true);
  const anchors = [
    { x: entryPin.x, y: entryPin.y, pinned: true },
    { x: exitPin.x, y: exitPin.y, pinned: true },
  ];
  const contourPts = shape.sampleContour(margin, S * 1.08);
  for (let i = 0; i < contourPts.length; i++) {
    anchors.push({ x: contourPts[i].x, y: contourPts[i].y, pinned: false });
  }

  let sites = samplePoissonDisk(shape, margin, seedMinDist, rng, anchors);

  if (trace) {
    trace.contourPts = contourPts.map((p) => [p.x, p.y]);
    trace.rawCount = sites.length;
    const raw = new Float32Array(sites.length * 2);
    for (let i = 0; i < sites.length; i++) {
      raw[i * 2] = sites[i].x;
      raw[i * 2 + 1] = sites[i].y;
    }
    trace.rawSites = raw;
  }

  if (relaxIterations > 0) {
    const firstPass = Math.max(2, relaxIterations);
    relaxPoints(sites, shape, margin, idealDist, firstPass, hardMinDist);
    sites = samplePoissonDisk(shape, margin, S * 1.02, rng, [], sites);
    relaxPoints(sites, shape, margin, idealDist, Math.max(2, Math.ceil(relaxIterations * 0.75)), hardMinDist);
  }

  const N = sites.length;

  if (trace) {
    const rel = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      rel[i * 2] = sites[i].x;
      rel[i * 2 + 1] = sites[i].y;
    }
    trace.relaxedSites = rel;
  }

  // =========================================================================
  // STEP 2: Planar Delaunay Triangulation (Wall-Safe & Shape-Inside Filtered)
  // =========================================================================
  const minEdgeClear = Math.min(S * 0.855, pathWidth + wallWidth * 0.45);
  const adj = buildDelaunayAdjacency(sites, S * 1.85, minEdgeClear, shape, margin);

  if (trace) {
    const dEdges = [];
    for (let u = 0; u < N; u++) {
      const nbs = adj[u];
      for (let k = 0; k < nbs.length; k++) {
        if (nbs[k] > u) {
          dEdges.push(u, nbs[k]);
        }
      }
    }
    trace.delaunayEdges = new Int32Array(dEdges);
  }

  // =========================================================================
  // STEP 3: Flow-Field + Momentum-Biased Growing Tree (Spanning Tree)
  // =========================================================================
  // Pick the largest connected component (in case a thin shape tip disconnected)
  const compId = new Int32Array(N).fill(-1);
  let bestComp = 0;
  let bestCompSize = 0;
  for (let i = 0; i < N; i++) {
    if (compId[i] !== -1) continue;
    const cid = i;
    let cnt = 0;
    const st = [i];
    compId[i] = cid;
    while (st.length > 0) {
      const u = st.pop();
      cnt++;
      for (const nb of adj[u]) {
        if (compId[nb] === -1) {
          compId[nb] = cid;
          st.push(nb);
        }
      }
    }
    if (cnt > bestCompSize) {
      bestCompSize = cnt;
      bestComp = cid;
    }
  }

  // Find site in main component closest to entryTarget as maze root
  let rootSite = 0;
  let bestRootD2 = Infinity;
  for (let i = 0; i < N; i++) {
    if (compId[i] !== bestComp) continue;
    const d2 = (sites[i].x - entryTarget.x) ** 2 + (sites[i].y - entryTarget.y) ** 2;
    if (d2 < bestRootD2) {
      bestRootD2 = d2;
      rootSite = i;
    }
  }

  const visited = new Uint8Array(N);
  const parentOf = new Int32Array(N).fill(-1);
  const childrenOf = Array.from({ length: N }, () => []);
  const inDirX = new Float64Array(N);
  const inDirY = new Float64Array(N);
  const hasDir = new Uint8Array(N);

  visited[rootSite] = 1;
  inDirX[rootSite] = 1;
  inDirY[rootSite] = 0;
  hasDir[rootSite] = 1;

  const active = [rootSite];
  const carveSteps = trace ? [] : null;

  // Carve spanning tree (loop ensures even disconnected fallback components get joined)
  while (active.length > 0) {
    let pickIdx;
    if (rng() < winding) {
      pickIdx = active.length - 1;
    } else {
      pickIdx = Math.floor(rng() * active.length);
    }
    const u = active[pickIdx];
    const nbs = adj[u];

    let bestV = -1;
    let bestScore = -Infinity;

    // Local flow field angle at u
    const flowTheta = noise.fbm(sites[u].x * noiseScale, sites[u].y * noiseScale, 2) * Math.PI * 2.4;
    const fx = Math.cos(flowTheta);
    const fy = Math.sin(flowTheta);

    for (let i = 0; i < nbs.length; i++) {
      const v = nbs[i];
      if (visited[v]) continue;

      const dx = sites[v].x - sites[u].x;
      const dy = sites[v].y - sites[u].y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      let score = 0;

      // 1. Directional momentum (prefer continuing straight or gentle 60° curves)
      if (hasDir[u]) {
        const dot = ux * inDirX[u] + uy * inDirY[u]; // [-1, 1]
        score += momentum * 2.1 * dot;
        // Extra penalty for sharp acute reversals (< 75° interior angle)
        if (dot < -0.25) score -= momentum * 1.5;
      }

      // 2. Local Parallel-Strand Alignment (Nematic locking + tight lane hugging!)
      if (parallelism > 0) {
        const vNbs = adj[v];
        let alignSum = 0;
        let alignCount = 0;
        let visitedAroundV = 0;
        let freeAroundV = 0;

        for (let k = 0; k < vNbs.length; k++) {
          const w = vNbs[k];
          if (w === u) continue;
          if (visited[w]) {
            visitedAroundV++;
            if (w !== parentOf[u] && hasDir[w]) {
              // Reward moving parallel or anti-parallel to adjacent carved strands
              alignSum += Math.abs(ux * inDirX[w] + uy * inDirY[w]);
              alignCount++;
            }
          } else {
            freeAroundV++;
          }
        }
        // Also check visited neighbors of u (excluding its own parent)
        for (let k = 0; k < nbs.length; k++) {
          const w = nbs[k];
          if (w === v || w === parentOf[u] || !visited[w] || !hasDir[w]) continue;
          alignSum += Math.abs(ux * inDirX[w] + uy * inDirY[w]);
          alignCount++;
        }

        if (alignCount > 0) {
          const avgAlign = alignSum / alignCount; // [0, 1]
          // Strongly favor stepping parallel to neighboring strands (avgAlign near 1)
          score += parallelism * 2.9 * (avgAlign - 0.35);
        }

        // Lane-hugging: prefer stepping adjacent to an existing strand rather than
        // cutting across open empty space, while avoiding instant dead-ends when a lane continues
        if (visitedAroundV >= 1) {
          score += parallelism * 0.55 * Math.min(visitedAroundV, 3);
        }
        // Subtle boost for outer silhouette hugging so strands trace the shape cleanly
        const edgeDist = Math.max(0, -shape.sdf(sites[v].x, sites[v].y) - margin);
        if (edgeDist < S * 0.45) {
          score += parallelism * 0.55;
        }
        // Small lookahead penalty if v is a 0-exit corner pocket while other open lanes exist
        if (freeAroundV === 0) {
          score -= parallelism * 0.35;
        }
      }

      // 3. Bidirectional flow-field alignment (adjacent strands sweep in parallel rivers!)
      if (flowStrength > 0) {
        const flowAlign = Math.abs(ux * fx + uy * fy); // [0, 1]
        score += flowStrength * 1.9 * flowAlign;
      }

      // 4. Prefer snug, compact edge lengths (~1.0 * S) over long diagonal chords
      score -= 0.42 * (len / S);

      // 5. Controlled organic randomness
      score += (rng() - 0.5) * (0.95 - 0.65 * Math.max(momentum, Math.min(1, parallelism)));

      if (score > bestScore) {
        bestScore = score;
        bestV = v;
      }
    }

    if (bestV === -1) {
      active[pickIdx] = active[active.length - 1];
      active.pop();
    } else {
      visited[bestV] = 1;
      parentOf[bestV] = u;
      childrenOf[u].push(bestV);
      if (carveSteps) carveSteps.push(u, bestV);
      const dx = sites[bestV].x - sites[u].x;
      const dy = sites[bestV].y - sites[u].y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      inDirX[bestV] = ux;
      inDirY[bestV] = uy;
      hasDir[bestV] = 1;
      // Blend u's stored tangent with its outgoing direction so neighbors align with true flow
      if (childrenOf[u].length === 1 && hasDir[u]) {
        const bx = inDirX[u] + ux;
        const by = inDirY[u] + uy;
        const bl = Math.hypot(bx, by);
        if (bl > 1e-6) {
          inDirX[u] = bx / bl;
          inDirY[u] = by / bl;
        }
      }
      active.push(bestV);
    }
  }

  if (trace) {
    trace.rootSite = rootSite;
    trace.carveOrder = new Int32Array(carveSteps);
    // Sample sparse flow field vectors strictly inside the silhouette for visual explanation
    const flowSamples = [];
    const cols = 20;
    const rows = Math.max(10, Math.round((height / width) * cols));
    const stepX = width / (cols + 1);
    const stepY = height / (rows + 1);
    for (let r = 1; r <= rows; r++) {
      const fy = r * stepY;
      for (let c = 1; c <= cols; c++) {
        const fx = c * stepX;
        if (!shape.contains(fx, fy, margin * 0.8)) continue;
        const theta = noise.fbm(fx * noiseScale, fy * noiseScale, 2) * Math.PI * 2.4;
        flowSamples.push([fx, fy, Math.cos(theta), Math.sin(theta)]);
      }
    }
    trace.flowSamples = flowSamples;
  }

  // =========================================================================
  // STEP 4: Clearance-Safe Curve Smoothing on the Carved Tree
  // =========================================================================
  if (smoothIterations > 0) {
    // Build list of tree edges incident to each node for exact segment clearance checks
    const treeNeighbors = Array.from({ length: N }, (_, i) => {
      const list = [];
      if (parentOf[i] !== -1) list.push(parentOf[i]);
      for (const c of childrenOf[i]) list.push(c);
      return list;
    });

    const minClear2 = (S * 0.96) ** 2;
    const queryR = S * 2.4;

    for (let iter = 0; iter < smoothIterations; iter++) {
      const hash = new SpatialHash(S * 1.5);
      for (let i = 0; i < N; i++) {
        if (visited[i]) hash.insert(i, sites[i].x, sites[i].y);
      }

      for (let i = 0; i < N; i++) {
        if (!visited[i] || sites[i].pinned) continue;
        const tn = treeNeighbors[i];
        if (tn.length !== 2) continue; // Smooth smooth-chain (degree-2) vertices

        const a = sites[tn[0]];
        const b = sites[tn[1]];
        const cur = sites[i];
        const midX = (a.x + b.x) * 0.5;
        const midY = (a.y + b.y) * 0.5;

        // Pull 35% toward midpoint of neighbors, clamped inside shape
        const cand = shape.clampInside(cur.x + (midX - cur.x) * 0.35, cur.y + (midY - cur.y) * 0.35, margin);
        const nx = cand.x;
        const ny = cand.y;

        // Verify candidate edges (a -> cand) and (b -> cand) don't come within S of any non-incident edge
        const incidentSet = new Set([i, tn[0], tn[1]]);
        let ok = true;

        hash.query(nx, ny, queryR, (j) => {
          if (incidentSet.has(j)) return false;
          const pj = sites[j];
          // Check node-to-new-segments distance
          if (
            distPointToSegSq(pj.x, pj.y, a.x, a.y, nx, ny) < minClear2 ||
            distPointToSegSq(pj.x, pj.y, b.x, b.y, nx, ny) < minClear2
          ) {
            ok = false;
            return true;
          }
          // Check new-segments against j's tree edge to its parent (if non-incident)
          const jp = parentOf[j];
          if (jp !== -1 && !incidentSet.has(jp)) {
            const pjp = sites[jp];
            if (
              distSegToSegSq(a.x, a.y, nx, ny, pj.x, pj.y, pjp.x, pjp.y) < minClear2 ||
              distSegToSegSq(b.x, b.y, nx, ny, pj.x, pj.y, pjp.x, pjp.y) < minClear2
            ) {
              ok = false;
              return true;
            }
          }
          return false;
        });

        if (ok) {
          cur.x = nx;
          cur.y = ny;
        }
      }
    }
  }

  if (trace) {
    const sm = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      sm[i * 2] = sites[i].x;
      sm[i * 2 + 1] = sites[i].y;
    }
    trace.smoothedSites = sm;
  }

  // =========================================================================
  // STEP 5: Build Standard Maze Node Tree + Flush Entrance & Exit Through Outline
  // =========================================================================
  const nodes = [];
  const siteToNode = new Int32Array(N).fill(-1);

  // Entrance node flush through the silhouette outline along outward normal
  const rootPt = sites[rootSite];
  const entranceId = 0;
  let entX, entY;
  if (shape.isRect && !params.entryTarget) {
    entX = -pathWidth * 0.15;
    entY = rootPt.y;
  } else {
    const [nx, ny] = shape.normal(rootPt.x, rootPt.y);
    const outDist = Math.max(margin, -shape.sdf(rootPt.x, rootPt.y)) + pathWidth * 0.35;
    entX = rootPt.x + nx * outDist;
    entY = rootPt.y + ny * outDist;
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

  // BFS from rootSite to populate nodes in topological order with distFromRoot
  const queue = [{ site: rootSite, parentNodeId: entranceId }];
  while (queue.length > 0) {
    const { site, parentNodeId } = queue.shift();
    const id = nodes.length;
    const pt = sites[site];
    const pNode = nodes[parentNodeId];
    const dist = pNode.distFromRoot + Math.hypot(pt.x - pNode.x, pt.y - pNode.y);
    nodes.push({
      id,
      x: pt.x,
      y: pt.y,
      parent: parentNodeId,
      branchId: -1,
      distFromRoot: dist,
      children: [],
    });
    pNode.children.push(id);
    siteToNode[site] = id;

    for (const c of childrenOf[site]) {
      queue.push({ site: c, parentNodeId: id });
    }
  }

  // Pick clean exit node near exitTarget (strictly on outer perimeter, never in a hole!)
  const exitCandidates = [];
  for (let i = 1; i < nodes.length; i++) {
    const nd = nodes[i];
    if (shape.isOuterBoundary && !shape.isOuterBoundary(nd.x, nd.y)) continue;
    const cd = Math.hypot(nd.x - exitTarget.x, nd.y - exitTarget.y);
    const borderDist = Math.max(0, -shape.sdf(nd.x, nd.y) - margin);
    if (cd <= S * 4.5 && borderDist <= S * 1.4) {
      exitCandidates.push({ id: i, cd, distFromRoot: nd.distFromRoot });
    }
  }

  let exitAttachId = nodes.length - 1;
  if (exitCandidates.length > 0) {
    exitCandidates.sort((a, b) => a.cd - b.cd);
    const minCd = exitCandidates[0].cd;
    const nearTarget = exitCandidates.filter((c) => c.cd <= minCd + S * 1.0);
    nearTarget.sort((a, b) => b.distFromRoot - a.distFromRoot);
    exitAttachId = nearTarget[0].id;
  } else {
    // Fallback: closest node to exitTarget overall
    let bestD = Infinity;
    for (let i = 1; i < nodes.length; i++) {
      const d = Math.hypot(nodes[i].x - exitTarget.x, nodes[i].y - exitTarget.y);
      if (d < bestD) { bestD = d; exitAttachId = i; }
    }
  }

  // Append flush exit stub outward through the silhouette border
  const exitAttach = nodes[exitAttachId];
  const exitId = nodes.length;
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

  // =========================================================================
  // STEP 6: Decompose Spanning Tree into Maximal Smooth Continuous Strands
  // =========================================================================
  // At every fork, continue the current strand along the straightest child so
  // Catmull-Rom curves flow continuously through forks without seams.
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
        // Pick straightest continuation child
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
  const usableArea = Math.max(100, shape.area);
  const coveragePct = Math.min(100, (totalPathLen * S / usableArea) * 100);
  const elapsedMs = performance.now() - t0;

  return {
    algorithm: 'voronoi',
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
      tension: 0.145, // Smooth organic curves without overshooting into neighboring walls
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
