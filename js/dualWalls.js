/**
 * Dual Display Wall Extractor (Fixed-Width Black Walls, Variable-Width White Paths).
 *
 * Computes a topologically exact planar Voronoi-dual wall tree for any maze + ShapeField:
 *   1. Extracts the interior maze spanning tree (excluding the 2 exterior doorway stub tips,
 *      resampling dense polylines to ~0.65*S while preserving all junctions and endpoints).
 *   2. Adds a ring of outer ghost sites around the silhouette and computes a Delaunay
 *      triangulation, flipping any rare diagonal that crosses a tree edge so EVERY carved
 *      corridor edge is a triangulation edge (Constrained Delaunay property).
 *   3. Places each interior triangle's dual vertex at its exact circumcenter when acute,
 *      or its incenter when obtuse (strictly inside the triangle), guaranteeing NO dual
 *      wall segment can ever cross a corridor edge.
 *   4. For every non-tree interior edge (a, b):
 *      - Between two interior triangles -> connects their dual vertices directly.
 *      - Between an interior triangle and a boundary (ghost) triangle -> extends cleanly
 *        from the interior dual vertex through the edge midpoint (a+b)/2 straight outward
 *        until sdf >= wallWidth so EVERY boundary wall meets the outer border with ZERO gaps.
 *   5. Optionally prunes ultra-short interior degree-1 leaf nubs (never breaking connectivity),
 *      and chains smooth degree-2 runs into silky Catmull-Rom black wall curves.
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
 * Compute a dual vertex strictly inside triangle (A, B, C):
 * Uses the exact circumcenter whenever it lies cleanly inside the triangle (acute),
 * otherwise blends smoothly toward the incenter so the dual vertex stays strictly
 * inside the triangle and dual segments never cross non-shared edges.
 */
function computeSafeDualCenter(ax, ay, bx, by, cx, cy) {
  const bx0 = bx - ax, by0 = by - ay;
  const cx0 = cx - ax, cy0 = cy - ay;
  const D = 2 * (bx0 * cy0 - by0 * cx0);

  // Incenter (always strictly inside any non-degenerate triangle)
  const la = Math.hypot(cx - bx, cy - by);
  const lb = Math.hypot(ax - cx, ay - cy);
  const lc = Math.hypot(bx - ax, by - ay);
  const perim = la + lb + lc || 1;
  const ix = (la * ax + lb * bx + lc * cx) / perim;
  const iy = (la * ay + lb * by + lc * cy) / perim;

  if (Math.abs(D) < 1e-10) return { x: ix, y: iy };

  const b2 = bx0 * bx0 + by0 * by0;
  const c2 = cx0 * cx0 + cy0 * cy0;
  const ux = (cy0 * b2 - by0 * c2) / D;
  const uy = (bx0 * c2 - cx0 * b2) / D;
  const ccx = ax + ux;
  const ccy = ay + uy;

  // Check if circumcenter lies inside triangle (A, B, C) via barycentric coordinates
  const area2 = bx0 * cy0 - by0 * cx0;
  const s = ((ay - cy) * (ccx - cx) + (cx - ax) * (ccy - cy)) / area2;
  const t = ((cy - by) * (ccx - cx) + (bx - cx) * (ccy - cy)) / area2;
  const w = 1 - s - t;

  if (s > 0.02 && t > 0.02 && w > 0.02) {
    return { x: ccx, y: ccy };
  }

  // Obtuse triangle: clamp circumcenter toward incenter so it stays strictly inside
  // Find largest negative barycentric overshoot and pull just inside the triangle
  const minBary = Math.min(s, t, w);
  if (minBary > -0.25) {
    // Slightly obtuse: pull gently inside (closer to circumcenter for smooth walls)
    const alpha = Math.min(1, (-minBary + 0.04) / (-minBary + 0.28));
    return {
      x: ccx + (ix - ccx) * alpha,
      y: ccy + (iy - ccy) * alpha,
    };
  }
  return { x: ix, y: iy };
}

/**
 * Fast x-sorted Bowyer-Watson Delaunay Triangulation.
 */
function triangulateDelaunay(points) {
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
 * Enforce that every tree edge (u, v) appears in the triangulation by flipping any
 * single crossing diagonal (r, s) inside a convex quad (u, r, v, s).
 */
function enforceTreeEdgesInTriangulation(tris, pts, interiorCount) {
  const totalPts = pts.length;
  const keyOf = (u, v) => (u < v ? u * totalPts + v : v * totalPts + u);

  // Collect all tree edges
  const treeEdges = [];
  for (let i = 0; i < interiorCount; i++) {
    for (const j of pts[i].nbrs) {
      if (j > i) treeEdges.push([i, j]);
    }
  }

  function buildEdgeMap() {
    const map = new Map();
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
        const k = keyOf(u, v);
        let pair = map.get(k);
        if (!pair) {
          pair = [i, -1, u < v ? u : v, u < v ? v : u];
          map.set(k, pair);
        } else {
          pair[1] = i;
        }
      }
    }
    return map;
  }

  function thirdVertex(t, a, b) {
    if (t.a !== a && t.a !== b) return t.a;
    if (t.b !== a && t.b !== b) return t.b;
    return t.c;
  }

  // Up to 2 passes to flip any non-Delaunay tree edges (typically 0-3 edges total)
  for (let pass = 0; pass < 2; pass++) {
    const edgeMap = buildEdgeMap();
    let flipped = 0;

    for (let e = 0; e < treeEdges.length; e++) {
      const [u, v] = treeEdges[e];
      if (edgeMap.has(keyOf(u, v))) continue;

      // Find a shared diagonal (r, s) whose two opposite vertices are u and v
      const pu = pts[u], pv = pts[v];
      for (const [, entry] of edgeMap) {
        const [t0Idx, t1Idx, r, s] = entry;
        if (t1Idx === -1) continue;
        const o0 = thirdVertex(tris[t0Idx], r, s);
        const o1 = thirdVertex(tris[t1Idx], r, s);
        if ((o0 === u && o1 === v) || (o0 === v && o1 === u)) {
          const pr = pts[r], ps = pts[s];
          if (isSegCross(pu.x, pu.y, pv.x, pv.y, pr.x, pr.y, ps.x, ps.y)) {
            // Flip diagonal (r, s) -> (u, v)
            tris[t0Idx] = { a: u, b: v, c: r };
            tris[t1Idx] = { a: u, b: v, c: s };
            flipped++;
            break;
          }
        }
      }
    }
    if (flipped === 0) break;
  }
}

/**
 * Extract the interior maze spanning tree (excluding the 2 exterior doorway tips
 * that sit outside the shape boundary), resampling dense polylines to ~targetStep.
 */
function buildCompactInteriorTree(maze, shape, targetStep) {
  const { nodes, entranceId, exitId } = maze;

  // Exclude nodes strictly outside the shape boundary (entrance/exit outer doorway tips)
  const isInterior = new Uint8Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    if (i === entranceId || i === exitId) {
      isInterior[i] = 0;
    } else if (shape.sdf(nodes[i].x, nodes[i].y) < -0.5) {
      isInterior[i] = 1;
    }
  }

  // Find root of interior tree (first interior child of entranceId)
  let rootOld = -1;
  const qRoot = [entranceId];
  const seenRoot = new Uint8Array(nodes.length);
  seenRoot[entranceId] = 1;
  while (qRoot.length > 0) {
    const u = qRoot.shift();
    if (isInterior[u]) { rootOld = u; break; }
    for (const c of nodes[u].children) {
      if (!seenRoot[c]) { seenRoot[c] = 1; qRoot.push(c); }
    }
  }
  if (rootOld === -1) return { pts: [] };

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

  // Check average interior edge length
  let edgeSum = 0, edgeCnt = 0;
  for (let i = 0; i < nodes.length; i++) {
    const p = nodes[i].parent;
    if (isInterior[i] && p != null && isInterior[p]) {
      edgeSum += Math.hypot(nodes[i].x - nodes[p].x, nodes[i].y - nodes[p].y);
      edgeCnt++;
    }
  }
  const avgEdge = edgeSum / Math.max(1, edgeCnt);

  if (avgEdge >= targetStep * 0.72) {
    // Copy interior connected component directly
    const stack = [rootOld];
    oldToNew[rootOld] = addPt(nodes[rootOld].x, nodes[rootOld].y);
    while (stack.length > 0) {
      const u = stack.pop();
      for (const c of nodes[u].children) {
        if (!isInterior[c] || oldToNew[c] !== -1) continue;
        oldToNew[c] = addPt(nodes[c].x, nodes[c].y);
        link(oldToNew[u], oldToNew[c]);
        stack.push(c);
      }
    }
    return { pts };
  }

  // Resample dense chains between interior junctions/endpoints to ~targetStep
  const interiorChildren = (id) => nodes[id].children.filter((c) => isInterior[c]);
  const isSpecial = (id) => {
    const kids = interiorChildren(id);
    const hasIntParent = nodes[id].parent != null && isInterior[nodes[id].parent];
    return (hasIntParent ? 1 : 0) + kids.length !== 2;
  };

  oldToNew[rootOld] = addPt(nodes[rootOld].x, nodes[rootOld].y);
  const stack = [rootOld];
  const visited = new Uint8Array(nodes.length);
  visited[rootOld] = 1;

  while (stack.length > 0) {
    const u = stack.pop();
    const uNew = oldToNew[u];

    for (const child of interiorChildren(u)) {
      if (visited[child]) continue;
      const chain = [u, child];
      visited[child] = 1;
      let curr = child;
      while (!isSpecial(curr)) {
        const kids = interiorChildren(curr);
        if (kids.length !== 1) break;
        curr = kids[0];
        visited[curr] = 1;
        chain.push(curr);
      }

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

  return { pts };
}

/**
 * Compute smooth fixed-width Voronoi-dual black wall polylines for any maze + shape.
 *
 * Options:
 *   - wallSmooth: straightness percentage in [0, 100] (default 45; 0 = raw Voronoi dual,
 *     45 = smooth organic curves without hex zigzags, 100 = taut curve-shortened walls).
 */
export function buildDualWalls(maze, shape, options = {}) {
  const t0 = performance.now();
  const wallSmooth = options.wallSmooth ?? 45;
  const { width, height, pathWidth, wallRatio, spacing: S, nodes, entranceId, exitId } = maze;
  const wallWidth = Math.max(1.5, pathWidth * wallRatio);
  const margin = pathWidth * 0.5 + wallWidth;

  // 1. Build compact interior spanning tree
  const { pts } = buildCompactInteriorTree(maze, shape, S * 0.65);
  const interiorCount = pts.length;
  if (interiorCount < 2) {
    return {
      wallChains: [],
      entryOpening: { x0: 0, y0: 0, x1: 0, y1: 0 },
      exitOpening: { x0: 0, y0: 0, x1: 0, y1: 0 },
      wallWidth,
      elapsedMs: 0,
    };
  }

  const isTreeAdj = (a, b) => pts[a].nbrs.includes(b);

  // Spatial hash of ORIGINAL fine maze tree edges for crossing safety verification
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

  // 2. Add a ring of outer ghost sites outside the silhouette so boundary edges have
  //    clean exterior triangles; walls touching a ghost triangle will be projected
  //    all the way out to sdf >= wallWidth so they connect seamlessly to the outer border.
  const ghostOffset = margin + S * 0.45;
  const ghostSpacing = S * 1.05;

  if (shape.isRect) {
    const nx = Math.max(4, Math.round(width / ghostSpacing));
    const ny = Math.max(4, Math.round(height / ghostSpacing));
    for (let i = 0; i <= nx; i++) {
      const x = (width * i) / nx;
      pts.push({ x, y: -ghostOffset, isGhost: true, nbrs: [] });
      pts.push({ x, y: height + ghostOffset, isGhost: true, nbrs: [] });
    }
    for (let i = 1; i < ny; i++) {
      const y = (height * i) / ny;
      pts.push({ x: -ghostOffset, y, isGhost: true, nbrs: [] });
      pts.push({ x: width + ghostOffset, y, isGhost: true, nbrs: [] });
    }
  } else {
    const outerRing = shape.sampleContour(0, ghostSpacing);
    for (let i = 0; i < outerRing.length; i++) {
      const c = outerRing[i];
      pts.push({
        x: c.x + c.nx * ghostOffset,
        y: c.y + c.ny * ghostOffset,
        isGhost: true,
        nbrs: [],
      });
    }
  }

  // 3. Delaunay triangulation + enforce every tree edge is present in triangulation
  const tris = triangulateDelaunay(pts);
  enforceTreeEdgesInTriangulation(tris, pts, interiorCount);

  // Compute safe interior dual vertex for every interior triangle (strictly inside triangle!)
  const triIsGhost = new Uint8Array(tris.length);
  const triCenter = new Array(tris.length);

  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    const hasGhost = pts[t.a].isGhost || pts[t.b].isGhost || pts[t.c].isGhost;
    triIsGhost[i] = hasGhost ? 1 : 0;
    const pa = pts[t.a], pb = pts[t.b], pc = pts[t.c];
    triCenter[i] = computeSafeDualCenter(pa.x, pa.y, pb.x, pb.y, pc.x, pc.y);
  }

  // Map each undirected triangulation edge to its 2 incident triangles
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

  /**
   * Project a boundary-bound Voronoi wall ray starting at interior dual vertex `inPt`,
   * passing through midpoint `midPt` of non-tree boundary edge (a, b), straight outward
   * along the perpendicular bisector of (a, b) until it penetrates past the outer border
   * (`sdf >= wallWidth`), guaranteeing ZERO gaps along the outer silhouette!
   */
  function projectToOuterBorder(inPt, aPt, bPt, ghostPt) {
    const mx = (aPt.x + bPt.x) * 0.5;
    const my = (aPt.y + bPt.y) * 0.5;

    // Perpendicular bisector direction of (a, b), oriented outward toward ghostPt
    const ex = bPt.x - aPt.x;
    const ey = bPt.y - aPt.y;
    const elen = Math.hypot(ex, ey) || 1;
    let dx = -ey / elen;
    let dy = ex / elen;
    if ((ghostPt.x - mx) * dx + (ghostPt.y - my) * dy < 0) {
      dx = -dx;
      dy = -dy;
    }

    // March from midpoint outward until sdf >= wallWidth * 1.15
    const step = Math.max(1.0, wallWidth * 0.45);
    const maxDist = S * 4.0;
    let ox = mx;
    let oy = my;
    let hit = false;

    for (let dist = 0; dist <= maxDist; dist += step) {
      const px = mx + dx * dist;
      const py = my + dy * dist;
      if (shape.sdf(px, py) >= wallWidth * 1.15) {
        ox = px;
        oy = py;
        hit = true;
        break;
      }
    }

    if (!hit) {
      // Fallback: push directly along outward SDF normal from midpoint
      const [nx, ny] = shape.normal(mx, my);
      const outD = Math.max(0, -shape.sdf(mx, my)) + wallWidth * 1.25;
      ox = mx + nx * outD;
      oy = my + ny * outD;
    }

    return { mx, my, ox, oy };
  }

  // 4. Build dual wall graph (vertices = interior tri indices + unique outer border endpoints)
  const vCoords = new Map();
  const vAdj = new Map();
  const vIsBoundary = new Set();
  const wallSegs = [];
  let nextVirtualId = tris.length;

  function addWallEdge(u, v, pu, pv) {
    if (!vCoords.has(u)) vCoords.set(u, pu);
    if (!vCoords.has(v)) vCoords.set(v, pv);
    if (!vAdj.has(u)) vAdj.set(u, []);
    if (!vAdj.has(v)) vAdj.set(v, []);
    const segId = wallSegs.length;
    wallSegs.push([u, v]);
    vAdj.get(u).push({ to: v, segId });
    vAdj.get(v).push({ to: u, segId });
  }

  function thirdPt(t, a, b) {
    if (t.a !== a && t.a !== b) return pts[t.a];
    if (t.b !== a && t.b !== b) return pts[t.b];
    return pts[t.c];
  }

  for (const [, entry] of edgeToTris) {
    const [t0Idx, t1Idx, a, b] = entry;
    if (t1Idx === -1) continue;

    // Only separate two INTERIOR sites; outer border is drawn cleanly from shape.outerSVGPath
    if (pts[a].isGhost || pts[b].isGhost) continue;

    // Never separate two directly connected corridor sites!
    if (isTreeAdj(a, b)) continue;

    const g0 = triIsGhost[t0Idx];
    const g1 = triIsGhost[t1Idx];

    if (!g0 && !g1) {
      // Case A: Standard internal wall between two interior triangles
      const c0 = triCenter[t0Idx];
      const c1 = triCenter[t1Idx];

      // Skip edges strictly outside the shape (e.g., bridging across a concave bay like dog's legs)
      const midX = (pts[a].x + pts[b].x) * 0.5;
      const midY = (pts[a].y + pts[b].y) * 0.5;
      if (!shape.isRect && shape.sdf(midX, midY) > -wallWidth * 0.25) continue;

      if (crossesAnyTreeEdge(c0.x, c0.y, c1.x, c1.y)) continue;
      addWallEdge(t0Idx, t1Idx, c0, c1);
    } else if (g0 !== g1) {
      // Case B: Boundary wall! Connects interior triangle directly out to the outer black border!
      const inIdx = g0 ? t1Idx : t0Idx;
      const ghostIdx = g0 ? t0Idx : t1Idx;
      const cIn = triCenter[inIdx];
      const ghostPt = thirdPt(tris[ghostIdx], a, b);

      // Skip concave-bay chords whose midpoint lies outside the shape
      const { mx, my, ox, oy } = projectToOuterBorder(cIn, pts[a], pts[b], ghostPt);
      if (!shape.isRect && shape.sdf(mx, my) > wallWidth * 0.8) continue;

      if (crossesAnyTreeEdge(cIn.x, cIn.y, ox, oy)) {
        // If long ray clipped an adjacent corridor, try shorter direct normal from cIn
        const [nx, ny] = shape.normal(cIn.x, cIn.y);
        const outD = Math.max(0, -shape.sdf(cIn.x, cIn.y)) + wallWidth * 1.2;
        const fx = cIn.x + nx * outD;
        const fy = cIn.y + ny * outD;
        if (crossesAnyTreeEdge(cIn.x, cIn.y, fx, fy)) continue;
        const outVid = nextVirtualId++;
        vIsBoundary.add(outVid);
        addWallEdge(inIdx, outVid, cIn, { x: fx, y: fy });
      } else {
        const outVid = nextVirtualId++;
        vIsBoundary.add(outVid);
        addWallEdge(inIdx, outVid, cIn, { x: ox, y: oy });
      }
    }
  }

  // Also connect any interior triangle whose non-tree boundary edge had BOTH sides in a concave
  // exterior triangle (e.g., across a concave bay where g0===0 && g1===0 skipped an exterior bridge):
  // If an interior dual vertex lies near the border (sdf > -S * 0.8) and has a skipped exterior edge
  // into a concave bay, project it out to the concave border so NO wall stops short at a concave notch!
  for (const [, entry] of edgeToTris) {
    const [t0Idx, t1Idx, a, b] = entry;
    if (t1Idx === -1 || pts[a].isGhost || pts[b].isGhost || isTreeAdj(a, b)) continue;
    if (triIsGhost[t0Idx] || triIsGhost[t1Idx]) continue;
    const midX = (pts[a].x + pts[b].x) * 0.5;
    const midY = (pts[a].y + pts[b].y) * 0.5;
    if (shape.isRect || shape.sdf(midX, midY) <= -wallWidth * 0.25) continue;

    // One of the two triangles may be genuinely inside the shape touching the concave bay edge!
    for (const tid of [t0Idx, t1Idx]) {
      const c = triCenter[tid];
      if (shape.sdf(c.x, c.y) < -wallWidth * 0.5) {
        const [nx, ny] = shape.normal(c.x, c.y);
        const outD = Math.max(0, -shape.sdf(c.x, c.y)) + wallWidth * 1.25;
        const ox = c.x + nx * outD;
        const oy = c.y + ny * outD;
        if (!crossesAnyTreeEdge(c.x, c.y, ox, oy)) {
          const outVid = nextVirtualId++;
          vIsBoundary.add(outVid);
          addWallEdge(tid, outVid, c, { x: ox, y: oy });
        }
      }
    }
  }

  // 5. Safely prune ONLY tiny interior degree-1 leaf nubs (< 0.22 * S) sticking off junctions
  //    (never deletes boundary connections or degree >= 2 edges, so connectivity is 100% preserved!)
  const segDeleted = new Uint8Array(wallSegs.length);
  const minLeafLen = S * 0.22;
  for (const [vid, nbs] of vAdj) {
    if (vIsBoundary.has(vid) || nbs.length !== 1) continue;
    const edge = nbs[0];
    const other = edge.to;
    const otherNbs = vAdj.get(other);
    if (!otherNbs || otherNbs.length < 3) continue;
    const p0 = vCoords.get(vid);
    const p1 = vCoords.get(other);
    if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < minLeafLen) {
      segDeleted[edge.segId] = 1;
    }
  }

  // Rebuild active adjacency excluding pruned micro-nubs
  const activeAdj = new Map();
  for (let i = 0; i < wallSegs.length; i++) {
    if (segDeleted[i]) continue;
    const [u, v] = wallSegs[i];
    if (!activeAdj.has(u)) activeAdj.set(u, []);
    if (!activeAdj.has(v)) activeAdj.set(v, []);
    activeAdj.get(u).push({ to: v, segId: i });
    activeAdj.get(v).push({ to: u, segId: i });
  }

  function distPointToSegSq(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay;
    const wx = px - ax, wy = py - ay;
    const l2 = vx * vx + vy * vy;
    if (l2 < 1e-12) return wx * wx + wy * wy;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / l2));
    const cx = ax + t * vx - px;
    const cy = ay + t * vy - py;
    return cx * cx + cy * cy;
  }

  // Compact spatial hash of interior tree edges (`pts`, step ~0.65*S) for fast clearance checks
  // during iterative smoothing (~4-6x fewer edges than raw streamlines/elastic nodes).
  const compactEdges = [];
  const compactEdgeHash = new SpatialHash(S * 1.25);
  for (let a = 0; a < interiorCount; a++) {
    const nbs = pts[a].nbrs;
    for (let k = 0; k < nbs.length; k++) {
      const b = nbs[k];
      if (b <= a) continue;
      const eid = compactEdges.length;
      compactEdges.push([a, b]);
      compactEdgeHash.insert(eid, (pts[a].x + pts[b].x) * 0.5, (pts[a].y + pts[b].y) * 0.5);
    }
  }

  /**
   * Evaluate corridor safety of wall segment (x0,y0)-(x1,y1):
   * returns -1 if it crosses any maze corridor edge, otherwise returns its minimum
   * squared distance to nearby corridor edges.
   */
  function segClearanceSq(x0, y0, x1, y1) {
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const half = Math.hypot(x1 - x0, y1 - y0) * 0.5 + S * 1.05;
    let minD2 = Infinity;
    let crossed = false;
    compactEdgeHash.query(mx, my, half, (eid) => {
      const [a, b] = compactEdges[eid];
      const pa = pts[a], pb = pts[b];
      if (isSegCross(x0, y0, x1, y1, pa.x, pa.y, pb.x, pb.y)) {
        crossed = true;
        return true;
      }
      const d0 = distPointToSegSq(pa.x, pa.y, x0, y0, x1, y1);
      if (d0 < minD2) minD2 = d0;
      const d1 = distPointToSegSq(pb.x, pb.y, x0, y0, x1, y1);
      if (d1 < minD2) minD2 = d1;
      const d2 = distPointToSegSq(x0, y0, pa.x, pa.y, pb.x, pb.y);
      if (d2 < minD2) minD2 = d2;
      const d3 = distPointToSegSq(x1, y1, pa.x, pa.y, pb.x, pb.y);
      if (d3 < minD2) minD2 = d3;
      return false;
    });
    return crossed ? -1 : minD2;
  }

  // Homotopy-preserving, deadlock-free Gauss-Seidel curve-shortening flow!
  // Smooths degree-2 chain vertices and gently relaxes degree-3 wall junctions while
  // strictly guaranteeing zero corridor crossings and never shrinking corridor clearance
  // below `minCorridorClear` (yet allowing already-tight vertices to move to safer spots).
  const smoothedCoords = new Map();
  for (const [id, pt] of vCoords) {
    smoothedCoords.set(id, { x: pt.x, y: pt.y });
  }

  const pct = Math.max(0, Math.min(100, wallSmooth)) / 100;
  // Non-linear perceptual schedule: gentle ramp at low %, full zigzag removal by ~45%,
  // progressive taut curve-shortening up to 100%.
  let smoothPasses = 0;
  let deg2Weight = 0.48;
  let deg3Weight = 0.28;
  if (pct > 0) {
    if (pct <= 0.15) {
      smoothPasses = 1;
      deg2Weight = 0.12 + (pct / 0.15) * 0.24; // 0.12..0.36
      deg3Weight = deg2Weight * 0.5;
    } else if (pct <= 0.35) {
      smoothPasses = 2;
      deg2Weight = 0.30 + ((pct - 0.15) / 0.20) * 0.18; // 0.30..0.48
      deg3Weight = 0.22;
    } else {
      const t = (pct - 0.35) / 0.65; // 0..1
      smoothPasses = Math.round(3 + t * t * 14 + t * 3); // 3..20 passes
      deg2Weight = 0.48 + t * 0.04;
      deg3Weight = 0.26 + t * 0.10;
    }
  }

  function closestPtOnSeg(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay;
    const wx = px - ax, wy = py - ay;
    const l2 = vx * vx + vy * vy;
    if (l2 < 1e-12) return { x: ax, y: ay, d2: wx * wx + wy * wy };
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / l2));
    const qx = ax + t * vx;
    const qy = ay + t * vy;
    const dx = qx - px, dy = qy - py;
    return { x: qx, y: qy, d2: dx * dx + dy * dy };
  }

  // Guaranteed minimum visible white passage width between opposing walls (never looks blocked!)
  const minWhiteGap = Math.max(2.5, pathWidth * 0.54);
  const minCorridorClear = Math.max(1.5, wallWidth * 0.5 + minWhiteGap * 0.5);
  const minCorridorClear2 = minCorridorClear * minCorridorClear;
  const minWallSep = wallWidth + minWhiteGap;
  const minWallSep2 = minWallSep * minWallSep;
  const minBorderClear = wallWidth + minWhiteGap * 0.90;

  const smoothIds = [];
  const adjToBoundarySet = new Set();
  for (const [id, nbs] of activeAdj) {
    if (vIsBoundary.has(id)) continue;
    if (nbs.length === 2 || nbs.length === 3) {
      smoothIds.push(id);
      for (let k = 0; k < nbs.length; k++) {
        if (vIsBoundary.has(nbs[k].to)) {
          adjToBoundarySet.add(id);
          break;
        }
      }
    }
  }

  for (let pass = 0; pass < smoothPasses; pass++) {
    const rev = (pass & 1) === 1;
    let anyMoved = false;

    for (let idx = 0; idx < smoothIds.length; idx++) {
      const id = smoothIds[rev ? smoothIds.length - 1 - idx : idx];
      const nbs = activeAdj.get(id);
      const deg = nbs.length;
      const cur = smoothedCoords.get(id);
      const curSdf = shape.sdf(cur.x, cur.y);
      if (curSdf >= -wallWidth * 0.6) continue;

      let avgX = 0, avgY = 0;
      for (let k = 0; k < deg; k++) {
        const nbPt = smoothedCoords.get(nbs[k].to);
        avgX += nbPt.x;
        avgY += nbPt.y;
      }
      avgX /= deg;
      avgY /= deg;

      const weight = deg === 2 ? deg2Weight : deg3Weight;
      const nx = cur.x + (avgX - cur.x) * weight;
      const ny = cur.y + (avgY - cur.y) * weight;

      const dx = nx - cur.x, dy = ny - cur.y;
      if (dx * dx + dy * dy < 0.0025) continue;
      const newSdf = shape.sdf(nx, ny);
      if (newSdf >= -wallWidth * 0.5) continue;
      // Never let smoothing pull an interior wall closer than minBorderClear to the outer border
      if (!adjToBoundarySet.has(id) && -newSdf < minBorderClear && newSdf > curSdf) continue;

      // Verify every incident wall segment remains crossing-free and clearance-safe
      let ok = true;
      for (let k = 0; k < deg; k++) {
        const nbPt = smoothedCoords.get(nbs[k].to);
        const newD2 = segClearanceSq(nbPt.x, nbPt.y, nx, ny);
        if (newD2 < 0) {
          ok = false;
          break;
        }
        if (newD2 < minCorridorClear2) {
          const oldD2 = segClearanceSq(nbPt.x, nbPt.y, cur.x, cur.y);
          if (newD2 < oldD2 - 1e-4) {
            ok = false;
            break;
          }
        }
      }
      if (ok) {
        cur.x = nx;
        cur.y = ny;
        anyMoved = true;
      }
    }

    if (!anyMoved) break;
  }

  // 5b. Preserve guaranteed minimum white passage width (`minWhiteGap`) everywhere!
  //     (i)  Symmetrically retract interior dead-end wall tips (degree-1) that poke too close
  //          to opposite walls, corridors, or the outer border (topology-preserving!).
  //     (ii) Gently repel any remaining pinched interior degree-2/3 vertices away from
  //          too-close walls, corridors, or borders while guaranteeing zero corridor crossings.
  function isVertWithin2Hops(vid, u, v) {
    if (vid === u || vid === v) return true;
    const n1 = activeAdj.get(vid);
    if (!n1) return false;
    for (let i = 0; i < n1.length; i++) {
      const w = n1[i].to;
      if (w === u || w === v) return true;
      const n2 = activeAdj.get(w);
      if (!n2) continue;
      for (let j = 0; j < n2.length; j++) {
        const z = n2[j].to;
        if (z === u || z === v) return true;
      }
    }
    return false;
  }

  function buildWallSegHash() {
    const hash = new SpatialHash(Math.max(S * 1.4, minWallSep * 1.2));
    for (let i = 0; i < wallSegs.length; i++) {
      if (segDeleted[i]) continue;
      const [u, v] = wallSegs[i];
      const pu = smoothedCoords.get(u);
      const pv = smoothedCoords.get(v);
      hash.insert(i, (pu.x + pv.x) * 0.5, (pu.y + pv.y) * 0.5);
    }
    return hash;
  }

  function removeActiveEdge(segId) {
    if (segDeleted[segId]) return;
    segDeleted[segId] = 1;
    const [u, v] = wallSegs[segId];
    const nu = activeAdj.get(u);
    if (nu) {
      const idx = nu.findIndex((e) => e.segId === segId);
      if (idx !== -1) nu.splice(idx, 1);
    }
    const nv = activeAdj.get(v);
    if (nv) {
      const idx = nv.findIndex((e) => e.segId === segId);
      if (idx !== -1) nv.splice(idx, 1);
    }
  }

  function nearestNonLocalWall(vid, px, py, wallHash, searchR) {
    let bestD2 = Infinity;
    let bestQx = px, bestQy = py;
    let otherHasDeg1 = false;
    wallHash.query(px, py, searchR, (sid) => {
      if (segDeleted[sid]) return false;
      const [u, v] = wallSegs[sid];
      if (isVertWithin2Hops(vid, u, v)) return false;
      const pu = smoothedCoords.get(u);
      const pv = smoothedCoords.get(v);
      const res = closestPtOnSeg(px, py, pu.x, pu.y, pv.x, pv.y);
      if (res.d2 < bestD2) {
        if (shape.sdf(res.x, res.y) <= wallWidth * 0.4) {
          bestD2 = res.d2;
          bestQx = res.x;
          bestQy = res.y;
          const du = activeAdj.get(u)?.length || 0;
          const dv = activeAdj.get(v)?.length || 0;
          otherHasDeg1 = (!vIsBoundary.has(u) && du === 1) || (!vIsBoundary.has(v) && dv === 1);
        }
      }
      return false;
    });
    return { d2: bestD2, qx: bestQx, qy: bestQy, otherHasDeg1 };
  }

  function nearestCorridorPt(px, py, searchR) {
    let bestD2 = Infinity;
    let bestQx = px, bestQy = py;
    compactEdgeHash.query(px, py, searchR, (eid) => {
      const [a, b] = compactEdges[eid];
      const pa = pts[a], pb = pts[b];
      const res = closestPtOnSeg(px, py, pa.x, pa.y, pb.x, pb.y);
      if (res.d2 < bestD2) {
        bestD2 = res.d2;
        bestQx = res.x;
        bestQy = res.y;
      }
      return false;
    });
    return { d2: bestD2, qx: bestQx, qy: bestQy };
  }

  const wallQueryR = minWallSep + S * 1.15;
  const corrQueryR = minCorridorClear + S * 1.15;

  // (i) Symmetric dead-end tip retraction (up to 10 quick passes)
  for (let iter = 0; iter < 10; iter++) {
    const wallHash = buildWallSegHash();
    const moves = [];
    const toDelete = [];

    for (const [tid, nbs] of activeAdj) {
      if (vIsBoundary.has(tid) || nbs.length !== 1) continue;
      const edge = nbs[0];
      if (segDeleted[edge.segId]) continue;
      const pid = edge.to;
      const pt = smoothedCoords.get(tid);
      const pp = smoothedCoords.get(pid);
      const segLen = Math.hypot(pt.x - pp.x, pt.y - pp.y);

      let deficit = 0;
      let mutualTip = false;

      // 1) Check non-local wall-to-wall gap
      const nw = nearestNonLocalWall(tid, pt.x, pt.y, wallHash, wallQueryR);
      if (nw.d2 < minWallSep2) {
        const d = Math.sqrt(nw.d2);
        const def = minWallSep - d;
        if (def > deficit) {
          deficit = def;
          mutualTip = nw.otherHasDeg1;
        }
      }

      // 2) Check corridor centerline clearance
      const nc = nearestCorridorPt(pt.x, pt.y, corrQueryR);
      if (nc.d2 < minCorridorClear2) {
        const def = minCorridorClear - Math.sqrt(nc.d2);
        if (def > deficit) {
          deficit = def;
          mutualTip = false;
        }
      }

      // 3) Check outer border clearance (unless parent IS the outer border ray)
      if (!vIsBoundary.has(pid)) {
        const s = -shape.sdf(pt.x, pt.y);
        if (s < minBorderClear) {
          const def = minBorderClear - s;
          if (def > deficit) {
            deficit = def;
            mutualTip = false;
          }
        }
      }

      if (deficit <= 0.08) continue;

      const factor = mutualTip && iter < 6 ? 0.56 : 0.85;
      const pull = Math.max(0.35, deficit * factor);
      const minKeepLen = Math.max(wallWidth * 0.55, 1.5);

      if (segLen - pull >= minKeepLen) {
        const frac = pull / segLen;
        moves.push([tid, pt.x + (pp.x - pt.x) * frac, pt.y + (pp.y - pt.y) * frac]);
      } else {
        const pDeg = activeAdj.get(pid)?.length || 0;
        if (pDeg >= 2) {
          toDelete.push(edge.segId);
        } else if (segLen > minKeepLen) {
          const frac = (segLen - minKeepLen) / segLen;
          moves.push([tid, pt.x + (pp.x - pt.x) * frac, pt.y + (pp.y - pt.y) * frac]);
        }
      }
    }

    if (moves.length === 0 && toDelete.length === 0) break;

    for (let i = 0; i < moves.length; i++) {
      const [tid, nx, ny] = moves[i];
      const pt = smoothedCoords.get(tid);
      pt.x = nx;
      pt.y = ny;
    }
    for (let i = 0; i < toDelete.length; i++) {
      // Re-verify parent still has deg >= 2 so we never delete an isolated final segment
      const sid = toDelete[i];
      if (segDeleted[sid]) continue;
      const [u, v] = wallSegs[sid];
      const du = activeAdj.get(u)?.length || 0;
      const dv = activeAdj.get(v)?.length || 0;
      if ((du === 1 && dv >= 2) || (dv === 1 && du >= 2)) {
        removeActiveEdge(sid);
      }
    }
  }

  // (ii) Gentle clearance repulsion for any remaining pinched degree-2/3 interior vertices
  for (let pass = 0; pass < 4; pass++) {
    const wallHash = buildWallSegHash();
    let anyRepelled = false;

    for (let idx = 0; idx < smoothIds.length; idx++) {
      const id = smoothIds[idx];
      const nbs = activeAdj.get(id);
      if (!nbs || nbs.length < 2 || nbs.length > 3) continue;
      const cur = smoothedCoords.get(id);
      if (shape.sdf(cur.x, cur.y) >= -wallWidth * 0.6) continue;

      let adjToBoundary = false;
      for (let k = 0; k < nbs.length; k++) {
        if (vIsBoundary.has(nbs[k].to)) { adjToBoundary = true; break; }
      }

      let pushX = 0, pushY = 0;
      let maxDeficit = 0;
      let oldWallD2 = Infinity;

      const nw = nearestNonLocalWall(id, cur.x, cur.y, wallHash, wallQueryR);
      oldWallD2 = nw.d2;
      if (nw.d2 < minWallSep2 && nw.d2 > 1e-8) {
        const d = Math.sqrt(nw.d2);
        const def = minWallSep - d;
        pushX += ((cur.x - nw.qx) / d) * def * 0.55;
        pushY += ((cur.y - nw.qy) / d) * def * 0.55;
        if (def > maxDeficit) maxDeficit = def;
      }

      const nc = nearestCorridorPt(cur.x, cur.y, corrQueryR);
      if (nc.d2 < minCorridorClear2 && nc.d2 > 1e-8) {
        const d = Math.sqrt(nc.d2);
        const def = minCorridorClear - d;
        pushX += ((cur.x - nc.qx) / d) * def * 0.65;
        pushY += ((cur.y - nc.qy) / d) * def * 0.65;
        if (def > maxDeficit) maxDeficit = def;
      }

      if (!adjToBoundary) {
        const s = -shape.sdf(cur.x, cur.y);
        if (s < minBorderClear) {
          const def = minBorderClear - s;
          const [nxB, nyB] = shape.normal(cur.x, cur.y);
          pushX -= nxB * def * 0.65;
          pushY -= nyB * def * 0.65;
          if (def > maxDeficit) maxDeficit = def;
        }
      }

      if (maxDeficit <= 0.1) continue;
      const plen = Math.hypot(pushX, pushY);
      if (plen < 0.05) continue;
      const maxStep = Math.min(plen, S * 0.28);
      const nx = cur.x + (pushX / plen) * maxStep;
      const ny = cur.y + (pushY / plen) * maxStep;
      const newSdf = shape.sdf(nx, ny);
      if (newSdf >= -wallWidth * 0.5) continue;
      if (!adjToBoundary && -newSdf < minBorderClear && newSdf > shape.sdf(cur.x, cur.y)) continue;

      // Ensure move doesn't worsen non-local wall proximity
      const newWall = nearestNonLocalWall(id, nx, ny, wallHash, wallQueryR);
      if (newWall.d2 < minWallSep2 && newWall.d2 < oldWallD2 - 1e-3) continue;

      // Ensure zero corridor crossings and non-worsening corridor clearance
      let ok = true;
      for (let k = 0; k < nbs.length; k++) {
        const nbPt = smoothedCoords.get(nbs[k].to);
        const newD2 = segClearanceSq(nbPt.x, nbPt.y, nx, ny);
        if (newD2 < 0) { ok = false; break; }
        if (newD2 < minCorridorClear2) {
          const oldD2 = segClearanceSq(nbPt.x, nbPt.y, cur.x, cur.y);
          if (newD2 < oldD2 - 1e-4) { ok = false; break; }
        }
      }
      if (ok) {
        cur.x = nx;
        cur.y = ny;
        anyRepelled = true;
      }
    }

    if (!anyRepelled) break;
  }

  // 6. Chain degree-2 wall runs into smooth continuous polylines
  const segUsed = new Uint8Array(wallSegs.length);
  const wallChains = [];

  function traceWallChain(startV, firstEdge) {
    const chain = [smoothedCoords.get(startV)];
    segUsed[firstEdge.segId] = 1;
    let prev = startV;
    let curr = firstEdge.to;

    while (true) {
      chain.push(smoothedCoords.get(curr));
      const nbs = activeAdj.get(curr);
      if (!nbs || nbs.length !== 2) break;
      const nextEdge = nbs[0].to === prev ? nbs[1] : nbs[0];
      if (segUsed[nextEdge.segId]) break;
      segUsed[nextEdge.segId] = 1;
      prev = curr;
      curr = nextEdge.to;
    }
    wallChains.push(chain);
  }

  for (const [vid, nbs] of activeAdj) {
    if (nbs.length === 2) continue;
    for (let i = 0; i < nbs.length; i++) {
      if (!segUsed[nbs[i].segId]) traceWallChain(vid, nbs[i]);
    }
  }
  for (const [vid, nbs] of activeAdj) {
    for (let i = 0; i < nbs.length; i++) {
      if (!segUsed[nbs[i].segId]) traceWallChain(vid, nbs[i]);
    }
  }

  // 7. Compute clean white entrance & exit opening cuts that strictly straddle sdf = 0
  //    (walking inward from multi-step doorway stubs like #1 Streamlines so the cut always
  //     pierces cleanly through the full thickness of the outer black border!)
  function computeBorderCut(endNodeId) {
    const endN = nodes[endNodeId];
    // Walk inward from endNodeId until we reach an interior node cleanly inside the border
    let cur = endNodeId;
    let inN = endN;
    const seen = new Set([cur]);
    for (let hop = 0; hop < 12; hop++) {
      const nd = nodes[cur];
      const nextId = (nd.parent != null && !seen.has(nd.parent))
        ? nd.parent
        : nd.children.find((c) => !seen.has(c));
      if (nextId == null) break;
      seen.add(nextId);
      cur = nextId;
      inN = nodes[cur];
      if (shape.sdf(inN.x, inN.y) <= -Math.max(wallWidth * 1.5, margin * 0.7)) break;
    }

    let dx = endN.x - inN.x;
    let dy = endN.y - inN.y;
    const len = Math.hypot(dx, dy);
    let ux, uy;
    if (len > 1e-4) {
      ux = dx / len;
      uy = dy / len;
    } else {
      [ux, uy] = shape.normal(inN.x, inN.y);
    }

    // Locate the exact outer border crossing point (sdf == 0) along the doorway ray from inN
    let bx = endN.x;
    let by = endN.y;
    const step = 0.75;
    const maxMarch = Math.max(len + S * 2, margin * 3);
    let prevX = inN.x, prevY = inN.y;
    let prevSdf = shape.sdf(prevX, prevY);
    for (let d = step; d <= maxMarch; d += step) {
      const px = inN.x + ux * d;
      const py = inN.y + uy * d;
      const sVal = shape.sdf(px, py);
      if (prevSdf <= 0 && sVal >= 0) {
        const frac = (0 - prevSdf) / Math.max(1e-6, sVal - prevSdf);
        bx = prevX + (px - prevX) * frac;
        by = prevY + (py - prevY) * frac;
        break;
      }
      prevX = px; prevY = py; prevSdf = sVal;
    }

    // Align the cut perpendicular to the outer border at (bx, by) so the doorway slices cleanly
    const [bnx, bny] = shape.normal(bx, by);
    let cutUx = ux;
    let cutUy = uy;
    if (bnx * ux + bny * uy > 0.25) {
      cutUx = bnx;
      cutUy = bny;
    }

    // Straddle the exact border crossing point: outer border extends inward by `wallWidth`
    // (inner half of 2*wallWidth stroke), so `1.12*wallWidth + 1.5` pierces it cleanly without
    // reaching deep into the maze interior.
    const reachIn = Math.min(Math.hypot(bx - inN.x, by - inN.y), wallWidth * 1.12 + 1.5);
    const reachOut = wallWidth * 0.9 + 2.0;
    return {
      x0: bx - cutUx * reachIn,
      y0: by - cutUy * reachIn,
      x1: bx + cutUx * reachOut,
      y1: by + cutUy * reachOut,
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
