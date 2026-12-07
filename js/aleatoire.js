/*
 * Granulat — aleatoire.js
 * -----------------------------------------------------------------------------
 * Outils de hasard déterministe et de bruit de Perlin.
 *
 * Tout le hasard de l'application passe par un générateur « à graine » :
 * avec la même graine et les mêmes paramètres, on obtient toujours exactement
 * la même tuile. C'est ce qui rend un design reproductible et archivable.
 *
 * Les modules partagent un espace de noms global unique : window.Granulat.
 * (Pas de modules ES, pour que l'application fonctionne en ouvrant
 *  simplement le fichier HTML, sans serveur.)
 */
(function (G) {
  'use strict';

  /** Borne une valeur entre a et b. */
  G.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /**
   * Générateur pseudo-aléatoire « Mulberry32 ».
   * Rapide, de bonne qualité pour un usage graphique, et surtout déterministe.
   * Renvoie une fonction qui produit un nombre dans [0, 1) à chaque appel.
   */
  G.mulberry32 = function (a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  /** Tirage selon une loi normale centrée réduite (méthode de Box-Muller). */
  G.gauss = function (rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  };

  /** Nouvelle graine au hasard (non déterministe : sert pour « Nouvelle variante »). */
  G.randomSeed = () => Math.floor(Math.random() * 2147483647);

  /**
   * Bruit de Perlin 2D classique (Ken Perlin, version « améliorée » de 2002).
   * La table de permutation est mélangée à partir d'une graine, ce qui donne
   * un motif de bruit différent pour chaque graine.
   * Renvoie une fonction noise(x, y) dont les valeurs sont environ dans [-1, 1].
   */
  G.makePerlin = function (seed) {
    const rng = G.mulberry32(seed);
    const perm = [...Array(256).keys()];
    for (let i = 255; i > 0; i--) {             // mélange de Fisher-Yates
      const j = Math.floor(rng() * (i + 1));
      const t = perm[i]; perm[i] = perm[j]; perm[j] = t;
    }
    const p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) p[i] = perm[i & 255];

    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10); // lissage quintique
    const lerp = (a, b, t) => a + (b - a) * t;
    const grad = (h, x, y) => {
      switch (h & 7) {
        case 0: return x + y;  case 1: return -x + y;
        case 2: return x - y;  case 3: return -x - y;
        case 4: return x;      case 5: return -x;
        case 6: return y;      default: return -y;
      }
    };

    return function (x, y) {
      let X = Math.floor(x), Y = Math.floor(y);
      x -= X; y -= Y; X &= 255; Y &= 255;
      const u = fade(x), v = fade(y);
      const aa = p[p[X] + Y], ab = p[p[X] + Y + 1];
      const ba = p[p[X + 1] + Y], bb = p[p[X + 1] + Y + 1];
      return lerp(
        lerp(grad(aa, x, y), grad(ba, x - 1, y), u),
        lerp(grad(ab, x, y - 1), grad(bb, x - 1, y - 1), u),
        v
      );
    };
  };

  /**
   * Bruit fractal (fBm) : somme de plusieurs octaves de Perlin, chacune deux fois
   * plus fine et deux fois moins forte que la précédente. Donne des formes plus
   * naturelles qu'une seule octave. Valeur renvoyée environ dans [-1, 1].
   */
  G.fbm = function (noise, x, y, octaves) {
    let v = 0, amp = 1, freq = 1, tot = 0;
    for (let o = 0; o < octaves; o++) {
      v += amp * noise(x * freq, y * freq);
      tot += amp; amp *= 0.5; freq *= 2;
    }
    return v / tot;
  };
})(window.Granulat = window.Granulat || {});

