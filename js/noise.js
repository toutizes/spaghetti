/**
 * Seeded PRNG (Mulberry32) and smooth 2D Gradient Noise (Perlin-style).
 */

export function createRNG(seed) {
  let s = (seed >>> 0) || 1;
  return function rng() {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Noise2D {
  constructor(seed = 1337) {
    const rng = createRNG(seed);
    this.perm = new Uint8Array(512);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
    }
    // 16 unit gradients for smooth isotropic 2D noise
    this.grads = [];
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI * 2) / 16;
      this.grads.push([Math.cos(a), Math.sin(a)]);
    }
  }

  fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  lerp(a, b, t) {
    return a + t * (b - a);
  }

  noise(x, y) {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);

    const u = this.fade(xf);
    const v = this.fade(yf);

    const perm = this.perm;
    const aa = perm[perm[X] + Y] & 15;
    const ab = perm[perm[X] + Y + 1] & 15;
    const ba = perm[perm[X + 1] + Y] & 15;
    const bb = perm[perm[X + 1] + Y + 1] & 15;

    const gaa = this.grads[aa];
    const gab = this.grads[ab];
    const gba = this.grads[ba];
    const gbb = this.grads[bb];

    const x1 = this.lerp(gaa[0] * xf + gaa[1] * yf, gba[0] * (xf - 1) + gba[1] * yf, u);
    const x2 = this.lerp(gab[0] * xf + gab[1] * (yf - 1), gbb[0] * (xf - 1) + gbb[1] * (yf - 1), u);

    return this.lerp(x1, x2, v); // roughly in [-1, 1]
  }

  fbm(x, y, octaves = 2) {
    let value = 0;
    let amp = 0.65;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      value += amp * this.noise(x * freq, y * freq);
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return value / norm;
  }
}
