/**
 * Dual Display Wall Extractor (Fixed-Width Black Walls, Variable-Width White Paths).
 *
 * Computes the exact geometric Voronoi dual of any planar maze tree inside any ShapeField:
 *   1. Collects interior maze vertices (resampling dense polylines to ~0.65*S spacing while
 *      preserving all junctions and endpoints) + a ring of outer ghost sites just outside
 *      the silhouette so boundary Voronoi edges meet the outer outline cleanly.
 *   2. Runs fast x-sorted Bowyer-Watson Delaunay triangulation over interior + ghost sites.
 *   3. For each Delaunay edge (u, v) between two non-adjacent interior tree sites, extracts
 *      its dual Voronoi wall segment (C1, C2) connecting the two adjacent triangle circumcenters,
 *      verifying it never crosses any carved corridor edge.
 *   4. Chains consecutive degree-2 Voronoi wall vertices into smooth continuous polylines
 *      for silky fixed-width black Catmull-Rom SVG strokes.
 */

import { SpatialHash } from './spatialHash.js';

function isSegCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const rX = bx - ax, rY = by - ay;
  const sX = dx - cx, sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-10) return false;
  const qpx = cx - ax, qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  return t > 0.005 && t < 0.995 && u > 0.005 && u < 0.995;
}

/**
 * Fast x-sorted Bowyer-Watson Delaunay Triangulation returning triangles with circumcenters.
 */
function triangulateWithCircumcenters(points) {
  const n = points.length;
  if (n < 3) return [];

  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => (points[a].x - points[b].x) || (points[a].y - points[b].y));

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
  return done.filter((t) => t.a < n && t.b < n && t.c < n);
}

/**
 * Downsample a dense maze tree (like Streamlines) into a clean topological tree with
 * node spacing ~ targetStep while preserving all junctions, endpoints, entrance, and exit.
 */
function buildCompactTree(maze, targetStep) {
  const { nodes, entranceId, exitId } = maze;
  const pts = []; // { x, y, isGhost: false, nbrs: number[] }
  const oldToNew = new Int32Array(nodes.length).fill(-1);

  function addPt(x, y) {
    const id = pts.length;
    pts.push({ x, y, isGhost: false, nbrs: [] });
    return id;
  }

  function link(a, b) {
    if (a === b) return;
    if (!pts[a].nbrs.includes(b)) pts[a].nbrs.push(b);
    if (!pts[b].nbrs.includes(a)) pts[b].nbrs.push(a);
  }

  // Determine average edge length to see if resampling is even needed
  let edgeSum = 0, edgeCnt = 0;
  for (let i = 0; i < nodes.length; i++) {
    const p = nodes[i].parent;
    if (p != null) {
      edgeSum += Math.hypot(nodes[i].x - nodes[p].x, nodes[i].y - nodes[p].y);
      edgeCnt++;
    }
  }
  const avgEdge = edgeSum / Math.max(1, edgeCnt);

  if (avgEdge >= targetStep * 0.72) {
    // Already coarse enough (e.g. Voronoi, Elastic, Reaction) — copy directly
    for (let i = 0; i < nodes.length; i++) {
      oldToNew[i] = addPt(nodes[i].x, nodes[i].y);
    }
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i].parent;
      if (p != null) link(oldToNew[p], oldToNew[i]);
    }
    return { pts, entryNewId: oldToNew[entranceId], exitNewId: oldToNew[exitId] };
  }

  // Resample chains between junctions/endpoints/entry/exit to ~targetStep
  const isSpecial = (id) => {
    if (id === entranceId || id === exitId) return true;
    const nd = nodes[id];
    const deg = (nd.parent != null ? 1 : 0) + nd.children.length;
    return deg !== 2;
  };

  oldToNew[entranceId] = addPt(nodes[entranceId].x, nodes[entranceId].y);
  const stack = [entranceId];
  const visited = new Uint8Array(nodes.length);
  visited[entranceId] = 1;

  while (stack.length > 0) {
    const u = stack.pop();
    const uNew = oldToNew[u];

    for (const child of nodes[u].children) {
      if (visited[child]) continue;
      // Walk chain from u -> child until next special node
      const chain = [u, child];
      visited[child] = 1;
      let curr = child;
      while (!isSpecial(curr) && nodes[curr].children.length === 1) {
        curr = nodes[curr].children[0];
        visited[curr] = 1;
        chain.push(curr);
      }

      // Compute cumulative arc length
      let total = 0;
      const cum = [0];
      for (let i = 1; i < chain.length; i++) {
        const a = nodes[chain[i - 1]];
        const b = nodes[chain[i]];
        total += Math.hypot(b.x - a.x, b.y - a.y);
        cum.push(total);
      }

      const segs = Math.max(1, Math.round(total / targetStep));
      let prevNew = uNew;
      let scan = 0;
      for (let s = 1; s < segs; s++) {
        const target = (total * s) / segs;
        while (scan < cum.length - 2 && cum[scan + 1] < target) scan++;
        const segL = cum[scan + 1] - cum[scan] || 1;
        const frac = (target - cum[scan]) / segL;
        const a = nodes[chain[scan]];
        const b = nodes[chain[scan + 1]];
        const midNew = addPt(a.x + (b.x - a.x) * frac, a.y + (b.y - a.y) * frac);
        link(prevNew, midNew);
        prevNew = midNew;
      }

      const endOld = chain[chain.length - 1];
      let endNew = oldToNew[endOld];
      if (endNew === -1) {
        endNew = addPt(nodes[endOld].x, nodes[endOld].y);
        oldToNew[endOld] = endNew;
      }
      link(prevNew, endNew);
      stack.push(endOld);
    }
  }

  return { pts, entryNewId: oldToNew[entranceId], exitNewId: oldToNew[exitId] };
}

/**
 * Compute smooth fixed-width Voronoi-dual black wall polylines for any maze + shape.
 *
 * Returns:
 * {
 *   wallChains: Array<Array<{ x, y }>>,   // smooth internal black wall polylines
 *   entryOpening: { x0, y0, x1, y1 },     // white opening cut across outer border at IN
 *   exitOpening: { x0, y0, x1, y1 },      // white opening cut across outer border at OUT
 *   wallWidth: number,
 *   elapsedMs: number,
 * }
 */
export function buildDualWalls(maze, shape) {
  const t0 = performance.now();
  const { width, height, pathWidth, wallRatio, spacing: S, nodes, entranceId, exitId } = maze;
  const wallWidth = Math.max(1.5, pathWidth * wallRatio);
  const margin = pathWidth * 0.5 + wallWidth;

  // 1. Build compact tree of interior maze sites
  const { pts, entryNewId, exitNewId } = buildCompactTree(maze, S * 0.65);
  const interiorCount = pts.length;

  // Build fast lookup for 1-hop and 2-hop tree connectivity
  const isTreeAdj = (a, b) => pts[a].nbrs.includes(b);
  function getCommonNeighbor(a, b) {
    const na = pts[a].nbrs;
    const nb = pts[b].nbrs;
    for (let i = 0; i < na.length; i++) {
      if (nb.includes(na[i])) return na[i];
    }
    return -1;
  }

  // Spatial hash of ORIGINAL fine maze tree edges for exact non-crossing safety verification
  const origEdges = [];
  const edgeHash = new SpatialHash(S * 1.5);
  for (let i = 0; i < nodes.length; i++) {
    const p = nodes[i].parent;
    if (p != null) {
      const eid = origEdges.length;
      origEdges.push([p, i]);
      const mx = (nodes[p].x + nodes[i].x) * 0.5;
      const my = (nodes[p].y + nodes[i].y) * 0.5;
      edgeHash.insert(eid, mx, my);
    }
  }

  function crossesAnyTreeEdge(x0, y0, x1, y1) {
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const half = Math.hypot(x1 - x0, y1 - y0) * 0.5 + S * 1.6;
    return edgeHash.query(mx, my, half, (eid) => {
      const [a, b] = origEdges[eid];
      const pa = nodes[a], pb = nodes[b];
      return isSegCross(x0, y0, x1, y1, pa.x, pa.y, pb.x, pb.y);
    });
  }

  // 2. Add a ring of outer ghost sites at sdf = +margin (mirrored across outer border)
  //    so Voronoi edges between adjacent border corridors terminate cleanly onto sdf = 0!
  const ghostOffset = margin;
  const ghostSpacing = S * 1.05;
  const entPt = nodes[entranceId];
  const extPt = nodes[exitId];

  if (shape.isRect) {
    const nx = Math.max(4, Math.round(width / ghostSpacing));
    const ny = Math.max(4, Math.round(height / ghostSpacing));
    const addGhost = (gx, gy) => {
      // Skip ghost right on top of entrance or exit opening so entry/exit stay wide open
      if (Math.hypot(gx - entPt.x, gy - entPt.y) < S * 0.9) return;
      if (Math.hypot(gx - extPt.x, gy - extPt.y) < S * 0.9) return;
      pts.push({ x: gx, y: gy, isGhost: true, nbrs: [] });
    };
    for (let i = 0; i <= nx; i++) {
      const x = (width * i) / nx;
      addGhost(x, -ghostOffset);
      addGhost(x, height + ghostOffset);
    }
    for (let i = 1; i < ny; i++) {
      const y = (height * i) / ny;
      addGhost(-ghostOffset, y);
      addGhost(width + ghostOffset, y);
    }
  } else {
    // Sample contour along sdf = 0 and push outward by +ghostOffset along normal
    const outerRing = shape.sampleContour(0, ghostSpacing);
    for (let i = 0; i < outerRing.length; i++) {
      const c = outerRing[i];
      const gx = c.x + c.nx * ghostOffset;
      const gy = c.y + c.ny * ghostOffset;
      if (Math.hypot(gx - entPt.x, gy - entPt.y) < S * 0.9) continue;
      if (Math.hypot(gx - extPt.x, gy - extPt.y) < S * 0.9) continue;
      pts.push({ x: gx, y: gy, isGhost: true, nbrs: [] });
    }
  }

  // 3. Delaunay triangulation -> Map each undirected Delaunay edge to its 2 incident triangles
  const tris = triangulateWithCircumcenters(pts);
  const totalPts = pts.length;
  const edgeToTris = new Map();

  function regTriEdge(u, v, triIdx) {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = a * totalPts + b;
    let pair = edgeToTris.get(key);
    if (!pair) {
      pair = [triIdx, -1, a, b];
      edgeToTris.set(key, pair);
    } else {
      pair[1] = triIdx;
    }
  }

  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    regTriEdge(t.a, t.b, i);
    regTriEdge(t.b, t.c, i);
    regTriEdge(t.c, t.a, i);
  }

  // 4. Extract valid Voronoi wall segments (dual to non-tree interior Delaunay edges)
  const rawSegs = [];
  const maxWallSegLen = S * 3.2;

  for (const [, entry] of edgeToTris) {
    const [t0Idx, t1Idx, a, b] = entry;
    if (t1Idx === -1) continue;

    // Only draw internal separating walls between two INTERIOR maze sites
    // (the outer border itself is rendered cleanly from shape.outerSVGPath!)
    if (pts[a].isGhost || pts[b].isGhost) continue;

    // Never block a carved 1-hop corridor!
    if (isTreeAdj(a, b)) continue;

    // If (a, b) are 2 hops apart along a single gentle bend (a - m - b),
    // skip the wall unless it's a sharp hairpin (< 105 deg) to avoid tiny stubs on smooth curves.
    const mid = getCommonNeighbor(a, b);
    if (mid !== -1) {
      const ax = pts[a].x - pts[mid].x, ay = pts[a].y - pts[mid].y;
      const bx = pts[b].x - pts[mid].x, by = pts[b].y - pts[mid].y;
      const al = Math.hypot(ax, ay) || 1;
      const bl = Math.hypot(bx, by) || 1;
      const cosAng = (ax * bx + ay * by) / (al * bl);
      // cos(105 deg) = -0.258; if angle > 105 deg (gentle bend), cosAng < -0.258 -> skip stub
      if (cosAng < -0.20) continue;
    }

    const tri0 = tris[t0Idx];
    const tri1 = tris[t1Idx];
    let x0 = tri0.cx, y0 = tri0.cy;
    let x1 = tri1.cx, y1 = tri1.cy;

    // Reject degenerate huge circumcenter jumps
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    if (segLen < 0.2 || segLen > maxWallSegLen) continue;

    // Skip walls completely outside the shape
    const s0 = shape.sdf(x0, y0);
    const s1 = shape.sdf(x1, y1);
    if (s0 > wallWidth * 1.5 && s1 > wallWidth * 1.5) continue;

    // Safety guarantee: a black wall may NEVER cross any carved corridor edge!
    if (crossesAnyTreeEdge(x0, y0, x1, y1)) continue;

    rawSegs.push([t0Idx, t1Idx, x0, y0, x1, y1]);
  }

  // 5. Chain Voronoi wall segments into smooth continuous polylines (splitting at degree != 2)
  const vCoords = new Map(); // triIdx -> { x, y }
  const vAdj = new Map();    // triIdx -> Array<{ to, segId }>

  for (let i = 0; i < rawSegs.length; i++) {
    const [u, v, x0, y0, x1, y1] = rawSegs[i];
    if (!vCoords.has(u)) vCoords.set(u, { x: x0, y: y0 });
    if (!vCoords.has(v)) vCoords.set(v, { x: x1, y: y1 });
    if (!vAdj.has(u)) vAdj.set(u, []);
    if (!vAdj.has(v)) vAdj.set(v, []);
    vAdj.get(u).push({ to: v, segId: i });
    vAdj.get(v).push({ to: u, segId: i });
  }

  // Lightly relax degree-2 Voronoi wall vertices (1 tiny pass) so polygonal corners feel organic
  const smoothedCoords = new Map();
  for (const [id, pt] of vCoords) {
    const nbs = vAdj.get(id);
    if (nbs && nbs.length === 2 && shape.sdf(pt.x, pt.y) < -wallWidth) {
      const p0 = vCoords.get(nbs[0].to);
      const p1 = vCoords.get(nbs[1].to);
      const mx = (p0.x + p1.x) * 0.5;
      const my = (p0.y + p1.y) * 0.5;
      const nx = pt.x + (mx - pt.x) * 0.25;
      const ny = pt.y + (my - pt.y) * 0.25;
      if (!crossesAnyTreeEdge(p0.x, p0.y, nx, ny) && !crossesAnyTreeEdge(p1.x, p1.y, nx, ny)) {
        smoothedCoords.set(id, { x: nx, y: ny });
        continue;
      }
    }
    smoothedCoords.set(id, pt);
  }

  const segUsed = new Uint8Array(rawSegs.length);
  const wallChains = [];

  function traceWallChain(startV, firstEdge) {
    const chain = [smoothedCoords.get(startV)];
    segUsed[firstEdge.segId] = 1;
    let prev = startV;
    let curr = firstEdge.to;

    while (true) {
      chain.push(smoothedCoords.get(curr));
      const nbs = vAdj.get(curr);
      if (!nbs || nbs.length !== 2) break;
      const nextEdge = nbs[0].to === prev ? nbs[1] : nbs[0];
      if (segUsed[nextEdge.segId]) break;
      segUsed[nextEdge.segId] = 1;
      prev = curr;
      curr = nextEdge.to;
    }
    wallChains.push(chain);
  }

  // Start from non-degree-2 vertices (junctions & endpoints) first
  for (const [vid, nbs] of vAdj) {
    if (nbs.length === 2) continue;
    for (let i = 0; i < nbs.length; i++) {
      if (!segUsed[nbs[i].segId]) traceWallChain(vid, nbs[i]);
    }
  }
  // Any pure closed wall rings (rare)
  for (const [vid, nbs] of vAdj) {
    for (let i = 0; i < nbs.length; i++) {
      if (!segUsed[nbs[i].segId]) traceWallChain(vid, nbs[i]);
    }
  }

  // 6. Compute clean white entrance & exit opening segments cutting through the outer black border
  function computeBorderCut(endNodeId) {
    const endN = nodes[endNodeId];
    const adjId = endN.parent != null ? endN.parent : endN.children[0];
    const inN = nodes[adjId] || endN;
    const dx = endN.x - inN.x;
    const dy = endN.y - inN.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    return {
      x0: inN.x,
      y0: inN.y,
      x1: endN.x + ux * (wallWidth * 1.5),
      y1: endN.y + uy * (wallWidth * 1.5),
    };
  }

  return {
    wallChains,
    entryOpening: computeBorderCut(entranceId),
    exitOpening: computeBorderCut(exitId),
    wallWidth,
    elapsedMs: Math.round(performance.now() - t0),
  };
}
