/**
 * Algorithm #1: Branching Evenly-Spaced Streamlines ("Spaghetti Growth")
 *
 * Adapted from Jobard-Lefer evenly-spaced streamlines, constrained to a planar
 * spanning tree with smooth tangent S-curve / Y-junction forks, curvature-bounded
 * flow steering, and wall/neighbor hugging to achieve tight packing with uniform
 * black wall thickness (~2/3 of path width).
 */

import { createRNG, Noise2D } from '../noise.js';
import { SpatialHash } from '../spatialHash.js';
import { extractSolutionPath, computePathLength } from '../svgUtils.js';
import { createRectangleShape } from '../shapes.js';

export const STREAMLINES_DEFAULTS = {
  width: 840,
  height: 600,
  pathWidth: 8,
  wallRatio: 0.35,        // Black wall thickness as a fraction of pathWidth
  turnRadiusFactor: 0.92, // Minimum turning radius as multiple of center spacing S
  curviness: 0.75,        // Strength of organic meandering noise
  noiseScale: 0.0100,     // Spatial frequency of flow field
  hugging: 0.10,          // Tendency to flow parallel to borders and nearby strands
  seed: 42,
};

export function generateStreamlinesMaze(userParams = {}) {
  const params = { ...STREAMLINES_DEFAULTS, ...userParams };
  const {
    width,
    height,
    pathWidth,
    wallRatio,
    turnRadiusFactor,
    curviness,
    noiseScale,
    hugging,
    seed,
    recordTrace = false,
  } = params;

  const trace = recordTrace ? {} : null;

  const t0 = performance.now();
  const rng = createRNG(seed);
  const noise = new Noise2D(seed ^ 0x9e3779b9);

  const shape = params.shape || createRectangleShape(width, height);
  const entryTarget = params.entryTarget || shape.defaultEntryTarget;
  const exitTarget = params.exitTarget || shape.defaultExitTarget;

  // Core geometric spacing
  const wallWidth = pathWidth * wallRatio;
  const S = pathWidth + wallWidth;              // Center-to-center spacing
  const S2 = S * S;
  const ds = Math.max(2.0, pathWidth * 0.25);   // Polyline step length
  const margin = pathWidth * 0.5 + wallWidth;   // Outer black frame = wallWidth

  // Minimum turning radius (clamped >= 0.58*S so hairpins never pinch inner walls)
  const Rmin = Math.max(0.58 * S, turnRadiusFactor * S);
  const maxDTheta = ds / Rmin;

  // Exact arc length on circle of radius Rmin where chord reaches S, plus buffer
  const ratio = Math.min(0.985, S / (2 * Rmin));
  const Lcrit = 2 * Rmin * Math.asin(ratio);
  const selfExemptSteps = Math.max(4, Math.ceil((Lcrit + 2.2 * ds) / ds));

  const hash = new SpatialHash(S);
  const nodes = [];
  const branches = [];

  // Track which nodes already spawned a fork nearby to avoid clumpy junctions
  const forkBlocked = new Uint8Array(200000); // resized if needed

  function addNode(x, y, theta, parentId, branchId) {
    const id = nodes.length;
    const distFromRoot = parentId == null
      ? 0
      : nodes[parentId].distFromRoot + Math.hypot(x - nodes[parentId].x, y - nodes[parentId].y);
    const node = {
      id,
      x,
      y,
      theta,
      parent: parentId,
      branchId,
      distFromRoot,
      children: [],
    };
    nodes.push(node);
    if (parentId != null) {
      nodes[parentId].children.push(id);
    }
    hash.insert(id, x, y);
    return id;
  }

  function inBounds(x, y, pad = 0) {
    return shape.contains(x, y, margin - pad);
  }

  function distToBorderMargin(x, y) {
    return -shape.sdf(x, y) - margin;
  }

  /**
   * Build a small Set of node IDs exempt from clearance checks:
   * walks up parent pointers `steps` times from `startId`.
   */
  function getTailExemptSet(startId, steps) {
    const exempt = new Set();
    let cur = startId;
    for (let i = 0; i <= steps && cur != null; i++) {
      exempt.add(cur);
      cur = nodes[cur].parent;
    }
    return exempt;
  }

  /**
   * Build an exempt Set of all nodes within graph hops `maxHops` of `centerId`
   * (following both parent and children along the tree).
   */
  function getGraphNeighborhood(centerId, maxHops) {
    const exempt = new Set([centerId]);
    let frontier = [centerId];
    for (let hop = 0; hop < maxHops && frontier.length > 0; hop++) {
      const next = [];
      for (let i = 0; i < frontier.length; i++) {
        const u = nodes[frontier[i]];
        if (u.parent != null && !exempt.has(u.parent)) {
          exempt.add(u.parent);
          next.push(u.parent);
        }
        for (let j = 0; j < u.children.length; j++) {
          const c = u.children[j];
          if (!exempt.has(c)) {
            exempt.add(c);
            next.push(c);
          }
        }
      }
      frontier = next;
    }
    return exempt;
  }

  /**
   * Check whether (x, y) is at distance >= minDist from all nodes NOT in exemptSet.
   */
  function isClear(x, y, exemptSet, minDist = S) {
    const minDist2 = minDist * minDist;
    const hit = hash.query(x, y, minDist, (id) => {
      if (exemptSet && exemptSet.has(id)) return false;
      const n = nodes[id];
      const dx = x - n.x;
      const dy = y - n.y;
      return dx * dx + dy * dy < minDist2;
    });
    return !hit;
  }

  /**
   * Find minimum distance from (x, y) to any non-exempt node within searchRadius,
   * combined with effective distance to canvas border.
   */
  function nearestObstacleDist(x, y, exemptSet, searchRadius) {
    // Effective border distance: at margin, effective obstacle distance is S
    let minD = S + Math.max(0, distToBorderMargin(x, y));
    let minD2 = Math.min(minD, searchRadius);
    minD2 = minD2 * minD2;

    hash.query(x, y, searchRadius, (id) => {
      if (exemptSet && exemptSet.has(id)) return false;
      const n = nodes[id];
      const dx = x - n.x;
      const dy = y - n.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD2) {
        minD2 = d2;
      }
      return false;
    });
    return Math.sqrt(minD2);
  }

  /**
   * Quick 3-option lookahead from (x, y, theta) to check if a heading can
   * survive `depth` steps without immediately running into a dead end.
   */
  function lookaheadSurvival(x, y, theta, exemptSet, depth = 4) {
    const testTurns = [0, maxDTheta * 0.85, -maxDTheta * 0.85];
    let bestSteps = 0;
    for (let t = 0; t < testTurns.length; t++) {
      let cx = x;
      let cy = y;
      let ct = theta;
      let steps = 0;
      for (let k = 0; k < depth; k++) {
        ct += testTurns[t];
        cx += Math.cos(ct) * ds;
        cy += Math.sin(ct) * ds;
        if (!inBounds(cx, cy) || !isClear(cx, cy, exemptSet, S * 0.99)) {
          break;
        }
        steps++;
      }
      if (steps > bestSteps) bestSteps = steps;
      if (bestSteps === depth) break;
    }
    return bestSteps;
  }

  // Candidate turn angles for smooth steering
  const NUM_CANDIDATES = 19;
  const candidateOffsets = [];
  for (let i = 0; i < NUM_CANDIDATES; i++) {
    const f = (i / (NUM_CANDIDATES - 1)) * 2 - 1; // [-1, 1]
    candidateOffsets.push(f * maxDTheta);
  }

  /**
   * Grow an existing branch forward from its current tip `tipId` until trapped.
   * Returns number of new nodes added.
   */
  function growFromTip(tipId, branchId, branchNodeIds, maxSteps = 5000, initialPrevTurn = 0) {
    let currId = tipId;
    let prevTurn = initialPrevTurn;
    let added = 0;
    const wanderBias = (rng() - 0.5) * 0.35;
    const searchR = S * 2.3;

    for (let step = 0; step < maxSteps; step++) {
      const curr = nodes[currId];
      // Exempt recent tail along the tree (plus immediate junction neighborhood for fresh forks)
      const exempt = getTailExemptSet(currId, selfExemptSteps);
      // Also exempt immediate graph neighborhood if we are still very close to a fork root
      // (already cleared by probe arc, so tail exempt suffices!)

      // Noise-driven organic curvature
      const nVal = noise.fbm(curr.x * noiseScale, curr.y * noiseScale, 2);
      const targetTurn = Math.max(
        -maxDTheta * 0.85,
        Math.min(maxDTheta * 0.85, (nVal * 1.65 + wanderBias) * curviness * maxDTheta)
      );

      let bestScore = -Infinity;
      let bestCand = null;

      for (let i = 0; i < NUM_CANDIDATES; i++) {
        const dTheta = candidateOffsets[i];
        const nextTheta = curr.theta + dTheta;
        const nx = curr.x + Math.cos(nextTheta) * ds;
        const ny = curr.y + Math.sin(nextTheta) * ds;

        if (!inBounds(nx, ny)) continue;
        if (!isClear(nx, ny, exempt, S)) continue;

        // Score candidate
        let score = 0;

        // 1. Lookahead survival (avoid crashing straight into walls)
        const survival = lookaheadSurvival(nx, ny, nextTheta, exempt, 4);
        score += survival * 1.4;

        // 2. Parallel hugging reward (encourages tight parallel spaghetti layers)
        if (hugging > 0) {
          const obsD = nearestObstacleDist(nx, ny, exempt, searchR);
          if (obsD < searchR) {
            const idealD = S * 1.04;
            const err = (obsD - idealD) / (S * 0.32);
            score += hugging * 2.2 * Math.exp(-err * err);
          }
        }

        // 3. Organic flow / curviness
        const turnErr = (dTheta - targetTurn) / maxDTheta;
        score -= 0.75 * turnErr * turnErr;

        // 4. Smoothness (curvature continuity)
        const jerk = (dTheta - prevTurn) / maxDTheta;
        score -= 0.45 * jerk * jerk;

        // Tiny deterministic tie-breaker jitter
        score += (rng() - 0.5) * 0.02;

        if (score > bestScore) {
          bestScore = score;
          bestCand = { nx, ny, nextTheta, dTheta };
        }
      }

      if (!bestCand) break;

      const newId = addNode(bestCand.nx, bestCand.ny, bestCand.nextTheta, currId, branchId);
      branchNodeIds.push(newId);
      currId = newId;
      prevTurn = bestCand.dTheta;
      added++;
    }

    return added;
  }

  /**
   * Mark nodes near a fork root so we don't pack multiple forks on top of each other.
   */
  function markForkZone(rootId) {
    const hops = Math.ceil((S * 0.75) / ds);
    const hood = getGraphNeighborhood(rootId, hops);
    for (const id of hood) {
      if (id < forkBlocked.length) forkBlocked[id] = 1;
    }
  }

  /**
   * Attempt to build a clean peel-off probe arc from parent node `rootId`
   * in direction `dirSign` (+1 forward along strand, -1 backward),
   * curving toward `side` (+1 left, -1 right), with `style`:
   *   - 'scurve': peels off smoothly and lands parallel at distance S
   *   - 'ybranch': peels off smoothly at ~65 deg into open space
   *   - 'tight': tighter peel-off (~80 deg) for gap-filling pockets
   *
   * Returns array of {x, y, theta} points (excluding rootId) if valid, else null.
   */
  function tryForkProbe(rootId, side, dirSign, style) {
    const root = nodes[rootId];
    const baseTheta = dirSign > 0 ? root.theta : root.theta + Math.PI;
    const Rfork = style === 'tight'
      ? Math.max(0.56 * S, Rmin * 0.85)
      : Math.max(0.64 * S, Rmin * 0.96);
    const stepTurn = ds / Rfork;

    // Exempt only immediate local neighborhood of rootId along the existing tree
    const forkExemptHops = Math.ceil((S * 1.9) / ds);
    const localExempt = getGraphNeighborhood(rootId, forkExemptHops);

    const probe = [];
    let x = root.x;
    let y = root.y;
    let theta = baseTheta;

    if (style === 'scurve') {
      // Symmetric S-curve shifting perpendicularly by 1.05 * S
      const targetShift = S * 1.05;
      const cosPhi = Math.max(-0.2, 1 - targetShift / (2 * Rfork));
      const phiMax = Math.acos(cosPhi);
      const halfSteps = Math.max(3, Math.round(phiMax / stepTurn));
      const actualStepTurn = phiMax / halfSteps;

      for (let i = 0; i < halfSteps * 2; i++) {
        const turnSign = i < halfSteps ? side : -side;
        theta += turnSign * actualStepTurn;
        x += Math.cos(theta) * ds;
        y += Math.sin(theta) * ds;
        probe.push({ x, y, theta });
      }
    } else {
      // Y-branch or tight peel-off: curve out to targetAngle then go straight until clear
      const targetAngle = style === 'tight' ? 1.42 : 1.08; // ~81 deg or ~62 deg
      const curveSteps = Math.max(3, Math.round(targetAngle / stepTurn));
      const actualStepTurn = targetAngle / curveSteps;
      const maxProbeSteps = Math.ceil((S * 1.75) / ds);

      for (let i = 0; i < maxProbeSteps; i++) {
        if (i < curveSteps) {
          theta += side * actualStepTurn;
        }
        x += Math.cos(theta) * ds;
        y += Math.sin(theta) * ds;
        probe.push({ x, y, theta });

        // Stop probe as soon as we've cleanly cleared ALL existing nodes (including parent!)
        if (i >= 3 && isClear(x, y, null, S * 0.995)) {
          break;
        }
      }
    }

    if (probe.length < 3) return null;

    // Validate every point of the probe:
    // 1. Inside canvas bounds
    // 2. Clear of all NON-local strands (so probe never collides with a neighboring strand)
    // 3. Monotonically moving away from root
    let prevRootDist2 = 0;
    for (let i = 0; i < probe.length; i++) {
      const p = probe[i];
      if (!inBounds(p.x, p.y)) return null;
      if (!isClear(p.x, p.y, localExempt, S)) return null;

      const rd2 = (p.x - root.x) ** 2 + (p.y - root.y) ** 2;
      if (rd2 <= prevRootDist2) return null;
      prevRootDist2 = rd2;
    }

    // Final point of probe MUST be strictly clear of ALL existing nodes (including parent!)
    const last = probe[probe.length - 1];
    if (!isClear(last.x, last.y, null, S * 0.99)) return null;

    // Also verify the midpoint of the probe doesn't double-hug the parent strand
    const mid = probe[Math.floor(probe.length * 0.55)];
    let minParentDist2 = Infinity;
    for (const id of localExempt) {
      const n = nodes[id];
      const d2 = (mid.x - n.x) ** 2 + (mid.y - n.y) ** 2;
      if (d2 < minParentDist2) minParentDist2 = d2;
    }
    if (minParentDist2 < (S * 0.32) ** 2) return null;

    return probe;
  }

  /**
   * Commit a validated fork probe and grow the new branch as far as it can go.
   */
  function spawnBranchFromProbe(rootId, probe, minExtraSteps = 0) {
    // Check if tip can advance at least minExtraSteps before committing (optional)
    const branchId = branches.length;
    const branchNodeIds = [rootId];
    let currId = rootId;

    for (let i = 0; i < probe.length; i++) {
      const p = probe[i];
      currId = addNode(p.x, p.y, p.theta, currId, branchId);
      branchNodeIds.push(currId);
    }

    const extra = growFromTip(currId, branchId, branchNodeIds, 4000, 0);
    if (extra < minExtraSteps && probe.length + extra < 5) {
      // Keep it anyway? No, even short tucked tips fill pockets nicely,
      // and we already committed nodes into spatial hash. So just keep!
    }

    branches.push(branchNodeIds);
    markForkZone(rootId);
    return branchNodeIds;
  }

  // =========================================================================
  // STEP 1: Create Entrance Through Silhouette & Grow Initial Main Strand
  // =========================================================================
  const mainBranchId = 0;
  const mainBranch = [];

  let entryStartX, entryStartY, entryInX, entryInY, entryTheta;
  if (shape.isRect && !params.entryTarget) {
    entryStartX = -pathWidth * 0.15;
    entryStartY = margin;
    entryInX = margin;
    entryInY = margin;
    entryTheta = 0;
  } else {
    const pin = shape.snapToBoundary(entryTarget.x, entryTarget.y, margin);
    const [nx, ny] = shape.normal(pin.x, pin.y);
    const outDist = Math.max(margin, -shape.sdf(pin.x, pin.y)) + pathWidth * 0.35;
    entryStartX = pin.x + nx * outDist;
    entryStartY = pin.y + ny * outDist;
    entryInX = pin.x;
    entryInY = pin.y;
    entryTheta = Math.atan2(-ny, -nx);
  }

  let currId = addNode(entryStartX, entryStartY, entryTheta, null, mainBranchId);
  const entranceId = currId;
  mainBranch.push(currId);

  const stubLen = Math.hypot(entryInX - entryStartX, entryInY - entryStartY);
  const entrySteps = Math.max(2, Math.round(stubLen / ds));
  for (let i = 1; i <= entrySteps; i++) {
    const t = i / entrySteps;
    const x = entryStartX + (entryInX - entryStartX) * t;
    const y = entryStartY + (entryInY - entryStartY) * t;
    currId = addNode(x, y, entryTheta, currId, mainBranchId);
    mainBranch.push(currId);
  }
  // Protect the entrance stub from getting crowded with immediate forks
  markForkZone(entranceId);

  // Grow the initial spaghetti strand
  growFromTip(currId, mainBranchId, mainBranch, 6000, 0);
  branches.push(mainBranch);

  // =========================================================================
  // STEP 2: Iteratively Seed & Grow Forking Branches Until Tightly Packed
  // =========================================================================
  const probeConfigs = [
    { side: 1, dir: 1, style: 'scurve' },
    { side: -1, dir: 1, style: 'scurve' },
    { side: 1, dir: -1, style: 'scurve' },
    { side: -1, dir: -1, style: 'scurve' },
    { side: 1, dir: 1, style: 'ybranch' },
    { side: -1, dir: 1, style: 'ybranch' },
    { side: 1, dir: -1, style: 'ybranch' },
    { side: -1, dir: -1, style: 'ybranch' },
  ];

  const candidatePool = [];
  const stride = Math.max(2, Math.round((S * 0.45) / ds));

  function enqueueBranchCandidates(branchNodeIds) {
    // Skip very first/last few nodes of a branch so forks occur cleanly along the body
    for (let i = 3; i < branchNodeIds.length - 2; i += stride) {
      candidatePool.push(branchNodeIds[i]);
    }
  }

  enqueueBranchCandidates(mainBranch);

  // Main packing loop: hybrid LIFO (75%) + random (25%) for deep winding mazes
  const maxBranches = 2500;
  while (candidatePool.length > 0 && branches.length < maxBranches) {
    let pickIdx;
    if (rng() < 0.75) {
      // Pick near the end (recent branches -> deeper, more winding maze paths)
      const windowSize = Math.min(candidatePool.length, 16);
      pickIdx = candidatePool.length - 1 - Math.floor(rng() * windowSize);
    } else {
      pickIdx = Math.floor(rng() * candidatePool.length);
    }

    const rootId = candidatePool[pickIdx];
    candidatePool[pickIdx] = candidatePool[candidatePool.length - 1];
    candidatePool.pop();

    if (rootId < forkBlocked.length && forkBlocked[rootId]) continue;
    const root = nodes[rootId];
    if (!inBounds(root.x, root.y)) continue;

    // Shuffle probe order slightly for organic variety
    const startOffset = Math.floor(rng() * probeConfigs.length);
    for (let k = 0; k < probeConfigs.length; k++) {
      const cfg = probeConfigs[(startOffset + k) % probeConfigs.length];
      const probe = tryForkProbe(rootId, cfg.side, cfg.dir, cfg.style);
      if (probe) {
        const newBranch = spawnBranchFromProbe(rootId, probe);
        enqueueBranchCandidates(newBranch);
        break;
      }
    }
  }

  if (trace) {
    // Sample sparse flow field vectors strictly inside the silhouette for the explainer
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
        const theta = noise.fbm(fx * noiseScale, fy * noiseScale, 2) * Math.PI * 2.2;
        flowSamples.push([fx, fy, Math.cos(theta), Math.sin(theta)]);
      }
    }
    trace.flowSamples = flowSamples;
    trace.packEndBranch = branches.length;
  }

  // =========================================================================
  // STEP 3: Gap-Filling Pass (Tuck tight branches into any remaining pockets)
  // =========================================================================
  const tightConfigs = [
    { side: 1, dir: 1, style: 'tight' },
    { side: -1, dir: 1, style: 'tight' },
    { side: 1, dir: -1, style: 'tight' },
    { side: -1, dir: -1, style: 'tight' },
    { side: 1, dir: 1, style: 'ybranch' },
    { side: -1, dir: 1, style: 'ybranch' },
  ];

  // Sweep all nodes (shuffled) once to fill any remaining pockets
  const allIndices = [];
  for (let i = entrySteps + 2; i < nodes.length; i += Math.max(2, Math.floor(stride * 0.75))) {
    allIndices.push(i);
  }
  for (let i = allIndices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = allIndices[i];
    allIndices[i] = allIndices[j];
    allIndices[j] = tmp;
  }

  for (let i = 0; i < allIndices.length && branches.length < maxBranches; i++) {
    const rootId = allIndices[i];
    if (rootId < forkBlocked.length && forkBlocked[rootId]) continue;
    const root = nodes[rootId];
    if (!inBounds(root.x, root.y)) continue;

    for (let k = 0; k < tightConfigs.length; k++) {
      const cfg = tightConfigs[k];
      const probe = tryForkProbe(rootId, cfg.side, cfg.dir, cfg.style);
      if (probe) {
        const newBranch = spawnBranchFromProbe(rootId, probe);
        // Also let newly filled pocket branches spawn sub-branches if they unlocked a region
        for (let m = 3; m < newBranch.length - 2; m += stride) {
          allIndices.push(newBranch[m]);
        }
        break;
      }
    }
  }

  if (trace) {
    trace.pocketEndBranch = branches.length;
    // Snapshot original growth-order branches (subsampled slightly for fast 60fps SVG replay)
    trace.growthBranches = branches.map((b) => {
      const coords = [];
      for (let i = 0; i < b.length; i += 2) {
        const nd = nodes[b[i]];
        coords.push(nd.x, nd.y);
      }
      if ((b.length - 1) % 2 !== 0 && b.length > 1) {
        const last = nodes[b[b.length - 1]];
        coords.push(last.x, last.y);
      }
      return new Float32Array(coords);
    });
    const forkRoots = [];
    for (let i = 1; i < branches.length; i++) {
      if (branches[i].length > 0) {
        const rootNd = nodes[branches[i][0]];
        forkRoots.push(rootNd.x, rootNd.y);
      }
    }
    trace.forkRoots = new Float32Array(forkRoots);
  }

  // =========================================================================
  // STEP 4: Connect Clean Exit Through the Silhouette Border
  // =========================================================================
  const exitCandidates = [];
  const targetExitPt = shape.isRect && !params.exitTarget
    ? { x: width - margin, y: height - margin }
    : exitTarget;

  for (let i = entrySteps + 2; i < nodes.length; i++) {
    const n = nodes[i];
    const cornerDist = Math.hypot(n.x - targetExitPt.x, n.y - targetExitPt.y);
    if (cornerDist > S * 6.0) continue;

    const localExempt = getGraphNeighborhood(i, Math.ceil((S * 1.4) / ds));

    if (shape.isRect && !params.exitTarget) {
      if (width - n.x <= S * 2.2) {
        const endX = width + pathWidth * 0.15;
        const endY = n.y;
        if (isSegmentClear(n.x, n.y, endX, endY, localExempt)) {
          exitCandidates.push({ nodeId: i, endX, endY, cornerDist, distFromRoot: n.distFromRoot });
        }
      }
      if (height - n.y <= S * 2.2) {
        const endX = n.x;
        const endY = height + pathWidth * 0.15;
        if (isSegmentClear(n.x, n.y, endX, endY, localExempt)) {
          exitCandidates.push({ nodeId: i, endX, endY, cornerDist: cornerDist + S * 0.15, distFromRoot: n.distFromRoot });
        }
      }
    } else {
      if (shape.isOuterBoundary && !shape.isOuterBoundary(n.x, n.y)) continue;
      const borderD = -shape.sdf(n.x, n.y) - margin;
      if (borderD <= S * 2.0) {
        const [nx, ny] = shape.normal(n.x, n.y);
        const outDist = Math.max(margin, -shape.sdf(n.x, n.y)) + pathWidth * 0.35;
        const endX = n.x + nx * outDist;
        const endY = n.y + ny * outDist;
        if (isSegmentClear(n.x, n.y, endX, endY, localExempt)) {
          exitCandidates.push({ nodeId: i, endX, endY, cornerDist, distFromRoot: n.distFromRoot });
        }
      }
    }
  }

  function isSegmentClear(x0, y0, x1, y1, exemptSet) {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(2, Math.ceil(dist / ds));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      if (!isClear(px, py, exemptSet, S * 0.96)) return false;
    }
    return true;
  }

  let exitId = nodes.length - 1;
  if (exitCandidates.length > 0) {
    // Find best corner proximity, then among close candidates pick the longest solution path!
    exitCandidates.sort((a, b) => a.cornerDist - b.cornerDist);
    const bestCornerDist = exitCandidates[0].cornerDist;
    const topBand = exitCandidates.filter((c) => c.cornerDist <= bestCornerDist + S * 1.5);
    topBand.sort((a, b) => b.distFromRoot - a.distFromRoot);
    const chosen = topBand[0];

    const exitBranchId = branches.length;
    const exitBranch = [chosen.nodeId];
    const startNode = nodes[chosen.nodeId];
    const stubDist = Math.hypot(chosen.endX - startNode.x, chosen.endY - startNode.y);
    const stubSteps = Math.max(2, Math.round(stubDist / ds));
    const exitTheta = Math.atan2(chosen.endY - startNode.y, chosen.endX - startNode.x);

    let prev = chosen.nodeId;
    for (let s = 1; s <= stubSteps; s++) {
      const t = s / stubSteps;
      const px = startNode.x + (chosen.endX - startNode.x) * t;
      const py = startNode.y + (chosen.endY - startNode.y) * t;
      prev = addNode(px, py, exitTheta, prev, exitBranchId);
      exitBranch.push(prev);
    }
    branches.push(exitBranch);
    exitId = prev;
  }

  const solutionNodeIds = extractSolutionPath(nodes, entranceId, exitId);
  const solutionLength = computePathLength(nodes, solutionNodeIds);

  // Estimate packing coverage: total path length * S / usable canvas area
  let totalPathLen = 0;
  for (let i = 0; i < branches.length; i++) {
    totalPathLen += computePathLength(nodes, branches[i]);
  }
  const usableArea = Math.max(100, shape.area);
  const coveragePct = Math.min(100, (totalPathLen * S / usableArea) * 100);

  const elapsedMs = performance.now() - t0;

  return {
    algorithm: 'streamlines',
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
