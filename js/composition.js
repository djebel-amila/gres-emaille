/*
 * Granulat — composition.js
 * -----------------------------------------------------------------------------
 * Une composition est une surface de cols × rows carreaux (de 1 × 1 à 50 × 50).
 *
 * Structure :
 *   { cols, rows, seed, tiles: [...], slots: [...] }
 *   - tiles : les carreaux, chacun { seed, home: [c, r], rot }
 *       seed : graine propre au carreau (son tirage de grains)
 *       home : emplacement où le carreau a été calculé. Le contenu d'un carreau
 *              dépend de cet emplacement (blobs ou dégradé à l'échelle de la
 *              composition, image) ; déplacer un carreau ne le recalcule pas :
 *              comme un vrai carreau, il emporte son motif avec lui.
 *       rot  : rotation en quarts de tour dans le sens horaire (0 à 3)
 *       params, presetName (facultatifs) : réglages propres au carreau, copiés
 *              d'un préréglage ; sans eux, le carreau suit les réglages courants
 *   - slots : pour chaque emplacement (ligne par ligne), l'indice du carreau posé
 *   - seed  : graine de la composition (blobs à l'échelle de la composition)
 *
 * Les propriétés commençant par « _ » sur un carreau sont des caches de calcul
 * (résultat, vignette) et ne sont jamais enregistrées.
 */
(function (G) {
  'use strict';

  G.COMP_MAX = 50;
  const pad = (n) => String(n).padStart(2, '0');

  G.comp = {
    /** Nouvelle composition, chaque carreau à sa place, sans rotation. */
    create(cols, rows) {
      const tiles = [], slots = [];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        slots.push(tiles.length);
        tiles.push({ seed: G.randomSeed(), home: [c, r], rot: 0 });
      }
      return { cols, rows, seed: G.randomSeed(), tiles, slots };
    },

    /**
     * Change les dimensions. Les carreaux qui occupent un emplacement conservé
     * gardent leur graine et leur rotation ; ils sont recalculés à cet emplacement.
     */
    resize(comp, cols, rows) {
      const tiles = [], slots = [];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        let t;
        if (r < comp.rows && c < comp.cols) {
          const old = comp.tiles[comp.slots[r * comp.cols + c]];
          t = (old.home[0] === c && old.home[1] === r) ? old
            : { seed: old.seed, home: [c, r], rot: old.rot, params: old.params, presetName: old.presetName };
        } else {
          t = { seed: G.randomSeed(), home: [c, r], rot: 0 };
        }
        slots.push(tiles.length);
        tiles.push(t);
      }
      return { cols, rows, seed: comp.seed, tiles, slots };
    },

    /** Contexte de calcul d'un carreau (voir G.SOLO dans generateur.js). */
    ctx(comp, tile, image) {
      return { cols: comp.cols, rows: comp.rows, c: tile.home[0], r: tile.home[1], compSeed: comp.seed, image };
    },

    /** Nom d'un emplacement : « L02-C05 » (ligne 2, colonne 5). */
    label(slot, cols) {
      return 'L' + pad(Math.floor(slot / cols) + 1) + '-C' + pad((slot % cols) + 1);
    },

    /** Échange les carreaux de deux emplacements. */
    swap(comp, a, b) {
      const t = comp.slots[a]; comp.slots[a] = comp.slots[b]; comp.slots[b] = t;
    },

    /** Mélange les carreaux entre les emplacements (chacun garde son motif et sa rotation). */
    shuffle(comp) {
      const s = comp.slots;
      for (let i = s.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = s[i]; s[i] = s[j]; s[j] = t;
      }
    },

    /** Remet chaque carreau à son emplacement d'origine, sans rotation. */
    resetLayout(comp) {
      comp.tiles.forEach((t, i) => { comp.slots[t.home[1] * comp.cols + t.home[0]] = i; t.rot = 0; });
    },

    /** Version enregistrable (sans les caches). */
    serialize(comp) {
      return {
        cols: comp.cols, rows: comp.rows, seed: comp.seed, slots: comp.slots.slice(),
        tiles: comp.tiles.map((t) => {
          const o = { seed: t.seed, home: t.home.slice(), rot: t.rot };
          if (t.params) { o.params = t.params; o.presetName = t.presetName || null; }
          return o;
        })
      };
    },

    /** Relit une composition enregistrée ; renvoie null si elle est invalide. */
    deserialize(o) {
      if (!o || !Number.isInteger(o.cols) || !Number.isInteger(o.rows)) return null;
      const cols = G.clamp(o.cols, 1, G.COMP_MAX), rows = G.clamp(o.rows, 1, G.COMP_MAX), n = cols * rows;
      if (!Array.isArray(o.tiles) || o.tiles.length !== n || !Array.isArray(o.slots) || o.slots.length !== n) return null;
      const tiles = o.tiles.map((t, i) => ({
        seed: Number.isInteger(t && t.seed) ? t.seed : G.randomSeed(),
        home: Array.isArray(t && t.home) ? [G.clamp(t.home[0] | 0, 0, cols - 1), G.clamp(t.home[1] | 0, 0, rows - 1)] : [i % cols, Math.floor(i / cols)],
        rot: ((t && t.rot) | 0) & 3,
        params: t && t.params ? G.sanitize(t.params) : undefined,
        presetName: t && t.params ? String(t.presetName || 'Préréglage') : undefined
      }));
      const seen = new Set(o.slots);
      if (seen.size !== n || o.slots.some((v) => !Number.isInteger(v) || v < 0 || v >= n)) return null;
      return { cols, rows, seed: Number.isInteger(o.seed) ? o.seed : G.randomSeed(), tiles, slots: o.slots.slice() };
    }
  };
})(window.Granulat = window.Granulat || {});

