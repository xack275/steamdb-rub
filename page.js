(function () {
  if (window.__sdrpRange) return;
  window.__sdrpRange = true;

  var tries = 0;
  var timer = setInterval(function () {
    if (++tries > 120) return clearInterval(timer);
    var H = window.Highcharts;
    if (!H || !H.charts) return;
    var chart = H.charts.filter(Boolean).filter(function (c) {
      return c.renderTo && c.renderTo.id === 'js-chart-prices';
    })[0];
    if (!chart || !chart.xAxis || !chart.xAxis[0]) return;
    clearInterval(timer);

    var axis = chart.xAxis[0];
    function send(min, max) {
      window.postMessage({ __sdrp: true, min: min, max: max }, location.origin);
    }
    send(axis.min, axis.max);
    H.addEvent(axis, 'afterSetExtremes', function (e) { send(e.min, e.max); });
  }, 500);
})();
