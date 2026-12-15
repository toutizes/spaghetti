/**
 * Shared tree/path utilities and smooth SVG path conversion.
 *
 * A maze result object shared across algorithms has:
 * {
 *   width: number,
 *   height: number,
 *   pathWidth: number,
 *   wallRatio: number,
 *   nodes: Array<{ id, x, y, parent, branchId, ... }>,
 *   branches: Array<Array<number>>, // ordered node IDs per branch (first node may be fork parent)
 *   entranceId: number,
 *   exitId: number,
 *   solutionNodeIds: Array<number>, // ordered node IDs from entrance to exit
 *   stats: { ... }
 * }
 */

/**
 * Convert an array of {x, y} points into a smooth SVG path `d` string
 * using Catmull-Rom -> Cubic Bezier conversion.
 * Subsamples dense polylines so SVGs stay compact and silky smooth.
 */
export function pointsToSmoothSVGPath(points, subsample = 2, tension = 1 / 6) {
  if (!points || points.length === 0) return '';
  if (points.length === 1) {
    return `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;
  }

  // Subsample while always preserving exact first and last points
  const pts = [];
  if (subsample <= 1 || points.length <= 4) {
    for (let i = 0; i < points.length; i++) pts.push(points[i]);
  } else {
    pts.push(points[0]);
    for (let i = subsample; i < points.length - 1; i += subsample) {
      pts.push(points[i]);
    }
    pts.push(points[points.length - 1]);
  }

  if (pts.length === 2) {
    return `M ${fmt(pts[0].x)} ${fmt(pts[0].y)} L ${fmt(pts[1].x)} ${fmt(pts[1].y)}`;
  }

  // Catmull-Rom to cubic Bezier with configurable tension (1/6 = standard Catmull-Rom)
  let d = `M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = i === 0 ? pts[0] : pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = i + 2 < pts.length ? pts[i + 2] : pts[pts.length - 1];

    const c1x = p1.x + (p2.x - p0.x) * tension;
    const c1y = p1.y + (p2.y - p0.y) * tension;
    const c2x = p2.x - (p3.x - p1.x) * tension;
    const c2y = p2.y - (p3.y - p1.y) * tension;

    d += ` C ${fmt(c1x)} ${fmt(c1y)}, ${fmt(c2x)} ${fmt(c2y)}, ${fmt(p2.x)} ${fmt(p2.y)}`;
  }
  return d;
}

function fmt(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Trace the unique path in the tree from entranceId to exitId.
 */
export function extractSolutionPath(nodes, entranceId, exitId) {
  if (entranceId == null || exitId == null || !nodes[exitId]) return [];
  const path = [];
  const visited = new Set();
  let cur = exitId;
  while (cur != null && !visited.has(cur)) {
    visited.add(cur);
    path.push(cur);
    if (cur === entranceId) break;
    cur = nodes[cur].parent;
  }
  path.reverse();
  return path;
}

/**
 * Compute polyline arc length for an array of node IDs.
 */
export function computePathLength(nodes, nodeIds) {
  let len = 0;
  for (let i = 1; i < nodeIds.length; i++) {
    const a = nodes[nodeIds[i - 1]];
    const b = nodes[nodeIds[i]];
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return len;
}

/**
 * Compute collision-free positions for the IN and OUT badges so neither badge ever
 * overlaps the maze silhouette (even in deep concave notches like pine-tree branches)
 * nor overlaps the other badge (even when Tricky Pair places IN and OUT close together).
 *
 * Returns { inLabel, outLabel }, each:
 *   { x, y, anchorX, anchorY, dist, needsLeader } in SVG coordinates.
 */
export function computeSmartLabelPositions(maze, shape) {
  const { width, height, nodes, entranceId, exitId } = maze;
  const k = Math.max(width, height) / 800;
  const hw = 28 * k; // half-width of badge in SVG px (fits IN/OUT & ENTRÉE/SORTIE)
  const hh = 13 * k; // half-height of badge in SVG px
  const padSdf = 6 * k; // minimum clearance outside silhouette

  function getDoorwayInfo(endNodeId) {
    const endN = nodes[endNodeId];
    if (!endN) return null;
    let cur = endNodeId;
    let inN = endN;
    const seen = new Set([cur]);
    for (let hop = 0; hop < 10; hop++) {
      const nd = nodes[cur];
      const nextId = (nd.parent != null && !seen.has(nd.parent))
        ? nd.parent
        : nd.children.find((c) => !seen.has(c));
      if (nextId == null) break;
      seen.add(nextId);
      cur = nextId;
      inN = nodes[cur];
      if (shape.sdf(inN.x, inN.y) <= -5) break;
    }

    const dx = endN.x - inN.x;
    const dy = endN.y - inN.y;
    const dlen = Math.hypot(dx, dy) || 1;
    const [snx, sny] = shape.normal(endN.x, endN.y);
    let ux = dx / dlen + snx * 0.45;
    let uy = dy / dlen + sny * 0.45;
    const ulen = Math.hypot(ux, uy) || 1;
    ux /= ulen;
    uy /= ulen;

    // Anchor right on the outer edge of the opening (sdf ~ 1)
    let ax = endN.x;
    let ay = endN.y;
    if (shape.sdf(ax, ay) < 0) {
      ax += ux * (-shape.sdf(ax, ay) + 1);
      ay += uy * (-shape.sdf(ax, ay) + 1);
    }

    return { ax, ay, ux, uy, baseAngle: Math.atan2(uy, ux) };
  }

  function isClearOfOther(cx, cy, other) {
    if (!other) return true;
    return Math.abs(cx - other.x) >= hw * 2 + 8 * k || Math.abs(cy - other.y) >= hh * 2 + 6 * k;
  }

  function minBoxSdf(cx, cy) {
    // Check center, 4 corners, and 4 edge midpoints of the badge rectangle
    const pts = [
      [cx, cy],
      [cx - hw, cy - hh], [cx + hw, cy - hh],
      [cx - hw, cy + hh], [cx + hw, cy + hh],
      [cx, cy - hh], [cx, cy + hh],
      [cx - hw, cy], [cx + hw, cy],
    ];
    let minD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = shape.sdf(pts[i][0], pts[i][1]);
      if (d < minD) minD = d;
    }
    return minD;
  }

  function placeOne(info, other) {
    if (!info) return null;
    const { ax, ay, baseAngle } = info;

    // Dedicated exact 4-edge placement for rectangles: always centered cleanly outside
    // the exact opening edge (left/right/top/bottom) with zero diagonal drift or border overlap!
    if (shape.isRect) {
      const dL = Math.abs(ax);
      const dR = Math.abs(width - ax);
      const dT = Math.abs(ay);
      const dB = Math.abs(height - ay);
      const m = Math.min(dL, dR, dT, dB);
      const rectGap = 7 * k;
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

      let cx, cy;
      let horizEdge = false;
      if (m === dL) {
        cx = -(rectGap + hw);
        cy = clamp(ay, hh, height - hh);
      } else if (m === dR) {
        cx = width + rectGap + hw;
        cy = clamp(ay, hh, height - hh);
      } else if (m === dT) {
        cx = clamp(ax, hw, width - hw);
        cy = -(rectGap + hh);
        horizEdge = true;
      } else {
        cx = clamp(ax, hw, width - hw);
        cy = height + rectGap + hh;
        horizEdge = true;
      }

      let shifted = false;
      if (!isClearOfOther(cx, cy, other)) {
        const step = horizEdge ? (hw * 2 + 12 * k) : (hh * 2 + 10 * k);
        const candidates = [step, -step, step * 1.6, -step * 1.6];
        for (let i = 0; i < candidates.length; i++) {
          const tx = horizEdge ? clamp(cx + candidates[i], hw, width - hw) : cx;
          const ty = horizEdge ? cy : clamp(cy + candidates[i], hh, height - hh);
          if (isClearOfOther(tx, ty, other)) {
            cx = tx;
            cy = ty;
            shifted = true;
            break;
          }
        }
      }

      return {
        x: cx,
        y: cy,
        anchorX: ax,
        anchorY: ay,
        dist: Math.hypot(cx - ax, cy - ay),
        needsLeader: shifted,
      };
    }

    const dists = [26, 36, 48, 62, 78, 96, 118, 146].map((d) => d * k);
    const angleSteps = [0, 0.25, -0.25, 0.52, -0.52, 0.85, -0.85, 1.22, -1.22, 1.6, -1.6, 2.1, -2.1];

    // Keep non-rect badges comfortably inside (or just grazing) the canvas bounds
    const boundPad = 14 * k;
    const minX = -boundPad + hw * 0.5;
    const maxX = width + boundPad - hw * 0.5;
    const minY = -boundPad + hh * 0.5;
    const maxY = height + boundPad - hh * 0.5;

    let best = null;
    let bestScore = Infinity;

    for (let di = 0; di < dists.length; di++) {
      const dist = dists[di];
      for (let ai = 0; ai < angleSteps.length; ai++) {
        const aOff = angleSteps[ai];
        const ang = baseAngle + aOff;
        const cx = ax + Math.cos(ang) * dist;
        const cy = ay + Math.sin(ang) * dist;

        if (cx < minX || cx > maxX || cy < minY || cy > maxY) continue;
        if (!isClearOfOther(cx, cy, other)) continue;

        const clearSdf = minBoxSdf(cx, cy);
        if (clearSdf < padSdf) continue;

        // Prefer close distance, aligned with outward normal, and generous clearance
        const score = dist + Math.abs(aOff) * 26 * k - Math.min(clearSdf, 24 * k) * 0.4;
        if (score < bestScore) {
          bestScore = score;
          best = {
            x: cx,
            y: cy,
            anchorX: ax,
            anchorY: ay,
            dist,
            needsLeader: dist > 44 * k || Math.abs(aOff) > 0.65,
          };
        }
      }
      // Once we find a clean spot at a close distance ring, stop searching far rings
      if (best && dist >= 38 * k) break;
    }

    if (best) return best;

    // Fallback: relax clearance slightly if a tiny hole or cramped corner couldn't fit padSdf
    const fallbackDist = 36 * k;
    const fx = ax + info.ux * fallbackDist;
    const fy = ay + info.uy * fallbackDist;
    return {
      x: fx,
      y: fy,
      anchorX: ax,
      anchorY: ay,
      dist: fallbackDist,
      needsLeader: false,
    };
  }

  const inInfo = getDoorwayInfo(entranceId);
  const outInfo = getDoorwayInfo(exitId);
  const inLabel = placeOne(inInfo, null);
  const outLabel = placeOne(outInfo, inLabel);

  return { inLabel, outLabel };
}

/**
 * Build a standalone clean black-and-white SVG string for download.
 * Supports Primal (fixed white path), Adaptive (smooth variable-width white path),
 * and Dual (fixed black walls, variable white path).
 */
export function buildStandaloneSVG(maze, options = {}) {
  const {
    showSolution = false,
    bgMode = 'silhouette',
    displayMode = 'primal',
    dualWalls = null,
    adaptiveRibbons = null,
  } = options;
  const {
    width,
    height,
    pathWidth,
    nodes,
    branches,
    solutionNodeIds,
    isRect = true,
    outerSVGPath = null,
    renderOptions = {},
  } = maze;
  const subsample = renderOptions.subsample ?? 2;
  const tension = renderOptions.tension ?? 1 / 6;
  const shapePath = outerSVGPath || `M 0 0 H ${width} V ${height} H 0 Z`;

  let solutionMarkup = '';
  if (showSolution && solutionNodeIds && solutionNodeIds.length >= 2) {
    const pts = solutionNodeIds.map(id => nodes[id]);
    const d = pointsToSmoothSVGPath(pts, subsample, tension);
    solutionMarkup = `\n  <path d="${d}" fill="none" stroke="#ff3b30" stroke-width="${fmt(pathWidth * 0.32)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.9" clip-path="url(#shape-clip)" />`;
  }

  // Dual mode: white variable-width corridors + crisp fixed-width black walls
  if (displayMode === 'dual' && dualWalls) {
    const { wallChains, entryOpening, exitOpening, wallWidth } = dualWalls;
    const wallPaths = wallChains
      .filter(c => c.length >= 2)
      .map(c => `    <path d="${pointsToSmoothSVGPath(c, 1, 0.14)}" />`)
      .join('\n');
    const outerBg = bgMode === 'black' ? '#000000' : '#ffffff';

    const doorClip = bgMode === 'black' ? ' clip-path="url(#shape-clip)"' : '';
    const doorW = pathWidth * 0.98;

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <clipPath id="shape-clip">
      <path d="${shapePath}" clip-rule="evenodd" />
    </clipPath>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" fill="${outerBg}" />
  <path d="${shapePath}" fill="#ffffff" fill-rule="evenodd" />
  <path d="${shapePath}" fill="none" stroke="#000000" stroke-width="${fmt(wallWidth * 2)}" stroke-linejoin="round" clip-path="url(#shape-clip)" />
  <g fill="none" stroke="#ffffff" stroke-width="${fmt(doorW)}" stroke-linecap="butt"${doorClip}>
    <line x1="${fmt(entryOpening.x0)}" y1="${fmt(entryOpening.y0)}" x2="${fmt(entryOpening.x1)}" y2="${fmt(entryOpening.y1)}" />
    <line x1="${fmt(exitOpening.x0)}" y1="${fmt(exitOpening.y0)}" x2="${fmt(exitOpening.x1)}" y2="${fmt(exitOpening.y1)}" />
  </g>
  <g fill="none" stroke="#000000" stroke-width="${fmt(wallWidth)}" stroke-linecap="round" stroke-linejoin="round" clip-path="url(#shape-clip)">
${wallPaths}
  </g>${solutionMarkup}
</svg>
`;
  }

  // Primal or Adaptive mode: white spaghetti paths on black silhouette/frame
  const useSilhouette = !isRect && outerSVGPath && bgMode !== 'black';
  const branchPaths = branches
    .filter(b => b.length >= 2)
    .map(b => {
      const pts = b.map(id => nodes[id]);
      const d = pointsToSmoothSVGPath(pts, subsample, tension);
      return `    <path d="${d}" />`;
    })
    .join('\n');

  let ribbonGroup = '';
  if (displayMode === 'adaptive' && adaptiveRibbons && adaptiveRibbons.ribbons.length > 0) {
    const ribbonPaths = adaptiveRibbons.ribbons
      .map(r => `    <path d="${r.d}" />`)
      .join('\n');
    const clipAttr = useSilhouette ? ' clip-path="url(#shape-clip)"' : '';
    ribbonGroup = `\n  <g fill="#ffffff" stroke="none"${clipAttr}>\n${ribbonPaths}\n  </g>`;
  }

  if (useSilhouette) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <clipPath id="shape-clip">
      <path d="${shapePath}" clip-rule="evenodd" />
    </clipPath>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />
  <path d="${shapePath}" fill="#000000" fill-rule="evenodd" />
  <g fill="none" stroke="#ffffff" stroke-width="${fmt(pathWidth)}" stroke-linecap="round" stroke-linejoin="round" clip-path="url(#shape-clip)">
${branchPaths}
  </g>${ribbonGroup}${solutionMarkup}
</svg>
`;
  }

  let primalSol = '';
  if (showSolution && solutionNodeIds && solutionNodeIds.length >= 2) {
    const pts = solutionNodeIds.map(id => nodes[id]);
    const d = pointsToSmoothSVGPath(pts, subsample, tension);
    primalSol = `\n  <path d="${d}" fill="none" stroke="#ff3b30" stroke-width="${fmt(pathWidth * 0.32)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.9" />`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#000000" />
  <g fill="none" stroke="#ffffff" stroke-width="${fmt(pathWidth)}" stroke-linecap="round" stroke-linejoin="round">
${branchPaths}
  </g>${ribbonGroup}${primalSol}
</svg>
`;
}
