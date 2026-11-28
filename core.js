/* Pure logic shared by the content script, the service worker and the tests. */
(function (g) {
  'use strict';

  // SteamDB region -> CBR currency id. CBR's VunitRate is RUB per 1 unit.
  // IDs are taken from https://www.cbr.ru/scripts/XML_val.asp?d=0
  var CBR = {
    ru: 'RUB',
    kz: 'R01335', ua: 'R01720', by: 'R01090B',
    us: 'R01235', az: 'R01235', pk: 'R01235', ar: 'R01235', tr: 'R01235',
    eu: 'R01239', uk: 'R01035', ch: 'R01775', pl: 'R01565', no: 'R01535',
    se: 'R01770', cz: 'R01760', dk: 'R01215', za: 'R01810',
    in: 'R01270', br: 'R01115', id: 'R01280', vn: 'R01150',
    cn: 'R01375', jp: 'R01820', kr: 'R01815', hk: 'R01200', sg: 'R01625',
    nz: 'R01530', ca: 'R01350', au: 'R01010',
    sa: 'R01580', ae: 'R01230', kw: 'R01390', qa: 'R01355',
    th: 'R01675', am: 'R01060', ge: 'R01210', md: 'R01500',
    uz: 'R01717', kg: 'R01370', tj: 'R01670', mn: 'R01503'
  };

  // Fallback when the region code is unknown: guess by the price symbol.
  var SYMBOL = {
    '₸': 'R01335', '₴': 'R01720', '₽': 'RUB', '$': 'R01235', '€': 'R01239',
    '£': 'R01035', '₺': 'R01700J', '₹': 'R01270', 'R$': 'R01115', '₩': 'R01815'
  };

  function symbolOf(formatted) {
    return String(formatted || '').replace(/[0-9\s.,'\u00a0-]/g, '');
  }

  function resolveCbr(cc, formatted) {
    if (CBR[cc]) return CBR[cc];
    var sym = symbolOf(formatted);
    var keys = Object.keys(SYMBOL).sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < keys.length; i++) {
      if (sym.indexOf(keys[i]) !== -1) return SYMBOL[keys[i]];
    }
    return null;
  }

  function parseCbrXml(text) {
    var out = [];
    var re = /<Record Date="(\d{2})\.(\d{2})\.(\d{4})"[^>]*>[\s\S]*?<VunitRate>([\d.,]+)<\/VunitRate>/g;
    var m;
    while ((m = re.exec(text))) {
      out.push({
        t: Date.UTC(+m[3], +m[2] - 1, +m[1]),
        rate: parseFloat(m[4].replace(',', '.'))
      });
    }
    return out.filter(function (p) { return isFinite(p.rate) && p.rate > 0; })
      .sort(function (a, b) { return a.t - b.t; });
  }

  // SteamDB history has one point per price change, CBR has one rate per business day.
  // Expand both onto a daily grid and multiply, so the RUB line follows the rate every day.
  function buildDailySeries(history, rates, nowMs) {
    var DAY = 864e5;
    var h = (history || []).filter(function (p) { return p && isFinite(p.y); })
      .sort(function (a, b) { return a.x - b.x; });
    var r = (rates || []).filter(function (p) { return p && isFinite(p.rate) && p.rate > 0; })
      .sort(function (a, b) { return a.t - b.t; });
    if (!h.length || !r.length) return [];

    var start = Math.floor(h[0].x / DAY) * DAY;
    var end = Math.floor((nowMs || Date.now()) / DAY) * DAY;
    var out = [], hi = 0, ri = 0, price = h[0].y;
    while (ri + 1 < r.length && r[ri + 1].t <= start) ri++;
    for (var d = start; d <= end; d += DAY) {
      while (hi < h.length && h[hi].x < d + DAY) price = h[hi++].y;
      while (ri + 1 < r.length && r[ri + 1].t <= d) ri++;
      out.push({ t: d, p: price, rub: price * r[ri].rate, rate: r[ri].rate });
    }
    return out;
  }

  function findMin(series) {
    if (!series || !series.length) return null;
    var m = series[0];
    for (var i = 1; i < series.length; i++) if (series[i].rub < m.rub) m = series[i];
    return m;
  }

  function fmtRub(v) {
    return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(v) + ' ₽';
  }

  function fmtDate(t) {
    return new Date(t).toLocaleDateString('ru-RU');
  }

  var NS = 'http://www.w3.org/2000/svg';
  function el(name, attrs) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  function drawChart(svg, series, opts) {
    opts = opts || {};
    if (!series || !series.length) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var W = Math.max(320, svg.clientWidth || 800);
    var H = opts.height || 190;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('height', H);

    var padL = 72, padR = 14, padT = 18, padB = 24;
    var t0 = series[0].t, t1 = series[series.length - 1].t;
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < series.length; i++) {
      var v = series[i].rub;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi - lo < 1e-9) { hi = lo + 1; lo = Math.max(0, lo - 1); }

    var yMin = Math.max(0, lo - (hi - lo) * 0.08);
    var yMax = hi + (hi - lo) * 0.08;
    var iw = W - padL - padR, ih = H - padT - padB;
    var X = function (t) { return padL + (t - t0) / Math.max(1, t1 - t0) * iw; };
    var Y = function (val) { return padT + (1 - (val - yMin) / (yMax - yMin)) * ih; };

    [0, 0.5, 1].forEach(function (f) {
      var val = yMin + (yMax - yMin) * f, y = Y(val);
      svg.appendChild(el('line', { x1: padL, y1: y, x2: W - padR, y2: y, 'class': 'sdrp-grid' }));
      var t = el('text', { x: padL - 8, y: y + 4, 'class': 'sdrp-axis', 'text-anchor': 'end' });
      t.textContent = fmtRub(val);
      svg.appendChild(t);
    });

    var d = '';
    for (var j = 0; j < series.length; j++) {
      d += (j ? 'L' : 'M') + X(series[j].t).toFixed(1) + ' ' + Y(series[j].rub).toFixed(1);
    }
    svg.appendChild(el('path', { d: d, 'class': 'sdrp-line' }));

    var min = findMin(series);
    var mx = X(min.t), my = Y(min.rub);
    svg.appendChild(el('circle', { cx: mx, cy: my, r: 3.5, 'class': 'sdrp-dot' }));
    var lbl = el('text', {
      x: Math.min(Math.max(mx, padL + 70), W - padR - 70),
      y: 11,
      'class': 'sdrp-min',
      'text-anchor': 'middle'
    });
    lbl.textContent = fmtRub(min.rub) + ' · ' + fmtDate(min.t);
    svg.appendChild(lbl);

    var a = el('text', { x: padL, y: H - 6, 'class': 'sdrp-axis' });
    a.textContent = fmtDate(t0);
    var b = el('text', { x: W - padR, y: H - 6, 'class': 'sdrp-axis', 'text-anchor': 'end' });
    b.textContent = fmtDate(t1);
    svg.appendChild(a);
    svg.appendChild(b);

    // Hover: guide line + dot + HTML tooltip provided by the caller.
    var tip = opts.tip;
    if (tip) tip.style.display = 'none';
    var guide = el('line', { x1: 0, y1: padT, x2: 0, y2: H - padB, 'class': 'sdrp-guide' });
    var hdot = el('circle', { cx: 0, cy: 0, r: 3, 'class': 'sdrp-hdot' });
    guide.style.display = 'none';
    hdot.style.display = 'none';
    svg.appendChild(guide);
    svg.appendChild(hdot);

    svg.onmouseleave = function () {
      guide.style.display = 'none';
      hdot.style.display = 'none';
      if (tip) tip.style.display = 'none';
    };

    svg.onmousemove = function (ev) {
      var rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      var x = (ev.clientX - rect.left) * (W / rect.width);
      if (x < padL || x > W - padR) { svg.onmouseleave(); return; }

      var p = series[nearestIndex(series, t0 + (x - padL) / iw * (t1 - t0))];
      var px = X(p.t), py = Y(p.rub);
      guide.setAttribute('x1', px);
      guide.setAttribute('x2', px);
      guide.style.display = '';
      hdot.setAttribute('cx', px);
      hdot.setAttribute('cy', py);
      hdot.style.display = '';

      if (!tip) return;
      tip.textContent = '';
      tipLine(tip, fmtDate(p.t));
      tipLine(tip, p.p + ' ' + (opts.currency || ''));
      if (p.rate && Math.abs(p.rate - 1) > 1e-9) tipLine(tip, 'курс ' + fmtRate(p.rate) + ' ₽');
      tipLine(tip, fmtRub(p.rub));
      tip.style.display = 'block';

      var wrap = tip.offsetParent;
      if (!wrap) return;
      var wr = wrap.getBoundingClientRect();
      var left = ev.clientX - wr.left + 14;
      var top = ev.clientY - wr.top + 14;
      if (left + tip.offsetWidth > wrap.clientWidth - 4) left = ev.clientX - wr.left - tip.offsetWidth - 14;
      if (top + tip.offsetHeight > wrap.clientHeight - 4) top = ev.clientY - wr.top - tip.offsetHeight - 14;
      tip.style.left = Math.max(0, left) + 'px';
      tip.style.top = Math.max(0, top) + 'px';
    };
  }

  function nearestIndex(arr, t) {
    var lo = 0, hi = arr.length - 1;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid].t < t) lo = mid + 1; else hi = mid;
    }
    if (lo > 0 && Math.abs(arr[lo - 1].t - t) <= Math.abs(arr[lo].t - t)) return lo - 1;
    return lo;
  }

  function tipLine(tip, text) {
    var d = document.createElement('div');
    d.textContent = text;
    tip.appendChild(d);
  }

  function fmtRate(rate) {
    return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 }).format(rate);
  }

  g.SDRP = {
    CBR: CBR,
    symbolOf: symbolOf,
    resolveCbr: resolveCbr,
    parseCbrXml: parseCbrXml,
    buildDailySeries: buildDailySeries,
    findMin: findMin,
    fmtRub: fmtRub,
    fmtDate: fmtDate,
    drawChart: drawChart
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = g.SDRP;
})(typeof globalThis !== 'undefined' ? globalThis : this);
