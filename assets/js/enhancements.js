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

  function each(list, fn) {
    Array.prototype.forEach.call(list || [], fn);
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
    if (window.self !== window.top) document.body.classList.add('is-embedded');

    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target : null;
      if (!target) return;

      var audio = target.closest('.qg-audio[data-src]');
      if (audio) {
        playInline(audio, event);
        return;
      }

      var hubPlay = target.closest('[data-hub-play]');
      if (hubPlay) {
        playHub(hubPlay);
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

    document.addEventListener('change', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;

      var reciterSelect = target.closest('[data-reciter-select]');
      if (reciterSelect) {
        updateReciter(reciterSelect.closest('[data-reciter-player]'), true);
        return;
      }

      var quranSelect = target.closest('[data-qg-reciter]');
      if (quranSelect) updateQuranReciter(quranSelect.closest('.quran-gateway--surah'), quranSelect);
    });

    each(document.querySelectorAll('[data-reciter-player]'), function (root) {
      updateReciter(root, false);
    });
    each(document.querySelectorAll('[data-tvq-player]'), initTvqPlayer);
    each(document.querySelectorAll('[data-asma]'), initAsma);
    each(document.querySelectorAll('[data-builder]'), initBuilder);
  });

  function initTvqPlayer(root) {
    if (root._tvqInit) return;
    root._tvqInit = true;
    var audio = root.querySelector('[data-tvq-audio]');
    var select = root.querySelector('[data-tvq-select]');
    var now = root.querySelector('[data-tvq-now]');
    var download = root.querySelector('[data-tvq-download]');
    if (!audio) return;

    function optionAt(index) {
      if (!select) return null;
      return select.options[index] || null;
    }

    function show(option, play) {
      if (!option) return;
      var src = option.getAttribute('data-src');
      if (!src) return;
      if (select) select.selectedIndex = option.index;
      if (audio.getAttribute('src') !== src) audio.setAttribute('src', src);
      if (now) now.textContent = option.getAttribute('data-title') || option.textContent || '';
      if (download) download.setAttribute('href', src);
      if (play) {
        var result = audio.play();
        if (result && result.catch) result.catch(function () {});
      }
    }

    function step(delta) {
      if (!select) return;
      var next = select.selectedIndex + delta;
      if (next < 0 || next >= select.options.length) return;
      show(select.options[next], true);
    }

    if (select) {
      select.addEventListener('change', function () {
        show(optionAt(select.selectedIndex), true);
      });
    }
    var prev = root.querySelector('[data-tvq-prev]');
    var next = root.querySelector('[data-tvq-next]');
    if (prev) prev.addEventListener('click', function () { step(-1); });
    if (next) next.addEventListener('click', function () { step(1); });
    audio.addEventListener('ended', function () { step(1); });
  }

  function playInline(link, event) {
    event.preventDefault();
    var section = link.closest('.quran-gateway--surah');
    var player = section && section.querySelector('.qg-player');
    if (!player) return;

    var src = link.getAttribute('data-src') || link.getAttribute('href');
    if (player.getAttribute('src') !== src) player.setAttribute('src', src);
    var file = link.getAttribute('data-file');
    if (file) player.setAttribute('data-file', file); else player.removeAttribute('data-file');

    each(document.querySelectorAll('.qg-player'), function (other) {
      if (other !== player && !other.paused) other.pause();
    });

    var label = section.querySelector('.qg-player__label');
    if (label) label.textContent = (link.getAttribute('data-label') || 'التلاوة') + ' — استماع داخل الموقع';

    each(section.querySelectorAll('.qg-audio'), function (el) {
      el.classList.toggle('is-active', el === link);
    });

    var played = player.play();
    if (played && typeof played.catch === 'function') played.catch(function () {});
  }

  function updateReciter(root, autoplay) {
    if (!root) return;
    var select = root.querySelector('[data-reciter-select]');
    var player = root.querySelector('[data-reciter-audio]');
    if (!select || !player) return;

    var option = select.options[select.selectedIndex];
    if (!option) return;
    var src = option.value;
    var name = option.text;
    var label = root.querySelector('[data-reciter-name]');
    var download = root.querySelector('[data-reciter-download]');

    if (player.getAttribute('src') !== src) {
      player.setAttribute('src', src);
      if (typeof player.load === 'function') player.load();
    }
    if (label) label.textContent = 'الآن تستمع إلى: ' + name;
    if (download) download.setAttribute('href', src);
    root.setAttribute('data-reciter-name', name);

    if (autoplay) {
      var played = player.play();
      if (played && typeof played.catch === 'function') played.catch(function () {});
    }
  }

  function updateQuranReciter(section, select) {
    if (!section || !select) return;
    var base = String(select.value || '').replace(/\/+$/, '');
    if (!base) return;

    each(section.querySelectorAll('.qg-audio--ar'), function (link) {
      var file = link.getAttribute('data-file');
      if (!file) return;
      var src = base + '/' + file;
      link.setAttribute('href', src);
      link.setAttribute('data-src', src);
    });

    var player = section.querySelector('.qg-player');
    var file = player && player.getAttribute('data-file');
    if (!player || !file) return;
    var wasPlaying = !player.paused;
    player.setAttribute('src', base + '/' + file);
    if (typeof player.load === 'function') player.load();
    if (wasPlaying) {
      var played = player.play();
      if (played && typeof played.catch === 'function') played.catch(function () {});
    }
  }

  function playHub(button) {
    var section = button.closest('[data-reciter-hub]');
    if (!section) return;
    var player = section.querySelector('[data-hub-player]');
    var label = section.querySelector('[data-hub-now]');
    var src = button.getAttribute('data-src');
    if (!player || !src) return;

    player.setAttribute('src', src);
    if (typeof player.load === 'function') player.load();
    if (label) label.textContent = 'الآن تستمع إلى: ' + (button.getAttribute('data-name') || 'القارئ');
    each(section.querySelectorAll('[data-hub-play]'), function (el) {
      el.classList.toggle('is-active', el === button);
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
      each(root.querySelectorAll('.asma-segment [data-asma-view]'), function (button) {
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
    applyAsmaHash(root, { setView: setView, size: size, mean: mean, lang: lang, apply: apply });
  }

  function applyAsmaHash(root, controls) {
    var params;
    try {
      params = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    } catch (error) {
      return;
    }
    if (!params || !params.toString()) return;

    var color = params.get('color') || '';
    if (/^[0-9a-f]{3,8}$/i.test(color)) root.style.setProperty('--asma-color', '#' + color);

    var layout = params.get('layout');
    if (layout === 'grid' || layout === 'list' || layout === 'large') controls.setView(layout);

    var size = Number(params.get('size'));
    if (controls.size && isFinite(size)) {
      size = Math.min(150, Math.max(60, size));
      controls.size.value = String(size);
    }

    var fontKey = params.get('font');
    if (fontKey && FONTS[fontKey]) root.style.setProperty('--asma-font', FONTS[fontKey]);

    if (params.get('trans') === '0') root.classList.add('asma--hide-en');
    else root.classList.remove('asma--hide-en');

    if (params.get('mean') === '0' && controls.mean) controls.mean.checked = false;

    var lang = params.get('lang');
    if (controls.lang && (lang === 'both' || lang === 'ar' || lang === 'en')) controls.lang.value = lang;

    controls.apply();
  }
  function setView(root, view) {
    if (root && typeof root._asmaSetView === 'function') root._asmaSetView(view);
  }

  function resetAsma(root) {
    if (root && typeof root._asmaReset === 'function') root._asmaReset();
  }

  function initBuilder(root) {
    if (root._builderInit) return;
    root._builderInit = true;

    var preview = root.querySelector('[data-builder-preview]');
    var colorInput = root.querySelector('[data-builder-color]');
    var sizeInput = root.querySelector('[data-builder-size]');
    var sizeOut = root.querySelector('[data-builder-size-output]');
    var fontInput = root.querySelector('[data-builder-font]');
    var trans = root.querySelector('[data-builder-trans]');
    var mean = root.querySelector('[data-builder-mean]');
    var output = root.querySelector('[data-builder-output]');
    var codeBox = root.querySelector('[data-builder-code]');
    var copyStatus = root.querySelector('[data-builder-copy-status]');
    var controls = root.querySelector('[data-builder-controls]');
    var toggle = root.querySelector('[data-builder-toggle]');
    var layout = 'grid';
    var font = fontInput ? fontInput.value : 'amiri';
    var color = colorInput ? colorInput.value : '#0f766e';

    function apply() {
      if (sizeInput && sizeOut) sizeOut.textContent = sizeInput.value;
      if (!preview) return;
      preview.style.setProperty('--builder-color', color);
      preview.style.setProperty('--builder-size', String((sizeInput ? Number(sizeInput.value) : 100) / 100));
      preview.setAttribute('data-layout', layout);
      preview.setAttribute('data-font', font);
      preview.setAttribute('data-trans', trans && !trans.checked ? '0' : '1');
      preview.setAttribute('data-mean', mean && !mean.checked ? '0' : '1');
      preview.classList.remove('builder--amiri', 'builder--naskh', 'builder--scheherazade', 'builder--ruqaa', 'builder--tajawal', 'builder--cairo');
      preview.classList.add('builder--' + font);

      each(root.querySelectorAll('[data-builder-swatch]'), function (button) {
        var active = String(button.getAttribute('data-builder-swatch')).toLowerCase() === color.toLowerCase();
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      if (colorInput && colorInput.value.toLowerCase() !== color.toLowerCase()) colorInput.value = color;
    }

    function setColor(value) {
      if (!value) return;
      color = value;
      apply();
    }

    each(root.querySelectorAll('[data-builder-swatch]'), function (button) {
      button.addEventListener('click', function () {
        setColor(button.getAttribute('data-builder-swatch'));
      });
    });

    if (colorInput) colorInput.addEventListener('input', function () { setColor(colorInput.value); });
    if (sizeInput) sizeInput.addEventListener('input', apply);
    if (fontInput) fontInput.addEventListener('change', function () { font = fontInput.value; apply(); });
    if (trans) trans.addEventListener('change', apply);
    if (mean) mean.addEventListener('change', apply);

    each(root.querySelectorAll('[data-builder-layout]'), function (button) {
      button.addEventListener('click', function () {
        layout = button.getAttribute('data-builder-layout') || 'grid';
        each(root.querySelectorAll('[data-builder-layout]'), function (other) {
          var active = other === button;
          other.classList.toggle('is-active', active);
          other.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        apply();
      });
    });

    if (toggle && controls) {
      toggle.addEventListener('click', function () {
        var open = controls.hidden;
        controls.hidden = !open;
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }

    var generate = root.querySelector('[data-builder-generate]');
    if (generate) {
      generate.addEventListener('click', function () {
        if (!output || !codeBox) return;
        var params = [];
        params.push('color=' + encodeURIComponent(color.replace('#', '')));
        params.push('layout=' + encodeURIComponent(layout));
        params.push('font=' + encodeURIComponent(font));
        params.push('size=' + encodeURIComponent(sizeInput ? sizeInput.value : '100'));
        params.push('trans=' + (trans && trans.checked ? '1' : '0'));
        params.push('mean=' + (mean && mean.checked ? '1' : '0'));
        var base = root.getAttribute('data-builder-embed-url') || '/أسماء-الله-الحسنى/';
        var code = '<iframe src="' + base + '#' + params.join('&') + '" width="100%" height="640" style="border:0;border-radius:16px;box-shadow:0 12px 34px rgba(0,0,0,.12)" loading="lazy" title="أسماء الله الحسنى"></iframe>';
        output.value = code;
        codeBox.hidden = false;
        if (copyStatus) copyStatus.textContent = '';
        codeBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }

    var copy = root.querySelector('[data-builder-copy]');
    if (copy && output) {
      copy.addEventListener('click', function () {
        var text = output.value;
        var done = function (ok) {
          if (copyStatus) copyStatus.textContent = ok ? 'تم نسخ الكود ✓' : 'حدّد الكود وانسخه يدوياً';
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
        } else {
          output.select();
          done(document.execCommand && document.execCommand('copy'));
        }
      });
    }

    var close = root.querySelector('[data-builder-close]');
    if (close && codeBox) close.addEventListener('click', function () { codeBox.hidden = true; });

    apply();
  }
})();
