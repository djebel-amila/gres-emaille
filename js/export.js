/*
 * Granulat — export.js
 * -----------------------------------------------------------------------------
 * Construction des fichiers SVG et enregistrement des fichiers.
 *
 * Le SVG produit :
 *   - mesure 150 × 150 mm (viewBox 0 0 150 150 : 1 unité = 1 mm) ;
 *   - contient un tracé <path> par couleur (id « couleur-1 », « couleur-2 »…),
 *     avec les valeurs CMJN dans l'attribut data-cmyk ;
 *   - embarque dans <metadata> la graine et tous les paramètres, ce qui permet
 *     de retrouver la recette exacte de n'importe quel fichier.
 */
(function (G) {
  'use strict';

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /** Transforme un nom libre en nom de fichier sûr : « Gravier fin n°2 » → « gravier-fin-n-2 ». */
  G.slug = (s) => (s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

  /** Tracés colorés d'un carreau ; « pfx » préfixe les id pour qu'ils restent uniques dans une composition. */
  function layerPaths(res, p, pfx) {
    let out = '';
    res.layers.forEach((d, i) => {
      if (!d) return;
      const [c, m, y, k] = p.colors[i].cmyk;
      out += '<path id="' + pfx + 'couleur-' + (i + 1) + '" fill="' + G.colorHex(p.colors[i])
        + '" data-cmyk="C' + c + ' M' + m + ' J' + y + ' N' + k + '" d="' + d + '"/>\n';
    });
    return out;
  }
  const outlineRect = (id) => '<rect id="' + id + '" x="0.05" y="0.05" width="149.9" height="149.9" fill="none" stroke="#B0B0B0" stroke-width="0.1"/>\n';

  /**
   * Texte SVG d'un carreau.
   * extra : { rot (quarts de tour), label (emplacement) }. La rotation est
   * intégrée au dessin : le fichier montre le carreau tel qu'il sera posé.
   */
  G.buildSVG = function (res, p, seed, name, extra) {
    extra = extra || {};
    const rot = extra.rot || 0;
    const meta = JSON.stringify({ generateur: 'Granulat', nom: name || null, graine: seed,
      emplacement: extra.label || null, rotation: rot * 90, parametres: p });
    let out = '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<svg xmlns="http://www.w3.org/2000/svg" width="150mm" height="150mm" viewBox="0 0 150 150">\n'
      + '<metadata>' + esc(meta) + '</metadata>\n';
    if (p.outline) out += outlineRect('contour-tuile');
    out += (rot ? '<g transform="rotate(' + rot * 90 + ' 75 75)">\n' : '') + layerPaths(res, p, '') + (rot ? '</g>\n' : '');
    return out + '</svg>\n';
  };

  /** En-tête du SVG d'une composition entière (cols × rows carreaux de 150 mm). */
  G.compSVGHead = function (comp, p, name) {
    const W = comp.cols * G.TILE, H = comp.rows * G.TILE;
    const meta = JSON.stringify({ generateur: 'Granulat', nom: name || null, composition: G.comp.serialize(comp), parametres: p });
    return '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + 'mm" height="' + H + 'mm" viewBox="0 0 ' + W + ' ' + H + '">\n'
      + '<metadata>' + esc(meta) + '</metadata>\n';
  };

  /** Groupe SVG d'un carreau posé à son emplacement, avec sa rotation. */
  G.compSVGTile = function (res, p, slot, comp, rot) {
    const id = G.comp.label(slot, comp.cols);
    const x = (slot % comp.cols) * G.TILE, y = Math.floor(slot / comp.cols) * G.TILE;
    return '<g id="' + id + '" transform="translate(' + x + ' ' + y + ')">\n'
      + (p.outline ? outlineRect(id + '-contour') : '')
      + (rot ? '<g transform="rotate(' + rot * 90 + ' 75 75)">\n' : '')
      + layerPaths(res, p, id + '-')
      + (rot ? '</g>\n' : '') + '</g>\n';
  };

  /** Plan de pose : la grille des emplacements avec le nom de chaque carreau. */
  G.buildPlanSVG = function (comp, name) {
    const T = G.TILE, W = comp.cols * T, H = comp.rows * T;
    let out = '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + 'mm" height="' + (H + 40) + 'mm" viewBox="0 -40 ' + W + ' ' + (H + 40) + '" font-family="Helvetica, Arial, sans-serif">\n'
      + '<text x="0" y="-22" font-size="16" font-weight="bold">' + esc('Plan de pose' + (name ? ' : ' + name : '')) + '</text>\n'
      + '<text x="0" y="-6" font-size="9">' + comp.cols + ' × ' + comp.rows + ' carreaux de 150 × 150 mm, vue de face. Chaque fichier montre le carreau tel qu’il doit être posé (haut du fichier = haut du mur).</text>\n';
    for (let s = 0; s < comp.cols * comp.rows; s++) {
      const x = (s % comp.cols) * T, y = Math.floor(s / comp.cols) * T;
      out += '<rect x="' + x + '" y="' + y + '" width="' + T + '" height="' + T + '" fill="#fff" stroke="#333" stroke-width="0.6"/>\n'
        + '<text x="' + (x + T / 2) + '" y="' + (y + T / 2 + 7) + '" font-size="20" text-anchor="middle">' + G.comp.label(s, comp.cols) + '</text>\n'
        + '<text x="' + (x + T / 2) + '" y="' + (y + 18) + '" font-size="9" text-anchor="middle" fill="#888">haut</text>\n';
    }
    return out + '</svg>\n';
  };

  /*
   * Enregistrement d'un fichier.
   * - Publiée sur claude.ai, la page passe par la capacité « downloads »
   *   (window.claude.use), qui affiche une confirmation à l'utilisateur.
   * - Ailleurs (application Mac, navigateur), on utilise un lien de
   *   téléchargement classique ; l'application Mac ouvre alors la boîte
   *   « Enregistrer sous ».
   */
  const capDownloads = (window.claude && typeof window.claude.use === 'function')
    ? window.claude.use('downloads').catch(() => null)
    : Promise.resolve(null);

  G.saveFile = async function (filename, data, setStatus) {
    const dl = await capDownloads;
    if (dl) {
      try {
        await dl.save({ filename, data });
        setStatus('Enregistré : ' + filename);
      } catch (e) {
        const code = e && e.code;
        if (code === 'declined') setStatus('Enregistrement annulé.');
        else if (code === 'rate_limited') setStatus('Une confirmation d’enregistrement est déjà ouverte.');
        else setStatus('L’enregistrement n’a pas abouti (' + (code || 'erreur') + ').', true);
      }
      return;
    }
    try {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (_) {
      setStatus('L’enregistrement de fichiers n’est pas disponible ici.', true);
    }
  };

  /** Archive .zip d'un lot : un SVG par tuile et un .json des paramètres. */
  G.buildBatchZip = async function (items, p, name) {
    if (typeof JSZip === 'undefined') throw new Error('JSZip indisponible');
    const zip = new JSZip(), base = G.slug(name) || 'granulat';
    for (const it of items) zip.file('tuile_' + base + '_' + it.seed + '.svg', G.buildSVG(it.res, p, it.seed, name, it.extra));
    zip.file('parametres_' + base + '.json', JSON.stringify({
      generateur: 'Granulat', nom: name || null, graines: items.map((it) => it.seed), parametres: p
    }, null, 2));
    return zip.generateAsync({ type: 'blob' });
  };
})(window.Granulat = window.Granulat || {});

