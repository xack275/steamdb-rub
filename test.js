const assert = require('assert');
const S = require('./core.js');

// A trimmed copy of a real CBR XML_dynamic response.
const xml =
  '<?xml version="1.0" encoding="windows-1251"?><ValCurs ID="R01335">' +
  '<Record Date="10.01.2024" Id="R01335"><Nominal>100</Nominal><Value>19,9391</Value><VunitRate>0,199391</VunitRate></Record>' +
  '<Record Date="11.01.2024" Id="R01335"><Nominal>100</Nominal><Value>20,0000</Value><VunitRate>0,2</VunitRate></Record>' +
  '</ValCurs>';
const rates = S.parseCbrXml(xml);
assert.deepStrictEqual(rates, [
  { t: Date.UTC(2024, 0, 10), rate: 0.199391 },
  { t: Date.UTC(2024, 0, 11), rate: 0.2 }
]);

assert.strictEqual(S.resolveCbr('kz', '13199₸'), 'R01335');
assert.strictEqual(S.resolveCbr('ru', '89 ₽'), 'RUB');
assert.strictEqual(S.resolveCbr('tr', '$13.49'), 'R01235'); // MENA is priced in USD now
assert.strictEqual(S.resolveCbr('zz', 'R$ 10,07'), 'R01115');
assert.strictEqual(S.resolveCbr('zz', '¥ 536'), null);

// Price drops on Jan 3; the Jan 4 rate applies from that day, weekend gap is forward-filled.
const history = [
  { x: Date.UTC(2024, 0, 1), y: 1000 },
  { x: Date.UTC(2024, 0, 3), y: 500 }
];
const fx = [
  { t: Date.UTC(2024, 0, 1), rate: 0.2 },
  { t: Date.UTC(2024, 0, 4), rate: 0.1 }
];
const series = S.buildDailySeries(history, fx, Date.UTC(2024, 0, 4));
assert.strictEqual(series.length, 4);
assert.strictEqual(series[0].rub, 200);
assert.strictEqual(series[0].rate, 0.2);
assert.strictEqual(series[2].rub, 100); // 500 * 0.2, no CBR record that day
assert.strictEqual(series[3].rub, 50);  // 500 * 0.1

const min = S.findMin(series);
assert.strictEqual(min.rub, 50);
assert.strictEqual(min.t, Date.UTC(2024, 0, 4));

// A rate series that starts after the price history still produces points.
const late = S.buildDailySeries(history, [{ t: Date.UTC(2024, 0, 3), rate: 0.3 }], Date.UTC(2024, 0, 3));
assert.strictEqual(late.length, 3);
assert.strictEqual(late[0].rub, 300);

console.log('core: all checks passed');
