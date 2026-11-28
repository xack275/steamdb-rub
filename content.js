(function () {
  'use strict';

  var S = window.SDRP;
  var appid = (location.pathname.match(/^\/app\/(\d+)/) || [])[1];
  var host = document.getElementById('js-chart-prices');
  if (!S || !appid || !host || document.getElementById('sdrp')) return;

  var regions = [].slice.call(document.querySelectorAll('.price-line[data-cc]'))
    .map(function (e) { return { cc: e.dataset.cc, label: (e.textContent || '').trim() }; })
    .filter(function (r) { return r.cc && r.label; });
  if (!regions.length) return;

  var panel = document.createElement('div');
  panel.id = 'sdrp';
  panel.innerHTML =
    '<div class="sdrp-row">' +
      '<strong>Цена в рублях по курсу ЦБ</strong>' +
      '<label class="sdrp-pick">Регион <select id="sdrp-cc"></select></label>' +
      '<span id="sdrp-status" class="sdrp-status"></span>' +
    '</div>' +
    '<div id="sdrp-summary" class="sdrp-sum"></div>' +
    '<svg id="sdrp-chart" class="sdrp-chart"></svg>' +
    '<div id="sdrp-tip" class="sdrp-tip"></div>';
  host.insertAdjacentElement('afterend', panel);

  var sel = panel.querySelector('#sdrp-cc');
  var statusEl = panel.querySelector('#sdrp-status');
  var sumEl = panel.querySelector('#sdrp-summary');
  var svg = panel.querySelector('#sdrp-chart');
  var tip = panel.querySelector('#sdrp-tip');

  regions.forEach(function (r) {
    var o = document.createElement('option');
    o.value = r.cc;
    o.textContent = r.label;
    sel.appendChild(o);
  });

  var fullSeries = null;
  var currency = '';
  var truncated = false;
  var requestId = 0;
  var view = { min: null, max: null };

  function setStatus(text) { statusEl.textContent = text; }

  function applyView() {
    if (!fullSeries) return;
    var shown = fullSeries;
    if (view.min != null && view.max != null) {
      var lo = view.min - 43200000, hi = view.max + 43200000;
      var part = fullSeries.filter(function (p) { return p.t >= lo && p.t <= hi; });
      if (part.length) shown = part;
    }

    svg.style.display = '';
    S.drawChart(svg, shown, { tip: tip, currency: currency });

    var min = S.findMin(shown);
    var end = shown[shown.length - 1];
    sumEl.textContent =
      'Период: ' + S.fmtDate(shown[0].t) + '–' + S.fmtDate(end.t) +
      '  ·  минимум: ' + S.fmtRub(min.rub) + ' — ' + S.fmtDate(min.t) +
      ' (' + min.p + ' ' + currency + ')' +
      '  ·  в конце периода: ' + S.fmtRub(end.rub) +
      (truncated ? '  ·  войдите в SteamDB, чтобы видеть всю историю' : '');
  }

  async function fetchHistory(cc) {
    var endpoints = ['GetPriceHistoryLoggedIn', 'GetPriceHistory'];
    for (var i = 0; i < endpoints.length; i++) {
      var res = await fetch('/api/' + endpoints[i] + '/?appid=' + appid + '&cc=' + encodeURIComponent(cc), {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin'
      });
      if (!res.ok) continue;
      var json;
      try { json = await res.json(); } catch (e) { continue; }
      var history = (json.data && json.data.history) || [];
      if (history.length) {
        return { history: history, truncated: res.headers.get('X-SteamDB-History-More') === 'yes' };
      }
    }
    return { history: [], truncated: false };
  }

  async function load(cc) {
    var my = ++requestId;
    fullSeries = null;
    svg.style.display = 'none';
    sumEl.textContent = '';
    setStatus('Загрузка…');
    try {
      var found = await fetchHistory(cc);
      var history = found.history;
      var isTruncated = found.truncated;
      if (my !== requestId) return;
      if (!history.length) { setStatus('У SteamDB нет истории цен для этого региона.'); return; }

      var lastPoint = history[history.length - 1];
      var cbr = S.resolveCbr(cc, lastPoint.f);
      if (!cbr) { setStatus('ЦБ не публикует курс этой валюты.'); return; }

      var rates;
      if (cbr === 'RUB') {
        rates = [{ t: 0, rate: 1 }];
      } else {
        var msg = await chrome.runtime.sendMessage({
          type: 'rates',
          id: cbr,
          fromYear: new Date(history[0].x).getUTCFullYear(),
          toYear: new Date().getUTCFullYear()
        });
        if (my !== requestId) return;
        if (!msg || msg.error || !msg.points || !msg.points.length) {
          throw new Error((msg && msg.error) || 'нет курса ЦБ');
        }
        rates = msg.points.map(function (p) { return { t: p[0], rate: p[1] }; });
      }

      var built = S.buildDailySeries(history, rates, Date.now());
      if (!built.length) { setStatus('Не удалось построить ряд.'); return; }

      fullSeries = built;
      currency = S.symbolOf(lastPoint.f);
      truncated = isTruncated;
      applyView();
      setStatus('');
    } catch (e) {
      if (my === requestId) setStatus('Ошибка: ' + (e && e.message ? e.message : e));
      console.error('[sdrp]', e);
    }
  }

  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(applyView, 150);
  });

  sel.addEventListener('change', function () {
    chrome.storage.local.set({ sdrp_cc: sel.value });
    load(sel.value);
  });

  // page.js (MAIN world) posts the visible x-range of SteamDB's Highstock chart.
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.__sdrp !== true) return;
    view.min = typeof e.data.min === 'number' ? e.data.min : null;
    view.max = typeof e.data.max === 'number' ? e.data.max : null;
    applyView();
  });

  chrome.runtime.sendMessage({ type: 'hook' }).catch(function () {});

  chrome.storage.local.get('sdrp_cc', function (stored) {
    var saved = stored && stored.sdrp_cc;
    var has = function (cc) { return regions.some(function (r) { return r.cc === cc; }); };
    var cc = has(saved) ? saved : (has('kz') ? 'kz' : regions[0].cc);
    sel.value = cc;
    load(cc);
  });
})();
