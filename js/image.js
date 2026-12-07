/*
 * Granulat — image.js
 * -----------------------------------------------------------------------------
 * Image de densité : une image importée (photo, dessin, dégradé…) dont la
 * luminosité module la densité des grains sur la composition.
 *
 * L'image est posée sur la composition en mode « couvrir » : elle est mise à
 * l'échelle pour remplir toute la surface sans être déformée, et centrée ;
 * ce qui dépasse est ignoré.
 */
(function (G) {
  'use strict';

  const MAX_SIDE = 1200;   // l'image est réduite à 1200 px de côté au plus : largement suffisant

  /**
   * Charge un fichier image. Renvoie une promesse de :
   *   { name, w, h, lum (Float32Array de luminances 0..1), el (élément <img>), id }
   * Les zones transparentes sont considérées comme blanches.
   */
  G.loadImage = function (file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('lecture'));
      reader.onload = () => {
        const el = new Image();
        el.onerror = () => reject(new Error('format'));
        el.onload = () => {
          const k = Math.min(1, MAX_SIDE / Math.max(el.naturalWidth, el.naturalHeight));
          const w = Math.max(1, Math.round(el.naturalWidth * k)), h = Math.max(1, Math.round(el.naturalHeight * k));
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(el, 0, 0, w, h);
          const px = ctx.getImageData(0, 0, w, h).data;
          const lum = new Float32Array(w * h);
          for (let i = 0; i < w * h; i++) {
            // Luminance perçue (coefficients Rec. 709)
            lum[i] = (0.2126 * px[4 * i] + 0.7152 * px[4 * i + 1] + 0.0722 * px[4 * i + 2]) / 255;
          }
          resolve({ name: file.name, w, h, lum, el, id: Date.now() + '-' + file.size });
        };
        el.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };

  /** Placement « couvrir » de l'image sur une surface W × H (mm) : échelle et décalage. */
  G.imageCover = function (img, W, H) {
    const k = Math.max(W / img.w, H / img.h);        // mm par pixel de l'image
    return { k, ox: (W - img.w * k) / 2, oy: (H - img.h * k) / 2 };
  };

  /**
   * Renvoie une fonction lum(x, y) qui donne la luminance (0..1) de l'image au
   * point (x, y), en mm dans la composition, avec interpolation bilinéaire.
   */
  G.imageSampler = function (img, W, H) {
    const { k, ox, oy } = G.imageCover(img, W, H);
    const { w, h, lum } = img;
    return function (x, y) {
      let u = (x - ox) / k - 0.5, v = (y - oy) / k - 0.5;
      u = u < 0 ? 0 : u > w - 1 ? w - 1 : u;
      v = v < 0 ? 0 : v > h - 1 ? h - 1 : v;
      const i0 = Math.floor(u), j0 = Math.floor(v);
      const i1 = Math.min(w - 1, i0 + 1), j1 = Math.min(h - 1, j0 + 1);
      const fu = u - i0, fv = v - j0;
      const a = lum[j0 * w + i0] * (1 - fu) + lum[j0 * w + i1] * fu;
      const b = lum[j1 * w + i0] * (1 - fu) + lum[j1 * w + i1] * fu;
      return a * (1 - fv) + b * fv;
    };
  };
})(window.Granulat = window.Granulat || {});

