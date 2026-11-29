(function () {
  'use strict';

  var FONTS = {
    amiri: '"Amiri", serif',
    naskh: '"Noto Naskh Arabic", serif',
    scheherazade: '"Scheherazade New", serif',
    ruqaa: '"Aref Ruqaa", serif',
    tajawal: '"Tajawal", sans-serif',
    cairo: '"Cairo", sans-serif'
  };
  var DEFAULTS = { view: 'grid', lang: 'both', font: 'amiri', size: 24, mean: true, search: '' };

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  function normalize(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .trim();
  }

  ready(function () {
    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target : null;
      if (!target) return;

      var audio = target.closest('.qg-audio[data-src]');
      if (audio) {
        playInline(audio, event);
        return;
      }

      var viewButton = target.closest('[data-asma-view]');
      if (viewButton && viewButton.tagName === 'BUTTON') {
        setView(viewButton.closest('[data-asma]'), viewButton.getAttribute('data-asma-view'));
        return;
      }

      var resetButton = target.closest('[data-asma-reset]');
      if (resetButton) resetAsma(resetButton.closest('[data-asma]'));
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-asma]'), initAsma);
  });

  function playInline(link, event) {
    event.preventDefault();
    var section = link.closest('.quran-gateway--surah');
    var player = section && section.querySelector('.qg-player');
    if (!player) return;

    var src = link.getAttribute('data-src') || link.getAttribute('href');
    if (player.getAttribute('src') !== src) player.setAttribute('src', src);

    Array.prototype.forEach.call(document.querySelectorAll('.qg-player'), function (other) {
      if (other !== player && !other.paused) other.pause();
    });

    var label = section.querySelector('.qg-player__label');
    if (label) label.textContent = (link.getAttribute('data-label') || 'التلاوة') + ' — استماع داخل الموقع';

    Array.prototype.forEach.call(section.querySelectorAll('.qg-audio'), function (el) {
      el.classList.toggle('is-active', el === link);
    });

    var played = player.play();
    if (played && typeof played.catch === 'function') played.catch(function () {});
  }

  function initAsma(root) {
    var list = root.querySelector('[data-asma-list]');
    if (!list) return;

    var items = Array.prototype.slice.call(list.querySelectorAll('[data-asma-item]'));
    var search = root.querySelector('[data-asma-search]');
    var lang = root.querySelector('select[data-asma-lang]');
    var font = root.querySelector('[data-asma-font]');
    var size = root.querySelector('[data-asma-size]');
    var sizeOut = root.querySelector('[data-asma-size-output]');
    var mean = root.querySelector('[data-asma-mean]');
    var count = root.querySelector('[data-asma-count]');
    var empty = root.querySelector('[data-asma-empty]');

    function apply() {
      var query = normalize(search ? search.value : '');
      var terms = query ? query.split(/\s+/) : [];
      var shown = 0;

      items.forEach(function (item) {
        var haystack = normalize([
          item.getAttribute('data-index'),
          item.getAttribute('data-ar'),
          item.getAttribute('data-en'),
          item.getAttribute('data-mean')
        ].join(' '));
        var match = terms.every(function (term) { return haystack.indexOf(term) !== -1; });
        item.hidden = !match;
        if (match) shown += 1;
      });

      if (count) count.textContent = String(shown);
      if (empty) empty.hidden = shown !== 0;

      root.setAttribute('data-asma-lang', lang ? lang.value : DEFAULTS.lang);
      root.classList.toggle('asma--hide-mean', !!(mean && !mean.checked));

      var fontKey = font ? font.value : DEFAULTS.font;
      root.style.setProperty('--asma-font', FONTS[fontKey] || FONTS[DEFAULTS.font]);

      var px = size ? Number(size.value) : DEFAULTS.size;
      if (!isFinite(px)) px = DEFAULTS.size;
      root.style.setProperty('--asma-size', px + 'px');
      if (sizeOut) sizeOut.textContent = String(px);
    }

    function setView(view) {
      root.setAttribute('data-asma-view', view);
      Array.prototype.forEach.call(root.querySelectorAll('.asma-segment [data-asma-view]'), function (button) {
        var active = button.getAttribute('data-asma-view') === view;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    function reset() {
      if (search) search.value = DEFAULTS.search;
      if (lang) lang.value = DEFAULTS.lang;
      if (font) font.value = DEFAULTS.font;
      if (size) size.value = String(DEFAULTS.size);
      if (mean) mean.checked = DEFAULTS.mean;
      setView(DEFAULTS.view);
      apply();
    }

    root._asmaSetView = setView;
    root._asmaReset = reset;

    if (search) search.addEventListener('input', apply);
    if (lang) lang.addEventListener('change', apply);
    if (font) font.addEventListener('change', apply);
    if (size) size.addEventListener('input', apply);
    if (mean) mean.addEventListener('change', apply);

    apply();
  }

  function setView(root, view) {
    if (root && typeof root._asmaSetView === 'function') root._asmaSetView(view);
  }

  function resetAsma(root) {
    if (root && typeof root._asmaReset === 'function') root._asmaReset();
  }
})();
