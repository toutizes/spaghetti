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
        animate: '▶ Explain',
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

      explainer: {
        stepBadge: 'Step {{current}} / {{total}}',
        prev: 'Prev',
        next: 'Next',
        pause: 'Pause',
        play: 'Play',
        replay: 'Replay',
        close: 'Done',
        voronoi: {
          shapeTitle: 'Silhouette & Rim Anchors',
          shapeDesc: 'Extract the shape boundary and place {{count}} anchor dots along the inside rim to reserve the outer wall.',
          poissonTitle: 'Poisson-Disk Dots',
          poissonDesc: 'Bridson sampling scatters {{count}} random dots inside the shape while enforcing a minimum spacing so paths never overlap.',
          relaxTitle: 'Organic Relaxation',
          relaxDesc: 'Nearby dots gently repel each other and fill any remaining gaps, forming tight, even spacing without turning into a rigid grid.',
          delaunayTitle: 'Delaunay Neighbor Mesh',
          delaunayDesc: 'A planar Delaunay triangulation connects neighboring dots with {{edges}} wall-safe candidate bridges—no two bridges ever cross.',
          carveTitle: 'Connecting Dots into Spaghetti',
          carveDesc: 'Guided by a smooth flow field and parallel-lane hugging, a growing tree links dots into {{edges}} branching corridors with zero loops.',
          smoothTitle: 'Curve Smoothing & Final Style',
          smoothDesc: 'Clearance-safe Laplacian smoothing turns polygonal segments into silky curves, then morphs into your chosen Path or Walls render.',
          exitsTitle: 'Tricky Entry & Exit Pair',
          exitsDesc: 'Perimeter openings are scored to pick a long, deceptive pair with {{forks}} tricky forks—ready to solve or print!',
        },
        streamlines: {
          flowTitle: 'Silhouette & Organic Flow Field',
          flowDesc: 'Inside the shape boundary, a smooth 2D gradient-noise flow field sets the swirling currents that steer every spaghetti strand.',
          mainStrandTitle: 'Growing the Primary Strand',
          mainStrandDesc: 'Starting from the rim, the first spaghetti strand snakes through the flow field with smooth, curvature-bounded turns.',
          forksTitle: 'Spawning S-Curve & Y-Branches',
          forksDesc: 'Steered by the same noise field, {{count}} new branches sprout from existing paths. Each growing tip carries a safety clearance circle across 19 steering angles—curving around neighbors and stopping as a dead end before colliding.',
          pocketsTitle: 'Pocket Gap-Filling',
          pocketsDesc: 'A final pass tucks {{count}} compact emerald micro-branches into every remaining empty pocket for tight, even packing.',
          styleTitle: 'Final Style Render',
          styleDesc: 'The branching streamline tree transforms smoothly into your chosen Path or Walls render style.',
          exitsTitle: 'Tricky Entry & Exit Pair',
          exitsDesc: 'Perimeter openings are scored to pick a long, deceptive pair with {{forks}} tricky forks—ready to solve or print!',
        },
        elastic: {
          spineTitle: 'Initial Elastic Spine',
          spineDesc: 'We seed a flexible spring-chain of {{nodes}} connected vertices across the interior of the silhouette.',
          growTitle: 'Differential Growth & Buckling',
          growDesc: 'Edges in open space subdivide and lengthen while bending stiffness and repulsion force the curve to buckle into organic wrinkles.',
          budTitle: 'Y-Fork Budding & Expansion',
          budDesc: 'Strands sprout new emerald Y-fork tips into empty voids as the elastic tree expands to {{nodes}} vertices without crossing.',
          settleTitle: 'Elastic Physics Settling',
          settleDesc: 'Without adding new nodes, springs relax and moving amber vertices glide into equilibrium for crisp, uniform wall spacing.',
          styleTitle: 'Final Style Render',
          styleDesc: 'The settled elastic skeleton renders into silky Catmull–Rom curves in your chosen Path or Walls style.',
          exitsTitle: 'Tricky Entry & Exit Pair',
          exitsDesc: 'Perimeter openings are scored to pick a long, deceptive pair with {{forks}} tricky forks—ready to solve or print!',
        },
        reaction: {
          seedTitle: 'Chemical Activator Seeds',
          seedDesc: 'Inside the silhouette, we initialize a Gray–Scott chemical grid with organic activator seeds ready to react and diffuse.',
          turingTitle: 'Gray–Scott Turing Labyrinth',
          turingDesc: 'Two virtual chemicals react and diffuse step-by-step, spontaneously self-organizing into coral-like labyrinth stripes.',
          skeletonTitle: 'Threshold & Skeletonization',
          skeletonDesc: 'Bright chemical bands are thresholded and thinned by Zhang–Suen skeletonization into a crisp 1-pixel centerline graph.',
          cyclesTitle: 'Breaking Loops into a Tree',
          cyclesDesc: 'Turing patterns naturally contain closed loops—Union-Find detects {{cuts}} red cycle bridges and snaps them open cleanly.',
          bridgesTitle: 'Bridging Disconnected Islands',
          bridgesDesc: 'Kruskal’s algorithm adds {{bridges}} wall-safe emerald bridges to unify every disconnected island into one single solvable maze.',
          smoothTitle: 'Curve Smoothing & Final Style',
          smoothDesc: 'Laplacian smoothing turns the pixel-staircase skeleton into silky organic curves, then cross-fades into Path or Walls.',
          exitsTitle: 'Tricky Entry & Exit Pair',
          exitsDesc: 'Perimeter openings are scored to pick a long, deceptive pair with {{forks}} tricky forks—ready to solve or print!',
        },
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
        animate: '▶ Expliquer',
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

      explainer: {
        stepBadge: 'Étape {{current}} / {{total}}',
        prev: 'Préc.',
        next: 'Suiv.',
        pause: 'Pause',
        play: 'Lire',
        replay: 'Rejouer',
        close: 'Fermer',
        voronoi: {
          shapeTitle: 'Silhouette & points de contour',
          shapeDesc: 'On extrait le contour de la forme et on place {{count}} points d’ancrage sur le bord intérieur pour réserver le mur externe.',
          poissonTitle: 'Points Poisson-Disk',
          poissonDesc: 'L’échantillonnage de Bridson disperse {{count}} points aléatoires avec un espacement minimal garanti pour éviter tout chevauchement.',
          relaxTitle: 'Relaxation organique',
          relaxDesc: 'Les points se repoussent doucement et comblent les éventuels espaces vides, créant un maillage dense et régulier sans devenir une grille rigide.',
          delaunayTitle: 'Maillage de Delaunay',
          delaunayDesc: 'Une triangulation planaire de Delaunay relie les points voisins par {{edges}} ponts candidats sans jamais se croiser.',
          carveTitle: 'Relier les points en spaghettis',
          carveDesc: 'Guidé par un champ de flux et l’alignement parallèle, l’arbre relie les points en {{edges}} couloirs ramifiés sans aucune boucle.',
          smoothTitle: 'Lissage des courbes & rendu final',
          smoothDesc: 'Un lissage sécurisé transforme les segments en courbes fluides, puis révèle votre style Chemins ou Murs.',
          exitsTitle: 'Entrée & Sortie piégeuses',
          exitsDesc: 'Les ouvertures du contour sont évaluées pour choisir le duo le plus trompeur avec {{forks}} embranchements pièges !',
        },
        streamlines: {
          flowTitle: 'Silhouette & champ de flux',
          flowDesc: 'Dans la forme, un champ de bruit lisse définit les courants organiques qui guideront chaque brin de spaghetti.',
          mainStrandTitle: 'Croissance du brin principal',
          mainStrandDesc: 'Depuis le bord, un premier chemin serpente dans le champ de flux avec des virages fluides à courbure maîtrisée.',
          forksTitle: 'Ramifications en S et en Y',
          forksDesc: 'Guidées par le même champ de bruit, {{count}} branches poussent depuis les chemins existants. Chaque pointe vérifie un cercle de sécurité sur 19 angles—contournant ses voisines et s’arrêtant en impasse avant toute collision.',
          pocketsTitle: 'Remplissage des poches vides',
          pocketsDesc: 'Une passe finale glisse {{count}} micro-branches émeraude dans les derniers espaces vides pour un remplissage dense.',
          styleTitle: 'Rendu final',
          styleDesc: 'L’arbre ramifié se transforme en douceur selon votre style Chemins ou Murs.',
          exitsTitle: 'Entrée & Sortie piégeuses',
          exitsDesc: 'Les ouvertures du contour sont évaluées pour choisir le duo le plus trompeur avec {{forks}} embranchements pièges !',
        },
        elastic: {
          spineTitle: 'Colonne élastique initiale',
          spineDesc: 'On place une chaîne souple de {{nodes}} sommets reliés par des ressorts à travers l’intérieur de la silhouette.',
          growTitle: 'Croissance différentielle & plissement',
          growDesc: 'Les arêtes en zone libre se subdivisent tandis que la rigidité et la répulsion font onduler la courbe organiquement.',
          budTitle: 'Bourgeonnement & expansion',
          budDesc: 'De nouvelles fourches émeraude bourgeonnent dans les zones libres jusqu’à atteindre {{nodes}} sommets sans croisement.',
          settleTitle: 'Relaxation élastique',
          settleDesc: 'Sans ajouter de points, les ressorts s’équilibrent et les sommets ambre glissent en place pour des murs bien réguliers.',
          styleTitle: 'Rendu final',
          styleDesc: 'Le squelette élastique équilibré se fond en courbes fluides selon votre style Chemins ou Murs.',
          exitsTitle: 'Entrée & Sortie piégeuses',
          exitsDesc: 'Les ouvertures du contour sont évaluées pour choisir le duo le plus trompeur avec {{forks}} embranchements pièges !',
        },
        reaction: {
          seedTitle: 'Graines chimiques initiales',
          seedDesc: 'À l’intérieur de la silhouette, on initialise une grille chimique de Gray–Scott parsemée d’activateurs.',
          turingTitle: 'Labyrinthe de Turing (Gray–Scott)',
          turingDesc: 'Deux réactifs virtuels diffusent et réagissent, s’auto-organisant spontanément en méandres façon corail.',
          skeletonTitle: 'Seuillage & squelettisation',
          skeletonDesc: 'Les bandes lumineuses sont seuillées puis amincies par l’algorithme de Zhang–Suen en un squelette fin d’un pixel.',
          cyclesTitle: 'Ouverture des boucles',
          cyclesDesc: 'Les motifs de Turing comportent des boucles fermées : Union-Find repère {{cuts}} ponts rouges et les coupe proprement.',
          bridgesTitle: 'Connexion des îlots isolés',
          bridgesDesc: 'L’algorithme de Kruskal ajoute {{bridges}} ponts émeraude sécurisés pour relier tous les îlots en un seul labyrinthe.',
          smoothTitle: 'Lissage des courbes & rendu final',
          smoothDesc: 'Le lissage transforme les escaliers de pixels en courbes fluides, puis révèle votre style Chemins ou Murs.',
          exitsTitle: 'Entrée & Sortie piégeuses',
          exitsDesc: 'Les ouvertures du contour sont évaluées pour choisir le duo le plus trompeur avec {{forks}} embranchements pièges !',
        },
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
