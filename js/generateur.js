/*
 * Granulat — generateur.js
 * -----------------------------------------------------------------------------
 * Cœur de l'application : calcule la position, la taille et la forme de chaque
 * grain d'une tuile, à partir des paramètres et d'une graine.
 *
 * Étapes de generate() :
 *   1. Champ de densité : une grille (pas de 0,5 mm) qui indique, en chaque
 *      point, la probabilité relative d'y poser un grain. Il combine le bruit
 *      de Perlin (les « blobs ») et le dégradé linéaire.
 *   2. Tirage des tailles : on tire des diamètres selon une loi log-normale
 *      jusqu'à atteindre la surface visée, puis on les trie du plus gros au
 *      plus petit. Les gros grains sont posés d'abord ; les petits viennent
 *      ensuite combler les interstices, comme dans un vrai gravier.
 *   3. Placement : pour chaque grain, on construit d'abord sa forme, puis on
 *      cherche une position (tirée selon le champ de densité) où son CONTOUR
 *      reste à au moins « espacement minimal » du contour de tous les grains
 *      déjà posés. L'espace vide épouse donc la forme réelle des grains.
 *
 * Toutes les dimensions sont en millimètres.
 */
(function (G) {
  'use strict';

  const TAU = Math.PI * 2;
  const FRES = 2;                    // résolution du champ de densité : 2 points par mm
  const FN = G.TILE * FRES + 1;      // nombre de points par côté de la grille

  /* ===========================================================================
   * 1. Champ de densité
   * ======================================================================== */

  /**
   * Contexte d'un carreau seul (composition de 1 × 1, sans image).
   * Un contexte décrit la place du carreau dans sa composition :
   *   cols, rows : dimensions de la composition (en carreaux)
   *   c, r       : emplacement d'origine du carreau (colonne, ligne)
   *   compSeed   : graine de la composition (blobs à l'échelle de la composition)
   *   image      : image de densité chargée, ou null
   */
  G.SOLO = { cols: 1, rows: 1, c: 0, r: 0, compSeed: 1, image: null };

  /**
   * Calcule le champ de densité (valeurs entre 0 et 1) sur toute la tuile.
   * - Bruit : fBm de Perlin à l'échelle « noiseScale ». Le contraste est
   *   renforcé quand le contraste augmente, ce qui fait apparaître des blobs
   *   nettes ; à intensité nulle, le champ vaut 1 partout (répartition égale).
   *   Portée « carreau » : chaque carreau a ses propres blobs (graine du carreau).
   *   Portée « composition » : le bruit est calculé en coordonnées de la
   *   composition, avec sa graine ; les blobs se prolongent d'un carreau à l'autre.
   * - Dégradé : facteur linéaire le long de la direction « gradAngle », sur le
   *   carreau ou sur toute la composition.
   * - Image : facteur tiré de la luminosité de l'image (une valeur moyenne par
   *   carreau, ou une carte continue).
   * Toutes les coordonnées sont en mm : un grain garde la même taille quel que
   * soit le nombre de carreaux.
   */
  G.buildField = function (p, seed, ctx) {
    ctx = ctx || G.SOLO;
    const T = G.TILE;
    const gx0 = ctx.c * T, gy0 = ctx.r * T;          // origine du carreau dans la composition
    const W = ctx.cols * T, H = ctx.rows * T;        // dimensions de la composition

    // Bruit
    const globalNoise = p.noiseScope === 'comp';
    const nSeed = globalNoise ? ctx.compSeed : seed;
    const noise = G.makePerlin((nSeed ^ 0x5bd1e995) >>> 0);
    const off = G.mulberry32(nSeed ^ 0x27d4eb2d);
    const ox = off() * 500, oy = off() * 500;        // décalage : chaque graine a ses propres blobs
    const nx0 = globalNoise ? gx0 : 0, ny0 = globalNoise ? gy0 : 0;
    const f = 1 / p.noiseScale;
    const I = p.noiseAmount / 100;
    const contrast = 1 + 6 * I;

    // Dégradé : t va de 0 (départ) à 1 (arrivée) le long de l'axe
    const m = p.margin, inner = T - 2 * m;
    const ang = (p.gradAngle * Math.PI) / 180, ca = Math.cos(ang), sa = Math.sin(ang);
    const globalGrad = p.gradScope === 'comp';
    const gcx = globalGrad ? W / 2 : T / 2, gcy = globalGrad ? H / 2 : T / 2;
    const half = Math.max(1e-6, globalGrad
      ? (Math.abs(ca) * W + Math.abs(sa) * H) / 2
      : ((Math.abs(ca) + Math.abs(sa)) * inner) / 2);
    const gox = globalGrad ? gx0 : 0, goy = globalGrad ? gy0 : 0;
    const g = p.gradient / 100;

    // Image
    const img = ctx.image && p.imageInfluence > 0 ? ctx.image : null;
    const infl = p.imageInfluence / 100;
    const dens = (lum) => (p.imageInvert ? lum : 1 - lum);  // par défaut : sombre = dense
    let sample = null, imgConst = null;
    if (img) {
      sample = G.imageSampler(img, W, H);
      if (p.imageMode === 'tile') {
        // Une seule valeur : moyenne de l'image sur la surface du carreau
        let s = 0;
        for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) s += dens(sample(gx0 + ((i + 0.5) * T) / 16, gy0 + ((j + 0.5) * T) / 16));
        imgConst = 1 - infl + (infl * s) / 256;
      }
    }

    const F = new Float32Array(FN * FN);
    for (let j = 0; j < FN; j++) {
      const y = j / FRES;
      for (let i = 0; i < FN; i++) {
        const x = i / FRES;
        const n = 0.5 + 0.9 * G.fbm(noise, (nx0 + x) * f + ox, (ny0 + y) * f + oy, 3);  // ≈ [0, 1]
        const v = G.clamp(0.5 + (n - 0.5) * contrast, 0, 1);             // contraste
        const nf = 1 - I + I * v;                                        // mélange avec « égal »
        const t = G.clamp(((gox + x - gcx) * ca + (goy + y - gcy) * sa) / (2 * half) + 0.5, 0, 1);
        const gf = g >= 0 ? 1 - g + g * t : 1 + g * t;                   // facteur du dégradé
        let imf = 1;
        if (imgConst !== null) imf = imgConst;
        else if (sample) imf = 1 - infl + infl * dens(sample(gx0 + x, gy0 + y));
        F[j * FN + i] = nf * gf * imf;
      }
    }
    return F;
  };

  /* ===========================================================================
   * 2. Forme d'un grain
   * ======================================================================== */

  /**
   * Construit la forme d'un grain, centrée sur (0, 0).
   *
   * - Un polygone de contrôle de n sommets : un cercle déformé par trois
   *   harmoniques (sinus de fréquences 2, 3 et 5) et un bruit par sommet, puis
   *   étiré (allongement) et tourné.
   * - L'irrégularité agit sur tout à la fois :
   *     à 0 %   : beaucoup de sommets, aucune déformation, coins entièrement
   *               arrondis → ellipse lisse ;
   *     à 100 % : 5 à 9 sommets placés irrégulièrement, forte déformation,
   *               coins presque vifs reliés par des côtés droits → éclat anguleux.
   * - Contour : à chaque sommet, un arc (Bézier quadratique) de a_i à b_i, qui
   *   sont pris sur les côtés adjacents à une fraction « round » du sommet ;
   *   entre deux arcs, un segment droit. round = 0,5 : les arcs se touchent
   *   (forme toute ronde) ; round petit : angles vifs.
   * - Pour les calculs d'espacement, chaque arc est échantillonné en 4 points
   *   (polyligne ox/oy) ; les côtés droits sont exacts.
   */
  function grainShape(r, e, rot, irr, rng) {
    const nBase = r < 0.3 ? 7 : r < 0.8 ? 9 : r < 2 ? 12 : 16;
    const n = Math.max(5, Math.round(nBase + (5 + rng() * 4 - nBase) * irr));
    const a0 = rng(), a1 = rng() * 0.7, a2 = rng() * 0.45;
    const p0 = rng() * TAU, p1 = rng() * TAU, p2 = rng() * TAU;
    const sx = 1 + e, sy = 1 / (1 + e);                       // allongement à surface ~constante
    const c = Math.cos(rot), s = Math.sin(rot);
    const cap = 1 + 0.6 * irr;
    const round = 0.5 - 0.42 * irr;                           // arrondi des coins

    // Polygone de contrôle
    const cx = new Float32Array(n), cy = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const th = ((i + irr * 0.6 * (rng() - 0.5)) / n) * TAU;   // angles irréguliers
      let rr = 1 + irr * 0.3 * (a0 * Math.sin(2 * th + p0) + a1 * Math.sin(3 * th + p1) + a2 * Math.sin(5 * th + p2))
                 + irr * 0.4 * (rng() - 0.5);
      rr = G.clamp(rr, 0.45, cap);
      const lx = Math.cos(th) * r * rr * sx, ly = Math.sin(th) * r * rr * sy;
      cx[i] = lx * c - ly * s;
      cy[i] = lx * s + ly * c;
    }

    // Extrémités des arcs de coin
    const ax = new Float32Array(n), ay = new Float32Array(n), bx = new Float32Array(n), by = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const ip = (i - 1 + n) % n, inx = (i + 1) % n;
      ax[i] = cx[i] + round * (cx[ip] - cx[i]); ay[i] = cy[i] + round * (cy[ip] - cy[i]);
      bx[i] = cx[i] + round * (cx[inx] - cx[i]); by[i] = cy[i] + round * (cy[inx] - cy[i]);
    }

    // Contour échantillonné : 4 points par arc ; les côtés droits relient les arcs
    const m = 4 * n;
    const ox = new Float32Array(m), oy = new Float32Array(m);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        const t = k / 3, u = 1 - t;
        ox[4 * i + k] = u * u * ax[i] + 2 * u * t * cx[i] + t * t * bx[i];
        oy[4 * i + k] = u * u * ay[i] + 2 * u * t * cy[i] + t * t * by[i];
      }
    }

    // Rayon englobant, boîte englobante, aire (formule du lacet), plus long segment
    let R = 0, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, area = 0, maxSeg = 0;
    for (let i = 0; i < m; i++) {
      const x = ox[i], y = oy[i], j = (i + 1) % m;
      const d = Math.hypot(x, y); if (d > R) R = d;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      area += x * oy[j] - ox[j] * y;
      const sl = Math.hypot(ox[j] - x, oy[j] - y); if (sl > maxSeg) maxSeg = sl;
    }
    // Mise à l'échelle : la surface du grain est celle d'un disque de diamètre d,
    // quelle que soit sa forme (la taille réglée reste ainsi un diamètre équivalent).
    const f = Math.sqrt((Math.PI * r * r) / Math.max(1e-9, Math.abs(area) / 2));
    for (const arr of [cx, cy, ax, ay, bx, by, ox, oy]) for (let i = 0; i < arr.length; i++) arr[i] *= f;
    return { n, cx, cy, ax, ay, bx, by, sharp: round < 0.499, ox, oy,
      R: R * f, minX: minX * f, maxX: maxX * f, minY: minY * f, maxY: maxY * f, area: Math.PI * r * r, maxSeg: maxSeg * f };
  }

  /**
   * « Noyau » d'un grain pour l'espacement négatif : la forme réduite autour de
   * son centre de « depth / 2 ». Deux noyaux qui ne se touchent pas autorisent
   * un chevauchement des vrais contours d'environ « depth ».
   */
  function coreOf(S, depth) {
    const f = Math.max(0.15, 1 - depth / (2 * S.R));
    const ox = S.ox.map((v) => v * f), oy = S.oy.map((v) => v * f);
    return { ox, oy, R: S.R * f, maxSeg: S.maxSeg * f };
  }

  /** Arrondi à 3 décimales (1 µm) pour un SVG compact. */
  const fx = (v) => (Math.round(v * 1000) / 1000).toString();

  /** Chemin SVG d'un grain posé en (x, y) : arcs de coin (Q) reliés par des côtés droits (L). */
  function shapePath(x, y, S) {
    const { n, cx, cy, ax, ay, bx, by, sharp } = S;
    let d = 'M' + fx(x + ax[0]) + ' ' + fx(y + ay[0]);
    for (let i = 0; i < n; i++) {
      if (i > 0 && sharp) d += 'L' + fx(x + ax[i]) + ' ' + fx(y + ay[i]);
      d += 'Q' + fx(x + cx[i]) + ' ' + fx(y + cy[i]) + ' ' + fx(x + bx[i]) + ' ' + fx(y + by[i]);
    }
    return d + 'Z';
  }

  /* ===========================================================================
   * 3. Géométrie : test d'espacement entre deux contours
   * ======================================================================== */

  /** Le point (px, py) est-il à l'intérieur du polygone (xs, ys) ? (lancer de rayon) */
  function pointInPoly(px, py, xs, ys) {
    let inside = false;
    for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
      const yi = ys[i], yj = ys[j];
      if ((yi > py) !== (yj > py) && px < ((xs[j] - xs[i]) * (py - yi)) / (yj - yi) + xs[i]) inside = !inside;
    }
    return inside;
  }

  /** Carré de la distance du point P au segment [A, B]. */
  function segDist2(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    let t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + t * dx - px, qy = ay + t * dy - py;
    return qx * qx + qy * qy;
  }

  const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

  /** Les segments [A1, A2] et [B1, B2] se croisent-ils ? */
  function segsCross(a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y) {
    const d1 = cross(b1x, b1y, b2x, b2y, a1x, a1y), d2 = cross(b1x, b1y, b2x, b2y, a2x, a2y);
    const d3 = cross(a1x, a1y, a2x, a2y, b1x, b1y), d4 = cross(a1x, a1y, a2x, a2y, b2x, b2y);
    return (d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0);
  }

  /** Indices des sommets du contour situés à moins de « lim » du point (px, py). */
  function nearVertices(xs, ys, px, py, lim) {
    const out = [], l2 = lim * lim;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - px, dy = ys[i] - py;
      if (dx * dx + dy * dy <= l2) out.push(i);
    }
    return out;
  }

  /**
   * Les grains A (posé en ax, ay) et B (posé en bx, by) sont-ils trop proches ?
   * Vrai si les contours se chevauchent, si l'un contient l'autre, ou si la
   * distance minimale entre les deux contours est inférieure à « gap ».
   * Les calculs se font dans le repère de A (B est décalé de dx, dy).
   */
  function tooClose(ax, ay, A, bx, by, B, gap) {
    const dx = bx - ax, dy = by - ay;
    // Inclusion : les formes sont étoilées autour de leur centre, donc si l'une
    // contient l'autre, elle contient en particulier son centre.
    if (pointInPoly(dx, dy, A.ox, A.oy) || pointInPoly(-dx, -dy, B.ox, B.oy)) return true;

    // On ne teste que les segments susceptibles d'être proches de l'autre grain.
    const la = nearVertices(A.ox, A.oy, dx, dy, B.R + gap + A.maxSeg);
    if (!la.length) return false;
    const lb = nearVertices(B.ox, B.oy, -dx, -dy, A.R + gap + B.maxSeg);
    if (!lb.length) return false;

    const g2 = gap * gap, na = A.ox.length, nb = B.ox.length;
    for (const i of la) {
      const i2 = (i + 1) % na;
      const a1x = A.ox[i], a1y = A.oy[i], a2x = A.ox[i2], a2y = A.oy[i2];
      for (const j of lb) {
        const j2 = (j + 1) % nb;
        const b1x = B.ox[j] + dx, b1y = B.oy[j] + dy, b2x = B.ox[j2] + dx, b2y = B.oy[j2] + dy;
        if (segsCross(a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y)) return true;
        if (g2 > 0 && (
          segDist2(a1x, a1y, b1x, b1y, b2x, b2y) < g2 || segDist2(a2x, a2y, b1x, b1y, b2x, b2y) < g2 ||
          segDist2(b1x, b1y, a1x, a1y, a2x, a2y) < g2 || segDist2(b2x, b2y, a1x, a1y, a2x, a2y) < g2
        )) return true;
      }
    }
    return false;
  }

  /* ===========================================================================
   * 4. Carte de couverture
   * ======================================================================== */

  /*
   * Grille de 0,1 mm qui enregistre les zones déjà encrées. Elle mesure la
   * couverture réelle, même quand des grains se chevauchent (on compte alors
   * l'union des surfaces, pas leur somme), et permet de viser les vides
   * lors du remplissage à haute densité.
   */
  const CR = 10;                 // cellules par millimètre
  const CN = 150 * CR;           // cellules par côté

  /**
   * Marque les cellules dont le centre est dans le contour du grain, tient à jour
   * le décompte par bloc, et renvoie le nombre de cellules nouvellement couvertes.
   */
  function rasterize(cov, blockCov, BS, BN, x, y, S, xs) {
    const ox = S.ox, oy = S.oy, n = ox.length;
    const r0 = Math.max(0, Math.ceil((y + S.minY) * CR - 0.5));
    const r1 = Math.min(CN - 1, Math.floor((y + S.maxY) * CR - 0.5));
    let added = 0;
    for (let r = r0; r <= r1; r++) {
      const py = (r + 0.5) / CR - y;          // ordonnée de la ligne, dans le repère du grain
      xs.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = oy[i], yj = oy[j];
        if ((yi > py) !== (yj > py)) xs.push(ox[i] + ((py - yi) * (ox[j] - ox[i])) / (yj - yi));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((x + xs[k]) * CR - 0.5));
        const c1 = Math.min(CN - 1, Math.floor((x + xs[k + 1]) * CR - 0.5));
        const br = ((r / BS) | 0) * BN;
        for (let c = c0, idx = r * CN + c0; c <= c1; c++, idx++) {
          if (!cov[idx]) { cov[idx] = 1; blockCov[br + ((c / BS) | 0)]++; added++; }
        }
      }
    }
    return added;
  }

  /* ===========================================================================
   * 5. Génération d'une tuile
   * ======================================================================== */

  /**
   * Génère une tuile, en deux passes :
   *   A. placement des grains, du plus gros au plus petit, à une position tirée
   *      selon le champ de densité. Avec un espacement positif ou nul, les
   *      contours restent au moins à cette distance ; avec un espacement
   *      négatif, ils peuvent se chevaucher d'environ cette profondeur ;
   *   C. (espacement négatif seulement) si la densité visée n'est toujours pas
   *      atteinte : remplissage des vides, les grains pouvant se chevaucher.
   *      Chaque nouveau grain est centré sur un point encore vide, ce qui permet
   *      d'approcher 100 % sans multiplier inutilement les grains. La tuile est
   *      découpée en blocs (de 2,5 mm à environ deux fois la taille moyenne des
   *      grains) : un bloc n'est plus rempli dès qu'il atteint sa densité locale
   *      (densité réglée × champ de densité), ce qui préserve les blobs et le
   *      dégradé.
   *
   * Renvoie :
   *   grains    : liste { d (chemin SVG), diam, area, x, y }
   *   count     : nombre de grains posés
   *   coverage  : couverture réelle moyenne de la zone utile (%)
   *   dmin/dmax : diamètres extrêmes posés (mm)
   *   phase     : 'A' ou 'C' (dernière passe utilisée)
   *   overlap   : chevauchement permis (espacement négatif)
   *   saturated : la densité visée n'a pas pu être atteinte
   *   capped    : la limite MAX_GRAINS a été atteinte
   */
  G.generate = function (p, seed, ctx) {
    const t0 = performance.now();
    const TILE = G.TILE;
    const rng = G.mulberry32(seed);
    const m = p.margin, inner = TILE - 2 * m;
    const empty = { grains: [], count: 0, coverage: 0, dmin: 0, dmax: 0, phase: 'A', saturated: false, capped: false, ms: 0 };
    if (inner < 2) return empty;

    // --- Champ de densité et densité visée
    const F = G.buildField(p, seed, ctx);
    // Image de référence : parts des encres à la position de chaque grain (en coordonnées de la composition)
    const cx0 = ctx || G.SOLO;
    const refS = cx0.image && cx0.image.maps ? G.refSampler(cx0.image, cx0.cols * G.TILE, cx0.rows * G.TILE) : null;
    const gox = cx0.c * G.TILE, goy = cx0.r * G.TILE;
    const A = (x, y) => F[Math.round(y * FRES) * FN + Math.round(x * FRES)];
    const i0 = Math.ceil(m * FRES), i1 = Math.floor((TILE - m) * FRES);
    let sum = 0, cnt = 0;
    for (let j = i0; j <= i1; j += 2) for (let i = i0; i <= i1; i += 2) { sum += F[j * FN + i]; cnt++; }
    const meanA = cnt ? sum / cnt : 0;
    // La densité réglée s'applique là où le champ vaut 1 ; ailleurs elle est réduite.
    const targetFrac = (p.coverage / 100) * meanA;          // fraction de la zone utile à couvrir
    const target = targetFrac * inner * inner;              // en mm²

    // --- Tirage des diamètres : uniforme entre taille × (1 − variation) et taille × (1 + variation)
    // (1 mm à 20 % : de 0,8 à 1,2 mm), borné entre 0,2 et 8 mm.
    const vr = p.sizeVar / 100;
    const drawD = () => G.clamp(p.size * (1 + vr * (2 * rng() - 1)), G.MIN_D, G.MAX_D);
    const diams = [];
    let area = 0;
    while (area < target && diams.length < G.MAX_GRAINS) {
      const d = drawD();
      diams.push(d);
      area += (Math.PI * d * d) / 4;
    }
    diams.sort((a, b) => b - a);   // du plus gros au plus petit

    const eMax = (0.6 * p.elongation) / 100, irr = p.irregularity / 100;
    const newShape = (d) => grainShape(d / 2, eMax * (0.3 + 0.7 * rng()), rng() * TAU, irr, rng);

    // --- Carte de couverture
    const cov = new Uint8Array(CN * CN);
    // Blocs de mesure de la couverture locale : assez grands devant les grains,
    // assez petits devant les blobs du bruit.
    const blockMm = G.clamp(2 * p.size, 2.5, Math.max(2.5, p.noiseScale / 3));
    const BS = Math.max(1, Math.round(blockMm * CR)), BN = Math.ceil(CN / BS);
    const blockCov = new Int32Array(BN * BN);
    const cLo = Math.ceil(m * CR - 0.5), cHi = Math.floor((TILE - m) * CR - 0.5);
    const innerCells = Math.max(1, (cHi - cLo + 1) ** 2);
    let covered = 0;
    const xs = [];

    // --- Grille d'accélération pour les tests d'espacement
    // Chaque grain est inscrit dans toutes les cases que couvre sa boîte englobante ;
    // une requête ne parcourt que les cases voisines.
    const cs = Math.max(0.35, p.size * (1 + eMax) * (1 + 0.6 * irr));
    const gw = Math.ceil(TILE / cs) + 1;
    const grid = new Array(gw * gw);
    const PX = [], PY = [], PS = [];         // positions et formes des grains posés
    const mark = [];                         // évite de tester deux fois le même voisin
    let query = 0;
    const cellRange = (lo, hi) => [Math.max(0, Math.floor(lo / cs)), Math.min(gw - 1, Math.floor(hi / cs))];

    // S : forme du candidat (sa boîte sert à trouver les voisins) ;
    // C : forme testée (S lui-même, ou son noyau si l'espacement est négatif).
    function collides(x, y, S, C, gap) {
      query++;
      const [x0, x1] = cellRange(x + S.minX - gap, x + S.maxX + gap);
      const [y0, y1] = cellRange(y + S.minY - gap, y + S.maxY + gap);
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        const c = grid[j * gw + i];
        if (!c) continue;
        for (let k = 0; k < c.length; k++) {
          const o = c[k];
          if (mark[o] === query) continue;
          mark[o] = query;
          const O = PS[o], dx = PX[o] - x, dy = PY[o] - y, lim = C.R + O.R + gap;
          if (dx * dx + dy * dy >= lim * lim) continue;              // test rapide : cercles englobants
          if (tooClose(x, y, C, PX[o], PY[o], O, gap)) return true;  // test exact : contours
        }
      }
      return false;
    }

    const grains = [];
    let placed = 0, dmin = Infinity, dmax = 0;

    /** Enregistre un grain posé. « C » : forme à inscrire dans la grille d'espacement (ou null). */
    function addGrain(x, y, S, d, C) {
      if (C) {
        const idx = PX.length;
        PX.push(x); PY.push(y); PS.push(C);
        const [x0, x1] = cellRange(x + S.minX, x + S.maxX);
        const [y0, y1] = cellRange(y + S.minY, y + S.maxY);
        for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
          const k = j * gw + i;
          (grid[k] || (grid[k] = [])).push(idx);
        }
      }
      covered += rasterize(cov, blockCov, BS, BN, x, y, S, xs);
      grains.push({ d: shapePath(x, y, S), diam: d, area: S.area, x, y, ak: refS ? refS(gox + x, goy + y) : null });
      placed += S.area;
      if (d < dmin) dmin = d;
      if (d > dmax) dmax = d;
    }

    /** Cherche une place respectant l'espacement et pose le grain. */
    function tryPlace(d, tries) {
      const S = newShape(d);
      const C = depth > 0 ? coreOf(S, depth) : S;
      // Zone où le centre peut tomber pour que le contour reste dans la marge
      const xa = m - S.minX, xb = TILE - m - S.maxX, ya = m - S.minY, yb = TILE - m - S.maxY;
      if (xb <= xa || yb <= ya) return false;
      for (let tr = 0; tr < tries; tr++) {
        // Tirage d'une position selon le champ de densité (méthode du rejet)
        let x = 0, y = 0, found = false;
        for (let k = 0; k < 24; k++) {
          x = xa + rng() * (xb - xa);
          y = ya + rng() * (yb - ya);
          if (rng() < A(x, y)) { found = true; break; }
        }
        if (found && !collides(x, y, S, C, gap)) { addGrain(x, y, S, d, C); return true; }
      }
      return false;
    }

    const timeUp = () => performance.now() - t0 > 15000;
    // Espacement : positif ou nul = distance minimale entre contours, sans chevauchement ;
    // négatif = chevauchement permis (profondeur « depth »), puis comblement des vides si nécessaire.
    const gap = Math.max(0, p.gap), depth = Math.max(0, -p.gap), overlap = p.gap < 0;
    let phase = 'A';

    // --- Passe A : placement avec l'espacement minimal
    // (s'il est négatif, les grains peuvent déjà se chevaucher de cette profondeur)
    let fails = 0, missed = 0;                // missed : surface des grains qui n'ont pas trouvé de place
    for (let i = 0; i < diams.length; i++) {
      if (fails > 4000 || timeUp()) { for (let j = i; j < diams.length; j++) missed += (Math.PI * diams[j] ** 2) / 4; break; }
      if (tryPlace(diams[i], 14)) fails = 0;
      else { fails++; missed += (Math.PI * diams[i] ** 2) / 4; }
    }
    const saturatedA = missed > 0.08 * area;

    if (overlap && covered / innerCells < targetFrac * 0.97) {
      // --- Passe C : remplissage des vides, chevauchement autorisé
      if (covered / innerCells < targetFrac * 0.995) {
        phase = 'C';
        // Liste des cellules encore vides (on en retire au fil des tirages celles qui se sont remplies)
        const holes = new Int32Array(innerCells);
        const blockCells = new Int32Array(BN * BN);
        let len = 0;
        for (let r = cLo; r <= cHi; r++) for (let c = cLo; c <= cHi; c++) {
          const idx = r * CN + c;
          blockCells[((r / BS) | 0) * BN + ((c / BS) | 0)]++;
          if (!cov[idx]) holes[len++] = idx;
        }
        // Nombre de cellules à couvrir dans chaque bloc : densité réglée × champ au centre du bloc
        const blockGoal = new Float32Array(BN * BN);
        for (let br = 0; br < BN; br++) for (let bc = 0; bc < BN; bc++) {
          const b = br * BN + bc;
          if (!blockCells[b]) continue;
          const bx = G.clamp(((bc + 0.5) * BS) / CR, m, TILE - m), by = G.clamp(((br + 0.5) * BS) / CR, m, TILE - m);
          blockGoal[b] = Math.min(1, (p.coverage / 100) * A(bx, by)) * blockCells[b];
        }
        let attempts = 0;
        while (len > 0 && grains.length < G.MAX_GRAINS && attempts < 4e6 && !timeUp()) {
          attempts++;
          const k = Math.floor(rng() * len), idx = holes[k];
          const row = Math.floor(idx / CN), col = idx % CN;
          const b = ((row / BS) | 0) * BN + ((col / BS) | 0);
          // Cellule déjà remplie, ou bloc ayant atteint sa densité : on l'oublie définitivement
          if (cov[idx] || blockCov[b] >= blockGoal[b]) { holes[k] = holes[--len]; continue; }
          const cx = (col + 0.5) / CR, cy = (row + 0.5) / CR;
          // Un grain ne comble un vide que s'il manque au bloc une surface comparable
          // à la sienne : la taille des grains reste dans la plage réglée.
          const missing = (blockGoal[b] - blockCov[b]) / (CR * CR);            // mm² manquants
          const d = drawD();
          if (missing < 0.3 * (Math.PI * d * d) / 4) { holes[k] = holes[--len]; continue; }
          const S = newShape(d);
          const xa = m - S.minX, xb = TILE - m - S.maxX, ya = m - S.minY, yb = TILE - m - S.maxY;
          if (xb <= xa || yb <= ya) continue;
          // Centré sur le vide, puis ramené à l'intérieur de la marge si besoin
          const x = G.clamp(cx + (rng() - 0.5) * d * 0.3, xa, xb);
          const y = G.clamp(cy + (rng() - 0.5) * d * 0.3, ya, yb);
          addGrain(x, y, S, d, null);
        }
      }
    }

    const coverage = overlap ? covered / innerCells : placed / (inner * inner);
    return {
      grains,
      count: grains.length,
      coverage: coverage * 100,
      dmin: grains.length ? dmin : 0,
      dmax,
      phase,
      saturated: overlap ? coverage < targetFrac * 0.9 : saturatedA,
      overlap,
      capped: grains.length >= G.MAX_GRAINS,
      ms: performance.now() - t0
    };
  };
})(window.Granulat = window.Granulat || {});

