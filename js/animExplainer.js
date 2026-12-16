/**
 * Interactive Step-by-Step Algorithm Explainer Players for ALL 4 Algorithms:
 *   #1 Branching Streamlines  (6 chapters)
 *   #2 Poisson-Disk Voronoi   (7 chapters)
 *   #3 Elastic Curve Packing  (6 chapters)
 *   #4 Reaction-Diffusion     (7 chapters)
 *
 * Every chapter renders the ACTUAL intermediate data structures captured during
 * generation (dots, relaxation trails, Delaunay meshes, flow fields, elastic
 * growth snapshots, Gray-Scott chemical PDE heatmaps, skeleton cycle cuts &
 * Kruskal bridges) directly on the live SVG canvas at 60fps.
 */

import { pointsToSmoothSVGPath } from './svgUtils.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

function el(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function fmt(v) {
  return (Math.round(v * 10) / 10).toString();
}

function easeOutCubic(t) {
  return 1 - (1 - t) ** 3;
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

/**
 * Batch thousands of crisp dots into a single SVG path (`M x y h .01` with round caps).
 */
function buildDotsPath(flatCoords, startIdx, endIdx) {
  const parts = [];
  for (let i = startIdx; i < endIdx; i++) {
    parts.push(`M${fmt(flatCoords[i * 2])} ${fmt(flatCoords[i * 2 + 1])}h.01`);
  }
  return parts.join('');
}

function buildPairsPath(ptsArray, startIdx, endIdx) {
  const parts = [];
  for (let i = startIdx; i < endIdx; i++) {
    parts.push(`M${fmt(ptsArray[i][0])} ${fmt(ptsArray[i][1])}h.01`);
  }
  return parts.join('');
}

function buildEdgesPath(edgePairs, coords, startEdge, endEdge) {
  const parts = [];
  for (let e = startEdge; e < endEdge; e++) {
    const u = edgePairs[e * 2];
    const v = edgePairs[e * 2 + 1];
    parts.push(
      `M${fmt(coords[u * 2])} ${fmt(coords[u * 2 + 1])}L${fmt(coords[v * 2])} ${fmt(coords[v * 2 + 1])}`
    );
  }
  return parts.join('');
}

function buildRawSegsPath(flatSegs, startSeg, endSeg) {
  const parts = [];
  for (let s = startSeg; s < endSeg; s++) {
    const o = s * 4;
    parts.push(
      `M${fmt(flatSegs[o])} ${fmt(flatSegs[o + 1])}L${fmt(flatSegs[o + 2])} ${fmt(flatSegs[o + 3])}`
    );
  }
  return parts.join('');
}

function buildPolylinePath(flatCoords, maxPts = Infinity) {
  const count = Math.min(flatCoords.length / 2, maxPts);
  if (count < 2) return '';
  let d = `M${fmt(flatCoords[0])} ${fmt(flatCoords[1])}`;
  for (let i = 1; i < count; i++) {
    d += `L${fmt(flatCoords[i * 2])} ${fmt(flatCoords[i * 2 + 1])}`;
  }
  return d;
}

function buildFlowFieldPath(flowSamples, flowLen) {
  const parts = [];
  for (let i = 0; i < flowSamples.length; i++) {
    const [fx, fy, dx, dy] = flowSamples[i];
    parts.push(
      `M${fmt(fx - dx * flowLen * 0.5)} ${fmt(fy - dy * flowLen * 0.5)}L${fmt(fx + dx * flowLen * 0.5)} ${fmt(fy + dy * flowLen * 0.5)}`
    );
  }
  return parts.join('');
}

/**
 * Shared timeline playback controller with continuous auto-advance AND
 * single-step animated navigation while paused.
 */
function createTimelinePlayer({ steps, algoId, renderFrame, onStepChange, onStateChange, onFinish }) {
  let stepIdx = 0;
  let stepElapsed = 0;
  let playing = true;       // RAF actively animating current step
  let autoAdvance = true;   // Continuous playback vs. single-step paused mode
  let destroyed = false;
  let rafId = null;
  let lastNow = performance.now();

  function notifyStep() {
    if (onStepChange) {
      onStepChange({
        algoId,
        index: stepIdx,
        total: steps.length,
        step: steps[stepIdx],
        showFinalMarkers: stepIdx === steps.length - 1,
      });
    }
  }

  function notifyState() {
    if (onStateChange) {
      onStateChange({ playing: autoAdvance, index: stepIdx, total: steps.length });
    }
  }

  function tick(now) {
    if (destroyed) return;
    const dt = Math.min(80, Math.max(0, now - lastNow));
    lastNow = now;

    if (playing) {
      stepElapsed += dt;
      const dur = steps[stepIdx].durationMs;
      if (stepElapsed >= dur) {
        if (autoAdvance && stepIdx < steps.length - 1) {
          stepIdx++;
          stepElapsed = 0;
          notifyStep();
          notifyState();
        } else {
          stepElapsed = dur;
          renderFrame(stepIdx, 1);
          playing = false;
          if (stepIdx === steps.length - 1) {
            autoAdvance = false;
            if (onFinish) onFinish();
          }
          notifyState();
          rafId = null;
          return;
        }
      }
    }

    const frac = steps[stepIdx].durationMs > 0 ? stepElapsed / steps[stepIdx].durationMs : 1;
    renderFrame(stepIdx, frac);

    if (playing) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = null;
    }
  }

  function ensureLoop() {
    if (destroyed || rafId != null) return;
    lastNow = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  const controller = {
    start() {
      stepIdx = 0;
      stepElapsed = 0;
      playing = true;
      autoAdvance = true;
      notifyStep();
      notifyState();
      renderFrame(0, 0);
      ensureLoop();
    },
    pause() {
      playing = false;
      autoAdvance = false;
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      notifyState();
    },
    play() {
      if (destroyed) return;
      if (stepElapsed >= steps[stepIdx].durationMs) {
        if (stepIdx < steps.length - 1) {
          stepIdx++;
          stepElapsed = 0;
        } else {
          stepIdx = 0;
          stepElapsed = 0;
        }
        notifyStep();
      }
      playing = true;
      autoAdvance = true;
      notifyState();
      ensureLoop();
    },
    togglePlay() {
      if (autoAdvance) controller.pause();
      else controller.play();
    },
    goToStep(idx, continuous = autoAdvance) {
      const clamped = Math.max(0, Math.min(steps.length - 1, idx));
      stepIdx = clamped;
      stepElapsed = 0;
      autoAdvance = Boolean(continuous);
      playing = true;
      notifyStep();
      notifyState();
      renderFrame(stepIdx, 0);
      ensureLoop();
    },
    next() {
      if (stepIdx < steps.length - 1) controller.goToStep(stepIdx + 1, autoAdvance);
    },
    prev() {
      if (stepIdx > 0) controller.goToStep(stepIdx - 1, autoAdvance);
    },
    getStepCount() {
      return steps.length;
    },
    getCurrentStep() {
      return { algoId, index: stepIdx, total: steps.length, step: steps[stepIdx] };
    },
    isPlaying() {
      return autoAdvance;
    },
    destroy() {
      destroyed = true;
      playing = false;
      autoAdvance = false;
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    },
  };

  return controller;
}

/**
 * Shared SVG base stage setup (paper background, blueprint group, final rendered maze
 * group, and Step-Final animated solution + doorway pulse rings).
 */
function setupExplainerStage(svgEl, maze, renderFinalIntoGroup) {
  const { width, height, pathWidth, outerSVGPath = null } = maze;
  const shapePath = outerSVGPath || `M 0 0 H ${width} V ${height} H 0 Z`;

  svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svgEl.setAttribute('width', width);
  svgEl.setAttribute('height', height);
  svgEl.innerHTML = '';

  const defs = el('defs');
  const clip = el('clipPath', { id: 'explainer-shape-clip' });
  clip.appendChild(el('path', { d: shapePath, 'clip-rule': 'evenodd' }));
  defs.appendChild(clip);
  svgEl.appendChild(defs);

  // Layer 0: Clean paper background
  svgEl.appendChild(el('rect', { x: 0, y: 0, width, height, fill: '#ffffff' }));

  // Layer 1: Blueprint backdrop group
  const blueprintGroup = el('g', { id: 'exp-blueprint' });
  const shapeFillEl = el('path', {
    d: shapePath,
    fill: '#0f172a',
    'fill-rule': 'evenodd',
    opacity: '1',
  });
  const shapeOutlineEl = el('path', {
    d: shapePath,
    fill: 'none',
    stroke: '#38bdf8',
    'stroke-width': Math.max(2, pathWidth * 0.22),
    'stroke-linejoin': 'round',
    opacity: '0.85',
  });
  blueprintGroup.appendChild(shapeFillEl);
  blueprintGroup.appendChild(shapeOutlineEl);
  svgEl.appendChild(blueprintGroup);

  // Layer 2: Final rendered maze group
  const finalGroup = el('g', { id: 'exp-final', opacity: '0' });
  if (renderFinalIntoGroup) renderFinalIntoGroup(finalGroup);
  svgEl.appendChild(finalGroup);

  // Layer 3: Final chapter solution & doorway pulse overlay
  const exitsOverlay = el('g', { id: 'exp-exits', opacity: '0' });
  const solPts = (maze.solutionNodeIds || []).map((id) => maze.nodes[id]);
  const solD = solPts.length >= 2
    ? pointsToSmoothSVGPath(solPts, maze.renderOptions?.subsample ?? 2, maze.renderOptions?.tension ?? 1 / 6)
    : '';
  const solPathEl = el('path', {
    d: solD,
    fill: 'none',
    stroke: '#ff3b30',
    'stroke-width': Math.max(2.5, pathWidth * 0.34),
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    opacity: '0.85',
    'clip-path': 'url(#explainer-shape-clip)',
  });
  const inNode = maze.nodes[maze.entranceId];
  const outNode = maze.nodes[maze.exitId];
  const pulseIn = el('circle', {
    cx: inNode ? inNode.x : -100,
    cy: inNode ? inNode.y : -100,
    r: pathWidth * 1.4,
    fill: 'none',
    stroke: '#16a34a',
    'stroke-width': Math.max(2.5, pathWidth * 0.28),
    opacity: '0',
  });
  const pulseOut = el('circle', {
    cx: outNode ? outNode.x : -100,
    cy: outNode ? outNode.y : -100,
    r: pathWidth * 1.4,
    fill: 'none',
    stroke: '#dc2626',
    'stroke-width': Math.max(2.5, pathWidth * 0.28),
    opacity: '0',
  });
  exitsOverlay.appendChild(solPathEl);
  exitsOverlay.appendChild(pulseIn);
  exitsOverlay.appendChild(pulseOut);
  svgEl.appendChild(exitsOverlay);

  const outlineTotalLen = shapeOutlineEl.getTotalLength ? shapeOutlineEl.getTotalLength() : 1000;
  const solTotalLen = solD && solPathEl.getTotalLength ? solPathEl.getTotalLength() : 0;

  function renderExitsStep(p) {
    blueprintGroup.setAttribute('opacity', '0');
    finalGroup.setAttribute('opacity', '1');
    exitsOverlay.setAttribute('opacity', '1');

    const ringP = Math.min(1, p * 2.2);
    const ringAlpha = Math.max(0, 1 - ringP * 0.85);
    const rVal = pathWidth * (0.9 + 1.8 * easeOutCubic(ringP));
    pulseIn.setAttribute('r', rVal);
    pulseIn.setAttribute('opacity', ringAlpha.toFixed(3));
    pulseOut.setAttribute('r', rVal);
    pulseOut.setAttribute('opacity', ringAlpha.toFixed(3));

    if (solTotalLen > 0) {
      const drawP = easeInOutCubic(Math.min(1, p / 0.78));
      solPathEl.setAttribute('stroke-dasharray', `${solTotalLen}`);
      solPathEl.setAttribute('stroke-dashoffset', `${solTotalLen * (1 - drawP)}`);
      solPathEl.setAttribute('opacity', '0.82');
    }
  }

  return {
    shapePath,
    blueprintGroup,
    shapeFillEl,
    shapeOutlineEl,
    finalGroup,
    exitsOverlay,
    outlineTotalLen,
    renderExitsStep,
  };
}

// ===========================================================================
// ALGORITHM #2: POISSON-DISK VORONOI EXPLAINER (7 Chapters)
// ===========================================================================
export function createVoronoiExplainer(opts) {
  const { svgEl, maze, trace, displayMode, renderFinalIntoGroup, onStepChange, onStateChange, onFinish } = opts;
  const { pathWidth, spacing: S } = maze;
  const stage = setupExplainerStage(svgEl, maze, renderFinalIntoGroup);
  const { blueprintGroup, shapeFillEl, shapeOutlineEl, finalGroup, exitsOverlay, outlineTotalLen, renderExitsStep } = stage;

  const rawSites = trace.rawSites;
  const rawCount = trace.rawCount;
  const relaxedSites = trace.relaxedSites;
  const totalSites = relaxedSites.length / 2;
  const smoothedSites = trace.smoothedSites;
  const delaunayEdges = trace.delaunayEdges;
  const delaunayCount = delaunayEdges.length / 2;
  const carveOrder = trace.carveOrder;
  const carveCount = carveOrder.length / 2;
  const contourPts = trace.contourPts || [];
  const flowSamples = trace.flowSamples || [];

  const dotR = Math.max(2.6, Math.min(6.2, pathWidth * 0.36));
  const meshStroke = Math.max(0.8, Math.min(2.2, pathWidth * 0.11));
  const treeStroke = Math.max(2.2, pathWidth * 0.56);

  const allRelaxedDotsD = buildDotsPath(relaxedSites, 0, totalSites);
  const allDelaunayD = buildEdgesPath(delaunayEdges, relaxedSites, 0, delaunayCount);
  const allSmoothedTreeD = buildEdgesPath(carveOrder, smoothedSites, 0, carveCount);
  const allFlowD = buildFlowFieldPath(flowSamples, Math.max(12, S * 0.95));
  const morphCoords = new Float32Array(relaxedSites.length);

  // Highlight dots that move significantly during relaxation (> 0.14 * S)
  const moveThresh2 = (S * 0.14) ** 2;
  const movingMask = new Uint8Array(rawCount);
  for (let i = 0; i < rawCount; i++) {
    const dx = relaxedSites[i * 2] - rawSites[i * 2];
    const dy = relaxedSites[i * 2 + 1] - rawSites[i * 2 + 1];
    if (dx * dx + dy * dy > moveThresh2) movingMask[i] = 1;
  }

  const steps = [
    { id: 'shape', durationMs: 3200, meta: { count: contourPts.length } },
    { id: 'poisson', durationMs: 3800, meta: { count: rawCount } },
    { id: 'relax', durationMs: 3600, meta: { count: totalSites } },
    { id: 'delaunay', durationMs: 3800, meta: { edges: delaunayCount } },
    { id: 'carve', durationMs: 6800, meta: { edges: carveCount } },
    { id: 'smooth', durationMs: 4200, meta: { style: displayMode } },
    { id: 'exits', durationMs: 4400, meta: { forks: maze.stats?.decisionForks ?? 0 } },
  ];

  const flowEl = el('path', { d: allFlowD, fill: 'none', stroke: '#818cf8', 'stroke-width': Math.max(1.2, meshStroke * 1.15), 'stroke-linecap': 'round', opacity: '0' });
  const meshEl = el('path', { d: '', fill: 'none', stroke: '#38bdf8', 'stroke-width': meshStroke, 'stroke-linecap': 'round', opacity: '0' });
  const meshLeadEl = el('path', { d: '', fill: 'none', stroke: '#bae6fd', 'stroke-width': meshStroke * 1.4, 'stroke-linecap': 'round', opacity: '0' });
  const motionTrailsEl = el('path', { d: '', fill: 'none', stroke: '#38bdf8', 'stroke-width': Math.max(1.3, meshStroke * 1.45), 'stroke-linecap': 'round', opacity: '0' });
  const dotsBaseEl = el('path', { d: '', fill: 'none', stroke: '#60a5fa', 'stroke-width': dotR * 2, 'stroke-linecap': 'round', opacity: '0' });
  const dotsAccentEl = el('path', { d: '', fill: 'none', stroke: '#fde047', 'stroke-width': dotR * 2.5, 'stroke-linecap': 'round', opacity: '0' });
  const dotsRefillEl = el('path', { d: '', fill: 'none', stroke: '#34d399', 'stroke-width': dotR * 2.4, 'stroke-linecap': 'round', opacity: '0' });
  const treeEl = el('path', { d: '', fill: 'none', stroke: '#ffffff', 'stroke-width': treeStroke, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0' });
  const tipRingEl = el('circle', { r: Math.max(6, pathWidth * 0.72), fill: 'none', stroke: '#fb923c', 'stroke-width': Math.max(2, pathWidth * 0.2), opacity: '0', cx: -100, cy: -100 });
  const tipDotEl = el('circle', { r: Math.max(3.5, pathWidth * 0.42), fill: '#fb923c', opacity: '0', cx: -100, cy: -100 });

  blueprintGroup.append(flowEl, meshEl, meshLeadEl, motionTrailsEl, dotsBaseEl, dotsAccentEl, dotsRefillEl, treeEl, tipRingEl, tipDotEl);

  function hideAll() {
    blueprintGroup.setAttribute('opacity', '1');
    finalGroup.setAttribute('opacity', '0');
    exitsOverlay.setAttribute('opacity', '0');
    shapeFillEl.setAttribute('opacity', '1');
    shapeOutlineEl.setAttribute('opacity', '0.55');
    shapeOutlineEl.removeAttribute('stroke-dasharray');
    shapeOutlineEl.removeAttribute('stroke-dashoffset');
    for (const node of [flowEl, meshEl, meshLeadEl, motionTrailsEl, dotsBaseEl, dotsAccentEl, dotsRefillEl, treeEl, tipDotEl, tipRingEl]) {
      node.setAttribute('opacity', '0');
    }
  }

  function renderFrame(idx, pRaw) {
    const p = Math.max(0, Math.min(1, pRaw));
    const step = steps[idx];
    hideAll();

    if (step.id === 'shape') {
      const traceP = easeOutCubic(Math.min(1, p / 0.55));
      shapeFillEl.setAttribute('opacity', (0.2 + 0.8 * traceP).toFixed(3));
      shapeOutlineEl.setAttribute('opacity', '0.95');
      shapeOutlineEl.setAttribute('stroke-dasharray', `${outlineTotalLen}`);
      shapeOutlineEl.setAttribute('stroke-dashoffset', `${outlineTotalLen * (1 - traceP)}`);
      if (p > 0.32 && contourPts.length > 0) {
        const dotP = easeOutCubic((p - 0.32) / 0.68);
        const count = Math.max(1, Math.floor(dotP * contourPts.length));
        const leadStart = Math.max(0, count - Math.max(4, Math.floor(contourPts.length * 0.08)));
        dotsBaseEl.setAttribute('stroke', '#38bdf8');
        dotsBaseEl.setAttribute('stroke-width', dotR * 2.1);
        dotsBaseEl.setAttribute('d', buildPairsPath(contourPts, 0, leadStart));
        dotsBaseEl.setAttribute('opacity', '0.95');
        dotsAccentEl.setAttribute('stroke', '#fde047');
        dotsAccentEl.setAttribute('stroke-width', dotR * 2.7);
        dotsAccentEl.setAttribute('d', buildPairsPath(contourPts, leadStart, count));
        dotsAccentEl.setAttribute('opacity', '1');
      }
      return;
    }

    if (step.id === 'poisson') {
      const eP = easeOutCubic(p);
      const count = Math.max(1, Math.floor(eP * rawCount));
      const frontier = Math.max(0, count - Math.max(8, Math.floor(rawCount * 0.05)));
      dotsBaseEl.setAttribute('stroke', '#60a5fa');
      dotsBaseEl.setAttribute('stroke-width', dotR * 2);
      dotsBaseEl.setAttribute('d', buildDotsPath(rawSites, 0, frontier));
      dotsBaseEl.setAttribute('opacity', '0.92');
      dotsAccentEl.setAttribute('stroke', '#fde047');
      dotsAccentEl.setAttribute('stroke-width', dotR * 2.6);
      dotsAccentEl.setAttribute('d', buildDotsPath(rawSites, frontier, count));
      dotsAccentEl.setAttribute('opacity', '1');
      return;
    }

    if (step.id === 'relax') {
      const m = easeInOutCubic(Math.min(1, p / 0.82));
      const trailParts = [];
      const staticParts = [];
      const movingParts = [];
      for (let i = 0; i < rawCount; i++) {
        const rx = rawSites[i * 2], ry = rawSites[i * 2 + 1];
        const tx = relaxedSites[i * 2], ty = relaxedSites[i * 2 + 1];
        const cx = rx + (tx - rx) * m, cy = ry + (ty - ry) * m;
        const ptCmd = `M${fmt(cx)} ${fmt(cy)}h.01`;
        if (movingMask[i]) {
          movingParts.push(ptCmd);
          trailParts.push(`M${fmt(rx)} ${fmt(ry)}L${fmt(cx)} ${fmt(cy)}`);
        } else {
          staticParts.push(ptCmd);
        }
      }
      motionTrailsEl.setAttribute('d', trailParts.join(''));
      motionTrailsEl.setAttribute('opacity', (0.72 * (0.45 + 0.55 * Math.sin(Math.min(1, p / 0.85) * Math.PI * 0.85))).toFixed(3));
      dotsBaseEl.setAttribute('stroke', '#60a5fa');
      dotsBaseEl.setAttribute('stroke-width', dotR * 1.75);
      dotsBaseEl.setAttribute('d', staticParts.join(''));
      dotsBaseEl.setAttribute('opacity', '0.52');
      const swell = Math.sin(Math.min(1, p / 0.85) * Math.PI);
      dotsAccentEl.setAttribute('stroke', '#fbbf24');
      dotsAccentEl.setAttribute('stroke-width', dotR * (2.45 + 0.65 * swell));
      dotsAccentEl.setAttribute('d', movingParts.join(''));
      dotsAccentEl.setAttribute('opacity', '0.98');
      if (totalSites > rawCount && p > 0.35) {
        const refP = easeOutCubic((p - 0.35) / 0.65);
        dotsRefillEl.setAttribute('stroke-width', dotR * (1.5 + 1.2 * refP));
        dotsRefillEl.setAttribute('d', buildDotsPath(relaxedSites, rawCount, totalSites));
        dotsRefillEl.setAttribute('opacity', refP.toFixed(3));
      }
      return;
    }

    if (step.id === 'delaunay') {
      const eP = easeOutCubic(p);
      const count = Math.max(1, Math.floor(eP * delaunayCount));
      const leadStart = Math.max(0, count - Math.max(16, Math.floor(delaunayCount * 0.06)));
      meshEl.setAttribute('d', buildEdgesPath(delaunayEdges, relaxedSites, 0, leadStart));
      meshEl.setAttribute('opacity', '0.45');
      meshLeadEl.setAttribute('d', buildEdgesPath(delaunayEdges, relaxedSites, leadStart, count));
      meshLeadEl.setAttribute('opacity', '0.88');
      dotsBaseEl.setAttribute('stroke', '#93c5fd');
      dotsBaseEl.setAttribute('stroke-width', dotR * 1.85);
      dotsBaseEl.setAttribute('d', allRelaxedDotsD);
      dotsBaseEl.setAttribute('opacity', '0.95');
      return;
    }

    if (step.id === 'carve') {
      meshEl.setAttribute('d', allDelaunayD);
      meshEl.setAttribute('opacity', '0.16');
      flowEl.setAttribute('opacity', (0.38 * Math.min(1, p * 5) * (1 - p * 0.35)).toFixed(3));
      dotsBaseEl.setAttribute('stroke', '#60a5fa');
      dotsBaseEl.setAttribute('stroke-width', dotR * 1.5);
      dotsBaseEl.setAttribute('d', allRelaxedDotsD);
      dotsBaseEl.setAttribute('opacity', '0.55');
      const count = Math.max(1, Math.floor(p * carveCount));
      treeEl.setAttribute('stroke', '#ffffff');
      treeEl.setAttribute('stroke-width', treeStroke);
      treeEl.setAttribute('d', buildEdgesPath(carveOrder, relaxedSites, 0, count));
      treeEl.setAttribute('opacity', '1');
      if (count > 0 && count <= carveCount) {
        const tipSite = carveOrder[(count - 1) * 2 + 1];
        const tx = relaxedSites[tipSite * 2], ty = relaxedSites[tipSite * 2 + 1];
        tipDotEl.setAttribute('cx', tx); tipDotEl.setAttribute('cy', ty); tipDotEl.setAttribute('opacity', '1');
        tipRingEl.setAttribute('cx', tx); tipRingEl.setAttribute('cy', ty);
        tipRingEl.setAttribute('r', Math.max(6, pathWidth * (0.65 + 0.25 * Math.sin(p * Math.PI * 16))));
        tipRingEl.setAttribute('opacity', '0.85');
      }
      return;
    }

    if (step.id === 'smooth') {
      if (p < 0.55) {
        const m = easeInOutCubic(p / 0.55);
        for (let i = 0; i < totalSites; i++) {
          morphCoords[i * 2] = relaxedSites[i * 2] + (smoothedSites[i * 2] - relaxedSites[i * 2]) * m;
          morphCoords[i * 2 + 1] = relaxedSites[i * 2 + 1] + (smoothedSites[i * 2 + 1] - relaxedSites[i * 2 + 1]) * m;
        }
        shapeOutlineEl.setAttribute('opacity', (0.4 * (1 - m)).toFixed(3));
        dotsBaseEl.setAttribute('stroke', '#60a5fa');
        dotsBaseEl.setAttribute('stroke-width', dotR * 1.3);
        dotsBaseEl.setAttribute('d', buildDotsPath(morphCoords, 0, totalSites));
        dotsBaseEl.setAttribute('opacity', (0.4 * (1 - m)).toFixed(3));
        treeEl.setAttribute('stroke', '#ffffff');
        treeEl.setAttribute('stroke-width', treeStroke + (pathWidth - treeStroke) * m);
        treeEl.setAttribute('d', buildEdgesPath(carveOrder, morphCoords, 0, carveCount));
        treeEl.setAttribute('opacity', '1');
      } else {
        const fade = easeInOutCubic((p - 0.55) / 0.45);
        blueprintGroup.setAttribute('opacity', (1 - fade).toFixed(3));
        shapeOutlineEl.setAttribute('opacity', '0');
        treeEl.setAttribute('stroke', '#ffffff');
        treeEl.setAttribute('stroke-width', pathWidth);
        treeEl.setAttribute('d', allSmoothedTreeD);
        treeEl.setAttribute('opacity', '1');
        finalGroup.setAttribute('opacity', fade.toFixed(3));
      }
      return;
    }

    if (step.id === 'exits') renderExitsStep(p);
  }

  return createTimelinePlayer({ steps, algoId: 'voronoi', renderFrame, onStepChange, onStateChange, onFinish });
}

// ===========================================================================
// ALGORITHM #1: BRANCHING STREAMLINES EXPLAINER (6 Chapters)
// ===========================================================================
function createStreamlinesExplainer(opts) {
  const { svgEl, maze, trace, displayMode, renderFinalIntoGroup, onStepChange, onStateChange, onFinish } = opts;
  const { pathWidth, spacing: S } = maze;
  const stage = setupExplainerStage(svgEl, maze, renderFinalIntoGroup);
  const { blueprintGroup, shapeFillEl, shapeOutlineEl, finalGroup, exitsOverlay, outlineTotalLen, renderExitsStep } = stage;

  const flowSamples = trace.flowSamples || [];
  const growthBranches = trace.growthBranches || [];
  const packEnd = Math.min(growthBranches.length, Math.max(1, trace.packEndBranch || growthBranches.length));
  const pocketEnd = Math.min(growthBranches.length, trace.pocketEndBranch || growthBranches.length);
  const forkRoots = trace.forkRoots || new Float32Array(0);
  const mainCoords = growthBranches[0] || new Float32Array(0);
  const mainPtCount = mainCoords.length / 2;

  const packBranchPaths = [];
  for (let i = 1; i < packEnd; i++) packBranchPaths.push(buildPolylinePath(growthBranches[i]));
  const pocketBranchPaths = [];
  for (let i = packEnd; i < pocketEnd; i++) pocketBranchPaths.push(buildPolylinePath(growthBranches[i]));

  const mainFullD = buildPolylinePath(mainCoords);
  const allPackD = packBranchPaths.join('');
  const allPocketD = pocketBranchPaths.join('');
  const allFlowD = buildFlowFieldPath(flowSamples, Math.max(14, S * 1.1));

  const strandW = Math.max(2.4, pathWidth * 0.72);
  const dotR = Math.max(3, Math.min(6.5, pathWidth * 0.36));

  const steps = [
    { id: 'flow', durationMs: 3400, meta: { count: flowSamples.length } },
    { id: 'mainStrand', durationMs: 4200, meta: { points: mainPtCount } },
    { id: 'forks', durationMs: 6200, meta: { count: packBranchPaths.length } },
    { id: 'pockets', durationMs: 3600, meta: { count: pocketBranchPaths.length } },
    { id: 'style', durationMs: 3200, meta: { style: displayMode } },
    { id: 'exits', durationMs: 4400, meta: { forks: maze.stats?.decisionForks ?? 0 } },
  ];

  const flowEl = el('path', { d: allFlowD, fill: 'none', stroke: '#818cf8', 'stroke-width': Math.max(1.4, pathWidth * 0.14), 'stroke-linecap': 'round', opacity: '0' });
  const mainStrandEl = el('path', { d: '', fill: 'none', stroke: '#38bdf8', 'stroke-width': strandW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0' });
  const packStrandsEl = el('path', { d: '', fill: 'none', stroke: '#ffffff', 'stroke-width': strandW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0' });
  const activeBranchEl = el('path', { d: '', fill: 'none', stroke: '#38bdf8', 'stroke-width': strandW * 1.08, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0' });
  const pocketStrandsEl = el('path', { d: '', fill: 'none', stroke: '#34d399', 'stroke-width': strandW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0' });
  const forkDotsEl = el('path', { d: '', fill: 'none', stroke: '#fbbf24', 'stroke-width': dotR * 2.2, 'stroke-linecap': 'round', opacity: '0' });
  // Exact radius-S collision-avoidance clearance bubble carried by the active growing tip!
  const tipRingEl = el('circle', {
    r: S,
    fill: 'rgba(251, 146, 60, 0.16)',
    stroke: '#fb923c',
    'stroke-width': Math.max(1.8, pathWidth * 0.16),
    'stroke-dasharray': `${fmt(S * 0.28)} ${fmt(S * 0.18)}`,
    opacity: '0',
    cx: -100,
    cy: -100,
  });
  const tipDotEl = el('circle', { r: Math.max(3.5, pathWidth * 0.45), fill: '#fb923c', opacity: '0', cx: -100, cy: -100 });

  blueprintGroup.append(flowEl, mainStrandEl, packStrandsEl, activeBranchEl, pocketStrandsEl, forkDotsEl, tipRingEl, tipDotEl);

  function hideAll() {
    blueprintGroup.setAttribute('opacity', '1');
    finalGroup.setAttribute('opacity', '0');
    exitsOverlay.setAttribute('opacity', '0');
    shapeFillEl.setAttribute('opacity', '1');
    shapeOutlineEl.setAttribute('opacity', '0.55');
    shapeOutlineEl.removeAttribute('stroke-dasharray');
    shapeOutlineEl.removeAttribute('stroke-dashoffset');
    for (const node of [flowEl, mainStrandEl, packStrandsEl, activeBranchEl, pocketStrandsEl, forkDotsEl, tipRingEl, tipDotEl]) {
      node.setAttribute('opacity', '0');
    }
  }

  function renderFrame(idx, pRaw) {
    const p = Math.max(0, Math.min(1, pRaw));
    const step = steps[idx];
    hideAll();

    if (step.id === 'flow') {
      const traceP = easeOutCubic(Math.min(1, p / 0.5));
      shapeFillEl.setAttribute('opacity', (0.25 + 0.75 * traceP).toFixed(3));
      shapeOutlineEl.setAttribute('opacity', '0.95');
      shapeOutlineEl.setAttribute('stroke-dasharray', `${outlineTotalLen}`);
      shapeOutlineEl.setAttribute('stroke-dashoffset', `${outlineTotalLen * (1 - traceP)}`);
      if (p > 0.25) {
        const fp = easeOutCubic((p - 0.25) / 0.75);
        flowEl.setAttribute('opacity', (0.72 * fp).toFixed(3));
      }
      return;
    }

    if (step.id === 'mainStrand') {
      flowEl.setAttribute('opacity', '0.36');
      const count = Math.max(2, Math.floor(easeInOutCubic(p) * mainPtCount));
      mainStrandEl.setAttribute('stroke', '#38bdf8');
      mainStrandEl.setAttribute('stroke-width', strandW * 1.05);
      mainStrandEl.setAttribute('d', buildPolylinePath(mainCoords, count));
      mainStrandEl.setAttribute('opacity', '1');
      if (count >= 2 && count <= mainPtCount) {
        const tx = mainCoords[(count - 1) * 2], ty = mainCoords[(count - 1) * 2 + 1];
        tipDotEl.setAttribute('cx', tx); tipDotEl.setAttribute('cy', ty); tipDotEl.setAttribute('opacity', '1');
        tipRingEl.setAttribute('cx', tx); tipRingEl.setAttribute('cy', ty); tipRingEl.setAttribute('opacity', '0.92');
      }
      return;
    }

    if (step.id === 'forks') {
      // Keep the same noise flow field clearly visible to show it steers EVERY branch!
      flowEl.setAttribute('opacity', '0.30');
      mainStrandEl.setAttribute('stroke', '#93c5fd');
      mainStrandEl.setAttribute('stroke-width', strandW);
      mainStrandEl.setAttribute('d', mainFullD);
      mainStrandEl.setAttribute('opacity', '0.95');

      const nBranches = packBranchPaths.length;
      const exactIdx = p * nBranches;
      const completed = Math.min(nBranches, Math.floor(exactIdx));
      const localFrac = exactIdx - completed;

      packStrandsEl.setAttribute('stroke', '#ffffff');
      packStrandsEl.setAttribute('d', packBranchPaths.slice(0, completed).join(''));
      packStrandsEl.setAttribute('opacity', '1');

      // Show amber fork anchor dots as each branch spawns
      const dotCount = Math.min(forkRoots.length / 2, Math.min(nBranches, completed + 1));
      if (dotCount > 0) {
        forkDotsEl.setAttribute('d', buildDotsPath(forkRoots, 0, dotCount));
        forkDotsEl.setAttribute('opacity', '0.85');
      }

      // Smoothly grow the active branch point-by-point carrying its radius-S safety bubble!
      if (completed < nBranches) {
        const bCoords = growthBranches[1 + completed];
        if (bCoords && bCoords.length >= 4) {
          const bPts = bCoords.length / 2;
          const ptCount = Math.max(2, Math.min(bPts, Math.ceil(localFrac * bPts)));
          activeBranchEl.setAttribute('d', buildPolylinePath(bCoords, ptCount));
          activeBranchEl.setAttribute('opacity', '1');
          const tx = bCoords[(ptCount - 1) * 2];
          const ty = bCoords[(ptCount - 1) * 2 + 1];
          tipDotEl.setAttribute('cx', tx); tipDotEl.setAttribute('cy', ty); tipDotEl.setAttribute('opacity', '1');
          tipRingEl.setAttribute('cx', tx); tipRingEl.setAttribute('cy', ty); tipRingEl.setAttribute('opacity', '0.92');
        }
      }
      return;
    }

    if (step.id === 'pockets') {
      mainStrandEl.setAttribute('stroke', '#cbd5e1');
      mainStrandEl.setAttribute('d', mainFullD);
      mainStrandEl.setAttribute('opacity', '0.78');
      packStrandsEl.setAttribute('stroke', '#e2e8f0');
      packStrandsEl.setAttribute('d', allPackD);
      packStrandsEl.setAttribute('opacity', '0.82');

      const nPockets = pocketBranchPaths.length;
      const shown = Math.max(0, Math.floor(easeOutCubic(p) * nPockets));
      pocketStrandsEl.setAttribute('stroke', '#34d399');
      pocketStrandsEl.setAttribute('d', pocketBranchPaths.slice(0, shown).join(''));
      pocketStrandsEl.setAttribute('opacity', '1');

      if (shown > 0 && packEnd + shown - 1 < growthBranches.length) {
        const bCoords = growthBranches[packEnd + shown - 1];
        if (bCoords && bCoords.length >= 2) {
          const tx = bCoords[bCoords.length - 2], ty = bCoords[bCoords.length - 1];
          tipDotEl.setAttribute('cx', tx); tipDotEl.setAttribute('cy', ty); tipDotEl.setAttribute('opacity', '1');
        }
      }
      return;
    }

    if (step.id === 'style') {
      const fade = easeInOutCubic(p);
      blueprintGroup.setAttribute('opacity', (1 - fade).toFixed(3));
      mainStrandEl.setAttribute('stroke', '#ffffff');
      mainStrandEl.setAttribute('d', mainFullD);
      mainStrandEl.setAttribute('opacity', '1');
      packStrandsEl.setAttribute('stroke', '#ffffff');
      packStrandsEl.setAttribute('d', allPackD);
      packStrandsEl.setAttribute('opacity', '1');
      pocketStrandsEl.setAttribute('stroke', '#ffffff');
      pocketStrandsEl.setAttribute('d', allPocketD);
      pocketStrandsEl.setAttribute('opacity', '1');
      finalGroup.setAttribute('opacity', fade.toFixed(3));
      return;
    }

    if (step.id === 'exits') renderExitsStep(p);
  }

  return createTimelinePlayer({ steps, algoId: 'streamlines', renderFrame, onStepChange, onStateChange, onFinish });
}

// ===========================================================================
// ALGORITHM #3: ELASTIC CURVE PACKING EXPLAINER (6 Chapters)
// ===========================================================================
function createElasticExplainer(opts) {
  const { svgEl, maze, trace, displayMode, renderFinalIntoGroup, onStepChange, onStateChange, onFinish } = opts;
  const { pathWidth, spacing: S } = maze;
  const stage = setupExplainerStage(svgEl, maze, renderFinalIntoGroup);
  const { blueprintGroup, shapeFillEl, shapeOutlineEl, finalGroup, exitsOverlay, outlineTotalLen, renderExitsStep } = stage;

  const snaps = trace.snapshots || [];
  const preSettleIdx = snaps.findIndex((s) => s.tag === 'preSettle');
  const postSettleIdx = snaps.findIndex((s) => s.tag === 'postSettle');
  const growEndIdx = preSettleIdx > 0 ? preSettleIdx : Math.max(0, snaps.length - 1);
  const growMidIdx = Math.max(1, Math.floor(growEndIdx * 0.45));

  const preSnap = snaps[preSettleIdx >= 0 ? preSettleIdx : Math.max(0, snaps.length - 1)];
  const postSnap = snaps[postSettleIdx >= 0 ? postSettleIdx : Math.max(0, snaps.length - 1)];
  const spineSnap = snaps[0];

  const dotR = Math.max(2.4, Math.min(5.5, pathWidth * 0.3));
  const strandW = Math.max(2.4, pathWidth * 0.62);

  // Precompute which vertices shift most during settling (> 0.08 * S)
  const settleN = preSnap && postSnap ? Math.min(preSnap.nodeCount, postSnap.nodeCount) : 0;
  const settleMoveMask = new Uint8Array(settleN);
  const settleThresh2 = (S * 0.08) ** 2;
  for (let i = 0; i < settleN; i++) {
    const dx = postSnap.coords[i * 2] - preSnap.coords[i * 2];
    const dy = postSnap.coords[i * 2 + 1] - preSnap.coords[i * 2 + 1];
    if (dx * dx + dy * dy > settleThresh2) settleMoveMask[i] = 1;
  }
  const settleMorph = new Float32Array(settleN * 2);

  const steps = [
    { id: 'spine', durationMs: 3200, meta: { nodes: spineSnap ? spineSnap.nodeCount : 0 } },
    { id: 'grow', durationMs: 4800, meta: { nodes: snaps[growMidIdx]?.nodeCount || 0 } },
    { id: 'bud', durationMs: 5200, meta: { nodes: preSnap ? preSnap.nodeCount : 0 } },
    { id: 'settle', durationMs: 3800, meta: { nodes: postSnap ? postSnap.nodeCount : 0 } },
    { id: 'style', durationMs: 3200, meta: { style: displayMode } },
    { id: 'exits', durationMs: 4400, meta: { forks: maze.stats?.decisionForks ?? 0 } },
  ];

  const trailsEl = el('path', { d: '', fill: 'none', stroke: '#38bdf8', 'stroke-width': Math.max(1.3, pathWidth * 0.13), 'stroke-linecap': 'round', opacity: '0' });
  const curveEl = el('path', { d: '', fill: 'none', stroke: '#ffffff', 'stroke-width': strandW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0' });
  const dotsBaseEl = el('path', { d: '', fill: 'none', stroke: '#60a5fa', 'stroke-width': dotR * 2, 'stroke-linecap': 'round', opacity: '0' });
  const dotsAccentEl = el('path', { d: '', fill: 'none', stroke: '#34d399', 'stroke-width': dotR * 2.8, 'stroke-linecap': 'round', opacity: '0' });

  blueprintGroup.append(trailsEl, curveEl, dotsBaseEl, dotsAccentEl);

  function hideAll() {
    blueprintGroup.setAttribute('opacity', '1');
    finalGroup.setAttribute('opacity', '0');
    exitsOverlay.setAttribute('opacity', '0');
    shapeFillEl.setAttribute('opacity', '1');
    shapeOutlineEl.setAttribute('opacity', '0.55');
    shapeOutlineEl.removeAttribute('stroke-dasharray');
    shapeOutlineEl.removeAttribute('stroke-dashoffset');
    for (const node of [trailsEl, curveEl, dotsBaseEl, dotsAccentEl]) node.setAttribute('opacity', '0');
  }

  function renderElasticRange(startIdx, endIdx, p, highlightBuds) {
    if (snaps.length === 0) return;
    const span = Math.max(0, endIdx - startIdx);
    const fIdx = startIdx + p * span;
    const i0 = Math.min(snaps.length - 1, Math.floor(fIdx));
    const i1 = Math.min(snaps.length - 1, i0 + 1);
    const localT = fIdx - i0;
    const s0 = snaps[i0];
    const s1 = snaps[i1];

    // Smoothly interpolate shared vertices between consecutive snapshots!
    const n1 = s1.nodeCount;
    const interp = new Float32Array(n1 * 2);
    const shared = Math.min(s0.nodeCount, n1);
    for (let i = 0; i < shared; i++) {
      interp[i * 2] = s0.coords[i * 2] + (s1.coords[i * 2] - s0.coords[i * 2]) * localT;
      interp[i * 2 + 1] = s0.coords[i * 2 + 1] + (s1.coords[i * 2 + 1] - s0.coords[i * 2 + 1]) * localT;
    }
    for (let i = shared; i < n1; i++) {
      interp[i * 2] = s1.coords[i * 2];
      interp[i * 2 + 1] = s1.coords[i * 2 + 1];
    }

    curveEl.setAttribute('stroke', '#ffffff');
    curveEl.setAttribute('stroke-width', strandW);
    curveEl.setAttribute('d', buildEdgesPath(s1.edges, interp, 0, s1.edges.length / 2));
    curveEl.setAttribute('opacity', '1');

    dotsBaseEl.setAttribute('stroke', '#60a5fa');
    dotsBaseEl.setAttribute('stroke-width', dotR * 1.7);
    dotsBaseEl.setAttribute('d', buildDotsPath(interp, 0, shared));
    dotsBaseEl.setAttribute('opacity', '0.72');

    // Highlight newly subdivided/budded spring vertices!
    const accentCoords = highlightBuds && s1.newTips.length > 0 ? s1.newTips : null;
    if (accentCoords) {
      dotsAccentEl.setAttribute('stroke', '#34d399');
      dotsAccentEl.setAttribute('stroke-width', dotR * 3.0);
      dotsAccentEl.setAttribute('d', buildDotsPath(accentCoords, 0, accentCoords.length / 2));
      dotsAccentEl.setAttribute('opacity', '0.98');
    } else if (n1 > shared) {
      dotsAccentEl.setAttribute('stroke', '#fbbf24');
      dotsAccentEl.setAttribute('stroke-width', dotR * 2.6);
      dotsAccentEl.setAttribute('d', buildDotsPath(interp, shared, n1));
      dotsAccentEl.setAttribute('opacity', '0.95');
    }
  }

  function renderFrame(idx, pRaw) {
    const p = Math.max(0, Math.min(1, pRaw));
    const step = steps[idx];
    hideAll();

    if (step.id === 'spine') {
      const traceP = easeOutCubic(Math.min(1, p / 0.5));
      shapeFillEl.setAttribute('opacity', (0.25 + 0.75 * traceP).toFixed(3));
      shapeOutlineEl.setAttribute('opacity', '0.95');
      shapeOutlineEl.setAttribute('stroke-dasharray', `${outlineTotalLen}`);
      shapeOutlineEl.setAttribute('stroke-dashoffset', `${outlineTotalLen * (1 - traceP)}`);
      if (spineSnap && p > 0.25) {
        const sp = easeOutCubic((p - 0.25) / 0.75);
        const eCount = Math.max(1, Math.floor(sp * (spineSnap.edges.length / 2)));
        curveEl.setAttribute('stroke', '#38bdf8');
        curveEl.setAttribute('stroke-width', strandW * 1.1);
        curveEl.setAttribute('d', buildEdgesPath(spineSnap.edges, spineSnap.coords, 0, eCount));
        curveEl.setAttribute('opacity', '1');
        dotsAccentEl.setAttribute('stroke', '#fde047');
        dotsAccentEl.setAttribute('stroke-width', dotR * 2.6);
        dotsAccentEl.setAttribute('d', buildDotsPath(spineSnap.coords, 0, Math.min(spineSnap.nodeCount, eCount + 1)));
        dotsAccentEl.setAttribute('opacity', '1');
      }
      return;
    }

    if (step.id === 'grow') {
      renderElasticRange(0, growMidIdx, p, false);
      return;
    }

    if (step.id === 'bud') {
      renderElasticRange(growMidIdx, growEndIdx, p, true);
      return;
    }

    if (step.id === 'settle' && preSnap && postSnap) {
      const m = easeInOutCubic(Math.min(1, p / 0.82));
      const trailParts = [];
      const movingParts = [];
      for (let i = 0; i < settleN; i++) {
        const rx = preSnap.coords[i * 2], ry = preSnap.coords[i * 2 + 1];
        const tx = postSnap.coords[i * 2], ty = postSnap.coords[i * 2 + 1];
        const cx = rx + (tx - rx) * m, cy = ry + (ty - ry) * m;
        settleMorph[i * 2] = cx;
        settleMorph[i * 2 + 1] = cy;
        if (settleMoveMask[i]) {
          movingParts.push(`M${fmt(cx)} ${fmt(cy)}h.01`);
          trailParts.push(`M${fmt(rx)} ${fmt(ry)}L${fmt(cx)} ${fmt(cy)}`);
        }
      }
      curveEl.setAttribute('stroke', '#ffffff');
      curveEl.setAttribute('stroke-width', strandW + (pathWidth * 0.85 - strandW) * m);
      curveEl.setAttribute('d', buildEdgesPath(postSnap.edges, settleMorph, 0, postSnap.edges.length / 2));
      curveEl.setAttribute('opacity', '0.96');

      trailsEl.setAttribute('d', trailParts.join(''));
      trailsEl.setAttribute('opacity', (0.7 * (1 - p * 0.45)).toFixed(3));

      const swell = Math.sin(Math.min(1, p / 0.85) * Math.PI);
      dotsAccentEl.setAttribute('stroke', '#fbbf24');
      dotsAccentEl.setAttribute('stroke-width', dotR * (2.2 + 0.7 * swell));
      dotsAccentEl.setAttribute('d', movingParts.join(''));
      dotsAccentEl.setAttribute('opacity', '0.95');
      return;
    }

    if (step.id === 'style' && postSnap) {
      const fade = easeInOutCubic(p);
      blueprintGroup.setAttribute('opacity', (1 - fade).toFixed(3));
      curveEl.setAttribute('stroke', '#ffffff');
      curveEl.setAttribute('stroke-width', pathWidth);
      curveEl.setAttribute('d', buildEdgesPath(postSnap.edges, postSnap.coords, 0, postSnap.edges.length / 2));
      curveEl.setAttribute('opacity', '1');
      finalGroup.setAttribute('opacity', fade.toFixed(3));
      return;
    }

    if (step.id === 'exits') renderExitsStep(p);
  }

  return createTimelinePlayer({ steps, algoId: 'elastic', renderFrame, onStepChange, onStateChange, onFinish });
}

// ===========================================================================
// ALGORITHM #4: REACTION-DIFFUSION EXPLAINER (7 Chapters)
// ===========================================================================
function renderGridToDataURL(grid, gw, gh, isBinary = false) {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = gw;
  canvas.height = gh;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(gw, gh);
  const d = imgData.data;

  for (let i = 0; i < grid.length; i++) {
    const val = grid[i];
    const o = i * 4;
    if (val === 0) {
      d[o] = 15; d[o + 1] = 23; d[o + 2] = 42; d[o + 3] = 0; // transparent outside shape
      continue;
    }
    if (isBinary) {
      d[o] = 56; d[o + 1] = 189; d[o + 2] = 248; d[o + 3] = 220;
      continue;
    }
    // Bioluminescent Turing heatmap: deep indigo (#0f172a) -> royal blue (#1d4ed8) -> cyan (#38bdf8) -> crisp white (#f8fafc)
    const t = (val - 1) / 254;
    let r, g, b;
    if (t < 0.45) {
      const k = t / 0.45;
      r = 15 + (29 - 15) * k;
      g = 23 + (78 - 23) * k;
      b = 42 + (216 - 42) * k;
    } else if (t < 0.78) {
      const k = (t - 0.45) / 0.33;
      r = 29 + (56 - 29) * k;
      g = 78 + (189 - 78) * k;
      b = 216 + (248 - 216) * k;
    } else {
      const k = (t - 0.78) / 0.22;
      r = 56 + (248 - 56) * k;
      g = 189 + (250 - 189) * k;
      b = 248 + (252 - 248) * k;
    }
    d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

function createReactionExplainer(opts) {
  const { svgEl, maze, trace, displayMode, renderFinalIntoGroup, onStepChange, onStateChange, onFinish } = opts;
  const { pathWidth } = maze;
  const stage = setupExplainerStage(svgEl, maze, renderFinalIntoGroup);
  const { blueprintGroup, shapeFillEl, shapeOutlineEl, finalGroup, exitsOverlay, outlineTotalLen, renderExitsStep } = stage;

  const { gw, gh, margin, scaleX, scaleY, pdeSnapshots = [], binGrid } = trace;
  const rawSkelEdges = trace.rawSkelEdges || new Float32Array(0);
  const postCycleEdges = trace.postCycleEdges || new Float32Array(0);
  const cutEdges = trace.cutEdges || new Float32Array(0);
  const bridgeEdges = trace.bridgeEdges || new Float32Array(0);
  const preSmooth = trace.preSmoothCoords || new Float32Array(0);
  const postSmooth = trace.postSmoothCoords || new Float32Array(0);
  const smoothEdges = trace.smoothEdges || new Int32Array(0);

  // Pre-render the 10 real chemical PDE frames + binary stripe frame to compact data URLs (<10ms total!)
  const pdeUrls = pdeSnapshots.map((snap) => renderGridToDataURL(snap, gw, gh, false));
  const binUrl = binGrid ? renderGridToDataURL(binGrid, gw, gh, true) : '';

  const imgX = margin - scaleX;
  const imgY = margin - scaleY;
  const imgW = gw * scaleX;
  const imgH = gh * scaleY;

  const skelW = Math.max(1.8, pathWidth * 0.36);
  const allRawSkelD = buildRawSegsPath(rawSkelEdges, 0, rawSkelEdges.length / 4);
  const allPostCycleD = buildRawSegsPath(postCycleEdges, 0, postCycleEdges.length / 4);
  const allCutD = buildRawSegsPath(cutEdges, 0, cutEdges.length / 4);
  const allBridgeD = buildRawSegsPath(bridgeEdges, 0, bridgeEdges.length / 4);
  const allPostSmoothD = buildEdgesPath(smoothEdges, postSmooth, 0, smoothEdges.length / 2);
  const morphCoords = new Float32Array(preSmooth.length);

  const cutCount = Math.max(1, Math.round(cutEdges.length / 12)); // approx distinct loop cuts
  const bridgeCount = bridgeEdges.length / 4;

  const steps = [
    { id: 'seed', durationMs: 3200, meta: { cells: gw * gh } },
    { id: 'turing', durationMs: 5200, meta: { frames: pdeUrls.length } },
    { id: 'skeleton', durationMs: 3800, meta: { segs: rawSkelEdges.length / 4 } },
    { id: 'cycles', durationMs: 4000, meta: { cuts: cutCount } },
    { id: 'bridges', durationMs: 4000, meta: { bridges: bridgeCount, islands: trace.islandCount || 1 } },
    { id: 'smooth', durationMs: 4000, meta: { style: displayMode } },
    { id: 'exits', durationMs: 4400, meta: { forks: maze.stats?.decisionForks ?? 0 } },
  ];

  const pdeImgA = el('image', { x: imgX, y: imgY, width: imgW, height: imgH, preserveAspectRatio: 'none', 'clip-path': 'url(#explainer-shape-clip)', opacity: '0' });
  const pdeImgB = el('image', { x: imgX, y: imgY, width: imgW, height: imgH, preserveAspectRatio: 'none', 'clip-path': 'url(#explainer-shape-clip)', opacity: '0' });
  const skelBaseEl = el('path', { d: '', fill: 'none', stroke: '#e2e8f0', 'stroke-width': skelW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0' });
  const skelCutEl = el('path', { d: '', fill: 'none', stroke: '#f43f5e', 'stroke-width': skelW * 1.9, 'stroke-linecap': 'round', opacity: '0' });
  const skelBridgeEl = el('path', { d: '', fill: 'none', stroke: '#34d399', 'stroke-width': skelW * 2.1, 'stroke-linecap': 'round', opacity: '0' });

  blueprintGroup.append(pdeImgA, pdeImgB, skelBaseEl, skelCutEl, skelBridgeEl);

  let lastUrlA = '';
  let lastUrlB = '';
  function setImgHref(imgEl, url, isA) {
    if (!url) return;
    if (isA && url === lastUrlA) return;
    if (!isA && url === lastUrlB) return;
    imgEl.setAttribute('href', url);
    imgEl.setAttributeNS(XLINK_NS, 'xlink:href', url);
    if (isA) lastUrlA = url;
    else lastUrlB = url;
  }

  function hideAll() {
    blueprintGroup.setAttribute('opacity', '1');
    finalGroup.setAttribute('opacity', '0');
    exitsOverlay.setAttribute('opacity', '0');
    shapeFillEl.setAttribute('opacity', '1');
    shapeOutlineEl.setAttribute('opacity', '0.55');
    shapeOutlineEl.removeAttribute('stroke-dasharray');
    shapeOutlineEl.removeAttribute('stroke-dashoffset');
    for (const node of [pdeImgA, pdeImgB, skelBaseEl, skelCutEl, skelBridgeEl]) node.setAttribute('opacity', '0');
  }

  function renderFrame(idx, pRaw) {
    const p = Math.max(0, Math.min(1, pRaw));
    const step = steps[idx];
    hideAll();

    if (step.id === 'seed') {
      const traceP = easeOutCubic(Math.min(1, p / 0.5));
      shapeFillEl.setAttribute('opacity', (0.25 + 0.75 * traceP).toFixed(3));
      shapeOutlineEl.setAttribute('opacity', '0.95');
      shapeOutlineEl.setAttribute('stroke-dasharray', `${outlineTotalLen}`);
      shapeOutlineEl.setAttribute('stroke-dashoffset', `${outlineTotalLen * (1 - traceP)}`);
      if (pdeUrls[0] && p > 0.25) {
        setImgHref(pdeImgA, pdeUrls[0], true);
        pdeImgA.setAttribute('opacity', easeOutCubic((p - 0.25) / 0.75).toFixed(3));
      }
      return;
    }

    if (step.id === 'turing' && pdeUrls.length > 0) {
      const maxIdx = pdeUrls.length - 1;
      const f = p * maxIdx;
      const i0 = Math.min(maxIdx, Math.floor(f));
      const i1 = Math.min(maxIdx, i0 + 1);
      const blend = f - i0;
      setImgHref(pdeImgA, pdeUrls[i0], true);
      pdeImgA.setAttribute('opacity', '1');
      if (i1 !== i0) {
        setImgHref(pdeImgB, pdeUrls[i1], false);
        pdeImgB.setAttribute('opacity', blend.toFixed(3));
      }
      return;
    }

    if (step.id === 'skeleton') {
      if (pdeUrls.length > 0) {
        setImgHref(pdeImgA, pdeUrls[pdeUrls.length - 1], true);
        pdeImgA.setAttribute('opacity', (0.65 * (1 - p * 0.75)).toFixed(3));
      }
      if (binUrl) {
        setImgHref(pdeImgB, binUrl, false);
        const binAlpha = p < 0.45 ? easeOutCubic(p / 0.45) * 0.55 : 0.55 * (1 - (p - 0.45) / 0.55 * 0.7);
        pdeImgB.setAttribute('opacity', binAlpha.toFixed(3));
      }
      if (p > 0.25) {
        const sp = easeOutCubic((p - 0.25) / 0.75);
        const total = rawSkelEdges.length / 4;
        const shown = Math.max(1, Math.floor(sp * total));
        skelBaseEl.setAttribute('stroke', '#38bdf8');
        skelBaseEl.setAttribute('stroke-width', skelW);
        skelBaseEl.setAttribute('d', buildRawSegsPath(rawSkelEdges, 0, shown));
        skelBaseEl.setAttribute('opacity', '1');
      }
      return;
    }

    if (step.id === 'cycles') {
      skelBaseEl.setAttribute('stroke', '#e2e8f0');
      skelBaseEl.setAttribute('stroke-width', skelW * 1.1);
      skelBaseEl.setAttribute('d', allPostCycleD);
      skelBaseEl.setAttribute('opacity', '0.95');

      // Show loop-closing segments glowing crimson-red, then snapping away!
      if (allCutD) {
        skelCutEl.setAttribute('d', allCutD);
        if (p < 0.45) {
          const pulse = 0.7 + 0.3 * Math.sin(p * Math.PI * 10);
          skelCutEl.setAttribute('opacity', pulse.toFixed(3));
        } else {
          const cutFade = Math.max(0, 1 - easeInOutCubic((p - 0.45) / 0.45));
          skelCutEl.setAttribute('opacity', cutFade.toFixed(3));
        }
      }
      return;
    }

    if (step.id === 'bridges') {
      skelBaseEl.setAttribute('stroke', '#cbd5e1');
      skelBaseEl.setAttribute('stroke-width', skelW * 1.15);
      skelBaseEl.setAttribute('d', allPostCycleD);
      skelBaseEl.setAttribute('opacity', '0.88');

      const totalB = bridgeEdges.length / 4;
      if (totalB > 0) {
        const shown = Math.max(1, Math.floor(easeOutCubic(Math.min(1, p / 0.85)) * totalB));
        skelBridgeEl.setAttribute('d', buildRawSegsPath(bridgeEdges, 0, shown));
        skelBridgeEl.setAttribute('opacity', '1');
      }
      return;
    }

    if (step.id === 'smooth') {
      const nPts = preSmooth.length / 2;
      if (p < 0.55 && nPts > 0) {
        const m = easeInOutCubic(p / 0.55);
        for (let i = 0; i < nPts; i++) {
          morphCoords[i * 2] = preSmooth[i * 2] + (postSmooth[i * 2] - preSmooth[i * 2]) * m;
          morphCoords[i * 2 + 1] = preSmooth[i * 2 + 1] + (postSmooth[i * 2 + 1] - preSmooth[i * 2 + 1]) * m;
        }
        shapeOutlineEl.setAttribute('opacity', (0.4 * (1 - m)).toFixed(3));
        skelBaseEl.setAttribute('stroke', '#ffffff');
        skelBaseEl.setAttribute('stroke-width', skelW * 1.2 + (pathWidth - skelW * 1.2) * m);
        skelBaseEl.setAttribute('d', buildEdgesPath(smoothEdges, morphCoords, 0, smoothEdges.length / 2));
        skelBaseEl.setAttribute('opacity', '1');
      } else {
        const fade = easeInOutCubic(Math.max(0, (p - 0.55) / 0.45));
        blueprintGroup.setAttribute('opacity', (1 - fade).toFixed(3));
        skelBaseEl.setAttribute('stroke', '#ffffff');
        skelBaseEl.setAttribute('stroke-width', pathWidth);
        skelBaseEl.setAttribute('d', allPostSmoothD);
        skelBaseEl.setAttribute('opacity', '1');
        finalGroup.setAttribute('opacity', fade.toFixed(3));
      }
      return;
    }

    if (step.id === 'exits') renderExitsStep(p);
  }

  return createTimelinePlayer({ steps, algoId: 'reaction', renderFrame, onStepChange, onStateChange, onFinish });
}

/**
 * Unified dispatcher: creates the tailored live-data Explainer Player for any of the 4 algorithms.
 */
export function createAlgorithmExplainer(algoId, opts) {
  switch (algoId) {
    case 'streamlines':
      return createStreamlinesExplainer(opts);
    case 'elastic':
      return createElasticExplainer(opts);
    case 'reaction':
      return createReactionExplainer(opts);
    case 'voronoi':
    default:
      return createVoronoiExplainer(opts);
  }
}
