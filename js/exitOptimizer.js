/**
 * Post-Generation Tricky Exit & Entrance Optimizer.
 *
 * Operates on any generated planar spanning-tree maze + ShapeField to evaluate
 * boundary candidates by human solving difficulty:
 *   - Deceptive Fork Score: counts forks along IN -> OUT weighted by the depth
 *     and branching complexity of their off-path decoy subtrees (so deep traps
 *     with sub-branches score far higher than tiny twigs or forkless spirals).
 *   - Solution Path Length: rewards longer, more winding journeys.
 *   - Near-Miss Deception Bonus: rewards exits that an earlier section of the
 *     solution path passes right beside (separated by a wall) before looping around.
 *
 * Supported modes:
 *   - 'corner'      : Keep default corner / user-pinned IN & OUT (still computes fork stats)
 *   - 'tricky-far'  : Keep IN, pick trickiest OUT in the far half of the silhouette
 *   - 'tricky-any'  : Keep IN, pick trickiest OUT anywhere on the silhouette
 *   - 'tricky-pair' : Pick the trickiest (IN, OUT) boundary pair across the whole tree
 */

import { SpatialHash } from './spatialHash.js';
import { extractSolutionPath, computePathLength } from './svgUtils.js';

/**
 * Compute outward doorway vector for an interior boundary node `pt` on `shape`.
 */
function computeOutwardEndpoint(pt, shape, margin, pathWidth, S) {
  if (shape.isRect) {
    const dL = pt.x;
    const dR = shape.width - pt.x;
    const dT = pt.y;
    const dB = shape.height - pt.y;
    const m = Math.min(dL, dR, dT, dB);
    if (m === dL) return { x: -pathWidth * 0.15, y: pt.y, edgeDist: Math.max(0, dL - margin) };
    if (m === dR) return { x: shape.width + pathWidth * 0.15, y: pt.y, edgeDist: Math.max(0, dR - margin) };
    if (m === dT) return { x: pt.x, y: -pathWidth * 0.15, edgeDist: Math.max(0, dT - margin) };
    return { x: pt.x, y: shape.height + pathWidth * 0.15, edgeDist: Math.max(0, dB - margin) };
  }
  const [nx, ny] = shape.normal(pt.x, pt.y);
  const sdfVal = shape.sdf(pt.x, pt.y);
  const outDist = Math.max(margin, -sdfVal) + pathWidth * 0.35;
  return {
    x: pt.x + nx * outDist,
    y: pt.y + ny * outDist,
    edgeDist: Math.max(0, -sdfVal - margin),
  };
}

/**
 * Analyze the existing maze's solution path (without modifying topology) to compute
 * exact deceptive fork metrics for the Stats readout.
 */
export function computeSolutionTrickiness(maze) {
  const { nodes, entranceId, exitId, solutionNodeIds, spacing: S } = maze;
  const n = nodes.length;
  if (!solutionNodeIds || solutionNodeIds.length < 2) {
    return { decisionForks: 0, totalForks: 0, trapScore: 0 };
  }

  // Compute subtree depth & total length bottom-up in iterative post-order
  const order = [];
  const stack = [entranceId];
  while (stack.length > 0) {
    const u = stack.pop();
    order.push(u);
    const kids = nodes[u].children;
    for (let i = 0; i < kids.length; i++) stack.push(kids[i]);
  }

  const subDepth = new Float64Array(n);
  const subLen = new Float64Array(n);
  const subForks = new Int32Array(n);

  for (let i = order.length - 1; i >= 0; i--) {
    const u = order[i];
    const nu = nodes[u];
    const kids = nu.children;
    if (kids.length >= 2) subForks[u] += kids.length - 1;
    let maxD = 0;
    let totL = 0;
    for (let k = 0; k < kids.length; k++) {
      const c = kids[k];
      const nc = nodes[c];
      const eLen = Math.hypot(nc.x - nu.x, nc.y - nu.y);
      const d = eLen + subDepth[c];
      if (d > maxD) maxD = d;
      totL += eLen + subLen[c];
      subForks[u] += subForks[c];
    }
    subDepth[u] = maxD;
    subLen[u] = totL;
  }

  const onSol = new Uint8Array(n);
  for (let i = 0; i < solutionNodeIds.length; i++) onSol[solutionNodeIds[i]] = 1;

  const minTrapDepth = S * 2.8;
  let decisionForks = 0;
  let totalForks = 0;
  let trapScore = 0;

  for (let i = 1; i < solutionNodeIds.length - 1; i++) {
    const u = solutionNodeIds[i];
    const nu = nodes[u];
    const kids = nu.children;
    if (kids.length < 2) continue;

    let hasDeepDecoy = false;
    for (let k = 0; k < kids.length; k++) {
      const c = kids[k];
      if (onSol[c]) continue;
      totalForks++;
      const nc = nodes[c];
      const eLen = Math.hypot(nc.x - nu.x, nc.y - nu.y);
      const decoyDepth = eLen + subDepth[c];
      const decoyLen = eLen + subLen[c];
      if (decoyDepth >= minTrapDepth) {
        hasDeepDecoy = true;
      }
      trapScore += Math.log1p(decoyLen / S) * (1 + 0.35 * Math.log1p(subForks[c]));
    }
    if (hasDeepDecoy) decisionForks++;
  }

  return {
    decisionForks,
    totalForks,
    trapScore: Math.round(trapScore * 10) / 10,
  };
}

/**
 * Apply post-generation exit (and optional entrance) placement to any maze.
 * Always populates `maze.stats.decisionForks` and `maze.stats.trapScore`.
 */
export function applyExitPlacement(maze, shape, options = {}) {
  const {
    exitMode = 'corner',
    customEntryTarget = null,
    customExitTarget = null,
  } = options;

  // Mode 1 without custom pins: keep default corner entrance & exit, just add fork stats
  if ((!exitMode || exitMode === 'corner') && !customEntryTarget && !customExitTarget) {
    const trick = computeSolutionTrickiness(maze);
    maze.stats.decisionForks = trick.decisionForks;
    maze.stats.totalForks = trick.totalForks;
    maze.stats.trapScore = trick.trapScore;
    maze.exitMode = 'corner';
    return maze;
  }

  const t0 = performance.now();
  const { width, height, pathWidth, wallRatio, spacing: S, nodes, entranceId, exitId } = maze;
  const wallWidth = pathWidth * wallRatio;
  const margin = pathWidth * 0.5 + wallWidth;

  // 1. Extract the pure interior undirected tree (dropping ALL exterior doorway stub nodes
  //    that extend into the outer wall margin, so old doorway stubs never remain as fake exits!)
  const interiorSdfCutoff = -(pathWidth * 0.5 + wallWidth * 0.85);
  const isInt = new Uint8Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    if (i === entranceId || i === exitId) continue;
    if (shape.sdf(nodes[i].x, nodes[i].y) <= interiorSdfCutoff) isInt[i] = 1;
  }

  // Locate the original interior entrance attachment node
  let origIntRoot = -1;
  {
    const q = [entranceId];
    const seen = new Uint8Array(nodes.length);
    seen[entranceId] = 1;
    while (q.length > 0) {
      const u = q.shift();
      if (isInt[u]) { origIntRoot = u; break; }
      for (const c of nodes[u].children) {
        if (!seen[c]) { seen[c] = 1; q.push(c); }
      }
    }
  }
  if (origIntRoot === -1) return applyExitPlacement(maze, shape, { exitMode: 'corner' });

  // Copy connected interior component into compact undirected graph `pts`
  const oldToNew = new Int32Array(nodes.length).fill(-1);
  const pts = []; // { x, y, nbrs: Array<{ to, len }> }
  {
    const stack = [origIntRoot];
    oldToNew[origIntRoot] = 0;
    pts.push({ x: nodes[origIntRoot].x, y: nodes[origIntRoot].y, nbrs: [] });
    while (stack.length > 0) {
      const u = stack.pop();
      const ui = oldToNew[u];
      const nu = nodes[u];
      const adjOld = [];
      if (nu.parent != null && isInt[nu.parent]) adjOld.push(nu.parent);
      for (const c of nu.children) if (isInt[c]) adjOld.push(c);

      for (let k = 0; k < adjOld.length; k++) {
        const v = adjOld[k];
        let vi = oldToNew[v];
        if (vi === -1) {
          vi = pts.length;
          oldToNew[v] = vi;
          pts.push({ x: nodes[v].x, y: nodes[v].y, nbrs: [] });
          stack.push(v);
        }
        const len = Math.hypot(pts[vi].x - pts[ui].x, pts[vi].y - pts[ui].y);
        if (!pts[ui].nbrs.some((e) => e.to === vi)) {
          pts[ui].nbrs.push({ to: vi, len });
          pts[vi].nbrs.push({ to: ui, len });
        }
      }
    }
  }

  const N = pts.length;
  if (N < 10) return applyExitPlacement(maze, shape, { exitMode: 'corner' });
  const rootIntIdx = 0; // origIntRoot mapped to 0

  // 2. Build spatial hash of interior nodes to verify unobstructed outward doorway stubs
  const hash = new SpatialHash(S * 1.2);
  for (let i = 0; i < N; i++) hash.insert(i, pts[i].x, pts[i].y);

  // Average edge length for graph-hop exemption
  let eSum = 0, eCnt = 0;
  for (let i = 0; i < N; i++) {
    for (const e of pts[i].nbrs) { eSum += e.len; eCnt++; }
  }
  const avgStep = Math.max(1.5, eSum / Math.max(1, eCnt));
  const doorExemptHops = Math.max(3, Math.ceil((S * 1.35) / avgStep));

  const stamp = new Int32Array(N);
  let curStamp = 0;

  function isDoorwayClear(u, outPt) {
    // Stamp local neighborhood of u within doorExemptHops
    curStamp++;
    stamp[u] = curStamp;
    let fr = [u];
    for (let h = 0; h < doorExemptHops && fr.length > 0; h++) {
      const nx = [];
      for (let f = 0; f < fr.length; f++) {
        const nbrs = pts[fr[f]].nbrs;
        for (let k = 0; k < nbrs.length; k++) {
          const nb = nbrs[k].to;
          if (stamp[nb] !== curStamp) {
            stamp[nb] = curStamp;
            nx.push(nb);
          }
        }
      }
      fr = nx;
    }

    const pu = pts[u];
    const dist = Math.hypot(outPt.x - pu.x, outPt.y - pu.y);
    const steps = Math.max(2, Math.ceil(dist / Math.max(2, S * 0.25)));
    const minClear2 = (S * 0.88) ** 2;

    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const px = pu.x + (outPt.x - pu.x) * t;
      const py = pu.y + (outPt.y - pu.y) * t;
      const hit = hash.query(px, py, S * 0.92, (j) => {
        if (stamp[j] === curStamp) return false;
        const dx = px - pts[j].x;
        const dy = py - pts[j].y;
        return dx * dx + dy * dy < minClear2;
      });
      if (hit) return false;
    }
    return true;
  }

  // Collect valid boundary candidate nodes (with unobstructed doorways!)
  // Tag each candidate with `isOuter` so exits NEVER go in an interior hole (entries are allowed in holes!)
  const boundaryCandidates = []; // { id, outX, outY, isOuter }
  const maxBorderInset = S * 1.15;
  const candMinSpacing2 = (S * 0.45) ** 2;

  for (let i = 0; i < N; i++) {
    const out = computeOutwardEndpoint(pts[i], shape, margin, pathWidth, S);
    if (out.edgeDist > maxBorderInset) continue;
    if (i !== rootIntIdx && boundaryCandidates.length > 0) {
      const prev = boundaryCandidates[boundaryCandidates.length - 1];
      if ((pts[i].x - pts[prev.id].x) ** 2 + (pts[i].y - pts[prev.id].y) ** 2 < candMinSpacing2) {
        continue;
      }
    }
    if (isDoorwayClear(i, out)) {
      boundaryCandidates.push({
        id: i,
        outX: out.x,
        outY: out.y,
        isOuter: shape.isOuterBoundary ? shape.isOuterBoundary(pts[i].x, pts[i].y) : true,
      });
    }
  }

  if (boundaryCandidates.length < 2) {
    return applyExitPlacement(maze, shape, { exitMode: 'corner' });
  }

  // 3. Exact O(N) Tree Scoring From Any Chosen Root `r`
  const minTrapDepth = S * 2.8;

  function scoreAllCandidatesFromRoot(r, minEuclidDist = S * 2.5, outerOnly = true) {
    const parent = new Int32Array(N).fill(-1);
    const parentEdgeLen = new Float64Array(N);
    const children = Array.from({ length: N }, () => []);
    const order = [];
    const distFromRoot = new Float64Array(N);

    const st = [r];
    parent[r] = -2; // visited sentinel
    while (st.length > 0) {
      const u = st.pop();
      order.push(u);
      const nbrs = pts[u].nbrs;
      for (let k = 0; k < nbrs.length; k++) {
        const nb = nbrs[k].to;
        if (parent[nb] !== -1) continue;
        parent[nb] = u;
        parentEdgeLen[nb] = nbrs[k].len;
        distFromRoot[nb] = distFromRoot[u] + nbrs[k].len;
        children[u].push(nb);
        st.push(nb);
      }
    }
    parent[r] = -1;

    // Bottom-up pass: subtree depth, total branch length, internal fork count
    const subDepth = new Float64Array(N);
    const subLen = new Float64Array(N);
    const subForks = new Int32Array(N);

    for (let i = order.length - 1; i >= 0; i--) {
      const u = order[i];
      const kids = children[u];
      if (kids.length >= 2) subForks[u] += kids.length - 1;
      let maxD = 0;
      let totL = 0;
      for (let k = 0; k < kids.length; k++) {
        const c = kids[k];
        const eLen = parentEdgeLen[c];
        const d = eLen + subDepth[c];
        if (d > maxD) maxD = d;
        totL += eLen + subLen[c];
        subForks[u] += subForks[c];
      }
      subDepth[u] = maxD;
      subLen[u] = totL;
    }

    // Top-down pass: accumulate deceptive fork score along every path r -> u!
    const pathTrapScore = new Float64Array(N);
    const pathDecisionForks = new Int32Array(N);

    for (let i = 0; i < order.length; i++) {
      const u = order[i];
      const kids = children[u];
      if (kids.length === 0) continue;

      if (kids.length === 1) {
        const c = kids[0];
        pathTrapScore[c] = pathTrapScore[u];
        pathDecisionForks[c] = pathDecisionForks[u];
        continue;
      }

      // u is a fork! Precompute total trap contribution of all children of u,
      // then for each child c, its off-path decoys are all OTHER children of u.
      let sumTrapAll = 0;
      let deepCountAll = 0;
      const childTrap = new Float64Array(kids.length);
      const childDeep = new Uint8Array(kids.length);

      for (let k = 0; k < kids.length; k++) {
        const c = kids[k];
        const eLen = parentEdgeLen[c];
        const decoyDepth = eLen + subDepth[c];
        const decoyLen = eLen + subLen[c];
        const tVal = Math.log1p(decoyLen / S) * (1 + 0.35 * Math.log1p(subForks[c]));
        childTrap[k] = tVal;
        sumTrapAll += tVal;
        if (decoyDepth >= minTrapDepth) {
          childDeep[k] = 1;
          deepCountAll++;
        }
      }

      for (let k = 0; k < kids.length; k++) {
        const c = kids[k];
        const decoyTrap = sumTrapAll - childTrap[k];
        const otherDeep = deepCountAll - childDeep[k];
        pathTrapScore[c] = pathTrapScore[u] + decoyTrap;
        pathDecisionForks[c] = pathDecisionForks[u] + (otherDeep > 0 ? 1 : 0);
      }
    }

    // Score all eligible boundary candidates
    const pr = pts[r];
    const minDist2 = minEuclidDist * minEuclidDist;
    const scored = [];

    for (let i = 0; i < boundaryCandidates.length; i++) {
      const bc = boundaryCandidates[i];
      if (outerOnly && !bc.isOuter) continue;
      const v = bc.id;
      if (v === r) continue;
      const d2 = (pts[v].x - pr.x) ** 2 + (pts[v].y - pr.y) ** 2;
      if (d2 < minDist2) continue;

      // Primary difficulty score: rich deceptive forks + substantial path length
      const baseScore =
        pathTrapScore[v] * 1.15 +
        pathDecisionForks[v] * 2.2 +
        (distFromRoot[v] / S) * 0.32;

      scored.push({
        cand: bc,
        v,
        baseScore,
        score: baseScore,
        trapScore: pathTrapScore[v],
        decisionForks: pathDecisionForks[v],
        pathLen: distFromRoot[v],
      });
    }

    if (scored.length === 0) return null;
    scored.sort((a, b) => b.baseScore - a.baseScore);

    // Near-miss deception bonus on the top 20 candidates:
    // Reward exits where an earlier part of the path (< 65% of journey) passes within
    // 2.2 * S of the exit separated by a wall, teasing the solver before looping away!
    const topK = Math.min(20, scored.length);
    const nearMissR2 = (S * 2.2) ** 2;

    for (let k = 0; k < topK; k++) {
      const item = scored[k];
      const pv = pts[item.v];
      const cutoffDist = item.pathLen * 0.65;
      let cur = parent[item.v];
      let nearMiss = false;
      while (cur !== -1) {
        if (distFromRoot[cur] <= cutoffDist) {
          const d2 = (pts[cur].x - pv.x) ** 2 + (pts[cur].y - pv.y) ** 2;
          if (d2 <= nearMissR2) {
            nearMiss = true;
            break;
          }
        }
        cur = parent[cur];
      }
      if (nearMiss) {
        item.score = item.baseScore * 1.12;
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return { best: scored[0], topScored: scored };
  }

  // 4. Pick (chosenInId, chosenOutCand) according to `exitMode` and any custom IN / OUT clicks
  function nearestBoundaryCand(targetPt, outerOnly = false, excludeId = -1) {
    let best = null;
    let bestD2 = Infinity;
    for (let i = 0; i < boundaryCandidates.length; i++) {
      const bc = boundaryCandidates[i];
      if (bc.id === excludeId) continue;
      if (outerOnly && !bc.isOuter) continue;
      const p = pts[bc.id];
      const d2 = (p.x - targetPt.x) ** 2 + (p.y - targetPt.y) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = bc;
      }
    }
    return best;
  }

  let chosenInId = rootIntIdx;
  let chosenOutCand = null;

  if (customEntryTarget) {
    // Entry is allowed on both outer perimeter and interior hole rims
    const inCand = nearestBoundaryCand(customEntryTarget, false);
    if (inCand) chosenInId = inCand.id;
  }

  if (customExitTarget) {
    // Exit is always constrained to the outer perimeter (never inside a hole)
    chosenOutCand = nearestBoundaryCand(customExitTarget, true, chosenInId);
  } else if (!exitMode || exitMode === 'corner') {
    // Default exit target (when only IN was moved via customEntryTarget)
    chosenOutCand = nearestBoundaryCand(shape.defaultExitTarget, true, chosenInId);
  } else if (exitMode === 'tricky-far') {
    const pr = pts[chosenInId];
    let maxSpan = 0;
    for (let i = 0; i < boundaryCandidates.length; i++) {
      if (!boundaryCandidates[i].isOuter) continue;
      const d = Math.hypot(pts[boundaryCandidates[i].id].x - pr.x, pts[boundaryCandidates[i].id].y - pr.y);
      if (d > maxSpan) maxSpan = d;
    }
    const res = scoreAllCandidatesFromRoot(chosenInId, Math.max(S * 2.5, maxSpan * 0.50), true);
    if (res) chosenOutCand = res.best.cand;
  } else if (exitMode === 'tricky-any') {
    const res = scoreAllCandidatesFromRoot(chosenInId, S * 2.5, true);
    if (res) chosenOutCand = res.best.cand;
  } else if (exitMode === 'tricky-pair') {
    // Generalized fork-weighted tree diameter across boundary candidates!
    // Entry (IN) may lie on the outer perimeter OR inside a hole; Exit (OUT) is ALWAYS on the outer perimeter.
    let bestPair = null;

    const tryRoot = (rId) => {
      const res = scoreAllCandidatesFromRoot(rId, S * 2.5, true);
      if (!res) return null;
      if (!bestPair || res.best.score > bestPair.score) {
        bestPair = { inId: rId, outCand: res.best.cand, score: res.best.score };
      }
      return res.best.v;
    };

    const firstOuter = boundaryCandidates.find((c) => c.isOuter) || boundaryCandidates[0];
    const sweepAll = scoreAllCandidatesFromRoot(firstOuter.id, S * 2.5, false);
    if (sweepAll) {
      const a = sweepAll.best.v;
      const b = tryRoot(a);
      if (b != null) tryRoot(b);
    }

    const extraSeeds = 3;
    for (let s = 1; s <= extraSeeds; s++) {
      const idx = Math.floor((s / (extraSeeds + 1)) * boundaryCandidates.length);
      const seedId = boundaryCandidates[idx].id;
      const farEnd = tryRoot(seedId);
      if (farEnd != null) tryRoot(farEnd);
    }

    const holeCands = boundaryCandidates.filter((c) => !c.isOuter);
    for (let h = 0; h < Math.min(3, holeCands.length); h++) {
      const hc = holeCands[Math.floor((h / Math.max(1, Math.min(3, holeCands.length))) * holeCands.length)];
      tryRoot(hc.id);
    }

    if (bestPair) {
      chosenInId = bestPair.inId;
      chosenOutCand = bestPair.outCand;
      const pIn = pts[chosenInId];
      const pOut = pts[chosenOutCand.id];
      const inIsOuter = shape.isOuterBoundary ? shape.isOuterBoundary(pIn.x, pIn.y) : true;
      if (inIsOuter && pOut.x + pOut.y < pIn.x + pIn.y) {
        const swapIn = chosenOutCand.id;
        const swapOutPt = computeOutwardEndpoint(pIn, shape, margin, pathWidth, S);
        chosenOutCand = { id: chosenInId, outX: swapOutPt.x, outY: swapOutPt.y, isOuter: true };
        chosenInId = swapIn;
      }
    }
  }

  if (!chosenOutCand) {
    return applyExitPlacement(maze, shape, { exitMode: 'corner' });
  }

  // 5. Re-root tree at `chosenInId`, attach flush IN & OUT doorways, and rebuild strands
  const inOutPt = computeOutwardEndpoint(pts[chosenInId], shape, margin, pathWidth, S);
  const newNodes = [];

  // Node 0: flush exterior entrance doorway tip
  const newEntranceId = 0;
  newNodes.push({
    id: 0,
    x: inOutPt.x,
    y: inOutPt.y,
    parent: null,
    branchId: 0,
    distFromRoot: 0,
    children: [],
  });

  // BFS from chosenInId to build new directed parent/children tree
  const ptToNewNode = new Int32Array(N).fill(-1);
  const queue = [{ idx: chosenInId, parentNodeId: newEntranceId }];
  ptToNewNode[chosenInId] = 1; // reserved before push

  // Build in exact topological order
  const visitedInt = new Uint8Array(N);
  visitedInt[chosenInId] = 1;
  ptToNewNode.fill(-1);

  while (queue.length > 0) {
    const { idx, parentNodeId } = queue.shift();
    const id = newNodes.length;
    const p = pts[idx];
    const pNode = newNodes[parentNodeId];
    const dist = pNode.distFromRoot + Math.hypot(p.x - pNode.x, p.y - pNode.y);
    newNodes.push({
      id,
      x: p.x,
      y: p.y,
      parent: parentNodeId,
      branchId: -1,
      distFromRoot: dist,
      children: [],
    });
    pNode.children.push(id);
    ptToNewNode[idx] = id;

    const nbrs = p.nbrs;
    for (let k = 0; k < nbrs.length; k++) {
      const nb = nbrs[k].to;
      if (!visitedInt[nb]) {
        visitedInt[nb] = 1;
        queue.push({ idx: nb, parentNodeId: id });
      }
    }
  }

  // Append flush exterior exit doorway tip from chosenOutCand
  const exitAttachId = ptToNewNode[chosenOutCand.id];
  const exitAttach = newNodes[exitAttachId];
  const newExitId = newNodes.length;
  newNodes.push({
    id: newExitId,
    x: chosenOutCand.outX,
    y: chosenOutCand.outY,
    parent: exitAttachId,
    branchId: -1,
    distFromRoot: exitAttach.distFromRoot + Math.hypot(chosenOutCand.outX - exitAttach.x, chosenOutCand.outY - exitAttach.y),
    children: [],
  });
  exitAttach.children.push(newExitId);

  // Decompose re-rooted tree into maximal smooth continuous strands (straightest continuation at forks)
  const newBranches = [];
  function traceStrand(startNodeId, firstChildId) {
    const branchId = newBranches.length;
    const strand = [startNodeId];
    let prevId = startNodeId;
    let currId = firstChildId;
    const pendingForks = [];

    while (currId != null) {
      strand.push(currId);
      newNodes[currId].branchId = branchId;
      const kids = newNodes[currId].children;

      if (kids.length === 0) {
        currId = null;
      } else if (kids.length === 1) {
        prevId = currId;
        currId = kids[0];
      } else {
        const prevN = newNodes[prevId];
        const currN = newNodes[currId];
        const vx = currN.x - prevN.x;
        const vy = currN.y - prevN.y;
        const vlen = Math.hypot(vx, vy) || 1;
        const ux = vx / vlen;
        const uy = vy / vlen;

        let bestKid = kids[0];
        let bestDot = -Infinity;
        for (let k = 0; k < kids.length; k++) {
          const kn = newNodes[kids[k]];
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

    newBranches.push(strand);
    for (let i = 0; i < pendingForks.length; i++) {
      traceStrand(pendingForks[i].parent, pendingForks[i].child);
    }
  }

  for (const c of newNodes[newEntranceId].children) {
    traceStrand(newEntranceId, c);
  }

  const newSolutionIds = extractSolutionPath(newNodes, newEntranceId, newExitId);
  const newSolutionLen = computePathLength(newNodes, newSolutionIds);

  let totalPathLen = 0;
  for (let i = 0; i < newBranches.length; i++) {
    totalPathLen += computePathLength(newNodes, newBranches[i]);
  }

  const updatedMaze = {
    ...maze,
    exitMode,
    nodes: newNodes,
    branches: newBranches,
    entranceId: newEntranceId,
    exitId: newExitId,
    solutionNodeIds: newSolutionIds,
    stats: {
      ...maze.stats,
      branchCount: newBranches.length,
      nodeCount: newNodes.length,
      solutionLength: Math.round(newSolutionLen),
      totalPathLength: Math.round(totalPathLen),
      elapsedMs: maze.stats.elapsedMs + Math.round(performance.now() - t0),
    },
  };

  const trick = computeSolutionTrickiness(updatedMaze);
  updatedMaze.stats.decisionForks = trick.decisionForks;
  updatedMaze.stats.totalForks = trick.totalForks;
  updatedMaze.stats.trapScore = trick.trapScore;

  return updatedMaze;
}
