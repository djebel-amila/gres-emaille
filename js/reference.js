/*
 * Granulat v2 — reference.js
 * -----------------------------------------------------------------------------
 * Rétro-ingénierie d'une image de référence.
 *
 * Modèle : les grains sont imprimés sur un carreau blanc. Vu de loin, chaque
 * zone a la couleur d'un mélange optique entre le blanc du carreau et les
 * encres des grains, au prorata de la surface qu'ils couvrent. En lumière
 * linéaire :
 *     couleur = blanc − Σ a_k × (blanc − encre_k)
 * où a_k est la part de surface couverte par la couleur k (a_k ≥ 0, Σ a_k ≤ 1).
 *
 * L'analyse retrouve, à partir de l'image :
 *   1. le blanc du support (les pixels les plus clairs) ;
 *   2. les 1 à 4 encres : regroupement des pixels par « direction » de couleur
 *      (un rose et un rouge ont la même direction : le rose est du rouge dilué
 *      dans le blanc), puis intensité prise sur les pixels les plus saturés ;
 *   3. pour chaque pixel, les parts a_k (moindres carrés non négatifs).
 * On en tire :
 *   - la DENSITÉ locale = Σ a_k (les zones blanches de l'image restent vides) ;
 *   - la RÉPARTITION des couleurs = a_k / Σ a_k (les mélanges et transitions de
 *     l'image deviennent des mélanges de grains) ;
 *   - les BLOBS, qui sont ceux de l'image elle-même.
 * Le nombre d'encres est choisi automatiquement (le plus petit qui reproduit
 * bien l'image), ou imposé.
 */
(function (G) {
  'use strict';

  const ANALYSIS_SIDE = 320;   // l'image est analysée à 320 px de côté au plus

  const toLin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const toSrgb = (v) => {
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  };
  const hex2 = (n) => n.toString(16).padStart(2, '0');
  const linToHex = (r, g, b) => '#' + hex2(toSrgb(r)) + hex2(toSrgb(g)) + hex2(toSrgb(b));

  /**
   * Moindres carrés non négatifs exacts pour k ≤ 4 encres : on essaie chaque
   * sous-ensemble d'encres, on résout les moindres carrés sur ce sous-ensemble
   * et on garde la meilleure solution dont toutes les parts sont positives.
   * Les systèmes de chaque sous-ensemble sont préparés une fois pour toutes.
   */
  function prepareSubsets(U, k) {
    const subs = [];
    for (let mask = 1; mask < 1 << k; mask++) {
      const ids = [];
      for (let j = 0; j < k; j++) if (mask & (1 << j)) ids.push(j);
      if (ids.length > 3) continue;                // 3 canaux : au plus 3 encres indépendantes
      const m = ids.length, A = [];
      for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) {
        const ua = U[ids[a]], ub = U[ids[b]];
        A.push(ua[0] * ub[0] + ua[1] * ub[1] + ua[2] * ub[2]);
      }
      const inv = invert(A, m);
      if (inv) subs.push({ ids, inv });
    }
    return subs;
  }
  function invert(A, m) {
    if (m === 1) return A[0] > 1e-12 ? [1 / A[0]] : null;
    if (m === 2) {
      const d = A[0] * A[3] - A[1] * A[2];
      return Math.abs(d) > 1e-12 ? [A[3] / d, -A[1] / d, -A[2] / d, A[0] / d] : null;
    }
    const [a, b, c, d, e, f, g, h, i] = A;
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (Math.abs(det) < 1e-12) return null;
    return [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
            (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
            (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
  }
  function nnls(U, subs, v, out) {
    const k = out.length;
    let best = Infinity;
    const vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    for (let j = 0; j < k; j++) out[j] = 0;
    const tmp = [0, 0, 0], rhs = [0, 0, 0];
    for (const { ids, inv } of subs) {
      const m = ids.length;
      for (let a = 0; a < m; a++) { const u = U[ids[a]]; rhs[a] = u[0] * v[0] + u[1] * v[1] + u[2] * v[2]; }
      let ok = true;
      for (let a = 0; a < m; a++) {
        let s = 0;
        for (let b = 0; b < m; b++) s += inv[a * m + b] * rhs[b];
        if (s < 0) { ok = false; break; }
        tmp[a] = s;
      }
      if (!ok) continue;
      let res = vv;                                 // |v − U a|² = |v|² − aᵀ Uᵀv à l'optimum
      for (let a = 0; a < m; a++) res -= tmp[a] * rhs[a];
      if (res < best) {
        best = res;
        for (let j = 0; j < k; j++) out[j] = 0;
        for (let a = 0; a < m; a++) out[ids[a]] = tmp[a];
      }
    }
    return out;
  }

  /** Une analyse pour un nombre d'encres donné. */
  function analyseK(lin, n, W, vs, norms, k, seed) {
    // --- Regroupement par direction (k-moyennes sphériques, pondérées par l'intensité)
    const maxN = norms.reduce((a, b) => (b > a ? b : a), 0) || 1;
    const idx = [];
    for (let i = 0; i < n; i++) if (norms[i] > 0.06 * maxN) idx.push(i);
    if (!idx.length) return null;
    const rng = G.mulberry32(1234 + 97 * k + seed);
    const dir = (i) => [vs[3 * i] / norms[i], vs[3 * i + 1] / norms[i], vs[3 * i + 2] / norms[i]];
    // Initialisation k-means++
    const C = [dir(idx[Math.floor(rng() * idx.length)])];
    while (C.length < k) {
      const d2 = idx.map((i) => { const d = dir(i); let best = 1e9;
        for (const c of C) { const dd = 1 - (d[0] * c[0] + d[1] * c[1] + d[2] * c[2]); if (dd < best) best = dd; }
        return best * norms[i]; });
      const tot = d2.reduce((a, b) => a + b, 0);
      let r = rng() * tot, j = 0;
      while (j < d2.length - 1 && (r -= d2[j]) > 0) j++;
      C.push(dir(idx[j]));
    }
    const assign = new Int32Array(idx.length);
    for (let it = 0; it < 30; it++) {
      const acc = C.map(() => [0, 0, 0]);
      idx.forEach((i, m) => {
        const d = dir(i); let best = -2, bj = 0;
        C.forEach((c, j) => { const s = d[0] * c[0] + d[1] * c[1] + d[2] * c[2]; if (s > best) { best = s; bj = j; } });
        assign[m] = bj;
        const w = norms[i];
        acc[bj][0] += d[0] * w; acc[bj][1] += d[1] * w; acc[bj][2] += d[2] * w;
      });
      acc.forEach((a, j) => { const l = Math.hypot(a[0], a[1], a[2]); if (l > 0) C[j] = [a[0] / l, a[1] / l, a[2] / l]; });
    }
    // --- Intensité de chaque encre : 97e centile de la projection des pixels de son groupe
    const U = C.map((c, j) => {
      const t = [];
      idx.forEach((i, m) => { if (assign[m] === j) t.push(vs[3 * i] * c[0] + vs[3 * i + 1] * c[1] + vs[3 * i + 2] * c[2]); });
      t.sort((a, b) => a - b);
      let mag = t.length ? t[Math.min(t.length - 1, Math.floor(t.length * 0.97))] : 0.1;
      // l'encre ne peut pas être plus sombre que le noir
      for (let ch = 0; ch < 3; ch++) if (c[ch] * mag > W[ch]) mag = W[ch] / c[ch];
      return [c[0] * mag, c[1] * mag, c[2] * mag];
    });
    const inks = U.map((u) => [W[0] - u[0], W[1] - u[1], W[2] - u[2]]);
    return Object.assign(unmix(lin, n, W, vs, U), { k, inks });
  }

  /** Démélange de chaque pixel avec les encres U (vecteurs « blanc − encre »). */
  function unmix(lin, n, W, vs, U) {
    const k = U.length;
    const subs = prepareSubsets(U, k);
    const maps = U.map(() => new Float32Array(n));
    const total = new Float32Array(n);
    const a = new Float64Array(k), v = [0, 0, 0];
    let err = 0;
    for (let i = 0; i < n; i++) {
      v[0] = vs[3 * i]; v[1] = vs[3 * i + 1]; v[2] = vs[3 * i + 2];
      nnls(U, subs, v, a);
      let s = 0; for (let j = 0; j < k; j++) s += a[j];
      const f = s > 1 ? 1 / s : 1;
      let rec = [W[0], W[1], W[2]];
      for (let j = 0; j < k; j++) {
        const aj = a[j] * f;
        maps[j][i] = aj;
        rec[0] -= aj * U[j][0]; rec[1] -= aj * U[j][1]; rec[2] -= aj * U[j][2];
      }
      total[i] = Math.min(1, s);
      // écart en sRGB (0..1)
      for (let ch = 0; ch < 3; ch++) err += ((toSrgb(rec[ch]) - toSrgb(lin[3 * i + ch])) / 255) ** 2;
    }
    return { maps, total, err: Math.sqrt(err / (3 * n)) };
  }

  /**
   * Analyse une image (pixels RGBA déjà réduits).
   * @param kWanted  1 à 4, ou 0 pour un choix automatique
   * Renvoie { w, h, k, palette:[hex], maps:[Float32Array], lum (1 − densité), errors:[…], err, preview }
   */
  G.analyzePixels = function (rgba, w, h, kWanted) {
    const n = w * h, lin = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const al = rgba[4 * i + 3] / 255;      // transparence : vue comme du blanc
      for (let ch = 0; ch < 3; ch++) lin[3 * i + ch] = toLin(rgba[4 * i + ch] * al + 255 * (1 - al));
    }
    // --- Blanc du support : moyenne des 0,5 % de pixels les plus clairs (au moins 85 % de blanc)
    const bright = Array.from({ length: n }, (_, i) => i).sort((a, b) =>
      (lin[3 * b] + lin[3 * b + 1] + lin[3 * b + 2]) - (lin[3 * a] + lin[3 * a + 1] + lin[3 * a + 2]));
    const nb = Math.max(1, Math.floor(n * 0.005));
    const W = [0, 0, 0];
    for (let m = 0; m < nb; m++) for (let ch = 0; ch < 3; ch++) W[ch] += lin[3 * bright[m] + ch] / nb;
    for (let ch = 0; ch < 3; ch++) W[ch] = Math.max(0.85, W[ch]);
    // --- « Vecteur d'encre » de chaque pixel : ce qui le sépare du blanc
    const vs = new Float32Array(3 * n), norms = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      for (let ch = 0; ch < 3; ch++) vs[3 * i + ch] = Math.max(0, W[ch] - lin[3 * i + ch]);
      norms[i] = Math.hypot(vs[3 * i], vs[3 * i + 1], vs[3 * i + 2]);
    }
    // --- Une analyse par nombre d'encres ; choix automatique du plus petit qui suffit
    // Les encres sont cherchées sur un échantillon d'au plus 4000 pixels (rapide),
    // puis toute l'image est démélangée avec les encres retenues.
    const step = Math.max(1, Math.floor(n / 4000));
    const ns = Math.ceil(n / step);
    const linS = new Float32Array(3 * ns), vsS = new Float32Array(3 * ns), normsS = new Float32Array(ns);
    for (let q = 0, i = 0; i < n; i += step, q++) {
      for (let ch = 0; ch < 3; ch++) { linS[3 * q + ch] = lin[3 * i + ch]; vsS[3 * q + ch] = vs[3 * i + ch]; }
      normsS[q] = norms[i];
    }
    // Plusieurs essais par nombre d'encres (le regroupement dépend de son départ) ;
    // on garde le meilleur.
    const runs = [];
    for (let k = 1; k <= 4; k++) {
      let best = null;
      for (let t = 0; t < (k === 1 ? 1 : 6); t++) {
        const r = analyseK(linS, ns, W, vsS, normsS, k, t);
        if (r && (!best || r.err < best.err)) best = r;
      }
      if (!best) return null;
      runs.push(best);
    }
    let pick = kWanted;
    if (!pick) {
      pick = 4;
      for (let k = 1; k <= 3; k++) {
        const e = runs[k - 1].err, next = runs[k].err;
        if (e < 0.03 || next > e * 0.7) { pick = k; break; }
      }
    }
    const chosen = runs[pick - 1];
    const r = Object.assign(unmix(lin, n, W, vs, chosen.inks.map((c) => [W[0] - c[0], W[1] - c[1], W[2] - c[2]])), { inks: chosen.inks });
    // Encres de la plus claire à la plus foncée : les foncées sont imprimées par-dessus
    const lumOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const order = r.inks.map((_, j) => j).sort((a, b) => lumOf(r.inks[b]) - lumOf(r.inks[a]));
    const maps = order.map((j) => r.maps[j]);
    const palette = order.map((j) => linToHex(...r.inks[j]));
    // Part globale de chaque encre (sert quand un grain tombe dans une zone sans encre)
    const share = maps.map((m) => m.reduce((a, b) => a + b, 0));
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = 1 - r.total[i];
    // Aperçu de ce que le modèle « voit » : reconstruction en sRGB
    const preview = new Uint8ClampedArray(4 * n);
    for (let i = 0; i < n; i++) {
      const rec = [W[0], W[1], W[2]];
      order.forEach((j, q) => { const u = r.inks[j]; for (let ch = 0; ch < 3; ch++) rec[ch] -= maps[q][i] * (W[ch] - u[ch]); });
      for (let ch = 0; ch < 3; ch++) preview[4 * i + ch] = toSrgb(rec[ch]);
      preview[4 * i + 3] = 255;
    }
    return { w, h, k: pick, palette, maps, lum, share, white: linToHex(...W),
      errors: runs.map((x) => x.err), err: r.err, preview };
  };

  /** Réduit une image (élément <img>) et l'analyse. */
  G.analyzeImageElement = function (el, kWanted) {
    const s = Math.min(1, ANALYSIS_SIDE / Math.max(el.naturalWidth, el.naturalHeight));
    const w = Math.max(1, Math.round(el.naturalWidth * s)), h = Math.max(1, Math.round(el.naturalHeight * s));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(el, 0, 0, w, h);
    return G.analyzePixels(ctx.getImageData(0, 0, w, h).data, w, h, kWanted);
  };

  /** Charge un fichier image et l'analyse. Renvoie l'objet « référence ». */
  G.loadReference = function (file, kWanted) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('lecture'));
      reader.onload = () => {
        const el = new Image();
        el.onerror = () => reject(new Error('format'));
        el.onload = () => {
          const a = G.analyzeImageElement(el, kWanted);
          if (!a) { reject(new Error('vide')); return; }
          resolve(Object.assign(a, { name: file.name, el, id: Date.now() + '-' + file.size + '-' + a.k }));
        };
        el.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };

  /**
   * Renvoie une fonction parts(x, y) → tableau des parts a_k au point (x, y),
   * en mm dans la composition (placement « couvrir », interpolation bilinéaire).
   */
  G.refSampler = function (ref, W, H) {
    const { k, ox, oy } = G.imageCover(ref, W, H);
    const { w, h, maps } = ref;
    const kk = maps.length;
    return function (x, y) {
      let u = (x - ox) / k - 0.5, v = (y - oy) / k - 0.5;
      u = u < 0 ? 0 : u > w - 1 ? w - 1 : u;
      v = v < 0 ? 0 : v > h - 1 ? h - 1 : v;
      const i0 = Math.floor(u), j0 = Math.floor(v);
      const i1 = Math.min(w - 1, i0 + 1), j1 = Math.min(h - 1, j0 + 1);
      const fu = u - i0, fv = v - j0;
      const out = new Float32Array(kk);
      for (let q = 0; q < kk; q++) {
        const m = maps[q];
        const a = m[j0 * w + i0] * (1 - fu) + m[j0 * w + i1] * fu;
        const b = m[j1 * w + i0] * (1 - fu) + m[j1 * w + i1] * fu;
        out[q] = a * (1 - fv) + b * fv;
      }
      return out;
    };
  };
})(window.Granulat = window.Granulat || {});

