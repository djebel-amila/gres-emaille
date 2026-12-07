/*
 * Granulat — couleurs.js
 * -----------------------------------------------------------------------------
 * Répartition des grains entre 1, 2 ou 3 couleurs, et conversion CMJN → RVB
 * pour l'aperçu à l'écran.
 *
 * La répartition ne modifie jamais la géométrie : on peut changer les couleurs,
 * leurs parts ou le mode sans déplacer un seul grain.
 */
(function (G) {
  'use strict';

  /**
   * Conversion CMJN (0–100) → hexadécimal RVB, par la formule naïve.
   * Ce n'est qu'un aperçu : le rendu imprimé dépend du profil ICC et du support.
   */
  G.cmykToHex = function (cmyk) {
    const [C, M, Y, K] = cmyk.map((v) => G.clamp(v, 0, 100) / 100);
    const h = (v) => Math.round(255 * v).toString(16).padStart(2, '0');
    return '#' + h((1 - C) * (1 - K)) + h((1 - M) * (1 - K)) + h((1 - Y) * (1 - K));
  };

  /**
   * Conversion hexadécimal → CMJN (0–100, entiers), formule naïve inverse.
   * Sert quand la couleur est choisie au sélecteur ou saisie en hexadécimal :
   * les valeurs CMJN obtenues sont un point de départ, à vérifier pour l'impression.
   */
  G.hexToCmyk = function (hex) {
    const v = parseInt(hex.slice(1), 16);
    const r = ((v >> 16) & 255) / 255, g = ((v >> 8) & 255) / 255, b = (v & 255) / 255;
    const k = 1 - Math.max(r, g, b);
    if (k >= 1) return [0, 0, 0, 100];
    const f = (x) => Math.round(((1 - x - k) / (1 - k)) * 100);
    return [f(r), f(g), f(b), Math.round(k * 100)];
  };

  /** Normalise une saisie hexadécimale (« abc », « #A1B2C3 »…) ; renvoie null si invalide. */
  G.parseHex = function (s) {
    s = String(s || '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(s)) s = s.split('').map((c) => c + c).join('');
    return /^[0-9a-f]{6}$/i.test(s) ? '#' + s.toLowerCase() : null;
  };

  /** Couleur d'écran d'une couleur de l'application : la valeur hex saisie, sinon celle déduite du CMJN. */
  G.colorHex = (c) => c.hex || G.cmykToHex(c.cmyk);

  /**
   * Répartit les grains d'une tuile entre les couleurs actives.
   * Ajoute à « res » un tableau « layers » : un chemin SVG par couleur.
   *
   * Principe : chaque grain reçoit une « clé » de tri selon le mode choisi,
   *   - aléatoire : clé au hasard ;
   *   - taille    : clé = diamètre (petits grains → couleur 1) ;
   *   - zones     : clé = valeur d'un second bruit de Perlin à la position du grain,
   *                 plus un décalage aléatoire propre à chaque grain. Sans décalage,
   *                 les frontières entre couleurs sont nettes ; plus il est grand
   *                 (curseur « Empiètement »), plus les grains d'une zone débordent
   *                 sur la voisine : la transition devient progressive. Le décalage
   *                 suit une loi triangulaire, pour un fondu plus doux sur les bords.
   * On trie les grains par clé, puis on les distribue dans l'ordre entre les
   * couleurs, de façon que chaque couleur couvre sa part de SURFACE encrée.
   */
  G.colorize = function (res, p, seed) {
    const n = p.nColors, gr = res.grains;
    if (n === 1 || !gr.length) {
      res.layers = [gr.map((g) => g.d).join('')];
      return res;
    }
    // Flux de hasard séparé : la couleur ne perturbe pas le placement.
    const rng = G.mulberry32((seed ^ 0x68e31da4) >>> 0);

    /*
     * Mode « selon l'image » : chaque grain tire sa couleur au hasard, avec des
     * probabilités proportionnelles aux parts des encres à sa position (a_k^e).
     * L'empiètement règle l'exposant e : 50 % → e = 1 (mélanges fidèles à
     * l'image) ; 0 % → e = 8 (presque toujours la couleur dominante, frontières
     * franches) ; 100 % → e = 1/8 (couleurs présentes presque à parts égales).
     */
    if (p.colorMode === 'ref' && gr[0].ak) {
      const b = (p.colorBlend ?? 50) / 100, e = 2 ** (3 * (1 - 2 * b));
      const layers = Array.from({ length: n }, () => []);
      const w = new Float64Array(n);
      for (const g of gr) {
        let mx = 0;
        for (let q = 0; q < n; q++) { const a = g.ak[q] || 0; if (a > mx) mx = a; }
        let tot = 0;
        for (let q = 0; q < n; q++) { w[q] = mx > 1e-6 ? ((g.ak[q] || 0) / mx) ** e : 1; tot += w[q]; }
        let r = rng() * tot, q = 0;
        while (q < n - 1 && (r -= w[q]) > 0) q++;
        layers[q].push(g.d);
      }
      res.layers = layers.map((l) => l.join(''));
      return res;
    }
    let key;
    if (p.colorMode === 'size') {
      key = gr.map((g) => g.diam + rng() * 1e-6);          // petit bruit pour départager les égalités
    } else if (p.colorMode === 'zone') {
      const nz = G.makePerlin((seed ^ 0x1b873593) >>> 0), f = 1 / p.noiseScale;
      const amp = ((p.colorBlend ?? 0) / 100) * 0.45;          // ≈ largeur du fondu, en unités de bruit
      key = gr.map((g) => G.fbm(nz, g.x * f + 311.7, g.y * f + 97.1, 2) + amp * (rng() + rng() - 1) + rng() * 1e-6);
    } else {
      key = gr.map(() => rng());
    }

    const order = gr.map((_, i) => i).sort((a, b) => key[a] - key[b]);
    const shares = p.colors.slice(0, n).map((c) => Math.max(0, c.share));
    const tot = shares.reduce((a, b) => a + b, 0) || 1;
    const areaTot = gr.reduce((a, g) => a + g.area, 0);

    const layers = Array.from({ length: n }, () => []);
    let ci = 0, bound = (shares[0] / tot) * areaTot, acc = 0;
    for (const gi of order) {
      const a = gr[gi].area, mid = acc + a / 2;          // le grain va à la couleur où tombe son milieu
      while (ci < n - 1 && mid > bound) { ci++; bound += (shares[ci] / tot) * areaTot; }
      layers[ci].push(gr[gi].d);
      acc += a;
    }
    res.layers = layers.map((l) => l.join(''));
    return res;
  };
})(window.Granulat = window.Granulat || {});

