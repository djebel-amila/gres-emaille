/*
 * Granulat — parametres.js
 * -----------------------------------------------------------------------------
 * Valeurs par défaut, description des curseurs de l'interface et validation
 * des paramètres chargés depuis un préréglage ou un fichier .json.
 *
 * Pour ajouter un réglage :
 *   1. lui donner une valeur par défaut dans FACTORY ;
 *   2. le décrire dans CONTROLS (le curseur est alors créé automatiquement) ;
 *   3. l'utiliser dans generateur.js.
 */
(function (G) {
  'use strict';

  G.TILE = 150;           // côté de la tuile, en millimètres (1 unité SVG = 1 mm)
  G.MIN_D = 0.2;          // diamètre minimal d'un grain (mm), contrainte d'impression
  G.MAX_D = 8;            // diamètre maximal d'un grain (mm)
  G.MAX_GRAINS = 200000;  // garde-fou de performance

  G.FACTORY = {
    // Grains
    size: 2.5,            // diamètre moyen (mm)
    sizeVar: 45,          // variation de taille (%) : diamètres de taille × (1 − v) à taille × (1 + v)
    irregularity: 40,     // irrégularité du contour (%)
    elongation: 30,       // allongement maximal (%)
    // Répartition
    coverage: 28,         // densité : % de surface couverte là où la densité est maximale
    noiseScale: 40,       // échelle des blobs (mm) : taille des formes du bruit
    noiseAmount: 55,      // contraste des blobs (%) : 0 = répartition égale
    gap: 0.3,             // espacement minimal entre contours (mm) ; négatif = chevauchement permis
    // Dégradé
    gradient: 0,          // -100..100 : densité relative départ / arrivée
    gradAngle: 0,         // orientation du dégradé (°), 0 = de gauche à droite
    // Tuile
    margin: 0,            // bande vide sur le pourtour (mm) : toujours 0, les grains vont jusqu'au bord
    // Composition
    noiseScope: 'tile',   // portée des blobs : 'tile' (chaque carreau) | 'comp' (toute la composition)
    gradScope: 'tile',    // portée du dégradé : 'tile' | 'comp'
    // Image de densité (l'image elle-même n'est pas enregistrée dans les préréglages)
    imageMode: 'map',     // 'tile' (une valeur par carreau) | 'map' (carte continue)
    imageInfluence: 100,  // % : 0 = l'image est ignorée
    imageInvert: false,   // false : sombre = dense ; true : clair = dense
    outline: false,       // inclure le contour de la tuile dans le SVG
    // Couleurs
    nColors: 1,
    colorMode: 'random',  // 'random' | 'size' | 'zone' | 'ref' (selon l'image de référence)
    colorBlend: 35,       // mode « zones » : empiètement des couleurs voisines (%), 0 = frontières nettes
    colors: [
      // hex : null = couleur d'écran déduite du CMJN ; sinon valeur saisie au sélecteur ou en hexadécimal
      { cmyk: [20, 25, 35, 70], hex: null, share: 50 },
      { cmyk: [5, 10, 20, 35], hex: null, share: 30 },
      { cmyk: [55, 40, 30, 85], hex: null, share: 20 },
      { cmyk: [10, 60, 45, 20], hex: null, share: 20 }
    ]
  };

  // Valeurs par défaut : celles enregistrées par l'utilisateur (« Définir comme
  // valeurs par défaut »), sinon les valeurs d'origine ci-dessus.
  G.DEFAULTS_KEY = 'granulat2-defaults-v1';
  G.DEFAULTS = G.FACTORY;

  G.MODE_HINTS = {
    random: 'Chaque grain reçoit une couleur au hasard, selon les parts de surface.',
    size: 'Les plus petits grains prennent la couleur 1, les plus gros la dernière.',
    zone: 'Les couleurs se regroupent en plages, à l’échelle des blobs.',
    ref: 'Chaque grain prend la couleur de l’image de référence à sa position : mélanges et transitions sont reproduits.'
  };

  /** Texte affiché sous le curseur de dégradé : densité au départ et à l'arrivée. */
  function gradientText(v) {
    const g = v / 100;
    const a = g >= 0 ? 1 - g : 1, b = g >= 0 ? 1 : 1 + g;
    return 'Départ ' + Math.round(a * 100) + ' %, arrivée ' + Math.round(b * 100) + ' %';
  }

  /*
   * Description des curseurs. « sec » désigne le conteneur HTML où le curseur
   * est inséré ; « dec » le nombre de décimales affichées ; « hint » l'aide
   * affichée au survol.
   */
  G.CONTROLS = [
    { k: 'size', sec: 'secGrains', label: 'Taille moyenne', min: 0.2, max: 8, step: 0.1, unit: 'mm', dec: 1,
      hint: 'Diamètre moyen des grains.' },
    { k: 'sizeVar', sec: 'secGrains', label: 'Variation de taille', min: 0, max: 100, step: 1, unit: '%', dec: 0,
      hint: 'Écart autour de la taille moyenne : à 1 mm et 20 %, les grains font de 0,8 à 1,2 mm.' },
    { k: 'irregularity', sec: 'secGrains', label: 'Irrégularité', min: 0, max: 100, step: 1, unit: '%', dec: 0,
      hint: 'À 0 % : grains simples, ronds et lisses. À 100 % : éclats irréguliers et anguleux.' },
    { k: 'elongation', sec: 'secGrains', label: 'Allongement', min: 0, max: 100, step: 1, unit: '%', dec: 0,
      hint: 'Allongement maximal ; chaque grain en reçoit une part au hasard.' },

    { k: 'coverage', sec: 'secRep', label: 'Densité', min: 1, max: 100, step: 0.5, unit: '%', dec: 1,
      hint: 'Part de la surface couverte là où la densité est maximale. Au-delà de la saturation, un espacement négatif permet de l’atteindre.' },
    { k: 'noiseScale', sec: 'secRep', label: 'Échelle des blobs', min: 3, max: 200, step: 1, unit: 'mm', dec: 0,
      hint: 'Petite : texture fine. Grande : blobs lisibles à l’échelle de la tuile.' },
    { k: 'noiseAmount', sec: 'secRep', label: 'Contraste des blobs', min: 0, max: 100, step: 1, unit: '%', dec: 0,
      hint: 'À 0 %, la répartition est égale et aucune forme n’apparaît.' },
    { k: 'gap', sec: 'secRep', label: 'Espacement minimal', min: -3, max: 2, step: 0.05, unit: 'mm', dec: 2,
      hint: 'Positif : distance minimale entre les contours, sans chevauchement. Négatif : les grains se serrent et se chevauchent (d’environ cette profondeur), puis comblent les vides si la densité l’exige.',
      sub: (v) => (v < 0 ? 'Chevauchement permis' : v === 0 ? 'Grains jointifs permis' : 'Sans chevauchement') },

    { k: 'gradient', sec: 'secGrad', label: 'Dégradé', min: -100, max: 100, step: 1, unit: '', dec: 0,
      hint: 'Négatif : plus dense au départ. Positif : plus dense à l’arrivée.', sub: gradientText },
    { k: 'gradAngle', sec: 'secGrad', label: 'Angle', min: 0, max: 355, step: 5, unit: '°', dec: 0,
      hint: 'À 0°, le départ est à gauche et l’arrivée à droite.' },

    { k: 'imageInfluence', sec: 'secImageCtl', label: 'Fidélité de densité', min: 0, max: 100, step: 1, unit: '%', dec: 0,
      hint: 'Part de la densité commandée par l’image. À 100 %, une zone blanche de l’image ne reçoit aucun grain ; à 0 %, la densité est uniforme.' }
  ];

  /** Curseur d'empiètement des couleurs (mode « zones ») : change la répartition, pas les grains. */
  G.BLEND_CONTROL = { k: 'colorBlend', label: 'Empiètement', min: 0, max: 100, step: 1, unit: '%', dec: 0,
    hint: 'Par zones : largeur des transitions, de nettes (0 %) à très mélangées. Selon l’image : 50 % reproduit les mélanges de l’image ; en dessous, chaque grain prend plus franchement la couleur dominante ; au-dessus, les couleurs se mélangent davantage.' };

  /**
   * Valide un objet de paramètres venu de l'extérieur (préréglage, .json importé).
   * Toute valeur absente ou invalide est remplacée par la valeur par défaut,
   * et les nombres sont ramenés dans les bornes des curseurs.
   */
  G.sanitize = function (obj) {
    obj = obj || {};
    const out = structuredClone(G.FACTORY);
    for (const c of G.CONTROLS) {
      if (typeof obj[c.k] === 'number' && isFinite(obj[c.k])) out[c.k] = G.clamp(obj[c.k], c.min, c.max);
    }
    out.outline = !!obj.outline;
    if (['tile', 'comp'].includes(obj.noiseScope)) out.noiseScope = obj.noiseScope;
    if (['tile', 'comp'].includes(obj.gradScope)) out.gradScope = obj.gradScope;
    if (['tile', 'map'].includes(obj.imageMode)) out.imageMode = obj.imageMode;
    out.imageInvert = false;   // v2 : la densité vient de l'analyse (sombre = dense)
    if ([1, 2, 3, 4].includes(obj.nColors)) out.nColors = obj.nColors;
    if (G.MODE_HINTS[obj.colorMode]) out.colorMode = obj.colorMode;
    if (typeof obj.colorBlend === 'number' && isFinite(obj.colorBlend)) out.colorBlend = G.clamp(obj.colorBlend, 0, 100);
    const okCmyk = (a) => Array.isArray(a) && a.length === 4;
    const cleanCmyk = (a) => a.map((v) => G.clamp(+v || 0, 0, 100));
    if (Array.isArray(obj.colors)) {
      obj.colors.slice(0, 4).forEach((c, i) => {
        if (c && okCmyk(c.cmyk)) out.colors[i].cmyk = cleanCmyk(c.cmyk);
        if (c && typeof c.share === 'number') out.colors[i].share = G.clamp(c.share, 0, 100);
        if (c && typeof c.hex === 'string' && /^#[0-9a-f]{6}$/i.test(c.hex)) out.colors[i].hex = c.hex.toLowerCase();
      });
    } else if (okCmyk(obj.cmyk)) {
      // Compatibilité avec la toute première version (une seule couleur « cmyk »).
      out.colors[0].cmyk = cleanCmyk(obj.cmyk);
    }
    return out;
  };

  // Lecture des valeurs par défaut enregistrées (après la définition de sanitize).
  try {
    const saved = JSON.parse(localStorage.getItem(G.DEFAULTS_KEY) || 'null');
    if (saved) G.DEFAULTS = G.sanitize(saved);
  } catch (_) { /* stockage indisponible : valeurs d'origine */ }
})(window.Granulat = window.Granulat || {});

