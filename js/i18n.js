/**
 * Internationalization (i18n) powered by i18next (EN / FR).
 *
 * Language selection priority:
 *   1. URL query param (?lang=fr or ?lang=en)
 *   2. Saved user preference in localStorage ('spaghetti-maze-lang')
 *   3. Hostname auto-detection (hosts containing "labyrinthe" default to FR; others to EN)
 */

import i18next from './vendor/i18next.esm.js';

const STORAGE_KEY = 'spaghetti-maze-lang';
const SUPPORTED_LANGS = ['en', 'fr'];

export const resources = {
  en: {
    translation: {
      pageTitle: 'Spaghetti Maze — Printable Organic Maze Generator',
      brandTitle: 'Spaghetti Maze',
      brandSubtitle: 'Printable organic black & white mazes',

      sections: {
        shape: '1. Shape',
        entryExit: '2. Entry & Exit',
        size: '3. Orientation',
        style: '4. Style',
        display: '5. Display Options',
        advancedToggle: 'Advanced Settings & Stats',
        advancedHeader: 'Advanced & Stats',
        algorithm: 'Algorithm',
        seed: 'Seed',
        algoParams: 'Algorithm Parameters',
        stats: 'Stats',
      },

      shapes: {
        rectangle: 'Rectangle',
        ellipse: 'Ellipse',
        heart: 'Heart',
        tree: 'Pinetree',
        profile: 'Profile',
        cloud: 'Cloud',
        custom: 'Custom',
        upload: 'Your shape (Photo / SVG)',
      },

      entryExit: {
        placeIn: 'Place IN',
        placeOut: 'Place OUT',
        reset: 'Reset',
        placeInTitle: 'Click outline to place entrance',
        placeOutTitle: 'Click outline to place exit',
        resetTitle: 'Reset IN/OUT to automatic Tricky Pair',
      },

      orientations: {
        portrait: 'Portrait',
        landscape: 'Landscape',
        square: 'Square',
      },

      style: {
        path: 'Path',
        walls: 'Walls',
        pathWidth: 'Path Width',
        wallThickness: 'Wall Thickness',
      },

      display: {
        blackBg: 'Black background',
        showSolution: 'Solution',
        showMarkers: 'IN / OUT labels',
        includePdfSolution: 'Solution on PDF page 2',
      },

      toolbar: {
        newMaze: '↻ New Maze',
        solution: 'Solution',
        animate: '▶ Animate',
        stop: '■ Finish',
        svg: 'Download SVG ↓',
        openPdf: 'PDF',
        closeAdvanced: 'Close advanced settings',
        applySeed: 'Apply',
        resetParams: 'Defaults',
      },

      markers: {
        in: 'IN',
        out: 'OUT',
      },

      footer: {
        forks_one: '{{count}} tricky fork',
        forks_other: '{{count}} tricky forks',
        packed: '{{pct}}% packed',
        seed: 'Seed #{{seed}}',
      },

      algos: {
        streamlines: 'Branching Streamlines',
        voronoi: 'Poisson-Disk Voronoi',
        elastic: 'Elastic Curve Packing',
        reaction: 'Reaction-Diffusion',
      },

      params: {
        turnRadiusFactor: 'Min Turn Radius',
        curviness: 'Curviness / Meander',
        noiseScale: 'Wave Frequency',
        hugging: 'Parallel Hugging',
        relaxIterations: 'Packing / Relaxation',
        parallelism: 'Parallel Paths',
        momentum: 'Path Momentum',
        flowStrength: 'Flow Field Alignment',
        vNoiseScale: 'Wave Frequency',
        winding: 'Corridor Winding',
        smoothIterations: 'Curve Smoothing',
        growthSteps: 'Growth Iterations',
        stiffness: 'Bending Stiffness',
        branchRate: 'Fork Density',
        buckleForce: 'Buckling / Wrinkle',
        settleSteps: 'Elastic Settling',
        feed: 'Feed Rate (F)',
        kill: 'Kill Rate (k)',
        rdIterations: 'Simulation Steps',
        wavelengthScale: 'Stripe Scale',
        rdSmooth: 'Curve Smoothing',
      },

      stats: {
        branches: 'Branches',
        packing: 'Packing',
        solution: 'Solution',
        trickyForks: 'Tricky Forks',
        trapScore: 'Trap Score',
        time: 'Time',
      },

      pdf: {
        title: 'Spaghetti Maze ({{shape}})',
        solutionSuffix: ' - Solution',
        subtitle: 'Seed #{{seed}} - {{algo}} - {{forks}}',
        forks_one: '{{count}} tricky fork',
        forks_other: '{{count}} tricky forks',
        filePrefix: 'spaghetti-maze',
        siteUrl: 'spaghetti-maze.web.app',
      },
    },
  },

  fr: {
    translation: {
      pageTitle: 'Labyrinthe-o-Spaghetti — Générateur de labyrinthes organiques',
      brandTitle: 'Labyrinthe-o-Spaghetti',
      brandSubtitle: 'Labyrinthes organiques noir & blanc imprimables',

      sections: {
        shape: '1. Forme',
        entryExit: '2. Entrée & Sortie',
        size: '3. Orientation',
        style: '4. Style',
        display: '5. Affichage',
        advancedToggle: 'Paramètres avancés & Stats',
        advancedHeader: 'Avancé & Stats',
        algorithm: 'Algorithme',
        seed: 'Petite Graine',
        algoParams: 'Paramètres de l’algo',
        stats: 'Statistiques',
      },

      shapes: {
        rectangle: 'Rectangle',
        ellipse: 'Ellipse',
        heart: 'Cœur',
        tree: 'Sapin',
        profile: 'Profil',
        cloud: 'Nuage',
        custom: 'Image',
        upload: 'Ta forme (Photo / SVG)',
      },

      entryExit: {
        placeIn: 'Entrée',
        placeOut: 'Sortie',
        reset: 'Auto',
        placeInTitle: 'Cliquer sur le contour pour placer l’entrée',
        placeOutTitle: 'Cliquer sur le contour pour placer la sortie',
        resetTitle: 'Replacer Entrée/Sortie automatiquement',
      },

      orientations: {
        portrait: 'Portrait',
        landscape: 'Paysage',
        square: 'Carré',
      },

      style: {
        path: 'Chemins',
        walls: 'Murs',
        pathWidth: 'Largeur du chemin',
        wallThickness: 'Épaisseur des murs',
      },

      display: {
        blackBg: 'Fond noir',
        showSolution: 'Solution',
        showMarkers: 'Entrée / Sortie',
        includePdfSolution: 'Solution en page 2 PDF',
      },

      toolbar: {
        newMaze: '↻ Nouveau',
        solution: 'Solution',
        animate: '▶ Animer',
        stop: '■ Finir',
        svg: 'Télécharger SVG ↓',
        openPdf: 'PDF',
        closeAdvanced: 'Fermer les paramètres avancés',
        applySeed: 'Appliquer',
        resetParams: 'Par défaut',
      },

      markers: {
        in: 'ENTRÉE',
        out: 'SORTIE',
      },

      footer: {
        forks_one: '{{count}} embranchement piège',
        forks_other: '{{count}} embranchements pièges',
        packed: '{{pct}}% rempli',
        seed: 'Petite graine #{{seed}}',
      },

      algos: {
        streamlines: 'Rationalisation de branchement',
        voronoi: 'Voronoï Poisson-Disk',
        elastic: 'Courbes élastiques',
        reaction: 'Réaction-Diffusion',
      },

      params: {
        turnRadiusFactor: 'Rayon de courbure min.',
        curviness: 'Sinuosité / Méandres',
        noiseScale: 'Fréquence des vagues',
        hugging: 'Collage parallèle',
        relaxIterations: 'Compacité / Relaxation',
        parallelism: 'Chemins parallèles',
        momentum: 'Inertie du chemin',
        flowStrength: 'Alignement du flux',
        vNoiseScale: 'Fréquence des vagues',
        winding: 'Sinuosité des couloirs',
        smoothIterations: 'Lissage des courbes',
        growthSteps: 'Étapes de croissance',
        stiffness: 'Rigidité de courbure',
        branchRate: 'Densité des fourches',
        buckleForce: 'Plissement / Ondulation',
        settleSteps: 'Relaxation élastique',
        feed: 'Taux d’apport (F)',
        kill: 'Taux d’extinction (k)',
        rdIterations: 'Étapes de simulation',
        wavelengthScale: 'Échelle des bandes',
        rdSmooth: 'Lissage des courbes',
      },

      stats: {
        branches: 'Branches',
        packing: 'Remplissage',
        solution: 'Solution',
        trickyForks: 'Pièges',
        trapScore: 'Difficulté',
        time: 'Temps',
      },

      pdf: {
        title: 'Labyrinthe-o-Spaghetti ({{shape}})',
        solutionSuffix: ' - Solution',
        subtitle: 'Petite graine #{{seed}} - {{algo}} - {{forks}}',
        forks_one: '{{count}} piège',
        forks_other: '{{count}} pièges',
        filePrefix: 'labyrinthe-o-spaghetti',
        siteUrl: 'labyrinthe-o-spaghetti.web.app',
      },
    },
  },
};

function normalizeLang(raw) {
  if (!raw) return null;
  const code = String(raw).trim().toLowerCase().slice(0, 2);
  return SUPPORTED_LANGS.includes(code) ? code : null;
}

export function detectInitialLanguage() {
  if (typeof window === 'undefined') return 'en';

  // 1. Explicit URL query (?lang=fr or ?lang=en)
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = normalizeLang(params.get('lang'));
    if (fromQuery) return fromQuery;
  } catch {
    // ignore
  }

  // 2. Saved preference from language switcher
  try {
    const saved = normalizeLang(window.localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch {
    // ignore
  }

  // 3. Hostname auto-detection (labyrinthe-o-spaghetti.web.app -> FR)
  const host = (window.location.hostname || '').toLowerCase();
  if (host.includes('labyrinthe')) return 'fr';

  return 'en';
}

export async function initI18n(lng = detectInitialLanguage()) {
  await i18next.init({
    lng: normalizeLang(lng) || 'en',
    fallbackLng: 'en',
    resources,
    interpolation: {
      escapeValue: false,
    },
  });
  return i18next;
}

export function t(key, opts) {
  return i18next.t(key, opts);
}

export function getCurrentLanguage() {
  return normalizeLang(i18next.language) || 'en';
}

export async function setLanguage(lng) {
  const next = normalizeLang(lng) || 'en';
  await i18next.changeLanguage(next);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
  } catch {
    // ignore
  }
  return next;
}

export function applyTranslations(root = document) {
  if (!root) return;
  const lang = getCurrentLanguage();
  if (root === document) {
    document.documentElement.lang = lang;
    document.title = t('pageTitle');
  }

  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key));
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key));
  });
}

export { i18next };
