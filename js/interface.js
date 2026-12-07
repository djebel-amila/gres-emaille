/*
 * Granulat — interface.js
 * -----------------------------------------------------------------------------
 * Relie les commandes de la page au générateur.
 *
 * L'application travaille toujours sur une COMPOSITION (de 1 × 1 à 50 × 50
 * carreaux). Deux vues :
 *   - « Carreau » : le carreau sélectionné, en grand (avec variantes et lots) ;
 *   - « Composition » : toute la surface. On y sélectionne, tourne et échange
 *     les carreaux ; ils sont calculés un à un, en arrière-plan.
 *
 * État :
 *   P       paramètres (voir parametres.js), communs à tous les carreaux
 *   comp    composition (voir composition.js)
 *   sel     emplacement sélectionné
 *   image   image de densité chargée, ou null
 *   fieldVer / colorVer : compteurs incrémentés quand les réglages de forme
 *           ou de couleur changent ; un résultat en cache n'est valable que
 *           s'il a été calculé avec les compteurs actuels.
 *
 * Caches posés sur chaque carreau (propriétés « _ ») :
 *   _res    résultat complet (grains et tracés), conservé dans la limite d'un
 *           budget mémoire (les plus anciens sont libérés, puis recalculés au
 *           besoin : le calcul est déterministe)
 *   _thumb  vignette affichée dans la vue Composition
 */
(function (G) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const fr = (v, d) => v.toFixed(d).replace('.', ',');   // nombres à la française
  const sleep = () => new Promise((r) => setTimeout(r, 0));

  let P = structuredClone(G.DEFAULTS);
  let comp = G.comp.create(3, 3);
  let sel = 0;
  let view = 'comp';
  let image = null;
  let fieldVer = 1, colorVer = 1;
  let current = null;     // résultat du carreau sélectionné (vue Carreau)
  let batchSeeds = [];
  let batchToken = 0;
  let timer = null;

  const tileAt = (s) => comp.tiles[comp.slots[s]];
  const selTile = () => tileAt(sel);
  const nTiles = () => comp.cols * comp.rows;
  const label = (s) => G.comp.label(s, comp.cols);
  const inBatch = () => !$('batchView').hidden;
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  function setStatus(msg, warn) {
    const s = $('status');
    s.textContent = msg || '';
    s.classList.toggle('warn', !!warn);
  }

  /* ===========================================================================
   * Cache des résultats
   * ======================================================================== */

  /*
   * Réglages d'un carreau : les siens s'il suit un préréglage particulier,
   * sinon les réglages courants P. Des réglages propres ne changent jamais
   * (ce sont une copie) : un identifiant suffit à savoir si le cache est à jour.
   */
  let pidCounter = 0;
  const paramsOf = (t) => t.params || P;
  const verOf = (t) => (t.params ? 'p' + (t._pid || (t._pid = ++pidCounter)) : fieldVer);
  const cverOf = (t) => (t.params ? 'p' + (t._pid || (t._pid = ++pidCounter)) : colorVer);

  /** Ce dont dépend le contenu d'un carreau, en plus des réglages et de sa graine. */
  function ctxKey(t) {
    const pp = paramsOf(t);
    const useImg = !!image;   // l'image règle la densité et les couleurs des grains
    const k = [t.home[0], t.home[1]];
    if (pp.noiseScope === 'comp' || pp.gradScope === 'comp' || useImg) k.push(comp.cols, comp.rows);
    if (pp.noiseScope === 'comp') k.push(comp.seed);
    if (useImg) k.push(image.id);
    return k.join(',');
  }
  const geomValid = (t) => t._res && t._ver === verOf(t) && t._seedUsed === t.seed && t._key === ctxKey(t);

  // Budget mémoire : environ 60 millions de caractères de tracés SVG.
  const BUDGET = 60e6;
  const lru = new Set();
  let lruChars = 0;
  const charsOf = (res) => res._chars || (res._chars = res.layers.reduce((a, l) => a + l.length, 0) * 2);

  function setRes(t, res) {
    if (lru.has(t)) { lruChars -= charsOf(t._res); lru.delete(t); }
    t._res = res; t._ver = verOf(t); t._seedUsed = t.seed; t._key = ctxKey(t); t._cver = cverOf(t);
    lru.add(t); lruChars += charsOf(res);
    const keep = selTile();
    for (const old of lru) {
      if (lruChars <= BUDGET || lru.size <= 1) break;
      if (old === keep || old === t) continue;
      lru.delete(old); lruChars -= charsOf(old._res); old._res = null;
    }
  }

  /** Oublie les carreaux qui ne font plus partie de la composition. */
  function pruneCache() {
    const alive = new Set(comp.tiles);
    for (const t of lru) if (!alive.has(t)) { lru.delete(t); lruChars -= charsOf(t._res); }
  }

  /** Résultat à jour d'un carreau : depuis le cache, ou calculé. */
  function ensureRes(t) {
    const pp = paramsOf(t);
    if (!geomValid(t)) {
      const res = G.colorize(G.generate(pp, t.seed, G.comp.ctx(comp, t, image)), pp, t.seed);
      setRes(t, res);
    } else if (t._cver !== cverOf(t)) {
      G.colorize(t._res, pp, t.seed);
      t._cver = cverOf(t);
    }
    return t._res;
  }

  /* ===========================================================================
   * Curseurs
   * ======================================================================== */
  const sliders = {};

  /** Crée une ligne « libellé + valeur éditable + curseur ». */
  function makeSlider(c, container, get, set) {
    const id = 'ctl_' + c.k;
    const row = document.createElement('div');
    row.className = 'g-row';
    if (c.hint) row.title = c.hint;
    row.innerHTML =
      `<label for="${id}">${c.label}</label>` +
      `<span class="g-val"><input class="g-num" type="number" id="${id}_n" min="${c.min}" max="${c.max}" step="${c.step}" aria-label="${c.label}, valeur">` +
      `<span>${c.unit || ''}</span></span>` +
      `<input class="g-range" type="range" id="${id}" min="${c.min}" max="${c.max}" step="${c.step}">` +
      (c.sub ? '<span class="g-sub"></span>' : '') +
      (c.hint ? `<span class="sr">${c.hint}</span>` : '');
    container.appendChild(row);
    const range = row.querySelector('.g-range'), num = row.querySelector('.g-num'), sub = row.querySelector('.g-sub');
    const show = () => {
      const v = get();
      range.value = v;
      if (document.activeElement !== num) num.value = Number(v.toFixed(c.dec));
      if (sub) sub.textContent = c.sub(v);
    };
    range.addEventListener('input', () => { set(parseFloat(range.value)); show(); });
    num.addEventListener('change', () => {
      const v = parseFloat(num.value);
      if (!isNaN(v)) set(G.clamp(v, c.min, c.max));
      show();
    });
    sliders[c.k] = { show };
  }

  for (const c of G.CONTROLS) {
    makeSlider(c, $(c.sec), () => P[c.k], (v) => { P[c.k] = v; onGeomChange(); });
  }

  // Dimensions de la composition
  const dimDef = (k, label) => ({ k, label, min: 1, max: G.COMP_MAX, step: 1, unit: '', dec: 0,
    hint: 'De 1 à 50 carreaux. Les grains gardent leur taille réelle en millimètres.' });
  makeSlider(dimDef('cols', 'Colonnes'), $('secComp'), () => comp.cols, (v) => resizeComp(Math.round(v), comp.rows));
  makeSlider(dimDef('rows', 'Lignes'), $('secComp'), () => comp.rows, (v) => resizeComp(comp.cols, Math.round(v)));

  /* ===========================================================================
   * Couleurs
   * ======================================================================== */
  const colorRows = [];
  for (let i = 0; i < 4; i++) {
    const row = document.createElement('div');
    row.className = 'color-row';
    row.innerHTML =
      `<div class="color-head"><input type="color" class="picker" aria-label="Couleur ${i + 1}, sélecteur">` +
      `<span>Couleur ${i + 1}</span>` +
      `<input type="text" class="hex" maxlength="7" spellcheck="false" aria-label="Couleur ${i + 1}, valeur hexadécimale"></div>` +
      `<div class="cmyk" role="group" aria-label="Couleur ${i + 1} en CMJN">` +
      ['C', 'M', 'J', 'N'].map((L, j) =>
        `<label>${L}<input type="number" min="0" max="100" step="1" data-j="${j}" aria-label="${L} %"></label>`).join('') +
      `</div>` +
      `<div class="g-row share"><label for="share${i}">Part de surface</label>` +
      `<span class="g-val"><output for="share${i}"></output></span>` +
      `<input class="g-range" type="range" id="share${i}" min="0" max="100" step="1"></div>`;
    $('colorRows').appendChild(row);

    const cm = [...row.querySelectorAll('[data-j]')];
    const sh = row.querySelector('.g-range');
    const picker = row.querySelector('.picker'), hex = row.querySelector('.hex');
    cm.forEach((el) => el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      P.colors[i].cmyk[+el.dataset.j] = isNaN(v) ? 0 : G.clamp(v, 0, 100);
      P.colors[i].hex = null;                // la couleur d'écran suit de nouveau le CMJN
      showColors(); onColorChange();
    }));
    sh.addEventListener('input', () => { P.colors[i].share = parseFloat(sh.value); showColors(); onColorChange(); });
    // Sélecteur et saisie hexadécimale : fixent la couleur d'écran et en déduisent un CMJN approché.
    const setHex = (h) => { P.colors[i].hex = h; P.colors[i].cmyk = G.hexToCmyk(h); showColors(); onColorChange(); };
    picker.addEventListener('input', () => setHex(picker.value.toLowerCase()));
    hex.addEventListener('change', () => {
      const h = G.parseHex(hex.value);
      if (h) setHex(h); else { setStatus('Valeur hexadécimale invalide : utilisez la forme #RRVVBB.', true); showColors(); }
    });
    hex.addEventListener('keydown', (e) => { if (e.key === 'Enter') hex.blur(); });
    colorRows.push({ row, cm, sh, picker, hex, out: row.querySelector('output'), share: row.querySelector('.share') });
  }

  // Empiètement des couleurs (mode « zones ») : seule la répartition change
  makeSlider(G.BLEND_CONTROL, $('blendWrap'), () => P.colorBlend, (v) => { P.colorBlend = v; onColorChange(); });

  document.querySelectorAll('input[name=ncol]').forEach((r) =>
    r.addEventListener('change', () => { P.nColors = +r.value; showColors(); onColorChange(); }));
  $('colorMode').addEventListener('change', (e) => { P.colorMode = e.target.value; showColors(); onColorChange(); });

  function showColors() {
    const n = P.nColors;
    document.querySelectorAll('input[name=ncol]').forEach((r) => { r.checked = +r.value === n; });
    $('modeWrap').hidden = n === 1;
    $('blendWrap').hidden = n === 1 || !['zone', 'ref'].includes(P.colorMode);
    $('colorMode').value = P.colorMode;
    $('modeHint').textContent = G.MODE_HINTS[P.colorMode];
    const tot = P.colors.slice(0, n).reduce((a, c) => a + Math.max(0, c.share), 0) || 1;
    colorRows.forEach((c, i) => {
      c.row.hidden = i >= n;
      c.share.hidden = n === 1 || P.colorMode === 'ref';   // selon l'image : les parts viennent de l'image
      c.cm.forEach((el) => { if (document.activeElement !== el) el.value = P.colors[i].cmyk[+el.dataset.j]; });
      c.sh.value = P.colors[i].share;
      c.out.textContent = Math.round((Math.max(0, P.colors[i].share) / tot) * 100) + ' %';
      const h = G.colorHex(P.colors[i]);
      c.picker.value = h;
      if (document.activeElement !== c.hex) c.hex.value = h.toUpperCase();
    });
  }

  /* ===========================================================================
   * Réactions aux changements
   * ======================================================================== */

  /** Un réglage de forme ou de répartition a changé : tous les carreaux sont à recalculer. */
  function onGeomChange() {
    fieldVer++;
    clearTimeout(timer);
    timer = setTimeout(refresh, 140);
  }

  /** Une couleur a changé : on redistribue et on redessine, sans recalculer les grains. */
  function onColorChange() {
    colorVer++;
    if (view === 'tile') {
      if (inBatch()) document.querySelectorAll('#grid canvas').forEach((cv) => { if (cv._res) G.colorize(cv._res, paramsOf(selTile()), cv._seed); });
      else if (current) current = ensureRes(selTile());
      redrawTile();
    } else startQueue();
  }

  /** Recalcule ce qui est affiché. */
  function refresh() {
    if (view === 'comp') startQueue();
    else if (inBatch()) runBatch(batchSeeds);
    else runSingle();
  }

  $('outline').addEventListener('change', (e) => { P.outline = e.target.checked; });
  $('noiseScope').addEventListener('change', (e) => { P.noiseScope = e.target.value; onGeomChange(); });
  $('gradScope').addEventListener('change', (e) => { P.gradScope = e.target.value; onGeomChange(); });
  $('seed').addEventListener('change', (e) => {
    const v = parseInt(e.target.value, 10);
    if (!isNaN(v) && v >= 0) { selTile().seed = v; showSingle(); runSingle(); }
  });

  /** Met toute l'interface en accord avec l'état. */
  function syncUI() {
    for (const k in sliders) sliders[k].show();
    showColors();
    $('outline').checked = !!P.outline;
    $('noiseScope').value = P.noiseScope;
    $('gradScope').value = P.gradScope;
    $('imageMode').value = P.imageMode;
    updateSelUI();
    updateCompStats();
  }

  /* ===========================================================================
   * Vues
   * ======================================================================== */
  function setView(v) {
    view = v;
    $('tabTile').setAttribute('aria-selected', v === 'tile');
    $('tabComp').setAttribute('aria-selected', v === 'comp');
    $('toolsTile').hidden = v !== 'tile';
    $('toolsComp').hidden = v !== 'comp';
    $('statsTile').hidden = v !== 'tile';
    $('statsComp').hidden = v !== 'comp';
    setStatus('');
    if (v === 'tile') {
      qTok++;                                     // suspend le calcul de la composition
      $('compView').hidden = true;
      showSingle();
      runSingle();
    } else {
      batchToken++;
      $('single').hidden = true;
      $('batchView').hidden = true;
      $('compView').hidden = false;
      layoutComp();
      updateCompStats();
      requestDraw();
      startQueue();
    }
  }
  $('tabTile').addEventListener('click', () => setView('tile'));
  $('tabComp').addEventListener('click', () => setView('comp'));

  function updateSelUI() {
    const t = selTile();
    const txt = label(sel) + (t.rot ? ', tourné de ' + t.rot * 90 + '°' : '');
    $('selLabel').textContent = txt;
    $('stCompSel').textContent = txt + (t.params ? ', « ' + t.presetName + ' »' : '');
    $('stTile').textContent = txt;
    $('stTileWrap').hidden = nTiles() === 1;
    fillTilePresets();
  }

  function updateCompStats() {
    $('stCompN').textContent = comp.cols + ' × ' + comp.rows + ' (' + nTiles() + ')';
    $('stCompSize').textContent = fr(comp.cols * 15, 0) + ' × ' + fr(comp.rows * 15, 0) + ' cm';
  }

  /* ===========================================================================
   * Vue Carreau : le carreau sélectionné, ses variantes et ses lots
   * ======================================================================== */
  function redrawTile() {
    if (view !== 'tile') return;
    const rot = selTile().rot, pp = paramsOf(selTile());
    if (!inBatch()) {
      if (current) G.drawTile($('tile'), current, pp, { rot });
    } else {
      document.querySelectorAll('#grid canvas').forEach((cv) => { if (cv._res) G.drawTile(cv, cv._res, pp, { rot }); });
    }
  }

  function runSingle() {
    if (view !== 'tile') return;
    const t = selTile();
    if (!geomValid(t)) setStatus('Calcul en cours…');
    // Laisse le navigateur afficher le message avant le calcul (qui bloque un instant).
    requestAnimationFrame(() => setTimeout(() => {
      current = ensureRes(t);
      redrawTile();
      updateStats();
    }, 0));
  }

  function updateStats() {
    const r = current;
    if (!r) return;
    updateSelUI();
    $('seed').value = selTile().seed;
    $('stCount').textContent = r.count.toLocaleString('fr-CH');
    $('stCov').textContent = fr(r.coverage, 1) + ' %';
    $('stRange').textContent = r.count ? fr(r.dmin, 1) + ' à ' + fr(r.dmax, 1) + ' mm' : '–';
    const t = selTile();
    if (r.capped) setStatus('Limite de ' + G.MAX_GRAINS.toLocaleString('fr-CH') + ' grains atteinte : augmentez la taille ou baissez la densité.', true);
    else if (r.saturated && !r.overlap) setStatus('Densité saturée avec cet espacement : un espacement négatif permet d’aller plus loin.', true);
    else if (r.saturated) setStatus('Densité visée non atteinte dans le temps imparti : augmentez la taille des grains.', true);
    else if (t.params) setStatus('Ce carreau suit le préréglage « ' + t.presetName + ' » : les curseurs ne le modifient pas.');
    else if (r.phase === 'C') setStatus('Densité élevée : les grains se chevauchent et comblent les vides.');
    else setStatus('');
  }

  function showSingle() {
    if (view !== 'tile') return;
    $('batchView').hidden = true;
    $('single').hidden = false;
    $('btnBack').hidden = true;
    $('btnExportBatch').hidden = true;
    batchToken++;
  }

  /** Nouvelle graine pour le carreau sélectionné. */
  function newSeedSel() {
    selTile().seed = G.randomSeed();
    if (view === 'tile') { showSingle(); runSingle(); } else startQueue();
  }

  function newBatch() {
    if (view !== 'tile') return;
    const n = parseInt($('batchSize').value, 10);
    const seeds = [selTile().seed];
    while (seeds.length < n) seeds.push(G.randomSeed());
    runBatch(seeds);
  }

  /** Lot de variantes du carreau sélectionné (même emplacement, autres graines). */
  async function runBatch(seeds) {
    batchSeeds = seeds;
    const tok = ++batchToken;
    const t = selTile(), ctx = G.comp.ctx(comp, t, image), pp = paramsOf(t);
    const n = seeds.length, cols = Math.round(Math.sqrt(n));
    $('single').hidden = true;
    $('batchView').hidden = false;
    $('btnBack').hidden = false;
    $('btnExportBatch').hidden = false;

    const grid = $('grid');
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    grid.style.gridTemplateRows = `repeat(${cols}, 1fr)`;
    if (grid.children.length !== n) {
      grid.innerHTML = '';
      seeds.forEach(() => {
        const b = document.createElement('button');
        b.appendChild(document.createElement('canvas'));
        grid.appendChild(b);
      });
    }
    [...grid.children].forEach((b, i) => {
      const s = seeds[i];
      b.title = 'Graine ' + s;
      b.setAttribute('aria-label', 'Choisir cette variante, graine ' + s);
      b.setAttribute('aria-current', s === t.seed ? 'true' : 'false');
      b.onclick = () => {
        const cv = b.querySelector('canvas');
        t.seed = s;
        if (cv._res) { setRes(t, cv._res); current = cv._res; }
        [...grid.children].forEach((x) => x.setAttribute('aria-current', x === b ? 'true' : 'false'));
        updateStats();
      };
    });

    for (let i = 0; i < n; i++) {
      if (tok !== batchToken) return;
      setStatus('Lot : variante ' + (i + 1) + ' sur ' + n + '…');
      await sleep();
      if (tok !== batchToken) return;
      const res = seeds[i] === t.seed ? ensureRes(t) : G.colorize(G.generate(pp, seeds[i], ctx), pp, seeds[i]);
      const cv = grid.children[i].querySelector('canvas');
      cv._res = res;
      cv._seed = seeds[i];
      G.drawTile(cv, res, pp, { rot: t.rot });
      if (seeds[i] === t.seed) current = res;
    }
    if (tok === batchToken) updateStats();
  }

  $('btnVariant').addEventListener('click', newSeedSel);
  $('btnBatch').addEventListener('click', newBatch);
  $('btnBack').addEventListener('click', () => { showSingle(); runSingle(); });

  /* ===========================================================================
   * Vue Composition
   * ======================================================================== */
  const compCv = $('compCanvas');

  function layoutComp() {
    $('compView').style.setProperty('--ar', comp.cols / comp.rows);
  }

  /** Taille souhaitée des vignettes, en pixels physiques. */
  function thumbSize() {
    const px = (compCv.clientWidth / comp.cols) * (window.devicePixelRatio || 1);
    return G.clamp(Math.ceil(px), 24, 320);
  }

  const thumbValid = (t, T) => t._thumb && t._tver === verOf(t) && t._tseed === t.seed && t._tkey === ctxKey(t)
    && t._tc === cverOf(t) && t._thumb.width >= T / 1.6;

  function renderThumb(t, T) {
    const res = ensureRes(t);
    t._thumb = G.renderThumb(res, paramsOf(t), T);
    t._tver = verOf(t); t._tseed = t.seed; t._tkey = ctxKey(t); t._tc = cverOf(t);
  }

  // File de calcul : un carreau à la fois, en rendant la main au navigateur
  // régulièrement ; un nouvel appel annule le précédent.
  let qTok = 0;
  function startQueue() {
    if (view !== 'comp') return;
    const tok = ++qTok;
    (async () => {
      await sleep();
      if (tok !== qTok) return;
      const T = thumbSize(), n = nTiles();
      const order = [sel];
      for (let s = 0; s < n; s++) if (s !== sel) order.push(s);
      const todo = order.filter((s) => !thumbValid(tileAt(s), T));
      let done = 0, last = performance.now();
      for (const s of todo) {
        if (tok !== qTok) return;
        const t = tileAt(s);
        if (!thumbValid(t, T)) renderThumb(t, T);
        done++;
        if (performance.now() - last > 40) {
          setStatus('Calcul des carreaux : ' + done + ' sur ' + todo.length + '…');
          requestDraw();
          await sleep();
          last = performance.now();
        }
      }
      if (tok === qTok) { requestDraw(); if (todo.length) setStatus(''); }
    })();
  }

  let drawPending = false;
  function requestDraw() {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => { drawPending = false; drawComp(); });
  }

  /** Dessine la composition : vignettes tournées, joints, image, sélection, glisser-déposer. */
  function drawComp() {
    if (view !== 'comp') return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(compCv.clientWidth * dpr)), H = Math.max(1, Math.round(compCv.clientHeight * dpr));
    if (compCv.width !== W || compCv.height !== H) { compCv.width = W; compCv.height = H; }
    const ctx = compCv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = cssVar('--grout');
    ctx.fillRect(0, 0, W, H);

    const tp = W / comp.cols;
    const gap = tp >= 14 ? Math.max(1, Math.round(dpr)) : 0;   // joint visible si les carreaux sont assez grands
    const place = (s) => [(s % comp.cols) * tp + gap / 2, Math.floor(s / comp.cols) * tp + gap / 2, tp - gap];

    function drawThumb(t, x, y, size) {
      if (t._thumb) {
        ctx.save();
        ctx.translate(x + size / 2, y + size / 2);
        ctx.rotate((t.rot * Math.PI) / 2);
        ctx.drawImage(t._thumb, -size / 2, -size / 2, size, size);
        ctx.restore();
      } else {
        ctx.fillStyle = '#f1f2ef';
        ctx.fillRect(x, y, size, size);
      }
    }

    for (let s = 0; s < nTiles(); s++) {
      const [x, y, size] = place(s);
      if (drag && drag.active && s === drag.from) { ctx.fillStyle = '#e4e6e2'; ctx.fillRect(x, y, size, size); continue; }
      drawThumb(tileAt(s), x, y, size);
    }

    // Image de densité, superposée en transparence
    if (image && $('imageShow').checked) {
      const cw = comp.cols * G.TILE, ch = comp.rows * G.TILE, sc = W / cw;
      const { k, ox, oy } = G.imageCover(image, cw, ch);
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      ctx.drawImage(image.el, ox * sc, oy * sc, image.w * k * sc, image.h * k * sc);
      ctx.restore();
    }

    // Sélection
    const accent = cssVar('--accent');
    const [sx, sy, ss] = place(sel);
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, 2 * dpr);
    ctx.strokeRect(sx + ctx.lineWidth / 2, sy + ctx.lineWidth / 2, ss - ctx.lineWidth, ss - ctx.lineWidth);

    // Glisser-déposer : emplacement visé et carreau sous le pointeur
    if (drag && drag.active) {
      if (drag.over >= 0 && drag.over !== drag.from) {
        const [ox, oy, os] = place(drag.over);
        ctx.setLineDash([6 * dpr, 4 * dpr]);
        ctx.strokeRect(ox + ctx.lineWidth / 2, oy + ctx.lineWidth / 2, os - ctx.lineWidth, os - ctx.lineWidth);
        ctx.setLineDash([]);
      }
      const gs = Math.max(24 * dpr, (tp - gap) * 0.9);
      ctx.globalAlpha = 0.85;
      drawThumb(tileAt(drag.from), drag.x * dpr - gs / 2, drag.y * dpr - gs / 2, gs);
      ctx.globalAlpha = 1;
    }
  }

  /** Emplacement sous le pointeur, ou -1. */
  function hit(e) {
    const r = compCv.getBoundingClientRect();
    const c = Math.floor(((e.clientX - r.left) / r.width) * comp.cols);
    const l = Math.floor(((e.clientY - r.top) / r.height) * comp.rows);
    return c >= 0 && c < comp.cols && l >= 0 && l < comp.rows ? l * comp.cols + c : -1;
  }

  function selectSlot(s) {
    if (s < 0 || s >= nTiles()) return;
    sel = s;
    updateSelUI();
    requestDraw();
  }

  // Glisser-déposer pour échanger deux carreaux ; clic pour sélectionner
  let drag = null;
  compCv.addEventListener('pointerdown', (e) => {
    const s = hit(e);
    if (s < 0) return;
    compCv.setPointerCapture(e.pointerId);
    const r = compCv.getBoundingClientRect();
    drag = { from: s, over: s, x0: e.clientX, y0: e.clientY, x: e.clientX - r.left, y: e.clientY - r.top, active: false };
  });
  compCv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = compCv.getBoundingClientRect();
    drag.x = e.clientX - r.left; drag.y = e.clientY - r.top;
    if (!drag.active && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6) {
      drag.active = true;
      compCv.classList.add('dragging');
    }
    if (drag.active) { drag.over = hit(e); requestDraw(); }
  });
  compCv.addEventListener('pointerup', () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    compCv.classList.remove('dragging');
    if (d.active && d.over >= 0 && d.over !== d.from) {
      G.comp.swap(comp, d.from, d.over);
      setStatus('Carreaux ' + label(d.from) + ' et ' + label(d.over) + ' échangés.');
      selectSlot(d.over);
    } else selectSlot(d.from);
    requestDraw();
  });
  compCv.addEventListener('pointercancel', () => { drag = null; compCv.classList.remove('dragging'); requestDraw(); });
  compCv.addEventListener('dblclick', (e) => { const s = hit(e); if (s >= 0) { selectSlot(s); setView('tile'); } });

  function rotateSel(dir) {
    const t = selTile();
    t.rot = (t.rot + dir + 4) % 4;
    updateSelUI();
    if (view === 'tile') redrawTile(); else requestDraw();
  }

  function resizeComp(cols, rows) {
    if (cols === comp.cols && rows === comp.rows) return;
    const c = sel % comp.cols, r = Math.floor(sel / comp.cols);
    comp = G.comp.resize(comp, cols, rows);
    sel = Math.min(r, rows - 1) * cols + Math.min(c, cols - 1);
    pruneCache();
    layoutComp();
    updateCompStats();
    updateSelUI();
    if (view === 'comp') { requestDraw(); startQueue(); } else { showSingle(); runSingle(); }
    showImageUI();
  }

  $('btnRotL').addEventListener('click', () => rotateSel(-1));
  $('btnRotR').addEventListener('click', () => rotateSel(1));
  $('btnTileSeed').addEventListener('click', newSeedSel);
  $('btnOpenTile').addEventListener('click', () => setView('tile'));
  $('btnRandRot').addEventListener('click', () => {
    comp.tiles.forEach((t) => { t.rot = Math.floor(Math.random() * 4); });
    updateSelUI();
    if (view === 'tile') redrawTile(); else requestDraw();
  });
  $('btnRandLayout').addEventListener('click', () => {
    const t = selTile();
    G.comp.shuffle(comp);
    sel = comp.slots.indexOf(comp.tiles.indexOf(t));   // la sélection suit son carreau
    updateSelUI();
    if (view === 'tile') redrawTile(); else requestDraw();
  });
  $('btnResetLayout').addEventListener('click', () => {
    const t = selTile();
    G.comp.resetLayout(comp);
    sel = comp.slots.indexOf(comp.tiles.indexOf(t));   // la sélection suit son carreau
    updateSelUI();
    if (view === 'tile') redrawTile(); else requestDraw();
  });
  $('btnCompSeeds').addEventListener('click', () => {
    comp.seed = G.randomSeed();
    comp.tiles.forEach((t) => { t.seed = G.randomSeed(); });
    startQueue();
  });

  /* ===========================================================================
   * Image de densité
   * ======================================================================== */
  let refK = 0;   // nombre d'encres demandé (0 = automatique)

  function showImageUI() {
    $('imageCtl').hidden = !image;
    $('btnImageRemove').hidden = !image;
    if (!image) {
      $('imageInfo').textContent = 'Aucune image. Importez un motif de référence : l’outil en déduit les encres, la densité, les blobs et les mélanges de couleurs, pour toute la composition.';
      return;
    }
    $('imageInfo').textContent = image.name + ' : ' + image.k + ' encre' + (image.k > 1 ? 's' : '')
      + (refK ? '' : ' détectée' + (image.k > 1 ? 's' : '')) + ', écart de reconstruction ' + fr(image.err * 100, 1) + ' %.';
    $('refModelCap').textContent = 'Modèle (' + image.k + ' encre' + (image.k > 1 ? 's' : '') + ')';
    document.querySelectorAll('#refKSeg button').forEach((bt) => {
      bt.setAttribute('aria-pressed', +bt.dataset.k === refK ? 'true' : 'false');
      if (bt.dataset.k === '0') bt.textContent = refK ? 'Auto' : 'Auto (' + image.k + ')';
    });
    const ir = image.el.naturalWidth / image.el.naturalHeight, cr = comp.cols / comp.rows;
    $('refRatio').textContent = 'Format de l’image ' + fr(ir, 2) + ' : 1 ; composition ' + comp.cols + ' × ' + comp.rows + ' = ' + fr(cr, 2)
      + ' : 1' + (Math.abs(Math.log(ir / cr)) > 0.08 ? ' (l’image sera recadrée).' : '.');
    // Aperçus : l'image et ce que le modèle en reconstruit
    const draw = (cv, src) => {
      const W = cv.clientWidth || 130, dpr = window.devicePixelRatio || 1;
      cv.width = Math.round(W * dpr); cv.height = Math.round((W / ir) * dpr);
      cv.style.height = Math.round(W / ir) + 'px';
      const c = cv.getContext('2d');
      c.imageSmoothingQuality = 'high';
      c.drawImage(src, 0, 0, cv.width, cv.height);
    };
    draw($('refOrig'), image.el);
    const tmp = document.createElement('canvas');
    tmp.width = image.w; tmp.height = image.h;
    tmp.getContext('2d').putImageData(new ImageData(image.preview, image.w, image.h), 0, 0);
    draw($('refModel'), tmp);
  }

  /**
   * Applique l'analyse : encres → couleurs, mode « selon l'image ».
   * full = true (nouvelle image) : règle aussi la densité pour reproduire
   * l'image (densité 100 %, chevauchement permis, ni blobs ni dégradé ajoutés).
   * Les réglages des grains (taille, forme…) ne changent pas.
   */
  function applyReference(full) {
    P.nColors = image.k;
    P.colorMode = 'ref';
    const tot = image.share.reduce((a, b) => a + b, 0) || 1;
    image.palette.forEach((h, i) => {
      P.colors[i] = { cmyk: G.hexToCmyk(h), hex: h, share: Math.max(1, Math.round((image.share[i] / tot) * 100)) };
    });
    if (full) {
      P.coverage = 100;
      P.noiseAmount = 0;
      P.gradient = 0;
      P.colorBlend = 50;
      P.imageInfluence = 100;
      P.imageInvert = false;
      if (P.gap > -0.2) P.gap = -0.4;
    }
    colorVer++;
    syncUI();
    showImageUI();
    onGeomChange();
    requestDraw();
  }

  $('imageFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setStatus('Analyse de l’image…');
    await sleep();
    try {
      image = await G.loadReference(file, refK);
      applyReference(true);
      setStatus('Image analysée : densité réglée à 100 %, espacement négatif, blobs et dégradé à zéro. Les réglages des grains sont conservés.');
    } catch (_) {
      setStatus('Image illisible : choisissez un fichier PNG, JPEG, WebP ou GIF.', true);
    }
  });
  document.querySelectorAll('#refKSeg button').forEach((bt) => bt.addEventListener('click', async () => {
    if (!image) return;
    refK = +bt.dataset.k;
    setStatus('Analyse de l’image…');
    await sleep();
    const a = G.analyzeImageElement(image.el, refK);
    image = Object.assign(a, { name: image.name, el: image.el, id: Date.now() + '-' + a.k });
    applyReference(false);
    setStatus(image.k + ' encre' + (image.k > 1 ? 's' : '') + ' : couleurs et répartition recalculées.');
  }));
  $('btnFitRatio').addEventListener('click', () => {
    if (!image) return;
    const rows = G.clamp(Math.round(comp.cols * image.el.naturalHeight / image.el.naturalWidth), 1, G.COMP_MAX);
    resizeComp(comp.cols, rows);
    sliders.rows.show();
    showImageUI();
  });
  $('btnImageRemove').addEventListener('click', () => {
    image = null;
    if (P.colorMode === 'ref') { P.colorMode = 'random'; colorVer++; showColors(); }
    showImageUI(); onGeomChange(); requestDraw();
  });
  $('imageMode').addEventListener('change', (e) => { P.imageMode = e.target.value; onGeomChange(); });
  $('imageShow').addEventListener('change', requestDraw);

  /* ===========================================================================
   * Export
   * ======================================================================== */
  const presetLabel = () => $('presetName').value.trim();
  const baseName = () => G.slug(presetLabel()) || 'granulat';
  let busy = false;

  // Carreau sélectionné, tel qu'il sera posé (rotation comprise)
  $('btnExport').addEventListener('click', () => {
    const t = selTile(), res = ensureRes(t), multi = nTiles() > 1;
    const file = 'tuile_' + baseName() + (multi ? '_' + label(sel) : '') + '_' + t.seed + '.svg';
    G.saveFile(file, G.buildSVG(res, paramsOf(t), t.seed, t.params ? t.presetName : presetLabel(), { rot: t.rot, label: multi ? label(sel) : null }), setStatus);
  });

  // Lot de variantes
  $('btnExportBatch').addEventListener('click', async () => {
    const rot = selTile().rot;
    const items = [...document.querySelectorAll('#grid canvas')].filter((c) => c._res)
      .map((c) => ({ res: c._res, seed: c._seed, extra: { rot } }));
    if (!items.length) return;
    try {
      setStatus('Compression du lot…');
      const blob = await G.buildBatchZip(items, paramsOf(selTile()), presetLabel());
      G.saveFile('lot_' + baseName() + '.zip', blob, setStatus);
    } catch (_) {
      setStatus('La compression .zip n’est pas disponible : exportez les variantes une à une.', true);
    }
  });

  // Composition entière en un seul SVG
  $('btnExportComp').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      const parts = [G.compSVGHead(comp, P, presetLabel())];
      let last = performance.now();
      for (let s = 0; s < nTiles(); s++) {
        const t = tileAt(s);
        parts.push(new Blob([G.compSVGTile(ensureRes(t), paramsOf(t), s, comp, t.rot)]));
        if (performance.now() - last > 40) { setStatus('Export : carreau ' + (s + 1) + ' sur ' + nTiles() + '…'); await sleep(); last = performance.now(); }
      }
      parts.push('</svg>\n');
      const blob = new Blob(parts, { type: 'image/svg+xml' });
      setStatus('');
      await G.saveFile('composition_' + baseName() + '_' + comp.cols + 'x' + comp.rows + '.svg', blob, setStatus);
    } finally { busy = false; }
  });

  // PDF de plusieurs pages : une page de 150 × 150 mm par carreau, dans l'ordre
  // des emplacements (ligne par ligne). Illustrator en fait un plan de travail par page.
  $('btnExportPDF').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      const pages = [];
      for (let s = 0; s < nTiles(); s++) pages.push({ slot: s, label: label(s), tile: tileAt(s), params: paramsOf(tileAt(s)) });
      const blob = await G.buildPDF(pages, P, comp, presetLabel(), ensureRes, (i) => setStatus('Export PDF : carreau ' + i + ' sur ' + nTiles() + '…'));
      setStatus('PDF prêt : ' + nTiles() + ' pages de 150 × 150 mm.');
      await G.saveFile('composition_' + baseName() + '_' + comp.cols + 'x' + comp.rows + '.pdf', blob, setStatus);
    } catch (e) {
      setStatus('L’export PDF n’a pas abouti.', true);
    } finally { busy = false; }
  });

  // Un SVG par carreau, plan de pose et paramètres
  $('btnExportTiles').addEventListener('click', async () => {
    if (busy) return;
    if (typeof JSZip === 'undefined') { setStatus('La compression .zip n’est pas disponible.', true); return; }
    busy = true;
    try {
      const zip = new JSZip(), base = baseName(), name = presetLabel();
      let last = performance.now();
      for (let s = 0; s < nTiles(); s++) {
        const t = tileAt(s);
        zip.file('carreau_' + base + '_' + label(s) + '.svg',
          G.buildSVG(ensureRes(t), paramsOf(t), t.seed, t.params ? t.presetName : name, { rot: t.rot, label: label(s) }));
        if (performance.now() - last > 40) { setStatus('Export : carreau ' + (s + 1) + ' sur ' + nTiles() + '…'); await sleep(); last = performance.now(); }
      }
      zip.file('plan_de_pose.svg', G.buildPlanSVG(comp, name));
      zip.file('composition.json', JSON.stringify({ generateur: 'Granulat', version: 1,
        prereglages: [{ nom: name || 'Composition', graine: selTile().seed, parametres: P, composition: G.comp.serialize(comp) }] }, null, 2));
      setStatus('Compression…');
      const blob = await zip.generateAsync({ type: 'blob' });
      await G.saveFile('carreaux_' + base + '_' + comp.cols + 'x' + comp.rows + '.zip', blob, setStatus);
    } finally { busy = false; }
  });

  /* ===========================================================================
   * Préréglages (réglages + composition ; l'image n'est pas enregistrée)
   * ======================================================================== */
  let presets = G.presets.load();

  function savePresets() {
    if (!G.presets.store(presets)) setStatus('Ce navigateur ne conserve pas les préréglages : exportez-les en .json.', true);
  }

  function applyPreset(pr) {
    P = G.sanitize(pr.parametres);
    const c = pr.composition ? G.comp.deserialize(pr.composition) : null;
    if (c) { comp = c; sel = 0; pruneCache(); layoutComp(); }
    else if (Number.isInteger(pr.graine)) selTile().seed = pr.graine;
    fieldVer++; colorVer++;
    $('presetName').value = pr.nom;
    syncUI();
    setView(view);
    setStatus('Préréglage chargé : ' + pr.nom);
  }

  function renderPresets() {
    const ul = $('presetList');
    ul.innerHTML = '';
    if (!presets.length) {
      ul.innerHTML = '<li class="empty">Aucun préréglage. Nommez les réglages actuels, puis Mémoriser.</li>';
      fillTilePresets();
      return;
    }
    presets.forEach((pr, i) => {
      const li = document.createElement('li');
      const load = document.createElement('button');
      load.className = 'load';
      load.textContent = pr.nom + (pr.composition ? ' (' + pr.composition.cols + ' × ' + pr.composition.rows + ')' : '');
      load.title = 'Charger ce préréglage';
      load.onclick = () => applyPreset(pr);
      const del = document.createElement('button');
      del.className = 'link';
      del.textContent = 'Supprimer';
      del.setAttribute('aria-label', 'Supprimer ' + pr.nom);
      del.onclick = () => { presets.splice(i, 1); savePresets(); renderPresets(); };
      li.append(load, del);
      ul.appendChild(li);
    });
    fillTilePresets();
  }

  /*
   * Préréglage propre au carreau sélectionné : le carreau reçoit une copie des
   * réglages du préréglage et les garde, même si les curseurs changent.
   */
  function fillTilePresets() {
    const sel_ = $('tilePreset'), t = selTile();
    const names = presets.map((pr) => pr.nom);
    if (t.params && !names.includes(t.presetName)) names.push(t.presetName);
    sel_.innerHTML = '<option value="">Réglages courants</option>'
      + names.map((n) => '<option></option>').join('');
    names.forEach((n, i) => { sel_.options[i + 1].value = n; sel_.options[i + 1].textContent = n; });
    sel_.value = t.params ? t.presetName : '';
  }
  $('tilePreset').addEventListener('change', (e) => {
    const t = selTile(), name = e.target.value;
    if (!name) { delete t.params; delete t.presetName; }
    else {
      const pr = presets.find((x) => x.nom === name);
      if (!pr) return;
      t.params = G.sanitize(pr.parametres);
      t.presetName = name;
    }
    t._pid = 0;                       // nouveaux réglages : le cache du carreau est périmé
    updateSelUI();
    if (view === 'tile') { showSingle(); runSingle(); } else startQueue();
    setStatus(name ? 'Carreau ' + label(sel) + ' : préréglage « ' + name + ' ».' : 'Carreau ' + label(sel) + ' : réglages courants.');
  });

  $('btnSavePreset').addEventListener('click', () => {
    const nom = presetLabel();
    if (!nom) { setStatus('Donnez un nom au préréglage avant de le mémoriser.', true); $('presetName').focus(); return; }
    G.presets.upsert(presets, { nom, graine: selTile().seed, parametres: structuredClone(P),
      composition: G.comp.serialize(comp), date: new Date().toISOString() });
    savePresets(); renderPresets();
    setStatus('Préréglage mémorisé : ' + nom);
  });
  $('presetName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnSavePreset').click(); });

  $('btnExportPresets').addEventListener('click', () => {
    if (!presets.length) { setStatus('Aucun préréglage à exporter.', true); return; }
    G.saveFile('prereglages_granulat.json',
      JSON.stringify({ generateur: 'Granulat', version: 1, prereglages: presets }, null, 2), setStatus);
  });

  $('importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const list = G.presets.parseImport(JSON.parse(await file.text()), file.name);
      list.forEach((entry) => G.presets.upsert(presets, entry));
      savePresets(); renderPresets();
      setStatus(list.length ? list.length + ' préréglage(s) importé(s).' : 'Aucun préréglage reconnu dans ce fichier.', !list.length);
    } catch (_) {
      setStatus('Fichier illisible : choisissez un .json exporté depuis Granulat.', true);
    }
  });

  // Valeurs par défaut : enregistrées dans le navigateur, chargées à chaque ouverture
  $('btnSetDefaults').addEventListener('click', () => {
    try {
      localStorage.setItem(G.DEFAULTS_KEY, JSON.stringify(P));
      G.DEFAULTS = structuredClone(P);
      setStatus('Réglages actuels définis comme valeurs par défaut.');
    } catch (_) {
      setStatus('Ce navigateur ne permet pas d’enregistrer les valeurs par défaut.', true);
    }
  });
  $('btnFactory').addEventListener('click', () => {
    try { localStorage.removeItem(G.DEFAULTS_KEY); } catch (_) { /* rien à faire */ }
    G.DEFAULTS = G.FACTORY;
    P = structuredClone(G.FACTORY);
    colorVer++;
    syncUI();
    onGeomChange();
    setStatus('Valeurs d’origine rétablies.');
  });

  /* ===========================================================================
   * Panneau et raccourcis clavier
   * ======================================================================== */
  function setPanel(show) {
    document.body.classList.toggle('gui-hidden', !show);
    $('panel').hidden = !show;
    $('btnShow').hidden = show;
  }
  $('btnHide').addEventListener('click', () => setPanel(false));
  $('btnShow').addEventListener('click', () => setPanel(true));

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    // Pas de raccourci pendant la saisie dans un champ
    if (t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' ||
        (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'color'].includes(t.type))) return;
    const k = e.key.toLowerCase();
    if (k === 'n') newSeedSel();
    else if (k === 'r') rotateSel(e.shiftKey ? -1 : 1);
    else if (k === 'l') newBatch();
    else if (k === 'h') setPanel($('panel').hidden);
    else if (view === 'comp' && t.type !== 'range') {
      const c = sel % comp.cols, r = Math.floor(sel / comp.cols);
      const moves = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
      if (moves[k]) {
        e.preventDefault();
        selectSlot(G.clamp(r + moves[k][1], 0, comp.rows - 1) * comp.cols + G.clamp(c + moves[k][0], 0, comp.cols - 1));
      } else if (k === 'enter') setView('tile');
    }
  });

  /* ===========================================================================
   * Démarrage
   * ======================================================================== */
  let resizeTimer = null;
  new ResizeObserver(redrawTile).observe($('single'));
  new ResizeObserver(redrawTile).observe($('batchView'));
  new ResizeObserver(() => {
    requestDraw();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(startQueue, 250);   // vignettes plus fines si la vue s'agrandit
  }).observe($('compView'));

  syncUI();
  showImageUI();
  renderPresets();
  setView('comp');
})(window.Granulat = window.Granulat || {});

