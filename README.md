# Grès émaillé V2 (multicouleurs)

Générateur de carreaux granulaires de 150 × 150 mm et de compositions de carreaux (de 1 × 1 à 50 × 50), pour impression CMJN sur feuilles de transfert posées sur carrelage blanc.

La version 2 peut partir d'une image de référence : elle en déduit les encres (1 à 4), la densité, les blobs et les mélanges de couleurs, puis reproduit le motif avec des grains.

L'application est entièrement statique (HTML, CSS, JavaScript), sans étape de construction. Elle fonctionne telle quelle sur GitHub Pages, ou en ouvrant `index.html` dans un navigateur.

## Publier sur GitHub Pages

1. Créer un dépôt sur GitHub et y déposer le contenu de ce dossier (le fichier `index.html` à la racine du dépôt).
2. Dans le dépôt : **Settings → Pages → Build and deployment**, choisir **Deploy from a branch**, la branche `main` et le dossier `/ (root)`, puis **Save**.
3. Après une à deux minutes, le site est en ligne à l'adresse `https://<utilisateur>.github.io/<dépôt>/`.

Le fichier `.nojekyll` indique à GitHub Pages de servir les fichiers tels quels.

## Organisation du code

```
index.html              structure de la page et ordre de chargement des scripts
css/styles.css          mise en forme (thèmes clair et sombre)
fonts/                  police Schibsted Grotesk (licence SIL OFL 1.1, voir OFL.txt)
js/
  aleatoire.js          hasard à graine (Mulberry32), loi normale, bruit de Perlin, fBm
  parametres.js         valeurs par défaut, description des curseurs, validation
  image.js              chargement d'image, placement « couvrir » sur la composition
  reference.js          rétro-ingénierie d'une image : encres, densité, parts de couleur
  generateur.js         cœur : champ de densité, forme des grains, placement, chevauchement
  couleurs.js           répartition des grains entre les couleurs, conversions CMJN / hex
  composition.js        composition de carreaux : dimensions, rotations, échanges
  rendu.js              dessin des carreaux dans un canvas
  export.js             fichiers SVG, archives .zip, plan de pose, enregistrement
  pdf.js                PDF de plusieurs pages (un plan de travail Illustrator par carreau)
  prereglages.js        stockage, import et export des préréglages
  interface.js          liaison des commandes, calcul, vues, raccourcis
  vendor/jszip.min.js   JSZip 3.10.1 (licence MIT ou GPLv3)
```

Les scripts partagent un espace de noms global, `window.Granulat`, et sont chargés dans l'ordre indiqué dans `index.html`. Il n'y a pas de modules ES, pour que la page fonctionne aussi en ouvrant simplement le fichier, sans serveur.

## Modifier l'application

- **Ajouter un réglage** : lui donner une valeur dans `FACTORY` et le décrire dans `CONTROLS` (`parametres.js`) ; le curseur apparaît automatiquement. L'utiliser ensuite dans `generateur.js`.
- **Analyse de l'image de référence** : `reference.js` (choix du nombre d'encres dans `G.analyzePixels`).
- **Forme des grains** : fonction `grainShape()` de `generateur.js`.
- **Espacement et chevauchement** : fonctions `tooClose()` et `coreOf()` de `generateur.js`.
- **Répartition des couleurs** : fonction `G.colorize()` de `couleurs.js`.
- **Contenu des exports** : `export.js` (SVG) et `pdf.js` (PDF).

Après une modification, il suffit de recharger la page.

## Données enregistrées

Les préréglages et les valeurs par défaut sont conservés dans le stockage local du navigateur, propre à chaque adresse. Ceux enregistrés dans une autre version de l'outil n'apparaissent donc pas sur GitHub Pages : les exporter en `.json` depuis l'ancienne version, puis les importer ici. L'image de référence n'est jamais enregistrée ni envoyée : elle est analysée dans le navigateur.
