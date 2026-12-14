/**
 * Unified 2D Shape & Signed Distance Field (SDF) Engine.
 *
 * Supports:
 *   - Built-in vector shapes: rectangle, ellipse, heart, apple, banana, dog
 *   - Custom user-uploaded SVG or PNG/JPG silhouettes (browser canvas rasterization)
 *
 * Uses exact linear-time Felzenszwalb-Huttenlocher 2D Euclidean Distance Transform
 * to produce a smooth bilinearly-interpolated SDF, outward surface normals,
 * marching-squares iso-contour sampling, and crisp vector SVG silhouette paths.
 */

import { pointsToSmoothSVGPath } from './svgUtils.js';

export const BUILTIN_SHAPES = [
  { id: 'rectangle', label: 'Rectangle' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'heart', label: 'Heart' },
  { id: 'apple', label: 'Apple' },
  { id: 'banana', label: 'Banana' },
  { id: 'dog', label: 'Dog' },
];

// ============================================================================
// Cubic Bezier & Polygon Sampling Helpers (Works in both Browser & Node!)
// ============================================================================

/**
 * Sample a closed sequence of cubic Bezier segments into a dense polygon.
 * Each command is [cp1x, cp1y, cp2x, cp2y, x, y] starting from `start = [x0, y0]`.
 */
function sampleClosedCubicBeziers(start, segs, stepsPerSeg = 18) {
  const poly = [];
  let x0 = start[0];
  let y0 = start[1];
  for (let s = 0; s < segs.length; s++) {
    const [c1x, c1y, c2x, c2y, x3, y3] = segs[s];
    for (let i = 0; i < stepsPerSeg; i++) {
      const t = i / stepsPerSeg;
      const mt = 1 - t;
      const mt2 = mt * mt;
      const t2 = t * t;
      const x = mt2 * mt * x0 + 3 * mt2 * t * c1x + 3 * mt * t2 * c2x + t2 * t * x3;
      const y = mt2 * mt * y0 + 3 * mt2 * t * c1y + 3 * mt * t2 * c2y + t2 * t * y3;
      poly.push({ x, y });
    }
    x0 = x3;
    y0 = y3;
  }
  return poly;
}

/**
 * Build normalized [0..1] x [0..1] polygon definitions for each built-in shape.
 * Proportions are tuned so shapes are iconic, bold, and generous enough for
 * multiple spaghetti strands to flow cleanly into every feature.
 */
function getBuiltinNormalizedPolygon(shapeId) {
  switch (shapeId) {
    case 'ellipse': {
      const pts = [];
      const N = 120;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2;
        pts.push({ x: 0.5 + 0.46 * Math.cos(a), y: 0.5 + 0.44 * Math.sin(a) });
      }
      return { poly: pts, aspect: 1.35, entryHint: [0.14, 0.20], exitHint: [0.86, 0.80] };
    }

    case 'heart': {
      // Classic smooth parametric heart, scaled cleanly to [0.05..0.95]
      const pts = [];
      const N = 140;
      for (let i = 0; i < N; i++) {
        const t = (i / N) * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
        pts.push({
          x: 0.5 + (hx / 36.0),
          y: 0.47 + (hy / 34.0),
        });
      }
      return { poly: pts, aspect: 1.08, entryHint: [0.22, 0.14], exitHint: [0.52, 0.94] };
    }

    case 'apple': {
      // Iconic plump apple with gentle top cleft, tapered dimpled base, and a bold leaf-crown
      const start = [0.50, 0.21];
      const segs = [
        // Right upper lobe
        [0.57, 0.12, 0.72, 0.11, 0.81, 0.20],
        // Right side sweeping down
        [0.92, 0.31, 0.93, 0.54, 0.85, 0.73],
        // Right bottom curve into base dimple
        [0.78, 0.88, 0.64, 0.95, 0.54, 0.90],
        // Subtle center bottom dimple
        [0.51, 0.88, 0.49, 0.88, 0.46, 0.90],
        // Left bottom curve
        [0.36, 0.95, 0.22, 0.88, 0.15, 0.73],
        // Left side sweeping up
        [0.07, 0.54, 0.08, 0.31, 0.19, 0.20],
        // Left upper lobe curving into top cleft
        [0.28, 0.11, 0.43, 0.12, 0.50, 0.21],
      ];
      const poly = sampleClosedCubicBeziers(start, segs, 22);
      return { poly, aspect: 1.0, entryHint: [0.20, 0.20], exitHint: [0.76, 0.86] };
    }

    case 'banana': {
      // Bold, thick sweeping crescent banana with classic rounded blunt tips
      const start = [0.16, 0.20];
      const segs = [
        // Top-left blunt stem tip
        [0.22, 0.15, 0.28, 0.18, 0.29, 0.26],
        // Inner concave curve sweeping down and right
        [0.32, 0.46, 0.48, 0.62, 0.76, 0.58],
        // Bottom-right blunt tip
        [0.86, 0.56, 0.94, 0.61, 0.91, 0.70],
        // Outer convex belly curving back left & up
        [0.83, 0.86, 0.54, 0.94, 0.31, 0.80],
        // Outer left curve back up to top-left tip
        [0.12, 0.67, 0.07, 0.40, 0.16, 0.20],
      ];
      const poly = sampleClosedCubicBeziers(start, segs, 28);
      return { poly, aspect: 1.25, entryHint: [0.18, 0.20], exitHint: [0.89, 0.66] };
    }

    case 'dog': {
      // Bold, charming side-profile standing dog (snout left, floppy ear, sturdy legs, perky tail right)
      // Every limb is generously proportioned so multiple spaghetti strands flow smoothly into legs/head/tail
      const start = [0.06, 0.34]; // Nose tip
      const segs = [
        // Top of snout -> forehead
        [0.06, 0.27, 0.14, 0.25, 0.20, 0.24],
        // Forehead -> top of head & perky rounded ear
        [0.23, 0.15, 0.29, 0.08, 0.34, 0.12],
        // Back of ear -> nape of neck
        [0.39, 0.16, 0.38, 0.26, 0.41, 0.31],
        // Strong straight-ish back toward rump
        [0.52, 0.33, 0.66, 0.32, 0.77, 0.32],
        // Perky curved tail rising up-right
        [0.83, 0.28, 0.89, 0.18, 0.94, 0.22],
        // Tail tip curving back down into rump
        [0.98, 0.26, 0.93, 0.38, 0.87, 0.44],
        // Rounded hind hip -> back of rear leg
        [0.91, 0.53, 0.90, 0.68, 0.88, 0.84],
        // Rear paw bottom
        [0.87, 0.91, 0.75, 0.92, 0.72, 0.85],
        // Inner rear leg rising into concave belly arch
        [0.70, 0.74, 0.71, 0.66, 0.67, 0.64],
        // Concave belly underside
        [0.58, 0.62, 0.48, 0.63, 0.42, 0.65],
        // Inner front leg descending to front paw
        [0.39, 0.68, 0.39, 0.77, 0.38, 0.85],
        // Front paw bottom
        [0.37, 0.92, 0.24, 0.92, 0.22, 0.85],
        // Front chest sweeping up to throat
        [0.20, 0.72, 0.21, 0.56, 0.22, 0.47],
        // Under-jaw back to nose
        [0.14, 0.46, 0.06, 0.43, 0.06, 0.34],
      ];
      const poly = sampleClosedCubicBeziers(start, segs, 16);
      return { poly, aspect: 1.28, entryHint: [0.06, 0.34], exitHint: [0.86, 0.86] };
    }

    default:
      return null;
  }
}

/**
 * Point-in-polygon ray casting test.
 */
function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > y) !== (yj > y)) &&
      (x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

// ============================================================================
// Felzenszwalb-Huttenlocher Exact Linear-Time 2D Euclidean Distance Transform
// ============================================================================

function edt1D(f, n, dOut, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;

  for (let q = 1; q < n; q++) {
    let s;
    while (true) {
      const r = v[k];
      s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * q - 2 * r);
      if (s <= z[k]) {
        k--;
      } else {
        break;
      }
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    const diff = q - r;
    dOut[q] = diff * diff + f[r];
  }
}

/**
 * Computes exact squared Euclidean distance from every cell to the nearest cell
 * where `isFeature(i)` is true. Returns Float32Array of Euclidean distances (in cells).
 */
function computeEDT2D(gw, gh, isFeature) {
  const INF = 1e12;
  const grid = new Float64Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    grid[i] = isFeature(i) ? 0 : INF;
  }

  const maxDim = Math.max(gw, gh);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  // Transform along columns
  for (let x = 0; x < gw; x++) {
    for (let y = 0; y < gh; y++) f[y] = grid[y * gw + x];
    edt1D(f, gh, d, v, z);
    for (let y = 0; y < gh; y++) grid[y * gw + x] = d[y];
  }

  // Transform along rows
  const out = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    const off = y * gw;
    for (let x = 0; x < gw; x++) f[x] = grid[off + x];
    edt1D(f, gw, d, v, z);
    for (let x = 0; x < gw; x++) out[off + x] = Math.sqrt(d[x]);
  }
  return out;
}

// ============================================================================
// Marching Squares Iso-Contour Extraction (for Border Anchors & Vector Outlines)
// ============================================================================

/**
 * Extract closed contour polylines where `sdfGrid == level` (in canvas coordinates).
 */
function extractContours(sdfGrid, gw, gh, cellX, cellY, level) {
  const segs = [];

  function interp(x1, y1, v1, x2, y2, v2) {
    const denom = v2 - v1;
    const t = Math.abs(denom) < 1e-9 ? 0.5 : Math.max(0, Math.min(1, (level - v1) / denom));
    return {
      x: (x1 + (x2 - x1) * t) * cellX,
      y: (y1 + (y2 - y1) * t) * cellY,
    };
  }

  // Standard 16-case marching squares (inside = val <= level)
  for (let y = 0; y < gh - 1; y++) {
    const r0 = y * gw;
    const r1 = (y + 1) * gw;
    for (let x = 0; x < gw - 1; x++) {
      const v0 = sdfGrid[r0 + x];         // TL
      const v1 = sdfGrid[r0 + x + 1];     // TR
      const v2 = sdfGrid[r1 + x + 1];     // BR
      const v3 = sdfGrid[r1 + x];         // BL

      const b0 = v0 <= level ? 8 : 0;
      const b1 = v1 <= level ? 4 : 0;
      const b2 = v2 <= level ? 2 : 0;
      const b3 = v3 <= level ? 1 : 0;
      const code = b0 | b1 | b2 | b3;
      if (code === 0 || code === 15) continue;

      const top = () => interp(x, y, v0, x + 1, y, v1);
      const right = () => interp(x + 1, y, v1, x + 1, y + 1, v2);
      const bottom = () => interp(x, y + 1, v3, x + 1, y + 1, v2);
      const left = () => interp(x, y, v0, x, y + 1, v3);

      switch (code) {
        case 1: case 14: segs.push([left(), bottom()]); break;
        case 2: case 13: segs.push([bottom(), right()]); break;
        case 3: case 12: segs.push([left(), right()]); break;
        case 4: case 11: segs.push([top(), right()]); break;
        case 5: {
          const avg = 0.25 * (v0 + v1 + v2 + v3);
          if (avg <= level) {
            segs.push([left(), top()]);
            segs.push([bottom(), right()]);
          } else {
            segs.push([left(), bottom()]);
            segs.push([top(), right()]);
          }
          break;
        }
        case 6: case 9: segs.push([top(), bottom()]); break;
        case 7: case 8: segs.push([left(), top()]); break;
        case 10: {
          const avg = 0.25 * (v0 + v1 + v2 + v3);
          if (avg <= level) {
            segs.push([left(), bottom()]);
            segs.push([top(), right()]);
          } else {
            segs.push([left(), top()]);
            segs.push([bottom(), right()]);
          }
          break;
        }
      }
    }
  }

  if (segs.length === 0) return [];

  // Chain segments into ordered polylines using quantized endpoint map
  const keyOf = (p) => `${Math.round(p.x * 20)},${Math.round(p.y * 20)}`;
  const adj = new Map();
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i];
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (ka === kb) continue;
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka).push({ idx: i, to: b, toKey: kb });
    adj.get(kb).push({ idx: i, to: a, toKey: ka });
  }

  const used = new Uint8Array(segs.length);
  const loops = [];

  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const [a, b] = segs[i];
    const loop = [a, b];
    let curKey = keyOf(b);

    while (true) {
      const nbs = adj.get(curKey);
      let nextEdge = null;
      if (nbs) {
        for (let k = 0; k < nbs.length; k++) {
          if (!used[nbs[k].idx]) {
            nextEdge = nbs[k];
            break;
          }
        }
      }
      if (!nextEdge) break;
      used[nextEdge.idx] = 1;
      loop.push(nextEdge.to);
      curKey = nextEdge.toKey;
    }

    if (loop.length >= 6) {
      loops.push(loop);
    }
  }

  // Sort largest loop first
  loops.sort((a, b) => b.length - a.length);
  return loops;
}

/**
 * Resample a polyline loop at roughly uniform arc length `spacing`.
 */
function resampleLoop(loop, spacing) {
  let total = 0;
  for (let i = 1; i < loop.length; i++) {
    total += Math.hypot(loop[i].x - loop[i - 1].x, loop[i].y - loop[i - 1].y);
  }
  const count = Math.max(4, Math.round(total / spacing));
  const step = total / count;
  const out = [];
  let acc = 0;
  let nextTarget = 0;

  for (let i = 1; i < loop.length; i++) {
    const p0 = loop[i - 1];
    const p1 = loop[i];
    const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (segLen < 1e-6) continue;
    while (nextTarget <= acc + segLen && out.length < count) {
      const t = (nextTarget - acc) / segLen;
      out.push({
        x: p0.x + (p1.x - p0.x) * t,
        y: p0.y + (p1.y - p0.y) * t,
      });
      nextTarget += step;
    }
    acc += segLen;
  }
  return out;
}

function polygonSignedArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  }
  return a * 0.5;
}

/**
 * Build a smooth closed SVG path from a dense polygon (downsampled cleanly).
 * Optionally enforces winding order: desiredSign > 0 (CW in screen coords) or < 0 (CCW).
 */
function polygonToSVGPath(poly, step = 1, desiredSign = 0) {
  if (!poly || poly.length < 3) return '';
  let closed = [];
  for (let i = 0; i < poly.length; i += step) closed.push(poly[i]);
  if (desiredSign !== 0) {
    const area = polygonSignedArea(closed);
    if ((desiredSign > 0 && area < 0) || (desiredSign < 0 && area > 0)) {
      closed.reverse();
    }
  }
  closed.push(closed[0]);
  return pointsToSmoothSVGPath(closed, 1, 1 / 6) + ' Z';
}

// ============================================================================
// Core ShapeField Factory
// ============================================================================

/**
 * Fast analytic Rectangle ShapeField (exact compatibility with original rectangular mode).
 */
export function createRectangleShape(width, height) {
  function sdf(x, y) {
    // Negative inside [0, width] x [0, height], 0 on border, positive outside
    const dx = Math.max(-x, x - width);
    const dy = Math.max(-y, y - height);
    if (dx <= 0 && dy <= 0) {
      return Math.max(dx, dy); // negative distance to nearest edge
    }
    return Math.hypot(Math.max(0, dx), Math.max(0, dy));
  }

  function normal(x, y) {
    const dL = x;
    const dR = width - x;
    const dT = y;
    const dB = height - y;
    const m = Math.min(dL, dR, dT, dB);
    if (m === dL) return [-1, 0];
    if (m === dR) return [1, 0];
    if (m === dT) return [0, -1];
    return [0, 1];
  }

  function sampleContour(inset, spacing) {
    const pts = [];
    const x0 = inset, x1 = width - inset;
    const y0 = inset, y1 = height - inset;
    const nx = Math.max(2, Math.round((x1 - x0) / spacing));
    const ny = Math.max(2, Math.round((y1 - y0) / spacing));
    for (let i = 0; i < nx; i++) {
      const t = i / nx;
      pts.push({ x: x0 + (x1 - x0) * t, y: y0, nx: 0, ny: -1 });
      pts.push({ x: x1 - (x1 - x0) * t, y: y1, nx: 0, ny: 1 });
    }
    for (let i = 0; i < ny; i++) {
      const t = i / ny;
      pts.push({ x: x1, y: y0 + (y1 - y0) * t, nx: 1, ny: 0 });
      pts.push({ x: x0, y: y1 - (y1 - y0) * t, nx: -1, ny: 0 });
    }
    return pts;
  }

  return {
    id: 'rectangle',
    isRect: true,
    hasHoles: false,
    width,
    height,
    area: width * height,
    sdf,
    normal,
    isOuterBoundary: () => true,
    contains: (x, y, inset = 0) => sdf(x, y) <= -inset,
    clampInside(x, y, inset = 0) {
      return {
        x: Math.max(inset, Math.min(width - inset, x)),
        y: Math.max(inset, Math.min(height - inset, y)),
      };
    },
    sampleContour,
    outerSVGPath: `M 0 0 H ${width} V ${height} H 0 Z`,
    defaultEntryTarget: { x: 0, y: 0 },
    defaultExitTarget: { x: width, y: height },
    snapToBoundary(x, y, inset = 0) {
      const c = this.clampInside(x, y, inset);
      const dL = c.x - inset;
      const dR = width - inset - c.x;
      const dT = c.y - inset;
      const dB = height - inset - c.y;
      const m = Math.min(dL, dR, dT, dB);
      if (m === dL) return { x: inset, y: c.y };
      if (m === dR) return { x: width - inset, y: c.y };
      if (m === dT) return { x: c.x, y: inset };
      return { x: c.x, y: height - inset };
    },
  };
}

/**
 * Build a full SDF-backed ShapeField from a binary `insideMask` (Uint8Array of gw * gh)
 * plus optional exact SVG path and entry/exit hint points.
 * Automatically distinguishes the true outer perimeter from any interior holes!
 */
export function buildShapeFromMask(id, width, height, gw, gh, insideMask, outerSVGPathOverride = null, entryHint = null, exitHint = null) {
  const cellX = width / (gw - 1);
  const cellY = height / (gh - 1);
  const avgCell = 0.5 * (cellX + cellY);

  // Classify background (insideMask === 0) into TRUE EXTERIOR (reachable from grid border)
  // vs INTERIOR HOLES (enclosed pockets of 0s).
  const isExterior = new Uint8Array(gw * gh);
  const q = new Int32Array(gw * gh);
  let head = 0, tail = 0;

  const enqueueExt = (idx) => {
    if (!insideMask[idx] && !isExterior[idx]) {
      isExterior[idx] = 1;
      q[tail++] = idx;
    }
  };
  for (let x = 0; x < gw; x++) {
    enqueueExt(x);
    enqueueExt((gh - 1) * gw + x);
  }
  for (let y = 0; y < gh; y++) {
    enqueueExt(y * gw);
    enqueueExt(y * gw + gw - 1);
  }
  while (head < tail) {
    const u = q[head++];
    const ux = u % gw;
    const uy = (u - ux) / gw;
    if (ux > 0) enqueueExt(u - 1);
    if (ux < gw - 1) enqueueExt(u + 1);
    if (uy > 0) enqueueExt(u - gw);
    if (uy < gh - 1) enqueueExt(u + gw);
  }

  let holeCount = 0;
  const isHole = new Uint8Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    if (!insideMask[i] && !isExterior[i]) {
      isHole[i] = 1;
      holeCount++;
    }
  }
  const hasHoles = holeCount > 4;

  // Exact Euclidean distance transform inside and outside
  const dOut = computeEDT2D(gw, gh, (i) => insideMask[i] === 1);
  const dIn = computeEDT2D(gw, gh, (i) => insideMask[i] === 0);

  // If the shape has interior holes, also compute distance to true exterior vs holes
  // so we can tell in O(1) whether any boundary point lies on the outer rim or a hole rim!
  const dToExt = hasHoles ? computeEDT2D(gw, gh, (i) => isExterior[i] === 1) : null;
  const dToHole = hasHoles ? computeEDT2D(gw, gh, (i) => isHole[i] === 1) : null;

  const sdfGrid = new Float32Array(gw * gh);
  let insideCount = 0;
  for (let i = 0; i < gw * gh; i++) {
    if (insideMask[i]) {
      sdfGrid[i] = -(dIn[i] - 0.5) * avgCell;
      insideCount++;
    } else {
      sdfGrid[i] = (dOut[i] - 0.5) * avgCell;
    }
  }

  const area = Math.max(100, insideCount * cellX * cellY);

  function sampleGrid(grid, x, y) {
    const gx = Math.max(0, Math.min(gw - 1.001, x / cellX));
    const gy = Math.max(0, Math.min(gh - 1.001, y / cellY));
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const tx = gx - x0;
    const ty = gy - y0;
    const r0 = y0 * gw + x0;
    const r1 = (y0 + 1) * gw + x0;
    const a = grid[r0] * (1 - tx) + grid[r0 + 1] * tx;
    const b = grid[r1] * (1 - tx) + grid[r1 + 1] * tx;
    return a * (1 - ty) + b * ty;
  }

  /**
   * Returns true if (x, y) is closer to the true outer silhouette than to any interior hole.
   */
  function isOuterBoundary(x, y) {
    if (!hasHoles) return true;
    return sampleGrid(dToExt, x, y) <= sampleGrid(dToHole, x, y);
  }

  function sdf(x, y) {
    const gx = x / cellX;
    const gy = y / cellY;
    if (gx < 0 || gx > gw - 1 || gy < 0 || gy > gh - 1) {
      const cx = Math.max(0, Math.min(width, x));
      const cy = Math.max(0, Math.min(height, y));
      const edgeSdf = sdf(cx, cy);
      return Math.max(0, edgeSdf) + Math.hypot(x - cx, y - cy);
    }
    const x0 = Math.min(gw - 2, Math.floor(gx));
    const y0 = Math.min(gh - 2, Math.floor(gy));
    const tx = gx - x0;
    const ty = gy - y0;
    const r0 = y0 * gw + x0;
    const r1 = (y0 + 1) * gw + x0;
    const a = sdfGrid[r0] * (1 - tx) + sdfGrid[r0 + 1] * tx;
    const b = sdfGrid[r1] * (1 - tx) + sdfGrid[r1 + 1] * tx;
    return a * (1 - ty) + b * ty;
  }

  function normal(x, y) {
    const eps = avgCell;
    const dx = sdf(x + eps, y) - sdf(x - eps, y);
    const dy = sdf(x, y + eps) - sdf(x, y - eps);
    const len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  }

  function clampInside(x, y, inset = 0) {
    let cx = Math.max(2, Math.min(width - 2, x));
    let cy = Math.max(2, Math.min(height - 2, y));
    for (let iter = 0; iter < 3; iter++) {
      const d = sdf(cx, cy);
      if (d <= -inset) break;
      const [nx, ny] = normal(cx, cy);
      const push = (d + inset) + 0.3;
      cx = Math.max(2, Math.min(width - 2, cx - nx * push));
      cy = Math.max(2, Math.min(height - 2, cy - ny * push));
    }
    return { x: cx, y: cy };
  }

  function sampleContour(inset, spacing) {
    const loops = extractContours(sdfGrid, gw, gh, cellX, cellY, -inset);
    const out = [];
    for (let l = 0; l < loops.length; l++) {
      const resampled = resampleLoop(loops[l], spacing);
      for (let i = 0; i < resampled.length; i++) {
        const p = resampled[i];
        const [nx, ny] = normal(p.x, p.y);
        out.push({ x: p.x, y: p.y, nx, ny });
      }
    }
    return out;
  }

  // Build crisp SVG silhouette path (outer perimeter CW + interior holes CCW, rendered with evenodd)
  let outerSVGPath = outerSVGPathOverride;
  if (!outerSVGPath) {
    const outerLoops = extractContours(sdfGrid, gw, gh, cellX, cellY, 0);
    outerSVGPath = outerLoops
      .map((loop, idx) => {
        const resampled = resampleLoop(loop, Math.max(4, avgCell * 2.2));
        // Largest loop (idx 0) is the outer perimeter (+1); secondary loops are holes (-1)
        return polygonToSVGPath(resampled, 1, idx === 0 ? 1 : -1);
      })
      .join(' ');
  }

  // Determine default top-left-ish entry and bottom-right-ish exit on the outer perimeter
  const outerPts = sampleContour(0, Math.max(8, avgCell * 3));
  let defaultEntryTarget = { x: width * 0.2, y: height * 0.2 };
  let defaultExitTarget = { x: width * 0.8, y: height * 0.8 };

  if (outerPts.length > 0) {
    const ex = entryHint ? entryHint[0] : 0;
    const ey = entryHint ? entryHint[1] : 0;
    const ox = exitHint ? exitHint[0] : width;
    const oy = exitHint ? exitHint[1] : height;

    let bestIn = outerPts[0], bestInD = Infinity;
    let bestOut = outerPts[0], bestOutD = Infinity;
    for (let i = 0; i < outerPts.length; i++) {
      const p = outerPts[i];
      if (!isOuterBoundary(p.x, p.y)) continue; // Default corners always sit on outer perimeter
      const di = Math.hypot(p.x - ex, p.y - ey);
      if (di < bestInD) { bestInD = di; bestIn = p; }
      const do_ = Math.hypot(p.x - ox, p.y - oy);
      if (do_ < bestOutD) { bestOutD = do_; bestOut = p; }
    }
    defaultEntryTarget = { x: bestIn.x, y: bestIn.y };
    defaultExitTarget = { x: bestOut.x, y: bestOut.y };
  }

  return {
    id,
    isRect: false,
    hasHoles,
    width,
    height,
    area,
    sdf,
    normal,
    isOuterBoundary,
    contains: (x, y, inset = 0) => sdf(x, y) <= -inset,
    clampInside,
    sampleContour,
    outerSVGPath,
    defaultEntryTarget,
    defaultExitTarget,
    snapToBoundary(x, y, inset = 0, outerOnly = false) {
      const pts = sampleContour(inset, Math.max(6, avgCell * 2.5));
      if (pts.length === 0) return clampInside(x, y, inset);
      let best = null, bestD = Infinity;
      for (let i = 0; i < pts.length; i++) {
        if (outerOnly && !isOuterBoundary(pts[i].x, pts[i].y)) continue;
        const d = (pts[i].x - x) ** 2 + (pts[i].y - y) ** 2;
        if (d < bestD) { bestD = d; best = pts[i]; }
      }
      return best ? { x: best.x, y: best.y } : { x: pts[0].x, y: pts[0].y };
    },
  };
}

/**
 * Create a built-in ShapeField fitted cleanly into (width x height) with a small outer pad.
 */
export function createBuiltinShape(shapeId, width, height) {
  if (!shapeId || shapeId === 'rectangle') {
    return createRectangleShape(width, height);
  }

  const def = getBuiltinNormalizedPolygon(shapeId);
  if (!def) return createRectangleShape(width, height);

  // Normalize polygon tightly to its actual bounding box, preserving true aspect ratio
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < def.poly.length; i++) {
    const p = def.poly[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const polyW = Math.max(1e-6, maxX - minX);
  const polyH = Math.max(1e-6, maxY - minY);
  const trueAspect = (polyW * (def.aspect || 1.0)) / polyH;

  // Fit shape boldly inside canvas with clean padding (~3.5% margin)
  const pad = Math.min(width, height) * 0.035;
  const availW = width - 2 * pad;
  const availH = height - 2 * pad;

  let drawW, drawH;
  if (availW / availH > trueAspect) {
    drawH = availH;
    drawW = drawH * trueAspect;
  } else {
    drawW = availW;
    drawH = drawW / trueAspect;
  }
  const offX = (width - drawW) * 0.5;
  const offY = (height - drawH) * 0.5;

  const mapPt = (px, py) => ({
    x: offX + ((px - minX) / polyW) * drawW,
    y: offY + ((py - minY) / polyH) * drawH,
  });

  const canvasPoly = def.poly.map((p) => mapPt(p.x, p.y));

  // Rasterize onto a clean SDF grid (~260px on long axis -> < 4 ms EDT!)
  const maxGrid = 260;
  const scale = maxGrid / Math.max(width, height);
  const gw = Math.max(64, Math.round(width * scale));
  const gh = Math.max(64, Math.round(height * scale));
  const cellX = width / (gw - 1);
  const cellY = height / (gh - 1);

  const mask = new Uint8Array(gw * gh);
  for (let y = 1; y < gh - 1; y++) {
    const py = y * cellY;
    const row = y * gw;
    for (let x = 1; x < gw - 1; x++) {
      const px = x * cellX;
      if (pointInPolygon(px, py, canvasPoly)) {
        mask[row + x] = 1;
      }
    }
  }

  const exactSVGPath = polygonToSVGPath(canvasPoly, 2);
  const entryHint = def.entryHint
    ? (() => { const p = mapPt(def.entryHint[0], def.entryHint[1]); return [p.x, p.y]; })()
    : null;
  const exitHint = def.exitHint
    ? (() => { const p = mapPt(def.exitHint[0], def.exitHint[1]); return [p.x, p.y]; })()
    : null;

  return buildShapeFromMask(shapeId, width, height, gw, gh, mask, exactSVGPath, entryHint, exitHint);
}

/**
 * Browser-only: Create a ShapeField from any uploaded Image or SVG Data URL / Blob URL.
 * Automatically detects transparent-background shapes vs dark-on-light or light-on-dark silhouettes.
 */
export function createShapeFromImage(imgElement, width, height, label = 'custom') {
  const maxGrid = 260;
  const scale = maxGrid / Math.max(width, height);
  const gw = Math.max(64, Math.round(width * scale));
  const gh = Math.max(64, Math.round(height * scale));

  const imgW = imgElement.naturalWidth || imgElement.width || 100;
  const imgH = imgElement.naturalHeight || imgElement.height || 100;

  const canvas = document.createElement('canvas');
  canvas.width = gw;
  canvas.height = gh;
  const ctx = canvas.getContext('2d');

  // Helper: extract largest 4-connected foreground component + its pixel bounding box
  function keepLargestComponent(mask) {
    const comp = new Int32Array(gw * gh).fill(-1);
    let bestCid = -1;
    let bestSize = 0;
    let nextCid = 0;
    const q = new Int32Array(gw * gh);

    for (let i = 0; i < gw * gh; i++) {
      if (!mask[i] || comp[i] !== -1) continue;
      const cid = nextCid++;
      let head = 0, tail = 0;
      q[tail++] = i;
      comp[i] = cid;
      while (head < tail) {
        const u = q[head++];
        const ux = u % gw;
        const uy = (u - ux) / gw;
        if (ux > 1 && mask[u - 1] && comp[u - 1] === -1) { comp[u - 1] = cid; q[tail++] = u - 1; }
        if (ux < gw - 2 && mask[u + 1] && comp[u + 1] === -1) { comp[u + 1] = cid; q[tail++] = u + 1; }
        if (uy > 1 && mask[u - gw] && comp[u - gw] === -1) { comp[u - gw] = cid; q[tail++] = u - gw; }
        if (uy < gh - 2 && mask[u + gw] && comp[u + gw] === -1) { comp[u + gw] = cid; q[tail++] = u + gw; }
      }
      if (tail > bestSize) {
        bestSize = tail;
        bestCid = cid;
      }
    }

    let minX = gw, maxX = -1, minY = gh, maxY = -1;
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      for (let x = 0; x < gw; x++) {
        const idx = row + x;
        if (mask[idx]) {
          if (comp[idx] === bestCid) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          } else {
            mask[idx] = 0;
          }
        }
      }
    }
    return { bestSize, minX, maxX, minY, maxY };
  }

  // =========================================================================
  // PASS 1: Detect transparency / polarity & locate the main shape's tight bbox
  // =========================================================================
  ctx.clearRect(0, 0, gw, gh);
  const pad1 = 4;
  const fit1 = Math.min((gw - 2 * pad1) / imgW, (gh - 2 * pad1) / imgH);
  const dw1 = imgW * fit1;
  const dh1 = imgH * fit1;
  const ox1 = (gw - dw1) * 0.5;
  const oy1 = (gh - dh1) * 0.5;

  ctx.drawImage(imgElement, ox1, oy1, dw1, dh1);
  const data1 = ctx.getImageData(0, 0, gw, gh).data;

  const ix0 = Math.max(1, Math.ceil(ox1));
  const iy0 = Math.max(1, Math.ceil(oy1));
  const ix1 = Math.min(gw - 2, Math.floor(ox1 + dw1) - 1);
  const iy1 = Math.min(gh - 2, Math.floor(oy1 + dh1) - 1);
  const imgArea = Math.max(1, (ix1 - ix0 + 1) * (iy1 - iy0 + 1));

  let opaqueInside = 0;
  let transparentInside = 0;
  for (let y = iy0; y <= iy1; y++) {
    const row = y * gw;
    for (let x = ix0; x <= ix1; x++) {
      if (data1[(row + x) * 4 + 3] > 128) opaqueInside++;
      else transparentInside++;
    }
  }

  const useAlpha = transparentInside > imgArea * 0.08 && opaqueInside > imgArea * 0.04;
  let bgIsLight = true;
  let midThresh = 128;

  if (!useAlpha) {
    let borderLum = 0;
    let borderSamples = 0;
    let minLum = 255;
    let maxLum = 0;

    const sampleBorder = (x, y) => {
      const off = (y * gw + x) * 4;
      if (data1[off + 3] <= 128) return;
      borderLum += 0.299 * data1[off] + 0.587 * data1[off + 1] + 0.114 * data1[off + 2];
      borderSamples++;
    };
    for (let x = ix0; x <= ix1; x++) { sampleBorder(x, iy0); sampleBorder(x, iy1); }
    for (let y = iy0; y <= iy1; y++) { sampleBorder(ix0, y); sampleBorder(ix1, y); }

    for (let y = iy0; y <= iy1; y++) {
      const row = y * gw;
      for (let x = ix0; x <= ix1; x++) {
        const off = (row + x) * 4;
        if (data1[off + 3] <= 128) continue;
        const lum = 0.299 * data1[off] + 0.587 * data1[off + 1] + 0.114 * data1[off + 2];
        if (lum < minLum) minLum = lum;
        if (lum > maxLum) maxLum = lum;
      }
    }
    bgIsLight = (borderLum / Math.max(1, borderSamples)) > 128;
    midThresh = 0.5 * (minLum + maxLum);
  }

  function buildMaskFromPixels(data, x0, y0, x1, y1) {
    const m = new Uint8Array(gw * gh);
    if (useAlpha) {
      for (let y = y0; y <= y1; y++) {
        const row = y * gw;
        for (let x = x0; x <= x1; x++) {
          const idx = row + x;
          if (data[idx * 4 + 3] > 128) m[idx] = 1;
        }
      }
    } else {
      for (let y = y0; y <= y1; y++) {
        const row = y * gw;
        for (let x = x0; x <= x1; x++) {
          const idx = row + x;
          const off = idx * 4;
          if (data[off + 3] <= 128) continue;
          const lum = 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
          if (bgIsLight ? lum < midThresh : lum > midThresh) m[idx] = 1;
        }
      }
    }
    return m;
  }

  const mask1 = buildMaskFromPixels(data1, ix0, iy0, ix1, iy1);
  const comp1 = keepLargestComponent(mask1);
  if (comp1.bestSize < 40) {
    return createRectangleShape(width, height);
  }

  // =========================================================================
  // PASS 2: Crop tightly to the main shape's bounding box in source-image coords
  //         and re-render at full canvas resolution (preserving aspect ratio!)
  // =========================================================================
  const srcX = Math.max(0, ((comp1.minX - 1) - ox1) / fit1);
  const srcY = Math.max(0, ((comp1.minY - 1) - oy1) / fit1);
  const srcX2 = Math.min(imgW, ((comp1.maxX + 2) - ox1) / fit1);
  const srcY2 = Math.min(imgH, ((comp1.maxY + 2) - oy1) / fit1);
  const srcW = Math.max(1, srcX2 - srcX);
  const srcH = Math.max(1, srcY2 - srcY);

  // Fill canvas boldly (~87% of canvas, leaving clean breathing room for IN/OUT badges)
  const pad2 = Math.max(4, Math.round(Math.min(gw, gh) * 0.065));
  const availW2 = gw - 2 * pad2;
  const availH2 = gh - 2 * pad2;
  const fit2 = Math.min(availW2 / srcW, availH2 / srcH);
  const dw2 = srcW * fit2;
  const dh2 = srcH * fit2;
  const ox2 = (gw - dw2) * 0.5;
  const oy2 = (gh - dh2) * 0.5;

  ctx.clearRect(0, 0, gw, gh);
  ctx.drawImage(imgElement, srcX, srcY, srcW, srcH, ox2, oy2, dw2, dh2);
  const data2 = ctx.getImageData(0, 0, gw, gh).data;

  const jx0 = Math.max(1, Math.floor(ox2));
  const jy0 = Math.max(1, Math.floor(oy2));
  const jx1 = Math.min(gw - 2, Math.ceil(ox2 + dw2) - 1);
  const jy1 = Math.min(gh - 2, Math.ceil(oy2 + dh2) - 1);

  const mask2 = buildMaskFromPixels(data2, jx0, jy0, jx1, jy1);
  const comp2 = keepLargestComponent(mask2);
  if (comp2.bestSize < 40) {
    return buildShapeFromMask(label, width, height, gw, gh, mask1, null, null, null);
  }

  return buildShapeFromMask(label, width, height, gw, gh, mask2, null, null, null);
}

/**
 * Helper: find a smooth interior centerline path between two points inside `shape`
 * using BFS on a coarse SDF grid (used by Algorithm #3 for concave shapes like banana/dog).
 */
export function findInteriorPath(shape, startPt, endPt, inset, stepPx) {
  const gw = Math.max(24, Math.min(120, Math.round(shape.width / stepPx)));
  const gh = Math.max(24, Math.min(120, Math.round(shape.height / stepPx)));
  const cx = shape.width / (gw - 1);
  const cy = shape.height / (gh - 1);

  const passable = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (shape.sdf(x * cx, y * cy) <= -inset * 0.85) {
        passable[y * gw + x] = 1;
      }
    }
  }

  function nearestPassable(pt) {
    let best = -1, bestD = Infinity;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const idx = y * gw + x;
        if (!passable[idx]) continue;
        const d = (x * cx - pt.x) ** 2 + (y * cy - pt.y) ** 2;
        if (d < bestD) { bestD = d; best = idx; }
      }
    }
    return best;
  }

  const sIdx = nearestPassable(startPt);
  const eIdx = nearestPassable(endPt);
  if (sIdx === -1 || eIdx === -1) return [startPt, endPt];

  const parent = new Int32Array(gw * gh).fill(-1);
  const visited = new Uint8Array(gw * gh);
  const q = [sIdx];
  visited[sIdx] = 1;
  let head = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

  while (head < q.length) {
    const u = q[head++];
    if (u === eIdx) break;
    const ux = u % gw;
    const uy = (u - ux) / gw;
    for (let d = 0; d < dirs.length; d++) {
      const nx = ux + dirs[d][0];
      const ny = uy + dirs[d][1];
      if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) continue;
      const v = ny * gw + nx;
      if (!passable[v] || visited[v]) continue;
      visited[v] = 1;
      parent[v] = u;
      q.push(v);
    }
  }

  if (!visited[eIdx]) return [startPt, endPt];

  const raw = [];
  let cur = eIdx;
  while (cur !== -1) {
    const x = cur % gw;
    const y = (cur - x) / gw;
    raw.push({ x: x * cx, y: y * cy });
    cur = parent[cur];
  }
  raw.reverse();
  raw[0] = startPt;
  raw[raw.length - 1] = endPt;

  // Lightly smooth the interior centerline while staying inside shape
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 1; i < raw.length - 1; i++) {
      const mx = (raw[i - 1].x + raw[i + 1].x) * 0.5;
      const my = (raw[i - 1].y + raw[i + 1].y) * 0.5;
      const nx = raw[i].x + (mx - raw[i].x) * 0.45;
      const ny = raw[i].y + (my - raw[i].y) * 0.45;
      if (shape.sdf(nx, ny) <= -inset) {
        raw[i].x = nx;
        raw[i].y = ny;
      }
    }
  }
  return raw;
}
