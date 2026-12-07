/*
 * Granulat — rendu.js
 * -----------------------------------------------------------------------------
 * Dessin d'une tuile dans un <canvas> pour l'aperçu.
 * Le canvas réutilise exactement les mêmes chemins que le SVG exporté
 * (via Path2D), ce qui garantit que l'aperçu correspond au fichier.
 */
(function (G) {
  'use strict';

  /**
   * Dessine une tuile.
   * @param canvas  élément <canvas> (sa taille CSS détermine la résolution)
   * @param res     résultat de G.generate() passé par G.colorize()
   * @param p       paramètres (pour les couleurs)
   * @param opts    { rot: quarts de tour (0..3) }
   */
  G.drawTile = function (canvas, res, p, opts) {
    opts = opts || {};
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    if (canvas.width !== w || canvas.height !== w) { canvas.width = w; canvas.height = w; }
    const ctx = canvas.getContext('2d');

    // Fond : le carreau blanc (il n'est pas imprimé, seulement montré)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, w);

    // Repère en millimètres : 1 unité = 1 mm
    const k = w / G.TILE;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    if (opts.rot) {                       // rotation du carreau autour de son centre
      ctx.translate(G.TILE / 2, G.TILE / 2);
      ctx.rotate((opts.rot * Math.PI) / 2);
      ctx.translate(-G.TILE / 2, -G.TILE / 2);
    }
    if (res && res.layers) {
      res.layers.forEach((d, i) => {
        if (!d) return;
        ctx.fillStyle = G.colorHex(p.colors[i]);
        ctx.fill(new Path2D(d));
      });
    }
  };

  /**
   * Vignette d'un carreau (non tourné) pour la vue Composition : un petit canvas
   * hors écran, redessiné seulement quand le carreau ou ses couleurs changent.
   */
  G.renderThumb = function (res, p, size) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    const k = size / G.TILE;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    res.layers.forEach((d, i) => {
      if (!d) return;
      ctx.fillStyle = G.colorHex(p.colors[i]);
      ctx.fill(new Path2D(d));
    });
    return cv;
  };
})(window.Granulat = window.Granulat || {});

