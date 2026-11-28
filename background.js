importScripts('core.js');

var S = self.SDRP;

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg) return;

  if (msg.type === 'hook') {
    if (!sender.tab) return;
    chrome.scripting.executeScript({
      target: { tabId: sender.tab.id },
      files: ['page.js'],
      world: 'MAIN'
    }).then(function () {
      sendResponse({ ok: true });
    }).catch(function (e) {
      sendResponse({ error: e && e.message ? e.message : String(e) });
    });
    return true;
  }

  if (msg.type !== 'rates') return;
  getRates(msg.id, msg.fromYear, msg.toYear)
    .then(function (points) { sendResponse({ points: points }); })
    .catch(function (e) { sendResponse({ error: e && e.message ? e.message : String(e) }); });
  return true;
});

async function getRates(id, fromYear, toYear) {
  var all = [], errors = 0;
  for (var year = fromYear; year <= toYear; year++) {
    try {
      all = all.concat(await yearRates(id, year));
    } catch (e) {
      errors++;
      console.warn('[sdrp] CBR ' + id + ' ' + year + ':', e);
    }
  }
  if (!all.length) throw new Error(errors ? 'ЦБ недоступен' : 'нет данных ЦБ');
  all.sort(function (a, b) { return a[0] - b[0]; });
  return all;
}

async function yearRates(id, year) {
  var key = 'cbr:' + id + ':' + year;
  var currentYear = new Date().getFullYear();
  var cached = (await chrome.storage.local.get(key))[key];
  if (cached && (year < currentYear || Date.now() - cached.at < 864e5)) return cached.points;

  var end = year < currentYear ? '31/12/' + year : today();
  var url = 'https://www.cbr.ru/scripts/XML_dynamic.asp?date_req1=01/01/' + year +
    '&date_req2=' + end + '&VAL_NM_RQ=' + id;
  var res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status);

  var text = new TextDecoder('windows-1251').decode(await res.arrayBuffer());
  var points = S.parseCbrXml(text).map(function (p) { return [p.t, p.rate]; });
  if (!points.length) throw new Error('пустой ответ');

  var cache = {};
  cache[key] = { at: Date.now(), points: points };
  await chrome.storage.local.set(cache);
  return points;
}

function today() {
  var d = new Date();
  return ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear();
}
