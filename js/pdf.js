/*
 * Granulat — pdf.js
 * -----------------------------------------------------------------------------
 * Export de la composition en PDF de plusieurs pages : une page de
 * 150 × 150 mm par carreau, dans l'ordre des emplacements (ligne par ligne).
 *
 * Pourquoi un PDF ? Un fichier SVG ne connaît qu'une seule zone de travail.
 * Illustrator, lui, ouvre un PDF de plusieurs pages en créant un plan de
 * travail par page (dans la boîte d'importation : Pages → Toutes).
 *
 * Avantages pour l'impression :
 *   - les tracés restent vectoriels et modifiables ;
 *   - les couleurs sont écrites directement en CMJN (DeviceCMYK), avec les
 *     valeurs saisies dans l'application ;
 *   - chaque page porte le nom de son emplacement (L01-C01…) en étiquette de page.
 *
 * Le PDF est écrit « à la main » (format PDF 1.4), sans bibliothèque. Les flux
 * de dessin sont compressés (FlateDecode) quand le navigateur le permet.
 */
(function (G) {
  'use strict';

  const PT = 72 / 25.4;                 // points par millimètre
  const SIDE = G.TILE * PT;             // côté d'une page en points (425,197)
  const n3 = (v) => (Math.round(v * 1000) / 1000).toString();
  const enc = new TextEncoder();

  /**
   * Convertit un chemin SVG produit par le générateur (commandes M, L, Q, Z) en
   * opérateurs PDF. Le PDF ne connaît que les courbes cubiques : chaque courbe
   * quadratique est convertie en cubique équivalente (exacte).
   */
  function svgPathToPdf(d) {
    const out = [];
    let x = 0, y = 0;
    const re = /([MLQZ])([^MLQZ]*)/g;
    let m;
    while ((m = re.exec(d))) {
      const v = m[2].trim() ? m[2].trim().split(/[\s,]+/).map(Number) : [];
      if (m[1] === 'M' || m[1] === 'L') {
        x = v[0]; y = v[1];
        out.push(n3(x) + ' ' + n3(y) + (m[1] === 'M' ? ' m' : ' l'));
      } else if (m[1] === 'Q') {
        const [qx, qy, ex, ey] = v;
        const c1x = x + (2 / 3) * (qx - x), c1y = y + (2 / 3) * (qy - y);
        const c2x = ex + (2 / 3) * (qx - ex), c2y = ey + (2 / 3) * (qy - ey);
        out.push(n3(c1x) + ' ' + n3(c1y) + ' ' + n3(c2x) + ' ' + n3(c2y) + ' ' + n3(ex) + ' ' + n3(ey) + ' c');
        x = ex; y = ey;
      } else {
        out.push('h');
      }
    }
    return out.join('\n');
  }

  /** Flux de dessin d'un carreau (en mm, rotation comprise). */
  function pageContent(res, p, rot) {
    let s = 'q\n';
    // Repère : millimètres, origine en haut à gauche, axe y vers le bas (comme le SVG)
    s += n3(PT) + ' 0 0 ' + n3(-PT) + ' 0 ' + n3(SIDE) + ' cm\n';
    if (p.outline) s += '0 0 0 0.4 K 0.1 w 0.05 0.05 149.9 149.9 re S\n';
    if (rot) {
      const a = (rot * Math.PI) / 2, c = Math.round(Math.cos(a)), sn = Math.round(Math.sin(a));
      s += '1 0 0 1 75 75 cm ' + c + ' ' + sn + ' ' + -sn + ' ' + c + ' 0 0 cm 1 0 0 1 -75 -75 cm\n';
    }
    res.layers.forEach((d, i) => {
      if (!d) return;
      const [C, M, Y, K] = p.colors[i].cmyk.map((v) => n3(v / 100));
      s += C + ' ' + M + ' ' + Y + ' ' + K + ' k\n' + svgPathToPdf(d) + '\nf\n';
    });
    return s + 'Q\n';
  }

  /** Compression zlib (FlateDecode), ou null si le navigateur ne la propose pas. */
  async function deflate(str) {
    if (typeof CompressionStream === 'undefined') return null;
    const stream = new Blob([str]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /** Chaîne PDF (texte littéral) avec échappement. */
  const pdfStr = (s) => '(' + String(s).replace(/[\\()]/g, (c) => '\\' + c).replace(/[^\x20-\x7e]/g, '?') + ')';

  /**
   * Construit le PDF.
   * @param pages     [{ slot, label, tile, params }] dans l'ordre des pages
   * @param p         paramètres courants (si une page n'a pas les siens)
   * @param comp      composition (pour les métadonnées)
   * @param name      nom du préréglage (titre du document)
   * @param getRes    fonction qui renvoie le résultat à jour d'un carreau
   * @param progress  appelée avec le numéro du carreau en cours
   */
  G.buildPDF = async function (pages, p, comp, name, getRes, progress) {
    const parts = [];
    const offsets = [];
    let pos = 0;
    const push = (chunk) => {
      const b = typeof chunk === 'string' ? enc.encode(chunk) : chunk;
      parts.push(b); pos += b.length;
    };
    const obj = (num, body) => { offsets[num] = pos; push(num + ' 0 obj\n' + body + '\nendobj\n'); };

    const n = pages.length;
    // Numérotation des objets : 1 catalogue, 2 arbre des pages, 3 infos,
    // puis pour chaque page : 4 + 2i (page) et 5 + 2i (flux de dessin).
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    const kids = pages.map((_, i) => (4 + 2 * i) + ' 0 R').join(' ');
    const labels = pages.map((pg, i) => i + ' << /P ' + pdfStr(pg.label) + ' >>').join(' ');
    obj(1, '<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [' + labels + '] >> >>');
    obj(2, '<< /Type /Pages /Kids [' + kids + '] /Count ' + n + ' >>');
    obj(3, '<< /Title ' + pdfStr((name || 'Granulat') + ' ' + comp.cols + 'x' + comp.rows)
      + ' /Creator (Granulat) /Producer (Granulat) >>');

    const box = '[0 0 ' + n3(SIDE) + ' ' + n3(SIDE) + ']';
    let last = performance.now();
    for (let i = 0; i < n; i++) {
      const pg = pages[i];
      const content = pageContent(getRes(pg.tile), pg.params || p, pg.tile.rot);
      const z = await deflate(content);
      const pageNum = 4 + 2 * i, cNum = 5 + 2 * i;
      obj(pageNum, '<< /Type /Page /Parent 2 0 R /MediaBox ' + box + ' /TrimBox ' + box
        + ' /Resources << >> /Contents ' + cNum + ' 0 R >>');
      offsets[cNum] = pos;
      if (z) {
        push(cNum + ' 0 obj\n<< /Length ' + z.length + ' /Filter /FlateDecode >>\nstream\n');
        push(z);
      } else {
        const b = enc.encode(content);
        push(cNum + ' 0 obj\n<< /Length ' + b.length + ' >>\nstream\n');
        push(b);
      }
      push('\nendstream\nendobj\n');
      if (performance.now() - last > 40) { progress(i + 1); await new Promise((r) => setTimeout(r, 0)); last = performance.now(); }
    }

    // Table de références croisées
    const total = 4 + 2 * n;
    const xref = pos;
    let x = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
    for (let i = 1; i < total; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    push(x + 'trailer\n<< /Size ' + total + ' /Root 1 0 R /Info 3 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return new Blob(parts, { type: 'application/pdf' });
  };
})(window.Granulat = window.Granulat || {});

