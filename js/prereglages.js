/*
 * Granulat — prereglages.js
 * -----------------------------------------------------------------------------
 * Stockage des préréglages nommés.
 *
 * Les préréglages sont conservés dans le stockage local du navigateur (ou de
 * l'application Mac). On peut les exporter dans un fichier .json et les
 * réimporter : c'est la sauvegarde de référence, et le moyen de les partager.
 *
 * Format d'un préréglage : { nom, graine, parametres, composition, date }
 * (composition : dimensions, graines, rotations et emplacements des carreaux)
 * Format du fichier exporté : { generateur: 'Granulat', version: 1, prereglages: [...] }
 */
(function (G) {
  'use strict';

  const STORE = 'granulat2-presets-v1';

  G.presets = {
    /** Liste mémorisée (tableau vide si rien ou si le stockage est indisponible). */
    load() {
      try {
        const v = JSON.parse(localStorage.getItem(STORE) || '[]');
        return Array.isArray(v) ? v : [];
      } catch (_) { return []; }
    },

    /** Mémorise la liste ; renvoie false si le stockage est indisponible. */
    store(list) {
      try { localStorage.setItem(STORE, JSON.stringify(list)); return true; } catch (_) { return false; }
    },

    /** Ajoute ou remplace (même nom) un préréglage dans la liste. */
    upsert(list, entry) {
      const i = list.findIndex((p) => p.nom === entry.nom);
      if (i >= 0) list[i] = entry; else list.push(entry);
    },

    /**
     * Lit un .json importé. Accepte :
     *   - un fichier de préréglages exporté par Granulat ;
     *   - le .json de paramètres joint à un lot exporté.
     * Renvoie la liste des préréglages reconnus, paramètres validés.
     */
    parseImport(data, fileName) {
      let list = [];
      if (Array.isArray(data.prereglages)) list = data.prereglages;
      else if (data.parametres) {
        list = [{
          nom: data.nom || (fileName || '').replace(/\.json$/i, ''),
          graine: data.graine ?? (data.graines && data.graines[0]),
          parametres: data.parametres
        }];
      }
      return list.filter((pr) => pr && pr.parametres).map((pr) => ({
        nom: String(pr.nom || 'Sans nom').slice(0, 60),
        graine: Number.isInteger(pr.graine) ? pr.graine : G.randomSeed(),
        parametres: G.sanitize(pr.parametres),
        composition: pr.composition || null,   // validée au chargement (G.comp.deserialize)
        date: pr.date || new Date().toISOString()
      }));
    }
  };
})(window.Granulat = window.Granulat || {});

