import { generateStreamlinesMaze, STREAMLINES_DEFAULTS } from './algos/streamlines.js';
import { generateVoronoiMaze, VORONOI_DEFAULTS } from './algos/voronoiTree.js';
import { generateElasticMaze, ELASTIC_DEFAULTS } from './algos/elasticGrowth.js';
import { generateReactionMaze, REACTION_DEFAULTS } from './algos/reactionDiffusion.js';
import { createBuiltinShape, createShapeFromImage } from './shapes.js';
import { buildDualWalls } from './dualWalls.js';
import { buildAdaptiveRibbons } from './adaptivePath.js';
import { applyExitPlacement } from './exitOptimizer.js';
import { buildMazePDF } from './pdfExport.js';
import { pointsToSmoothSVGPath, buildStandaloneSVG, computeSmartLabelPositions } from './svgUtils.js';
import { initI18n, t, getCurrentLanguage, setLanguage, applyTranslations } from './i18n.js';
import { createAlgorithmExplainer } from './animExplainer.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ANIMATION_DURATION_SEC = 15.0; // 10x slower progressive strand-growth playback

// DOM Elements
const appEl = document.querySelector('.app');
const btnToggleAdvanced = document.getElementById('btn-toggle-advanced');
const btnCloseAdvanced = document.getElementById('btn-close-advanced');
const advancedPanel = document.getElementById('advanced-panel');
const svgEl = document.getElementById('maze-svg');
const svgFrame = document.getElementById('svg-frame');
const algoButtons = document.querySelectorAll('.algo-btn[data-algo]');
const algoControlGroups = document.querySelectorAll('[data-algo-controls]');
const shapeButtons = document.querySelectorAll('.shape-btn[data-shape]');
const uploadTile = document.getElementById('upload-tile');
const uploadPill = document.getElementById('upload-pill');
const modeButtons = document.querySelectorAll('.mode-btn[data-mode]');
const orientationButtons = document.querySelectorAll('.mode-btn[data-orientation]');
const langButtons = document.querySelectorAll('.lang-btn[data-lang]');
const inputShapeFile = document.getElementById('input-shape-file');
const uploadName = document.getElementById('upload-name');

const btnPickIn = document.getElementById('btn-pick-in');
const btnPickOut = document.getElementById('btn-pick-out');
const btnResetPins = document.getElementById('btn-reset-pins');

const btnGenerate = document.getElementById('btn-generate');
const btnStageAnimate = document.getElementById('btn-stage-animate');
const btnStageSolution = document.getElementById('btn-stage-solution');
const btnStagePdf = document.getElementById('btn-stage-pdf');
const btnDownload = document.getElementById('btn-download');
const btnRegenSeed = document.getElementById('btn-regen-seed');
const btnResetAlgoParams = document.getElementById('btn-reset-algo-params');
const inputSeed = document.getElementById('input-seed');

const footForks = document.getElementById('foot-forks');
const footPacking = document.getElementById('foot-packing');
const footSeed = document.getElementById('foot-seed');

const togglePdfSolution = document.getElementById('toggle-pdf-solution');

// Shared controls
const ctrlPathWidth = document.getElementById('ctrl-pathWidth');
const ctrlWallRatio = document.getElementById('ctrl-wallRatio');
const toggleBgBlack = document.getElementById('toggle-bg-black');

const valPathWidth = document.getElementById('val-pathWidth');
const valWallRatio = document.getElementById('val-wallRatio');

// Algorithm #1 (Streamlines) controls
const ctrlTurnRadius = document.getElementById('ctrl-turnRadiusFactor');
const ctrlCurviness = document.getElementById('ctrl-curviness');
const ctrlNoiseScale = document.getElementById('ctrl-noiseScale');
const ctrlHugging = document.getElementById('ctrl-hugging');

const valTurnRadius = document.getElementById('val-turnRadiusFactor');
const valCurviness = document.getElementById('val-curviness');
const valNoiseScale = document.getElementById('val-noiseScale');
const valHugging = document.getElementById('val-hugging');

// Algorithm #2 (Voronoi) controls
const ctrlRelaxIterations = document.getElementById('ctrl-relaxIterations');
const ctrlParallelism = document.getElementById('ctrl-parallelism');
const ctrlMomentum = document.getElementById('ctrl-momentum');
const ctrlFlowStrength = document.getElementById('ctrl-flowStrength');
const ctrlVNoiseScale = document.getElementById('ctrl-vNoiseScale');
const ctrlWinding = document.getElementById('ctrl-winding');
const ctrlSmoothIterations = document.getElementById('ctrl-smoothIterations');

const valRelaxIterations = document.getElementById('val-relaxIterations');
const valParallelism = document.getElementById('val-parallelism');
const valMomentum = document.getElementById('val-momentum');
const valFlowStrength = document.getElementById('val-flowStrength');
const valVNoiseScale = document.getElementById('val-vNoiseScale');
const valWinding = document.getElementById('val-winding');
const valSmoothIterations = document.getElementById('val-smoothIterations');

// Algorithm #3 (Elastic) controls
const ctrlGrowthSteps = document.getElementById('ctrl-growthSteps');
const ctrlStiffness = document.getElementById('ctrl-stiffness');
const ctrlBranchRate = document.getElementById('ctrl-branchRate');
const ctrlBuckleForce = document.getElementById('ctrl-buckleForce');
const ctrlSettleSteps = document.getElementById('ctrl-settleSteps');

const valGrowthSteps = document.getElementById('val-growthSteps');
const valStiffness = document.getElementById('val-stiffness');
const valBranchRate = document.getElementById('val-branchRate');
const valBuckleForce = document.getElementById('val-buckleForce');
const valSettleSteps = document.getElementById('val-settleSteps');

// Algorithm #4 (Reaction-Diffusion) controls
const ctrlFeed = document.getElementById('ctrl-feed');
const ctrlKill = document.getElementById('ctrl-kill');
const ctrlRdIterations = document.getElementById('ctrl-rdIterations');
const ctrlWavelengthScale = document.getElementById('ctrl-wavelengthScale');
const ctrlRdSmooth = document.getElementById('ctrl-rdSmooth');

const valFeed = document.getElementById('val-feed');
const valKill = document.getElementById('val-kill');
const valRdIterations = document.getElementById('val-rdIterations');
const valWavelengthScale = document.getElementById('val-wavelengthScale');
const valRdSmooth = document.getElementById('val-rdSmooth');

const toggleSolution = document.getElementById('toggle-solution');
const toggleMarkers = document.getElementById('toggle-markers');
const markerIn = document.getElementById('marker-in');
const markerOut = document.getElementById('marker-out');

const explainerCard = document.getElementById('explainer-card');
const explainerBadge = document.getElementById('explainer-badge');
const explainerTitle = document.getElementById('explainer-title');
const explainerDesc = document.getElementById('explainer-desc');
const explainerSteps = document.getElementById('explainer-steps');
const btnExpPrev = document.getElementById('btn-exp-prev');
const btnExpPlay = document.getElementById('btn-exp-play');
const btnExpNext = document.getElementById('btn-exp-next');
const btnExpClose = document.getElementById('btn-exp-close');

const statBranches = document.getElementById('stat-branches');
const statCoverage = document.getElementById('stat-coverage');
const statSolution = document.getElementById('stat-solution');
const statForks = document.getElementById('stat-forks');
const statTime = document.getElementById('stat-time');
const statScore = document.getElementById('stat-score');

// State
const ORIENTATION_SIZES = {
  portrait: { width: 1200, height: 1600 },
  landscape: { width: 1600, height: 1200 },
  square: { width: 1380, height: 1380 },
};
let currentAlgo = 'voronoi'; // Start on #2 (user's favorite!)
let currentShapeId = 'profile';
let currentOrientation = 'portrait';
let displayMode = 'adaptive'; // 'primal' | 'adaptive' | 'dual'
let customImageEl = null;
let customImageLabel = '';
let cachedShapeKey = '';
let cachedShape = null;

let customEntryTarget = null;
let customExitTarget = null;
let pickMode = null; // 'in' | 'out' | null

let baseMaze = null; // Raw generated maze before post-generation exit placement
let currentMaze = null;
let currentDualWalls = null;
let currentDualKey = '';
let currentAdaptiveRibbons = null;
let currentAdaptiveKey = '';
let animFrameId = null;
let activeExplainer = null;
let activeExplainerStep = null;

function getBgMode() {
  return toggleBgBlack && toggleBgBlack.checked ? 'black' : 'silhouette';
}

function getCanvasSize() {
  return ORIENTATION_SIZES[currentOrientation] || ORIENTATION_SIZES.portrait;
}

function setOrientation(orientation, shouldRegen = true) {
  currentOrientation = ORIENTATION_SIZES[orientation] ? orientation : 'portrait';
  orientationButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.orientation === currentOrientation);
  });
  if (shouldRegen) {
    customEntryTarget = null;
    customExitTarget = null;
    regenerate({ newSeed: false, animate: false });
  }
}

function getActiveShape() {
  const { width, height } = getCanvasSize();
  const key = `${currentShapeId}|${customImageLabel}|${width}x${height}`;
  if (cachedShape && cachedShapeKey === key) return cachedShape;

  if (currentShapeId === 'custom' && customImageEl) {
    cachedShape = createShapeFromImage(customImageEl, width, height, customImageLabel || 'custom');
  } else {
    cachedShape = createBuiltinShape(currentShapeId, width, height);
  }
  cachedShapeKey = key;
  return cachedShape;
}

function readParams() {
  const { width, height } = getCanvasSize();
  const shape = getActiveShape();
  const shared = {
    width,
    height,
    shape,
    pathWidth: parseFloat(ctrlPathWidth.value),
    wallRatio: parseFloat(ctrlWallRatio.value),
    seed: parseInt(inputSeed.value, 10) || 1,
  };

  if (currentAlgo === 'voronoi') {
    return {
      ...VORONOI_DEFAULTS,
      ...shared,
      relaxIterations: parseInt(ctrlRelaxIterations.value, 10),
      parallelism: parseFloat(ctrlParallelism.value),
      momentum: parseFloat(ctrlMomentum.value),
      flowStrength: parseFloat(ctrlFlowStrength.value),
      noiseScale: parseFloat(ctrlVNoiseScale.value),
      winding: parseFloat(ctrlWinding.value),
      smoothIterations: parseInt(ctrlSmoothIterations.value, 10),
    };
  }

  if (currentAlgo === 'elastic') {
    return {
      ...ELASTIC_DEFAULTS,
      ...shared,
      freeExit: true,
      growthSteps: parseInt(ctrlGrowthSteps.value, 10),
      stiffness: parseFloat(ctrlStiffness.value),
      branchRate: parseFloat(ctrlBranchRate.value),
      buckleForce: parseFloat(ctrlBuckleForce.value),
      settleSteps: parseInt(ctrlSettleSteps.value, 10),
    };
  }

  if (currentAlgo === 'reaction') {
    return {
      ...REACTION_DEFAULTS,
      ...shared,
      feed: parseFloat(ctrlFeed.value),
      kill: parseFloat(ctrlKill.value),
      iterations: parseInt(ctrlRdIterations.value, 10),
      wavelengthScale: parseFloat(ctrlWavelengthScale.value),
      smoothIterations: parseInt(ctrlRdSmooth.value, 10),
    };
  }

  return {
    ...STREAMLINES_DEFAULTS,
    ...shared,
    turnRadiusFactor: parseFloat(ctrlTurnRadius.value),
    curviness: parseFloat(ctrlCurviness.value),
    noiseScale: parseFloat(ctrlNoiseScale.value),
    hugging: parseFloat(ctrlHugging.value),
  };
}

function updateLabels() {
  valPathWidth.textContent = `${ctrlPathWidth.value} px`;
  const r = parseFloat(ctrlWallRatio.value);
  const approx = Math.abs(r - 2 / 3) < 0.02 ? ' (≈2/3)' : '';
  valWallRatio.textContent = `${r.toFixed(2)}×${approx}`;

  // #1 labels
  valTurnRadius.textContent = `${parseFloat(ctrlTurnRadius.value).toFixed(2)}× S`;
  valCurviness.textContent = parseFloat(ctrlCurviness.value).toFixed(2);
  valNoiseScale.textContent = parseFloat(ctrlNoiseScale.value).toFixed(4);
  valHugging.textContent = parseFloat(ctrlHugging.value).toFixed(2);

  // #2 labels
  valRelaxIterations.textContent = ctrlRelaxIterations.value;
  valParallelism.textContent = parseFloat(ctrlParallelism.value).toFixed(2);
  valMomentum.textContent = parseFloat(ctrlMomentum.value).toFixed(2);
  valFlowStrength.textContent = parseFloat(ctrlFlowStrength.value).toFixed(2);
  valVNoiseScale.textContent = parseFloat(ctrlVNoiseScale.value).toFixed(4);
  valWinding.textContent = parseFloat(ctrlWinding.value).toFixed(2);
  valSmoothIterations.textContent = ctrlSmoothIterations.value;

  // #3 labels
  valGrowthSteps.textContent = ctrlGrowthSteps.value;
  valStiffness.textContent = parseFloat(ctrlStiffness.value).toFixed(2);
  valBranchRate.textContent = parseFloat(ctrlBranchRate.value).toFixed(2);
  valBuckleForce.textContent = parseFloat(ctrlBuckleForce.value).toFixed(2);
  valSettleSteps.textContent = ctrlSettleSteps.value;

  // #4 labels
  valFeed.textContent = parseFloat(ctrlFeed.value).toFixed(3);
  valKill.textContent = parseFloat(ctrlKill.value).toFixed(4);
  valRdIterations.textContent = ctrlRdIterations.value;
  valWavelengthScale.textContent = `${parseFloat(ctrlWavelengthScale.value).toFixed(2)}×`;
  valRdSmooth.textContent = ctrlRdSmooth.value;
}

function setAlgorithm(algo, shouldRegen = true) {
  currentAlgo = algo;
  algoButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.algo === algo);
  });
  algoControlGroups.forEach((group) => {
    group.classList.toggle('hidden', group.dataset.algoControls !== algo);
  });
  if (shouldRegen) regenerate({ newSeed: false, animate: false });
}

const PORTRAIT_SHAPES = new Set(['tree', 'profile']);
const BLACK_BG_SHAPES = new Set(['tree', 'profile', 'cloud']);

function setShape(shapeId) {
  currentShapeId = shapeId;
  customEntryTarget = null;
  customExitTarget = null;
  setPickMode(null);

  if (toggleBgBlack) {
    toggleBgBlack.checked = BLACK_BG_SHAPES.has(shapeId);
  }

  // Auto-select natural canvas orientation per shape (user can still override Orientation afterward)
  if (shapeId === 'custom' && customImageEl) {
    const iw = customImageEl.naturalWidth || customImageEl.width || 1;
    const ih = customImageEl.naturalHeight || customImageEl.height || 1;
    if (ih > iw * 1.1) setOrientation('portrait', false);
    else if (iw > ih * 1.1) setOrientation('landscape', false);
    else setOrientation('square', false);
  } else if (PORTRAIT_SHAPES.has(shapeId)) {
    setOrientation('portrait', false);
  } else {
    setOrientation('landscape', false);
  }

  shapeButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.shape === shapeId);
  });
  if (uploadTile) uploadTile.classList.toggle('active', shapeId === 'custom');
  if (shapeId !== 'custom') {
    uploadName.textContent = '';
    if (uploadPill) uploadPill.classList.add('hidden');
  } else if (uploadPill) {
    uploadPill.classList.remove('hidden');
  }
  regenerate({ newSeed: false, animate: false });
}

function setPickMode(mode) {
  pickMode = mode;
  btnPickIn.classList.toggle('picking', mode === 'in');
  btnPickOut.classList.toggle('picking', mode === 'out');
  svgEl.classList.toggle('pick-cursor', mode !== null);
}

function setAnimateButtonState(running) {
  if (btnStageAnimate) {
    btnStageAnimate.textContent = running ? t('toolbar.stop') : t('toolbar.animate');
  }
}

function stopAnimation() {
  if (animFrameId != null) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  if (activeExplainer) {
    activeExplainer.destroy();
    activeExplainer = null;
    activeExplainerStep = null;
  }
  if (explainerCard) explainerCard.classList.add('hidden');
  setAnimateButtonState(false);
}

function createSVGEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function positionMarkers(maze) {
  const show = toggleMarkers.checked;
  markerIn.classList.toggle('hidden', !show);
  markerOut.classList.toggle('hidden', !show);

  // Remove any previous leader-line overlay inside the SVG
  const oldLeaders = svgEl.querySelector('#marker-leaders');
  if (oldLeaders) oldLeaders.remove();

  if (!show || !maze) return;

  const shape = getActiveShape();
  const { inLabel, outLabel } = computeSmartLabelPositions(maze, shape);

  const applyBadge = (el, info, label, color) => {
    if (!info) return;
    el.textContent = label;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    el.style.left = `${((info.x / maze.width) * 100).toFixed(2)}%`;
    el.style.top = `${((info.y / maze.height) * 100).toFixed(2)}%`;
    el.style.transform = 'translate(-50%, -50%)';

    if (info.needsLeader) {
      const k = Math.max(maze.width, maze.height) / 800;
      let g = svgEl.querySelector('#marker-leaders');
      if (!g) {
        g = createSVGEl('g', { id: 'marker-leaders', 'pointer-events': 'none' });
        svgEl.appendChild(g);
      }
      g.appendChild(createSVGEl('line', {
        x1: info.x,
        y1: info.y,
        x2: info.anchorX,
        y2: info.anchorY,
        stroke: color,
        'stroke-width': +(1.75 * k).toFixed(2),
        'stroke-dasharray': `${(3 * k).toFixed(2)} ${(2.5 * k).toFixed(2)}`,
        'stroke-linecap': 'round',
        opacity: '0.85',
      }));
      g.appendChild(createSVGEl('circle', {
        cx: info.anchorX,
        cy: info.anchorY,
        r: +(3 * k).toFixed(2),
        fill: color,
      }));
    }
  };

  applyBadge(markerIn, inLabel, t('markers.in'), '#16a34a');
  applyBadge(markerOut, outLabel, t('markers.out'), '#dc2626');
}

function updateFooterPills(maze) {
  if (!maze) return;
  const { stats } = maze;
  if (footForks) footForks.textContent = t('footer.forks', { count: stats.decisionForks ?? 0 });
  if (footPacking) footPacking.textContent = t('footer.packed', { pct: stats.coveragePct });
  if (footSeed) footSeed.textContent = t('footer.seed', { seed: inputSeed.value });
}

function syncLanguageUI() {
  const lang = getCurrentLanguage();
  applyTranslations(document);
  langButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === lang);
  });
  setAnimateButtonState(animFrameId != null || activeExplainer != null);
  if (activeExplainer && activeExplainerStep) {
    updateExplainerCardText(activeExplainerStep);
    updateExplainerPlayButton();
  }
  if (currentMaze) {
    updateFooterPills(currentMaze);
    if (!activeExplainer || (activeExplainerStep && activeExplainerStep.showFinalMarkers)) {
      positionMarkers(currentMaze);
    }
  }
}

function setDisplayMode(mode) {
  displayMode = mode;
  modeButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  if (currentMaze) {
    renderMaze(currentMaze, { animate: false });
  }
}

function getDualWallsForCurrentMaze() {
  if (!currentMaze) return null;
  if (!currentDualWalls) {
    currentDualWalls = buildDualWalls(currentMaze, getActiveShape(), { wallSmooth: 45 });
  }
  return currentDualWalls;
}

function getAdaptiveRibbonsForCurrentMaze() {
  if (!currentMaze) return null;
  if (!currentAdaptiveRibbons) {
    currentAdaptiveRibbons = buildAdaptiveRibbons(currentMaze, getActiveShape(), {
      maxWiden: 1.9,
      maxSlope: 0.14,
    });
  }
  return currentAdaptiveRibbons;
}

function renderMaze(maze, { animate = false } = {}) {
  stopAnimation();
  if (currentMaze !== maze) {
    currentMaze = maze;
    currentDualWalls = null;
    currentDualKey = '';
    currentAdaptiveRibbons = null;
    currentAdaptiveKey = '';
  }

  const {
    width,
    height,
    pathWidth,
    nodes,
    branches,
    solutionNodeIds,
    stats,
    isRect = true,
    outerSVGPath = null,
    renderOptions = {},
  } = maze;
  const subsample = renderOptions.subsample ?? 2;
  const tension = renderOptions.tension ?? 1 / 6;
  const bgMode = getBgMode();
  const shapePath = outerSVGPath || `M 0 0 H ${width} V ${height} H 0 Z`;

  svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svgEl.setAttribute('width', width);
  svgEl.setAttribute('height', height);
  svgEl.innerHTML = '';
  if (svgFrame) svgFrame.classList.toggle('rect-frame', isRect);

  // Update stats & subtle footer pills
  statBranches.textContent = stats.branchCount;
  statCoverage.textContent = `${stats.coveragePct}%`;
  statSolution.textContent = `${stats.solutionLength} px`;
  statForks.textContent = stats.decisionForks != null ? `${stats.decisionForks}` : '—';
  statScore.textContent = stats.trapScore != null ? `${stats.trapScore}` : '—';
  updateFooterPills(maze);
  if (btnStageSolution) btnStageSolution.classList.toggle('active', toggleSolution.checked);

  // =========================================================================
  // DUAL DISPLAY MODE: Fixed-Width Black Walls, Variable-Width White Paths
  // =========================================================================
  if (displayMode === 'dual') {
    const dual = getDualWallsForCurrentMaze();
    statTime.textContent = `${stats.elapsedMs + dual.elapsedMs} ms`;

    const defs = createSVGEl('defs');
    const clip = createSVGEl('clipPath', { id: 'shape-clip' });
    clip.appendChild(createSVGEl('path', { d: shapePath, 'clip-rule': 'evenodd' }));
    defs.appendChild(clip);
    svgEl.appendChild(defs);

    // Outer stage background + pure white navigable interior (holes filled with background color!)
    svgEl.appendChild(createSVGEl('rect', {
      x: 0,
      y: 0,
      width,
      height,
      fill: bgMode === 'black' ? '#000000' : '#ffffff',
    }));
    svgEl.appendChild(createSVGEl('path', {
      d: shapePath,
      fill: '#ffffff',
      'fill-rule': 'evenodd',
    }));

    // Crisp fixed-width black outer silhouette border (inner half of 2*wallWidth)
    svgEl.appendChild(createSVGEl('path', {
      d: shapePath,
      fill: 'none',
      stroke: '#000000',
      'stroke-width': dual.wallWidth * 2,
      'stroke-linejoin': 'round',
      'clip-path': 'url(#shape-clip)',
    }));

    // Clean white doorways cutting ONLY the outer black border at IN & OUT (drawn BEFORE interior
    // walls so large wall widths never bite notches out of neighboring interior walls!).
    // On white background, omit clip-path so no anti-aliased gray hairline remains at the outer rim.
    const doorsAttrs = {
      fill: 'none',
      stroke: '#ffffff',
      'stroke-width': pathWidth * 0.98,
      'stroke-linecap': 'butt',
    };
    if (bgMode === 'black') doorsAttrs['clip-path'] = 'url(#shape-clip)';
    const doorsGroup = createSVGEl('g', doorsAttrs);
    doorsGroup.appendChild(createSVGEl('line', {
      x1: dual.entryOpening.x0,
      y1: dual.entryOpening.y0,
      x2: dual.entryOpening.x1,
      y2: dual.entryOpening.y1,
    }));
    doorsGroup.appendChild(createSVGEl('line', {
      x1: dual.exitOpening.x0,
      y1: dual.exitOpening.y0,
      x2: dual.exitOpening.x1,
      y2: dual.exitOpening.y1,
    }));
    svgEl.appendChild(doorsGroup);

    // Internal fixed-width black walls group (drawn ON TOP of doorway cuts, clipped to shape)
    const wallsGroup = createSVGEl('g', {
      fill: 'none',
      stroke: '#000000',
      'stroke-width': dual.wallWidth,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'clip-path': 'url(#shape-clip)',
    });
    svgEl.appendChild(wallsGroup);

    const solGroup = createSVGEl('g', { id: 'solution-layer', 'clip-path': 'url(#shape-clip)' });
    svgEl.appendChild(solGroup);
    positionMarkers(maze);

    function drawDualSolution() {
      solGroup.innerHTML = '';
      if (!toggleSolution.checked || !solutionNodeIds || solutionNodeIds.length < 2) return;
      const pts = solutionNodeIds.map((id) => nodes[id]);
      const d = pointsToSmoothSVGPath(pts, subsample, tension);
      solGroup.appendChild(createSVGEl('path', {
        d,
        fill: 'none',
        stroke: '#ff3b30',
        'stroke-width': Math.max(2, pathWidth * 0.32),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: '0.9',
      }));
    }

    const validChains = dual.wallChains.filter((c) => c.length >= 2);

    if (!animate) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < validChains.length; i++) {
        const d = pointsToSmoothSVGPath(validChains[i], 1, 0.14);
        frag.appendChild(createSVGEl('path', { d }));
      }
      wallsGroup.appendChild(frag);
      drawDualSolution();
      return;
    }

    // 10x slower progressive animation of fixed-width black walls
    setAnimateButtonState(true);
    const tipDot = createSVGEl('circle', {
      r: Math.max(3, dual.wallWidth * 1.1),
      fill: '#ff9f0a',
      opacity: '0.95',
      cx: -100,
      cy: -100,
    });
    svgEl.appendChild(tipDot);

    let totalWallLen = 0;
    for (let i = 0; i < validChains.length; i++) {
      const ch = validChains[i];
      for (let j = 1; j < ch.length; j++) {
        totalWallLen += Math.hypot(ch[j].x - ch[j - 1].x, ch[j].y - ch[j - 1].y);
      }
    }
    const speedPxPerSec = Math.max(100, totalWallLen) / ANIMATION_DURATION_SEC;

    let chainIdx = 0;
    let activePathEl = null;
    let activeLen = 0;
    let activeDrawn = 0;
    let lastTime = performance.now();

    function openNextWall() {
      while (chainIdx < validChains.length) {
        const d = pointsToSmoothSVGPath(validChains[chainIdx++], 1, 0.14);
        const el = createSVGEl('path', { d });
        wallsGroup.appendChild(el);
        const len = el.getTotalLength();
        if (len > 0.5) {
          el.setAttribute('stroke-dasharray', `${len}`);
          el.setAttribute('stroke-dashoffset', `${len}`);
          activePathEl = el;
          activeLen = len;
          activeDrawn = 0;
          return true;
        }
      }
      activePathEl = null;
      return false;
    }

    openNextWall();

    function stepDual(now) {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      let budget = speedPxPerSec * dt;

      while (budget > 0 && activePathEl) {
        const remaining = activeLen - activeDrawn;
        if (budget >= remaining) {
          activePathEl.removeAttribute('stroke-dasharray');
          activePathEl.removeAttribute('stroke-dashoffset');
          budget -= remaining;
          if (!openNextWall()) break;
        } else {
          activeDrawn += budget;
          activePathEl.setAttribute('stroke-dashoffset', `${activeLen - activeDrawn}`);
          budget = 0;
        }
      }

      if (activePathEl) {
        const pt = activePathEl.getPointAtLength(Math.min(activeLen, activeDrawn));
        tipDot.setAttribute('cx', pt.x);
        tipDot.setAttribute('cy', pt.y);
        animFrameId = requestAnimationFrame(stepDual);
      } else {
        tipDot.remove();
        animFrameId = null;
        setAnimateButtonState(false);
        drawDualSolution();
      }
    }

    animFrameId = requestAnimationFrame(stepDual);
    return;
  }

  // =========================================================================
  // PRIMAL OR ADAPTIVE PATH MODE: White Spaghetti Paths on Black
  // =========================================================================
  const isAdaptive = displayMode === 'adaptive';
  const adaptiveData = isAdaptive ? getAdaptiveRibbonsForCurrentMaze() : null;
  statTime.textContent = isAdaptive
    ? `${stats.elapsedMs + adaptiveData.stats.elapsedMs} ms`
    : `${stats.elapsedMs} ms`;
  const useSilhouette = !isRect && outerSVGPath && bgMode !== 'black';

  if (useSilhouette) {
    const defs = createSVGEl('defs');
    const clip = createSVGEl('clipPath', { id: 'shape-clip' });
    clip.appendChild(createSVGEl('path', { d: shapePath, 'clip-rule': 'evenodd' }));
    defs.appendChild(clip);
    svgEl.appendChild(defs);

    svgEl.appendChild(createSVGEl('rect', {
      x: 0,
      y: 0,
      width,
      height,
      fill: '#ffffff',
    }));
    svgEl.appendChild(createSVGEl('path', {
      d: shapePath,
      fill: '#000000',
      'fill-rule': 'evenodd',
    }));
  } else {
    svgEl.appendChild(createSVGEl('rect', {
      x: 0,
      y: 0,
      width,
      height,
      fill: '#000000',
    }));
  }

  const pathGroupAttrs = {
    fill: 'none',
    stroke: '#ffffff',
    'stroke-width': pathWidth,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  };
  if (useSilhouette) pathGroupAttrs['clip-path'] = 'url(#shape-clip)';
  const pathsGroup = createSVGEl('g', pathGroupAttrs);
  svgEl.appendChild(pathsGroup);

  const ribbonGroupAttrs = { fill: '#ffffff', stroke: 'none' };
  if (useSilhouette) ribbonGroupAttrs['clip-path'] = 'url(#shape-clip)';
  const ribbonsGroup = createSVGEl('g', ribbonGroupAttrs);
  svgEl.appendChild(ribbonsGroup);

  const solGroupAttrs = { id: 'solution-layer' };
  if (useSilhouette) solGroupAttrs['clip-path'] = 'url(#shape-clip)';
  const solGroup = createSVGEl('g', solGroupAttrs);
  svgEl.appendChild(solGroup);
  positionMarkers(maze);

  function drawSolution() {
    solGroup.innerHTML = '';
    if (!toggleSolution.checked || !solutionNodeIds || solutionNodeIds.length < 2) return;
    const pts = solutionNodeIds.map((id) => nodes[id]);
    const d = pointsToSmoothSVGPath(pts, subsample, tension);
    solGroup.appendChild(createSVGEl('path', {
      d,
      fill: 'none',
      stroke: '#ff3b30',
      'stroke-width': Math.max(2, pathWidth * 0.32),
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      opacity: '0.92',
    }));
  }

  // Map branch index -> adaptive ribbon d string for instant lookup (and animation)
  const ribbonByBranch = new Map();
  if (isAdaptive && adaptiveData) {
    for (let i = 0; i < adaptiveData.ribbons.length; i++) {
      ribbonByBranch.set(adaptiveData.ribbons[i].branchIdx, adaptiveData.ribbons[i].d);
    }
  }

  const validBranchEntries = [];
  for (let i = 0; i < branches.length; i++) {
    if (branches[i].length >= 2) validBranchEntries.push({ idx: i, nodes: branches[i] });
  }

  if (!animate) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < validBranchEntries.length; i++) {
      const pts = validBranchEntries[i].nodes.map((id) => nodes[id]);
      const d = pointsToSmoothSVGPath(pts, subsample, tension);
      frag.appendChild(createSVGEl('path', { d }));
    }
    pathsGroup.appendChild(frag);

    if (isAdaptive && adaptiveData) {
      const rFrag = document.createDocumentFragment();
      for (let i = 0; i < adaptiveData.ribbons.length; i++) {
        rFrag.appendChild(createSVGEl('path', { d: adaptiveData.ribbons[i].d }));
      }
      ribbonsGroup.appendChild(rFrag);
    }

    drawSolution();
    return;
  }

  // =========================================================================
  // 10x Slower Progressive Strand-Growth Animation (~15 seconds total)
  // =========================================================================
  setAnimateButtonState(true);

  const tipDot = createSVGEl('circle', {
    r: Math.max(3, pathWidth * 0.45),
    fill: '#ff9f0a',
    opacity: '0.95',
    cx: -100,
    cy: -100,
  });
  svgEl.appendChild(tipDot);

  const totalLen = Math.max(100, stats.totalPathLength || 1000);
  const speedPxPerSec = totalLen / ANIMATION_DURATION_SEC;

  let branchCursor = 0;
  let activeBranchIdx = -1;
  let activePathEl = null;
  let activeLen = 0;
  let activeDrawn = 0;
  let lastTime = performance.now();

  function openNextBranch() {
    while (branchCursor < validBranchEntries.length) {
      const entry = validBranchEntries[branchCursor++];
      const pts = entry.nodes.map((id) => nodes[id]);
      const d = pointsToSmoothSVGPath(pts, subsample, tension);
      const el = createSVGEl('path', { d });
      pathsGroup.appendChild(el);
      const len = el.getTotalLength();
      if (len > 0.5) {
        el.setAttribute('stroke-dasharray', `${len}`);
        el.setAttribute('stroke-dashoffset', `${len}`);
        activeBranchIdx = entry.idx;
        activePathEl = el;
        activeLen = len;
        activeDrawn = 0;
        return true;
      }
    }
    activePathEl = null;
    activeBranchIdx = -1;
    return false;
  }

  openNextBranch();

  function step(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    let budget = speedPxPerSec * dt;

    while (budget > 0 && activePathEl) {
      const remaining = activeLen - activeDrawn;
      if (budget >= remaining) {
        activePathEl.removeAttribute('stroke-dasharray');
        activePathEl.removeAttribute('stroke-dashoffset');
        // In Adaptive mode, smoothly reveal the widened ribbon as each strand finishes
        if (isAdaptive && ribbonByBranch.has(activeBranchIdx)) {
          ribbonsGroup.appendChild(createSVGEl('path', { d: ribbonByBranch.get(activeBranchIdx) }));
        }
        budget -= remaining;
        if (!openNextBranch()) break;
      } else {
        activeDrawn += budget;
        activePathEl.setAttribute('stroke-dashoffset', `${activeLen - activeDrawn}`);
        budget = 0;
      }
    }

    if (activePathEl) {
      const pt = activePathEl.getPointAtLength(Math.min(activeLen, activeDrawn));
      tipDot.setAttribute('cx', pt.x);
      tipDot.setAttribute('cy', pt.y);
      animFrameId = requestAnimationFrame(step);
    } else {
      tipDot.remove();
      animFrameId = null;
      setAnimateButtonState(false);
      drawSolution();
    }
  }

  animFrameId = requestAnimationFrame(step);
}

function generateMazeForAlgo(algo, params) {
  switch (algo) {
    case 'voronoi':
      return generateVoronoiMaze(params);
    case 'elastic':
      return generateElasticMaze(params);
    case 'reaction':
      return generateReactionMaze(params);
    case 'streamlines':
    default:
      return generateStreamlinesMaze(params);
  }
}

function getEffectiveExitMode() {
  if (customExitTarget) return 'corner';
  if (customEntryTarget) return 'tricky-any';
  return 'tricky-pair';
}

function regenerate({ newSeed = false, animate = false } = {}) {
  if (newSeed) {
    const s = Math.floor(Math.random() * 999999) + 1;
    inputSeed.value = s;
  }
  updateLabels();
  const params = readParams();
  baseMaze = generateMazeForAlgo(currentAlgo, params);
  const maze = applyExitPlacement(baseMaze, params.shape, {
    exitMode: getEffectiveExitMode(),
    customEntryTarget,
    customExitTarget,
  });
  renderMaze(maze, { animate });
}

function reapplyExitMode() {
  if (!baseMaze) {
    regenerate({ newSeed: false, animate: false });
    return;
  }
  const maze = applyExitPlacement(baseMaze, getActiveShape(), {
    exitMode: getEffectiveExitMode(),
    customEntryTarget,
    customExitTarget,
  });
  renderMaze(maze, { animate: false });
}

// =========================================================================
// Event Listeners
// =========================================================================
algoButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!btn.disabled) setAlgorithm(btn.dataset.algo);
  });
});

shapeButtons.forEach((btn) => {
  btn.addEventListener('click', () => setShape(btn.dataset.shape));
});

modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => setDisplayMode(btn.dataset.mode));
});

orientationButtons.forEach((btn) => {
  btn.addEventListener('click', () => setOrientation(btn.dataset.orientation, true));
});

langButtons.forEach((btn) => {
  btn.addEventListener('click', async () => {
    await setLanguage(btn.dataset.lang);
    syncLanguageUI();
  });
});

inputShapeFile.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      customImageEl = img;
      customImageLabel = file.name.replace(/\.[^.]+$/, '');
      uploadName.textContent = file.name;
      cachedShape = null;
      cachedShapeKey = '';
      setShape('custom');
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
  // Allow re-uploading same file if tweaked
  inputShapeFile.value = '';
});

btnPickIn.addEventListener('click', () => setPickMode(pickMode === 'in' ? null : 'in'));
btnPickOut.addEventListener('click', () => setPickMode(pickMode === 'out' ? null : 'out'));
btnResetPins.addEventListener('click', () => {
  customEntryTarget = null;
  customExitTarget = null;
  setPickMode(null);
  reapplyExitMode();
});

svgEl.addEventListener('click', (e) => {
  if (!pickMode || !currentMaze) return;
  const rect = svgEl.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * currentMaze.width;
  const y = ((e.clientY - rect.top) / rect.height) * currentMaze.height;
  if (pickMode === 'in') {
    customEntryTarget = { x, y };
  } else {
    if (!customEntryTarget && currentMaze.nodes[currentMaze.entranceId]) {
      const inN = currentMaze.nodes[currentMaze.entranceId];
      customEntryTarget = { x: inN.x, y: inN.y };
    }
    customExitTarget = { x, y };
  }
  setPickMode(null);
  reapplyExitMode();
});

function renderFinalMazeIntoGroup(maze, targetGroup) {
  const {
    width,
    height,
    pathWidth,
    nodes,
    branches,
    isRect = true,
    outerSVGPath = null,
    renderOptions = {},
  } = maze;
  const subsample = renderOptions.subsample ?? 2;
  const tension = renderOptions.tension ?? 1 / 6;
  const bgMode = getBgMode();
  const shapePath = outerSVGPath || `M 0 0 H ${width} V ${height} H 0 Z`;

  if (displayMode === 'dual') {
    const dual = getDualWallsForCurrentMaze();
    targetGroup.appendChild(createSVGEl('rect', {
      x: 0,
      y: 0,
      width,
      height,
      fill: bgMode === 'black' ? '#000000' : '#ffffff',
    }));
    targetGroup.appendChild(createSVGEl('path', {
      d: shapePath,
      fill: '#ffffff',
      'fill-rule': 'evenodd',
    }));
    targetGroup.appendChild(createSVGEl('path', {
      d: shapePath,
      fill: 'none',
      stroke: '#000000',
      'stroke-width': dual.wallWidth * 2,
      'stroke-linejoin': 'round',
      'clip-path': 'url(#explainer-shape-clip)',
    }));
    const doorsAttrs = {
      fill: 'none',
      stroke: '#ffffff',
      'stroke-width': pathWidth * 0.98,
      'stroke-linecap': 'butt',
    };
    if (bgMode === 'black') doorsAttrs['clip-path'] = 'url(#explainer-shape-clip)';
    const doorsGroup = createSVGEl('g', doorsAttrs);
    doorsGroup.appendChild(createSVGEl('line', {
      x1: dual.entryOpening.x0, y1: dual.entryOpening.y0,
      x2: dual.entryOpening.x1, y2: dual.entryOpening.y1,
    }));
    doorsGroup.appendChild(createSVGEl('line', {
      x1: dual.exitOpening.x0, y1: dual.exitOpening.y0,
      x2: dual.exitOpening.x1, y2: dual.exitOpening.y1,
    }));
    targetGroup.appendChild(doorsGroup);

    const wallsGroup = createSVGEl('g', {
      fill: 'none',
      stroke: '#000000',
      'stroke-width': dual.wallWidth,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'clip-path': 'url(#explainer-shape-clip)',
    });
    for (let i = 0; i < dual.wallChains.length; i++) {
      const ch = dual.wallChains[i];
      if (ch.length < 2) continue;
      wallsGroup.appendChild(createSVGEl('path', { d: pointsToSmoothSVGPath(ch, 1, 0.14) }));
    }
    targetGroup.appendChild(wallsGroup);
    return;
  }

  const isAdaptive = displayMode === 'adaptive';
  const adaptiveData = isAdaptive ? getAdaptiveRibbonsForCurrentMaze() : null;
  const useSilhouette = !isRect && outerSVGPath && bgMode !== 'black';

  if (useSilhouette) {
    targetGroup.appendChild(createSVGEl('rect', { x: 0, y: 0, width, height, fill: '#ffffff' }));
    targetGroup.appendChild(createSVGEl('path', { d: outerSVGPath, fill: '#000000', 'fill-rule': 'evenodd' }));
  } else {
    targetGroup.appendChild(createSVGEl('rect', { x: 0, y: 0, width, height, fill: '#000000' }));
  }

  const pathsGroup = createSVGEl('g', {
    fill: 'none',
    stroke: '#ffffff',
    'stroke-width': pathWidth,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    ...(useSilhouette ? { 'clip-path': 'url(#explainer-shape-clip)' } : {}),
  });
  for (let i = 0; i < branches.length; i++) {
    if (branches[i].length < 2) continue;
    const pts = branches[i].map((id) => nodes[id]);
    pathsGroup.appendChild(createSVGEl('path', { d: pointsToSmoothSVGPath(pts, subsample, tension) }));
  }
  targetGroup.appendChild(pathsGroup);

  if (isAdaptive && adaptiveData) {
    const ribbonsGroup = createSVGEl('g', {
      fill: '#ffffff',
      stroke: 'none',
      ...(useSilhouette ? { 'clip-path': 'url(#explainer-shape-clip)' } : {}),
    });
    for (let i = 0; i < adaptiveData.ribbons.length; i++) {
      ribbonsGroup.appendChild(createSVGEl('path', { d: adaptiveData.ribbons[i].d }));
    }
    targetGroup.appendChild(ribbonsGroup);
  }
}

function updateExplainerCardText(info) {
  if (!info || !explainerCard) return;
  const { algoId, index, total, step } = info;
  const ns = algoId || currentAlgo || 'voronoi';
  if (explainerBadge) {
    explainerBadge.textContent = t('explainer.stepBadge', { current: index + 1, total });
  }
  if (explainerTitle) {
    explainerTitle.textContent = t(`explainer.${ns}.${step.id}Title`, step.meta);
  }
  if (explainerDesc) {
    explainerDesc.textContent = t(`explainer.${ns}.${step.id}Desc`, step.meta);
  }
  if (btnExpPrev) btnExpPrev.disabled = index === 0;
  if (btnExpNext) btnExpNext.disabled = index === total - 1;
  if (explainerSteps) {
    explainerSteps.querySelectorAll('.exp-seg').forEach((seg, i) => {
      seg.classList.toggle('active', i === index);
      seg.classList.toggle('done', i < index);
    });
  }
}

const EXP_ICON_PAUSE = '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="3.5" y="2.5" width="3.2" height="11" rx="0.9" /><rect x="9.3" y="2.5" width="3.2" height="11" rx="0.9" /></svg>';
const EXP_ICON_PLAY = '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M4.2 2.7a.7.7 0 0 1 1.05-.6l8.1 5.3a.7.7 0 0 1 0 1.2l-8.1 5.3a.7.7 0 0 1-1.05-.6V2.7z" /></svg>';
const EXP_ICON_REPLAY = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.4-3.5L3 6" /><path d="M3 2.8V6h3.2" /></svg>';

function updateExplainerPlayButton() {
  if (!btnExpPlay || !activeExplainer) return;
  const { index, total } = activeExplainer.getCurrentStep();
  let label, icon;
  if (activeExplainer.isPlaying()) {
    label = t('explainer.pause');
    icon = EXP_ICON_PAUSE;
  } else if (index === total - 1) {
    label = t('explainer.replay');
    icon = EXP_ICON_REPLAY;
  } else {
    label = t('explainer.play');
    icon = EXP_ICON_PLAY;
  }
  btnExpPlay.innerHTML = icon;
  btnExpPlay.setAttribute('title', label);
  btnExpPlay.setAttribute('aria-label', label);
}

function startAlgorithmExplainer() {
  stopAnimation();
  const params = readParams();
  const tracedBase = generateMazeForAlgo(currentAlgo, { ...params, recordTrace: true });
  const maze = applyExitPlacement(tracedBase, params.shape, {
    exitMode: getEffectiveExitMode(),
    customEntryTarget,
    customExitTarget,
  });
  baseMaze = tracedBase;
  currentMaze = maze;
  currentDualWalls = null;
  currentAdaptiveRibbons = null;
  if (svgFrame) svgFrame.classList.toggle('rect-frame', maze.isRect);
  updateFooterPills(maze);

  if (explainerCard) explainerCard.classList.remove('hidden');
  setAnimateButtonState(true);

  activeExplainer = createAlgorithmExplainer(currentAlgo, {
    svgEl,
    maze,
    shape: params.shape,
    trace: tracedBase.trace,
    displayMode,
    bgMode: getBgMode(),
    dualWalls: displayMode === 'dual' ? getDualWallsForCurrentMaze() : null,
    adaptiveRibbons: displayMode === 'adaptive' ? getAdaptiveRibbonsForCurrentMaze() : null,
    renderFinalIntoGroup: (group) => renderFinalMazeIntoGroup(maze, group),
    onStepChange: (info) => {
      activeExplainerStep = info;
      updateExplainerCardText(info);
      if (info.showFinalMarkers) {
        positionMarkers(maze);
      } else {
        markerIn.classList.add('hidden');
        markerOut.classList.add('hidden');
        const oldLeaders = svgEl.querySelector('#marker-leaders');
        if (oldLeaders) oldLeaders.remove();
      }
    },
    onStateChange: () => {
      updateExplainerPlayButton();
    },
  });

  // Build clickable progress segments matching this algorithm's chapter count (6 or 7)
  if (explainerSteps) {
    const count = activeExplainer.getStepCount();
    explainerSteps.innerHTML = '';
    for (let i = 0; i < count; i++) {
      const seg = document.createElement('button');
      seg.type = 'button';
      seg.className = 'exp-seg';
      seg.setAttribute('aria-label', `Step ${i + 1}`);
      seg.addEventListener('click', () => {
        if (activeExplainer) activeExplainer.goToStep(i);
      });
      explainerSteps.appendChild(seg);
    }
  }

  activeExplainer.start();
}

function handleAnimateClick() {
  if (animFrameId != null || activeExplainer != null) {
    if (currentMaze) renderMaze(currentMaze, { animate: false });
    return;
  }
  startAlgorithmExplainer();
}

if (btnExpPrev) btnExpPrev.addEventListener('click', () => activeExplainer && activeExplainer.prev());
if (btnExpNext) btnExpNext.addEventListener('click', () => activeExplainer && activeExplainer.next());
if (btnExpPlay) btnExpPlay.addEventListener('click', () => activeExplainer && activeExplainer.togglePlay());
if (btnExpClose) {
  btnExpClose.addEventListener('click', () => {
    if (currentMaze) renderMaze(currentMaze, { animate: false });
    else stopAnimation();
  });
}

btnGenerate.addEventListener('click', () => regenerate({ newSeed: true, animate: false }));
if (btnStageAnimate) btnStageAnimate.addEventListener('click', handleAnimateClick);
if (btnStageSolution) {
  btnStageSolution.addEventListener('click', () => {
    toggleSolution.checked = !toggleSolution.checked;
    btnStageSolution.classList.toggle('active', toggleSolution.checked);
    if (currentMaze) renderMaze(currentMaze, { animate: false });
  });
}
btnRegenSeed.addEventListener('click', () => regenerate({ newSeed: false, animate: false }));
if (btnResetAlgoParams) {
  btnResetAlgoParams.addEventListener('click', () => {
    if (currentAlgo === 'voronoi') {
      ctrlRelaxIterations.value = VORONOI_DEFAULTS.relaxIterations;
      ctrlParallelism.value = VORONOI_DEFAULTS.parallelism;
      ctrlMomentum.value = VORONOI_DEFAULTS.momentum;
      ctrlFlowStrength.value = VORONOI_DEFAULTS.flowStrength;
      ctrlVNoiseScale.value = VORONOI_DEFAULTS.noiseScale;
      ctrlWinding.value = VORONOI_DEFAULTS.winding;
      ctrlSmoothIterations.value = VORONOI_DEFAULTS.smoothIterations;
    } else if (currentAlgo === 'elastic') {
      ctrlGrowthSteps.value = ELASTIC_DEFAULTS.growthSteps;
      ctrlStiffness.value = ELASTIC_DEFAULTS.stiffness;
      ctrlBranchRate.value = ELASTIC_DEFAULTS.branchRate;
      ctrlBuckleForce.value = ELASTIC_DEFAULTS.buckleForce;
      ctrlSettleSteps.value = ELASTIC_DEFAULTS.settleSteps;
    } else if (currentAlgo === 'reaction') {
      ctrlFeed.value = REACTION_DEFAULTS.feed;
      ctrlKill.value = REACTION_DEFAULTS.kill;
      ctrlRdIterations.value = REACTION_DEFAULTS.iterations;
      ctrlWavelengthScale.value = REACTION_DEFAULTS.wavelengthScale;
      ctrlRdSmooth.value = REACTION_DEFAULTS.smoothIterations;
    } else {
      ctrlTurnRadius.value = STREAMLINES_DEFAULTS.turnRadiusFactor;
      ctrlCurviness.value = STREAMLINES_DEFAULTS.curviness;
      ctrlNoiseScale.value = STREAMLINES_DEFAULTS.noiseScale;
      ctrlHugging.value = STREAMLINES_DEFAULTS.hugging;
    }
    updateLabels();
    regenerate({ newSeed: false, animate: false });
  });
}
inputSeed.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') regenerate({ newSeed: false, animate: false });
});

let debounceTimer = null;
function scheduleRegen() {
  updateLabels();
  clearTimeout(debounceTimer);
  const pw = parseFloat(ctrlPathWidth.value);
  const delay = pw <= 7 ? 160 : 75;
  debounceTimer = setTimeout(() => regenerate({ newSeed: false, animate: false }), delay);
}

[
  ctrlPathWidth,
  ctrlWallRatio,
  ctrlTurnRadius,
  ctrlCurviness,
  ctrlNoiseScale,
  ctrlHugging,
  ctrlRelaxIterations,
  ctrlParallelism,
  ctrlMomentum,
  ctrlFlowStrength,
  ctrlVNoiseScale,
  ctrlWinding,
  ctrlSmoothIterations,
  ctrlGrowthSteps,
  ctrlStiffness,
  ctrlBranchRate,
  ctrlBuckleForce,
  ctrlSettleSteps,
  ctrlFeed,
  ctrlKill,
  ctrlRdIterations,
  ctrlWavelengthScale,
  ctrlRdSmooth,
].forEach((el) => el.addEventListener('input', scheduleRegen));

toggleBgBlack.addEventListener('change', () => {
  if (currentMaze) renderMaze(currentMaze, { animate: false });
});

toggleSolution.addEventListener('change', () => {
  if (currentMaze) renderMaze(currentMaze, { animate: false });
});

toggleMarkers.addEventListener('change', () => {
  positionMarkers(currentMaze);
});

let lastPdfUrl = null;

if (btnStagePdf) {
  btnStagePdf.addEventListener('click', async () => {
  if (!currentMaze) return;

  // Open tab synchronously inside the click gesture so popup blockers never block it
  const pdfTab = window.open('about:blank', '_blank');

  const shape = getActiveShape();
  const shapeKey = currentMaze.shapeId || 'rectangle';
  const shapeLabel = t(`shapes.${shapeKey}`, {
    defaultValue: shapeKey.replace(/^./, (c) => c.toUpperCase()),
  });
  const algoLabel = t(`algos.${currentAlgo}`, { defaultValue: currentAlgo });
  const forksText = t('pdf.forks', { count: currentMaze.stats?.decisionForks ?? 0 });

  try {
    const pdfBytes = await buildMazePDF(currentMaze, shape, {
      displayMode,
      bgMode: getBgMode(),
      dualWalls: displayMode === 'dual' ? getDualWallsForCurrentMaze() : null,
      adaptiveRibbons: displayMode === 'adaptive' ? getAdaptiveRibbonsForCurrentMaze() : null,
      includeSolutionPage: togglePdfSolution.checked,
      showMarkers: toggleMarkers.checked,
      seed: inputSeed.value,
      algoLabel,
      shapeLabel,
      title: t('pdf.title', { shape: shapeLabel }),
      solutionSuffix: t('pdf.solutionSuffix'),
      subtitle: t('pdf.subtitle', { seed: inputSeed.value, algo: algoLabel, forks: forksText }),
      footerRightText: t('pdf.siteUrl'),
      inLabelText: t('markers.in'),
      outLabelText: t('markers.out'),
    });

    const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
    const pdfUrl = URL.createObjectURL(pdfBlob);
    if (lastPdfUrl) URL.revokeObjectURL(lastPdfUrl);
    lastPdfUrl = pdfUrl;

    if (pdfTab && !pdfTab.closed) {
      pdfTab.location.href = pdfUrl;
    } else {
      // Fallback if browser blocked popups entirely
      const a = document.createElement('a');
      a.href = pdfUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  } catch (err) {
    if (pdfTab && !pdfTab.closed) pdfTab.close();
    console.error('PDF generation failed:', err);
  }
  });
}

if (btnDownload) {
  btnDownload.addEventListener('click', () => {
  if (!currentMaze) return;
  const svgStr = buildStandaloneSVG(currentMaze, {
    showSolution: toggleSolution.checked,
    bgMode: getBgMode(),
    displayMode,
    dualWalls: displayMode === 'dual' ? getDualWallsForCurrentMaze() : null,
    adaptiveRibbons: displayMode === 'adaptive' ? getAdaptiveRibbonsForCurrentMaze() : null,
  });
  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${t('pdf.filePrefix')}-${currentAlgo}-${displayMode}-${currentMaze.shapeId || 'rect'}-seed${inputSeed.value}.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  });
}

function setAdvancedOpen(open) {
  if (!advancedPanel || !appEl || !btnToggleAdvanced) return;
  advancedPanel.classList.toggle('hidden', !open);
  appEl.classList.toggle('advanced-open', open);
  btnToggleAdvanced.classList.toggle('active', open);
  btnToggleAdvanced.setAttribute('aria-expanded', String(open));
}

if (btnToggleAdvanced) {
  btnToggleAdvanced.addEventListener('click', () => {
    setAdvancedOpen(advancedPanel.classList.contains('hidden'));
  });
}
if (btnCloseAdvanced) {
  btnCloseAdvanced.addEventListener('click', () => setAdvancedOpen(false));
}

// Initial render (default to #2 Poisson-Disk Voronoi + i18next language detection)
initI18n().then(() => {
  syncLanguageUI();
  setAlgorithm('voronoi', false);
  updateLabels();
  regenerate({ newSeed: false, animate: false });
});
