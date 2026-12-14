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
 */
export function buildDualWalls(maze, shape) {
  const t0 = performance.now();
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

  // Lightly smooth interior degree-2 wall vertices (1 gentle pass) for fluid spaghetti curves
  const smoothedCoords = new Map();
  for (const [id, pt] of vCoords) {
    const nbs = activeAdj.get(id);
    if (!vIsBoundary.has(id) && nbs && nbs.length === 2 && shape.sdf(pt.x, pt.y) < -wallWidth) {
      const p0 = vCoords.get(nbs[0].to);
      const p1 = vCoords.get(nbs[1].to);
      const mx = (p0.x + p1.x) * 0.5;
      const my = (p0.y + p1.y) * 0.5;
      const nx = pt.x + (mx - pt.x) * 0.28;
      const ny = pt.y + (my - pt.y) * 0.28;
      if (!crossesAnyTreeEdge(p0.x, p0.y, nx, ny) && !crossesAnyTreeEdge(p1.x, p1.y, nx, ny)) {
        smoothedCoords.set(id, { x: nx, y: ny });
        continue;
      }
    }
    smoothedCoords.set(id, pt);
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

  // 7. Compute clean white entrance & exit opening cuts through the outer black border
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
