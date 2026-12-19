/* Mini corredor de pruebas sin dependencias. Escribe el resultado en #out y #summary, y en document.title. */
(function (root) {
  'use strict';
  const results = [];

  function deepEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  function eq(actual, expected, msg) {
    if (!deepEqual(actual, expected)) {
      throw new Error((msg ? msg + ': ' : '') + 'esperado ' + JSON.stringify(expected) + ', obtenido ' + JSON.stringify(actual));
    }
  }
  function ok(cond, msg) { if (!cond) throw new Error(msg || 'condición falsa'); }
  function throws(fn, msg) {
    let threw = false;
    try { fn(); } catch (_) { threw = true; }
    if (!threw) throw new Error(msg || 'se esperaba un error');
  }

  function test(name, fn) {
    try { fn(); results.push({ name, pass: true }); } catch (e) { results.push({ name, pass: false, error: e.message }); }
  }

  async function atest(name, fn) {
    try { await fn(); results.push({ name, pass: true }); } catch (e) { results.push({ name, pass: false, error: e.message }); }
  }

  function done() {
    const fail = results.filter(r => !r.pass);
    const out = document.getElementById('out');
    out.innerHTML = '';
    results.forEach(r => {
      const line = document.createElement('div');
      line.className = r.pass ? 'ok' : 'fail';
      line.textContent = (r.pass ? '✔ ' : '✘ ') + r.name + (r.pass ? '' : ' — ' + r.error);
      out.appendChild(line);
    });
    const summary = (fail.length ? 'FAIL' : 'PASS') + ' ' + (results.length - fail.length) + '/' + results.length;
    document.getElementById('summary').textContent = summary;
    document.title = summary;
  }

  root.TestRunner = { test, atest, eq, ok, throws, done };
})(window);
