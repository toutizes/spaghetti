/**
 * Smooth Adaptive-Width Path Generator ("Inflated Spaghetti").
 *
 * Keeps the visual identity of white spaghetti paths on a black background, while
 * smoothly widening each path (independently on its left and right flanks!) into
 * adjacent black gaps so large black blobs shrink smoothly toward uniform wallWidth.
 *
 * Guarantees:
 *   1. Minimum half-width >= pathWidth / 2 everywhere; capped at (pathWidth / 2) * maxWiden.
 *   2. Exact clearance: two non-local facing flanks stay separated by >= wallWidth,
 *      and every flank stays at least wallWidth inside the outer shape silhouette.
 *   3. Smooth incremental widening: exact O(N) forward/backward Lipschitz min-envelope
 *      enforces |dr/ds| <= maxSlope along every strand (and across forks), followed by
 *      clearance-clamped 1D Gaussian smoothing so transitions are silky and organic.
 */

import { SpatialHash } from './spatialHash.js';
import { pointsToSmoothSVGPath } from './svgUtils.js';

function fmt(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Sample a Catmull-Rom Cubic Bezier spline (matching pointsToSmoothSVGPath) at
 * roughly uniform arc-length spacing `ds`.
 */
function sampleSmoothBranch(pts, subsample, tension, ds) {
  if (!pts || pts.length < 2) return [];

  // Match the exact subsampled control points used by pointsToSmoothSVGPath
  const ctrl = [];
  if (subsample <= 1 || pts.length <= 4) {
    for (let i = 0; i < pts.length; i++) ctrl.push(pts[i]);
  } else {
    ctrl.push(pts[0]);
    for (let i = subsample; i < pts.length - 1; i += subsample) ctrl.push(pts[i]);
    ctrl.push(pts[pts.length - 1]);
  }

  const out = [{ x: ctrl[0].x, y: ctrl[0].y, s: 0 }];
  let accS = 0;

  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = i === 0 ? ctrl[0] : ctrl[i - 1];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = i + 2 < ctrl.length ? ctrl[i + 2] : ctrl[ctrl.length - 1];

    const c1x = p1.x + (p2.x - p0.x) * tension;
    const c1y = p1.y + (p2.y - p0.y) * tension;
    const c2x = p2.x - (p3.x - p1.x) * tension;
    const c2y = p2.y - (p3.y - p1.y) * tension;

    const chord = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.max(1, Math.round(chord / ds));

    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const mt = 1 - t;
      const mt2 = mt * mt;
      const t2 = t * t;
      const x = mt2 * mt * p1.x + 3 * mt2 * t * c1x + 3 * mt * t2 * c2x + t2 * t * p2.x;
      const y = mt2 * mt * p1.y + 3 * mt2 * t * c1y + 3 * mt * t2 * c2y + t2 * t * p2.y;
      const d = Math.hypot(x - out[out.length - 1].x, y - out[out.length - 1].y);
      if (d > 0.15) {
        accS += d;
        out.push({ x, y, s: accS });
      }
    }
  }

  return out;
}

/**
 * Compute smooth adaptive left/right ribbon polygons for every branch of `maze`.
 *
 * Options:
 *   - maxWiden: maximum width multiplier relative to base pathWidth (default 1.9)
 *   - maxSlope: max |dr/ds| rate of half-width change along path (default 0.12 = very smooth)
 *
 * Returns:
 * {
 *   ribbons: Array<{ d: string, branchIdx: number }>,
 *   stats: { avgWidthRatio, maxWidthRatio, elapsedMs }
 * }
 */
export function buildAdaptiveRibbons(maze, shape, options = {}) {
  const t0 = performance.now();
  const maxWiden = options.maxWiden ?? 1.9;
  const maxSlope = options.maxSlope ?? 0.12;

  const {
    pathWidth,
    wallRatio,
    spacing: S,
    nodes,
    branches,
    entranceId,
    exitId,
    renderOptions = {},
  } = maze;
  const subsample = renderOptions.subsample ?? 2;
  const tension = renderOptions.tension ?? 1 / 6;

  const wallWidth = pathWidth * wallRatio;
  const rMin = pathWidth * 0.5;
  const rCap = rMin * Math.max(1.0, maxWiden);
  const ds = Math.max(2.2, Math.min(4.0, pathWidth * 0.36));

  // 1. Sample every branch smoothly and build a flat sample graph with tree connectivity
  const samples = []; // { id, x, y, s, branchIdx, localIdx, tx, ty, nx, ny, rL, rR, rLMax, rRMax, treeNbrs: number[] }
  const branchSamples = []; // Array<Array<sampleId>>
  const origNodeToSample = new Map(); // origNodeId -> sampleId (for linking forks across branches)

  for (let bIdx = 0; bIdx < branches.length; bIdx++) {
    const b = branches[bIdx];
    if (b.length < 2) {
      branchSamples.push([]);
      continue;
    }
    const pts = b.map((id) => nodes[id]);
    const sampled = sampleSmoothBranch(pts, subsample, tension, ds);
    const ids = [];

    for (let k = 0; k < sampled.length; k++) {
      const id = samples.length;
      const sp = sampled[k];
      samples.push({
        id,
        x: sp.x,
        y: sp.y,
        s: sp.s,
        branchIdx: bIdx,
        localIdx: k,
        tx: 1,
        ty: 0,
        nx: 0,
        ny: 1,
        rL: rMin,
        rR: rMin,
        rLMax: rCap,
        rRMax: rCap,
        treeNbrs: [],
      });
      ids.push(id);
      if (k > 0) {
        const prevId = ids[k - 1];
        samples[prevId].treeNbrs.push(id);
        samples[id].treeNbrs.push(prevId);
      }
    }

    // Link fork root (b[0]) to the existing sample on its parent branch so graph-distance
    // BFS smoothly exempts the immediate Y-junction neighborhood!
    if (ids.length > 0) {
      const startOrig = b[0];
      const existingRootSample = origNodeToSample.get(startOrig);
      if (existingRootSample !== undefined && existingRootSample !== ids[0]) {
        samples[existingRootSample].treeNbrs.push(ids[0]);
        samples[ids[0]].treeNbrs.push(existingRootSample);
      } else {
        origNodeToSample.set(startOrig, ids[0]);
      }

      // Also register intermediate original nodes on this branch for child forks
      if (b.length > 2) {
        let sScan = 0;
        for (let m = 1; m < b.length; m++) {
          const origId = b[m];
          if (origNodeToSample.has(origId)) continue;
          const np = nodes[origId];
          let bestS = ids[sScan];
          let bestD2 = Infinity;
          const searchEnd = Math.min(ids.length, sScan + Math.max(8, Math.ceil(ids.length / b.length) * 3));
          for (let q = sScan; q < searchEnd; q++) {
            const sp = samples[ids[q]];
            const d2 = (sp.x - np.x) ** 2 + (sp.y - np.y) ** 2;
            if (d2 < bestD2) { bestD2 = d2; bestS = ids[q]; sScan = q; }
          }
          origNodeToSample.set(origId, bestS);
        }
      }
    }

    branchSamples.push(ids);
  }

  const totalSamples = samples.length;
  if (totalSamples === 0) {
    return { ribbons: [], stats: { avgWidthRatio: 1, maxWidthRatio: 1, elapsedMs: 0 } };
  }

  // 2. Compute smooth unit tangents, left normals, and curvature caps (prevent inner-bend self-folding!)
  for (let bIdx = 0; bIdx < branchSamples.length; bIdx++) {
    const ids = branchSamples[bIdx];
    const m = ids.length;
    if (m < 2) continue;

    for (let k = 0; k < m; k++) {
      const curr = samples[ids[k]];
      const prev = samples[ids[Math.max(0, k - 1)]];
      const next = samples[ids[Math.min(m - 1, k + 1)]];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      curr.tx = dx / len;
      curr.ty = dy / len;
      curr.nx = -curr.ty; // Left normal
      curr.ny = curr.tx;
    }

    // Curvature cap: on the concave side of a tight bend, cap radius to <= 0.72 * R_curvature
    // so the offset boundary curve never folds back on itself
    for (let k = 1; k < m - 1; k++) {
      const prev = samples[ids[k - 1]];
      const curr = samples[ids[k]];
      const next = samples[ids[k + 1]];
      const v1x = curr.x - prev.x, v1y = curr.y - prev.y;
      const v2x = next.x - curr.x, v2y = next.y - curr.y;
      const l1 = Math.hypot(v1x, v1y) || 1;
      const l2 = Math.hypot(v2x, v2y) || 1;
      // Signed turn angle (positive = turning left -> left side is concave)
      const cross = (v1x * v2y - v1y * v2x) / (l1 * l2);
      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
      const dTheta = Math.atan2(cross, dot);
      const avgStep = 0.5 * (l1 + l2);
      const absTurn = Math.abs(dTheta);
      if (absTurn > 0.04) {
        const rCurv = avgStep / absTurn;
        const curvCap = Math.max(rMin, rCurv * 0.72);
        if (dTheta > 0) {
          curr.rLMax = Math.min(curr.rLMax, curvCap);
        } else {
          curr.rRMax = Math.min(curr.rRMax, curvCap);
        }
      }
    }
  }

  // 3. Border clearance cap (exact directional march against shape.sdf for left & right flanks!)
  const entPt = nodes[entranceId];
  const extPt = nodes[exitId];
  const doorProtectR2 = (S * 1.35) ** 2;

  for (let i = 0; i < totalSamples; i++) {
    const sp = samples[i];
    // Keep base width right at entrance & exit doorways so doorways stay crisp & standard width
    const dEnt2 = (sp.x - entPt.x) ** 2 + (sp.y - entPt.y) ** 2;
    const dExt2 = (sp.x - extPt.x) ** 2 + (sp.y - extPt.y) ** 2;
    if (dEnt2 < doorProtectR2 || dExt2 < doorProtectR2) {
      sp.rLMax = rMin;
      sp.rRMax = rMin;
      continue;
    }

    // Check left (+n) and right (-n) clearance to silhouette border (`sdf <= -wallWidth`)
    const centerSdf = shape.sdf(sp.x, sp.y);
    if (centerSdf > -rMin - wallWidth) {
      // Very close to border: check each side individually
      sp.rLMax = Math.min(sp.rLMax, findBorderRadius(sp.x, sp.y, sp.nx, sp.ny, rMin, sp.rLMax, wallWidth, shape));
      sp.rRMax = Math.min(sp.rRMax, findBorderRadius(sp.x, sp.y, -sp.nx, -sp.ny, rMin, sp.rRMax, wallWidth, shape));
    } else if (-centerSdf - wallWidth < rCap) {
      sp.rLMax = Math.min(sp.rLMax, findBorderRadius(sp.x, sp.y, sp.nx, sp.ny, rMin, sp.rLMax, wallWidth, shape));
      sp.rRMax = Math.min(sp.rRMax, findBorderRadius(sp.x, sp.y, -sp.nx, -sp.ny, rMin, sp.rRMax, wallWidth, shape));
    }
  }

  function findBorderRadius(x, y, dx, dy, rLow, rHigh, wallW, sh) {
    if (sh.sdf(x + dx * rHigh, y + dy * rHigh) <= -wallW) return rHigh;
    if (sh.sdf(x + dx * rLow, y + dy * rLow) > -wallW) return rLow;
    let lo = rLow;
    let hi = rHigh;
    for (let it = 0; it < 5; it++) {
      const mid = 0.5 * (lo + hi);
      if (sh.sdf(x + dx * mid, y + dy * mid) <= -wallW) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  // 4. Precompute non-local nearby neighbor lists via SpatialHash for fast iterative inflation
  const searchR = rCap * 2 + wallWidth + ds;
  const searchR2 = searchR * searchR;
  const hash = new SpatialHash(Math.max(8, searchR * 0.65));
  for (let i = 0; i < totalSamples; i++) {
    hash.insert(i, samples[i].x, samples[i].y);
  }

  // Exempt samples within `exemptHops` along the tree (same strand / immediate Y-junction)
  const exemptHops = Math.max(4, Math.ceil((S * 1.45) / ds));
  const visitStamp = new Int32Array(totalSamples);
  let curStamp = 0;

  // Store compact neighbor lists per sample: { j, d, affectsL, affectsR, jFacesL }
  const leftNbrs = new Array(totalSamples);
  const rightNbrs = new Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    const sp = samples[i];
    // Fast stamped BFS up to exemptHops along the tree
    curStamp++;
    visitStamp[i] = curStamp;
    let frontier = [i];
    for (let h = 0; h < exemptHops && frontier.length > 0; h++) {
      const next = [];
      for (let f = 0; f < frontier.length; f++) {
        const nbrs = samples[frontier[f]].treeNbrs;
        for (let k = 0; k < nbrs.length; k++) {
          const nb = nbrs[k];
          if (visitStamp[nb] !== curStamp) {
            visitStamp[nb] = curStamp;
            next.push(nb);
          }
        }
      }
      frontier = next;
    }

    const lList = [];
    const rList = [];

    hash.query(sp.x, sp.y, searchR, (j) => {
      if (visitStamp[j] === curStamp) return false;
      const sj = samples[j];
      const dx = sj.x - sp.x;
      const dy = sj.y - sp.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= searchR2 || d2 < 1e-6) return false;

      const d = Math.sqrt(d2);
      const invD = 1 / d;
      const ux = dx * invD;
      const uy = dy * invD;

      // Side of i facing j: dot(u, n_i) > 0 => left flank of i; < 0 => right flank of i
      const sideI = ux * sp.nx + uy * sp.ny;
      // Side of j facing i: dot(-u, n_j) > 0 => left flank of j; < 0 => right flank of j
      const sideJ = -(ux * sj.nx + uy * sj.ny);
      const jFacesL = sideJ >= 0 ? 1 : 0;

      // Slight angular overlap (-0.18) protects diagonal corners cleanly
      if (sideI >= -0.18) lList.push(j, d, jFacesL);
      if (sideI <= 0.18) rList.push(j, d, jFacesL);
      return false;
    });

    leftNbrs[i] = lList;
    rightNbrs[i] = rList;
  }

  // 5. Iterative Asymmetric Inflation + Exact Lipschitz Slope Limiter + Smoothing!
  //    - Every pass inflates into remaining slack while respecting neighbor flanks + wallWidth
  //    - Forward/backward min-envelope enforces |dr/ds| <= maxSlope (smooth gradual widening!)
  //    - Clamped 1D smoothing rounds off width peaks into silky organic curves
  const rLSafe = new Float64Array(totalSamples);
  const rRSafe = new Float64Array(totalSamples);

  function computeSafeBounds(useSymmetricFirst) {
    for (let i = 0; i < totalSamples; i++) {
      const sp = samples[i];
      let maxL = sp.rLMax;
      let maxR = sp.rRMax;

      const lList = leftNbrs[i];
      for (let k = 0; k < lList.length; k += 3) {
        const j = lList[k];
        const d = lList[k + 1];
        const jFacesL = lList[k + 2];
        const rOther = useSymmetricFirst
          ? Math.max(rMin, (d - wallWidth) * 0.5)
          : (jFacesL ? samples[j].rL : samples[j].rR);
        const allow = useSymmetricFirst ? rOther : (d - wallWidth - rOther);
        if (allow < maxL) maxL = allow;
      }

      const rList = rightNbrs[i];
      for (let k = 0; k < rList.length; k += 3) {
        const j = rList[k];
        const d = rList[k + 1];
        const jFacesL = rList[k + 2];
        const rOther = useSymmetricFirst
          ? Math.max(rMin, (d - wallWidth) * 0.5)
          : (jFacesL ? samples[j].rL : samples[j].rR);
        const allow = useSymmetricFirst ? rOther : (d - wallWidth - rOther);
        if (allow < maxR) maxR = allow;
      }

      rLSafe[i] = Math.max(rMin, maxL);
      rRSafe[i] = Math.max(rMin, maxR);
    }
  }

  function enforceSmoothSlopeAndFilter(smoothPasses) {
    // 2A. Forward & backward Lipschitz min-envelope along each branch (|dr/ds| <= maxSlope)
    //     Never increases any radius above its safe limit -> zero overlaps guaranteed!
    for (let bIdx = 0; bIdx < branchSamples.length; bIdx++) {
      const ids = branchSamples[bIdx];
      const m = ids.length;
      if (m < 2) continue;

      // Pin fork start radius smoothly to match its parent branch so junctions have no jumps
      const startS = samples[ids[0]];
      if (bIdx > 0 && startS.treeNbrs.length > 0) {
        let pAvg = rCap;
        for (let k = 0; k < startS.treeNbrs.length; k++) {
          const nb = samples[startS.treeNbrs[k]];
          if (nb.branchIdx !== bIdx) {
            pAvg = Math.min(pAvg, 0.5 * (nb.rL + nb.rR));
          }
        }
        startS.rL = Math.min(startS.rL, pAvg);
        startS.rR = Math.min(startS.rR, pAvg);
      }

      // Forward sweep
      for (let k = 1; k < m; k++) {
        const prev = samples[ids[k - 1]];
        const curr = samples[ids[k]];
        const stepS = Math.max(0.5, curr.s - prev.s);
        const maxDelta = maxSlope * stepS;
        if (curr.rL > prev.rL + maxDelta) curr.rL = prev.rL + maxDelta;
        if (curr.rR > prev.rR + maxDelta) curr.rR = prev.rR + maxDelta;
      }

      // Backward sweep
      for (let k = m - 2; k >= 0; k--) {
        const next = samples[ids[k + 1]];
        const curr = samples[ids[k]];
        const stepS = Math.max(0.5, next.s - curr.s);
        const maxDelta = maxSlope * stepS;
        if (curr.rL > next.rL + maxDelta) curr.rL = next.rL + maxDelta;
        if (curr.rR > next.rR + maxDelta) curr.rR = next.rR + maxDelta;
      }

      // Gently taper right at dead-end tips so tips remain rounded organic noodles (rL ~ rR)
      const tip = samples[ids[m - 1]];
      const tipR = Math.min(tip.rL, tip.rR);
      tip.rL = tipR;
      tip.rR = tipR;
      for (let k = m - 2; k >= 0; k--) {
        const next = samples[ids[k + 1]];
        const curr = samples[ids[k]];
        const maxDelta = maxSlope * Math.max(0.5, next.s - curr.s);
        if (curr.rL > next.rL + maxDelta) curr.rL = next.rL + maxDelta;
        if (curr.rR > next.rR + maxDelta) curr.rR = next.rR + maxDelta;
      }
    }

    // 2B. Clearance-clamped 1D Gaussian smoothing along each branch
    for (let pass = 0; pass < smoothPasses; pass++) {
      for (let bIdx = 0; bIdx < branchSamples.length; bIdx++) {
        const ids = branchSamples[bIdx];
        const m = ids.length;
        if (m < 3) continue;
        const nextL = new Float64Array(m);
        const nextR = new Float64Array(m);
        nextL[0] = samples[ids[0]].rL;
        nextR[0] = samples[ids[0]].rR;
        nextL[m - 1] = samples[ids[m - 1]].rL;
        nextR[m - 1] = samples[ids[m - 1]].rR;

        for (let k = 1; k < m - 1; k++) {
          const prev = samples[ids[k - 1]];
          const curr = samples[ids[k]];
          const next = samples[ids[k + 1]];
          const sl = 0.25 * prev.rL + 0.5 * curr.rL + 0.25 * next.rL;
          const sr = 0.25 * prev.rR + 0.5 * curr.rR + 0.25 * next.rR;
          nextL[k] = Math.max(rMin, Math.min(rLSafe[ids[k]], sl));
          nextR[k] = Math.max(rMin, Math.min(rRSafe[ids[k]], sr));
        }
        for (let k = 1; k < m - 1; k++) {
          samples[ids[k]].rL = nextL[k];
          samples[ids[k]].rR = nextR[k];
        }
      }
    }
  }

  // Pass 0: Symmetric initial inflation
  computeSafeBounds(true);
  for (let i = 0; i < totalSamples; i++) {
    samples[i].rL = rLSafe[i];
    samples[i].rR = rRSafe[i];
  }
  enforceSmoothSlopeAndFilter(4);

  // Passes 1..3: Damped asymmetric inflation to smoothly fill remaining one-sided black pockets
  for (let iter = 0; iter < 3; iter++) {
    computeSafeBounds(false);
    const alpha = 0.52;
    for (let i = 0; i < totalSamples; i++) {
      const sp = samples[i];
      sp.rL = Math.max(rMin, Math.min(rLSafe[i], sp.rL + (rLSafe[i] - sp.rL) * alpha));
      sp.rR = Math.max(rMin, Math.min(rRSafe[i], sp.rR + (rRSafe[i] - sp.rR) * alpha));
    }
    enforceSmoothSlopeAndFilter(4);
  }

  // Final hard-safety clamp so no two facing flanks ever come closer than wallWidth
  computeSafeBounds(false);
  for (let i = 0; i < totalSamples; i++) {
    if (samples[i].rL > rLSafe[i]) samples[i].rL = rLSafe[i];
    if (samples[i].rR > rRSafe[i]) samples[i].rR = rRSafe[i];
  }
  enforceSmoothSlopeAndFilter(3);

  // 6. Convert each branch's left & right offset boundaries into a smooth closed SVG ribbon path
  const ribbons = [];
  let sumRatio = 0;
  let maxRatio = 1;

  for (let bIdx = 0; bIdx < branchSamples.length; bIdx++) {
    const ids = branchSamples[bIdx];
    const m = ids.length;
    if (m < 2) continue;

    const leftPts = [];
    const rightPts = [];

    for (let k = 0; k < m; k++) {
      const sp = samples[ids[k]];
      const wRatio = (sp.rL + sp.rR) / pathWidth;
      sumRatio += wRatio;
      if (wRatio > maxRatio) maxRatio = wRatio;

      leftPts.push({ x: sp.x + sp.nx * sp.rL, y: sp.y + sp.ny * sp.rL });
      rightPts.push({ x: sp.x - sp.nx * sp.rR, y: sp.y - sp.ny * sp.rR });
    }

    rightPts.reverse();

    const leftD = pointsToSmoothSVGPath(leftPts, 1, 1 / 6);
    const rightD = pointsToSmoothSVGPath(rightPts, 1, 1 / 6);

    // Strip leading `M x y` from rightD so we connect seamlessly around a semicircular end cap
    const rightBody = rightD.replace(/^M\s+[-0-9.]+\s+[-0-9.]+\s*/, '');

    const tipS = samples[ids[m - 1]];
    const startS = samples[ids[0]];
    const tipR = Math.max(rMin, 0.5 * (tipS.rL + tipS.rR));
    const startR = Math.max(rMin, 0.5 * (startS.rL + startS.rR));

    const tipRight = rightPts[0];
    const startLeft = leftPts[0];

    // Closed ribbon: left flank forward -> smooth outward arc around tip -> right flank backward -> arc around start
    // In SVG (+y down) with n = (-ty, tx), wrapping outward from +n to -n at tip is CCW (sweep-flag = 0).
    const d =
      `${leftD} ` +
      `A ${fmt(tipR)} ${fmt(tipR)} 0 0 0 ${fmt(tipRight.x)} ${fmt(tipRight.y)} ` +
      `${rightBody} ` +
      `A ${fmt(startR)} ${fmt(startR)} 0 0 0 ${fmt(startLeft.x)} ${fmt(startLeft.y)} Z`;

    ribbons.push({ d, branchIdx: bIdx });
  }

  return {
    ribbons,
    stats: {
      avgWidthRatio: Math.round((sumRatio / Math.max(1, totalSamples)) * 100) / 100,
      maxWidthRatio: Math.round(maxRatio * 100) / 100,
      elapsedMs: Math.round(performance.now() - t0),
    },
  };
}
