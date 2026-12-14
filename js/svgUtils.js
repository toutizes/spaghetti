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

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <clipPath id="shape-clip">
      <path d="${shapePath}" clip-rule="evenodd" />
    </clipPath>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" fill="${outerBg}" />
  <path d="${shapePath}" fill="#ffffff" fill-rule="evenodd" />
  <g fill="none" stroke="#000000" stroke-width="${fmt(wallWidth)}" stroke-linecap="round" stroke-linejoin="round" clip-path="url(#shape-clip)">
${wallPaths}
  </g>
  <path d="${shapePath}" fill="none" stroke="#000000" stroke-width="${fmt(wallWidth * 2)}" stroke-linejoin="round" clip-path="url(#shape-clip)" />
  <g fill="none" stroke="#ffffff" stroke-width="${fmt(pathWidth)}" stroke-linecap="butt" clip-path="url(#shape-clip)">
    <line x1="${fmt(entryOpening.x0)}" y1="${fmt(entryOpening.y0)}" x2="${fmt(entryOpening.x1)}" y2="${fmt(entryOpening.y1)}" />
    <line x1="${fmt(exitOpening.x0)}" y1="${fmt(exitOpening.y0)}" x2="${fmt(exitOpening.x1)}" y2="${fmt(exitOpening.y1)}" />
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
