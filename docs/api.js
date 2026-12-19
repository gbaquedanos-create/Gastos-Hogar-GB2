/*
 * Comunicación con el Apps Script.
 * - Caché local (snapshot) para mostrar datos al instante y sin conexión.
 * - Cola de envíos (outbox): cada cambio se guarda localmente y se reintenta hasta que el servidor lo acepte.
 * - Modo demo (?demo=1): backend falso en memoria, con datos inventados.
 */
(function (root) {
  'use strict';

  const L = root.Logic;
  const DEMO = new URLSearchParams(root.location.search).has('demo');
  const PREFIX = DEMO ? 'gh.demo.' : 'gh.';
  const K = { cfg: PREFIX + 'cfg', snap: PREFIX + 'snapshot', outbox: PREFIX + 'outbox' };
  const RETRY_MS = 15000;
  const URL_RE = /^https:\/\/script\.google\.com\/(a\/[^/\s]+\/)?macros\/s\/[\w-]+\/exec$/;

  class ApiError extends Error {
    constructor(message, code) { super(message); this.name = 'ApiError'; this.code = code || 'INVALID'; }
  }
  class NetError extends Error {
    constructor(message) { super(message); this.name = 'NetError'; this.code = 'NET'; }
  }

  function load(key, fallback) {
    try {
      const v = root.localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) {
      console.error('Dato local ilegible en ' + key + '; se ignora.', e);
      return fallback;
    }
  }
  function save(key, value) { root.localStorage.setItem(key, JSON.stringify(value)); }

  let outbox = load(K.outbox, []);
  let status = 'ok';
  let statusDetail = '';
  let flushing = false;
  let retryTimer = null;
  let writes = 0;
  const listeners = new Set();

  function emit(evt) {
    listeners.forEach(fn => {
      try { fn(evt); } catch (e) { console.error('Error en listener de Api', e); }
    });
  }
  function setStatus(s, detail) {
    status = s;
    statusDetail = detail || '';
    emit({ type: 'status', status: s, detail: statusDetail, pending: outbox.length });
  }

  // ---------- Configuración ----------

  function getConfig() {
    if (DEMO) {
      const c = load(K.cfg, {});
      return { url: 'demo', key: 'demo', persona: c.persona || 'Gabriel' };
    }
    return load(K.cfg, null);
  }

  function setConfig(cfg) { save(K.cfg, cfg); }

  function validateConfig(cfg) {
    if (!cfg || !URL_RE.test(String(cfg.url || '').trim())) {
      return 'La URL debe ser la de la aplicación web de Apps Script (https://script.google.com/macros/s/…/exec).';
    }
    if (typeof cfg.key !== 'string' || cfg.key.length < 20) return 'La clave debe tener al menos 20 caracteres.';
    if (L.PERSONAS.indexOf(cfg.persona) < 0) return 'Indica quién usa este celular.';
    return null;
  }

  function clearAll() {
    [K.cfg, K.snap, K.outbox].forEach(k => root.localStorage.removeItem(k));
    outbox = [];
  }

  // ---------- Red ----------

  async function request(action, payload, cfgOverride) {
    if (DEMO) return Demo.handle(action, payload || {});
    const cfg = cfgOverride || getConfig();
    if (!cfg || !cfg.url) throw new ApiError('Falta configurar la conexión.', 'CONFIG');
    let res;
    try {
      res = await root.fetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({}, payload, { action, key: cfg.key })),
        redirect: 'follow',
        cache: 'no-store',
      });
    } catch (e) {
      throw new NetError('Sin conexión con el servidor.');
    }
    if (!res.ok) throw new NetError('El servidor respondió con error ' + res.status + '.');
    let json;
    try {
      json = await res.json();
    } catch (e) {
      throw new ApiError('Respuesta inválida del servidor. Revisa la URL y que la app web tenga acceso "Cualquier persona".', 'CONFIG');
    }
    if (!json || json.ok !== true) throw new ApiError((json && json.error) || 'Error desconocido del servidor.', json && json.code);
    return json.data;
  }

  /** Prueba la conexión y, si funciona, guarda la configuración y los datos. */
  async function connect(cfg) {
    const err = validateConfig(cfg);
    if (err) throw new ApiError(err, 'CONFIG');
    const data = await request('bootstrap', {}, cfg);
    setConfig(cfg);
    save(K.snap, { data, at: new Date().toISOString() });
    return data;
  }

  // ---------- Datos locales ----------

  function snapshot() { return load(K.snap, null); }

  /** Último snapshot del servidor + cambios pendientes aplicados encima. */
  function localData() {
    const s = snapshot();
    let d = s && s.data ? s.data : L.emptyData();
    for (const op of outbox) {
      try { d = L.applyOp(d, op); } catch (e) { console.error('No se pudo aplicar un cambio pendiente', op, e); }
    }
    return d;
  }

  function pendingGastoIds() {
    const ids = new Set();
    for (const op of outbox) {
      if (op.action === 'saveGastos') (op.payload.gastos || []).forEach(g => ids.add(g.id));
    }
    return ids;
  }

  async function refresh() {
    const seq = writes;
    const data = await request('bootstrap', {});
    if (seq !== writes) return refresh(); // hubo una escritura mientras leíamos: volver a leer
    save(K.snap, { data, at: new Date().toISOString() });
    if (status === 'offline' && !outbox.length) setStatus('ok');
    emit({ type: 'data' });
    return data;
  }

  // ---------- Cola de envíos ----------

  function enqueue(action, payload) {
    const op = { opId: L.uuid(), action, payload, at: Date.now() };
    // Validar localmente antes de encolar (lanza si la operación es inválida).
    L.applyOp(localData(), op);
    outbox.push(op);
    save(K.outbox, outbox);
    emit({ type: 'data' });
    flush();
    return op;
  }

  async function flush() {
    if (flushing) return;
    flushing = true;
    clearTimeout(retryTimer);
    let wrote = false;
    try {
      while (outbox.length) {
        setStatus('saving');
        const op = outbox[0];
        try {
          await request(op.action, op.payload);
          writes++;
          wrote = true;
          outbox.shift();
          save(K.outbox, outbox);
        } catch (err) {
          if (err instanceof NetError || err.code === 'BUSY') {
            setStatus('offline', err.message);
            retryTimer = setTimeout(flush, RETRY_MS);
            return;
          }
          if (err.code === 'AUTH' || err.code === 'LOCKED' || err.code === 'CONFIG') {
            setStatus('auth', err.message);
            return;
          }
          // El servidor rechazó el cambio: se descarta para no bloquear la cola y se avisa.
          console.error('Cambio rechazado por el servidor', op, err);
          outbox.shift();
          save(K.outbox, outbox);
          emit({ type: 'rejected', message: err.message, op });
          emit({ type: 'data' });
        }
      }
      setStatus('ok');
    } finally {
      flushing = false;
      if (wrote && !outbox.length) {
        refresh().catch(err => {
          console.error('No se pudo actualizar después de guardar', err);
          setStatus(err instanceof NetError ? 'offline' : 'error', err.message);
        });
      }
    }
  }

  /** Envía pendientes y trae datos frescos. */
  async function sync() {
    await flush();
    if (outbox.length) return localData();
    try {
      await refresh();
      return localData();
    } catch (err) {
      if (err instanceof NetError) setStatus('offline', err.message);
      else if (err.code === 'AUTH' || err.code === 'LOCKED' || err.code === 'CONFIG') setStatus('auth', err.message);
      else setStatus('error', err.message);
      throw err;
    }
  }

  root.addEventListener('online', () => { flush(); });

  // ---------- Backend de demostración ----------

  const Demo = (function () {
    let db = null;

    function rng(seed) {
      return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    function seed() {
      // Categorías inventadas: no son las del Excel real.
      const cats = [
        ['Vivienda', 'Arriendo', 650000], ['Vivienda', 'Cuentas básicas', 120000], ['Vivienda', 'Internet y celulares', 45000],
        ['Supermercado', 'Compra semanal', 380000], ['Supermercado', 'Compras extra', 80000],
        ['Transporte', 'Combustible', 120000], ['Transporte', 'Mantención', 40000],
        ['Salud', 'Consultas', 60000], ['Salud', 'Farmacia', 40000],
        ['Panoramas', 'Restaurantes', 100000], ['Panoramas', 'Regalos', 50000],
        ['Varios', 'Otros', 60000],
      ];
      const categorias = cats.map((c, i) => ({
        subId: 'demo-' + (i + 1), categoria: c[0], subcategoria: c[1], presupuesto: c[2], orden: i + 1, activa: true,
      }));
      const r = rng(42);
      const hoy = new Date();
      const mesActual = L.monthKey(hoy);
      const gastos = [];
      let n = 0;
      for (let k = 5; k >= 0; k--) {
        const mes = L.addMonths(mesActual, -k);
        const dias = k === 0 ? hoy.getDate() : 28;
        const avance = k === 0 ? Math.min(1, hoy.getDate() / 30) : 1;
        categorias.forEach(c => {
          const veces = c.subcategoria === 'Arriendo' ? 1 : 1 + Math.floor(r() * 3);
          for (let v = 0; v < veces; v++) {
            const factor = c.subcategoria === 'Arriendo' ? 1 : (avance * (0.55 + r() * 0.65)) / veces;
            const monto = Math.round((c.presupuesto * factor) / 100) * 100;
            const dia = 1 + Math.floor(r() * dias);
            gastos.push({
              id: 'demo-g-' + (++n), fechaPago: mes + '-' + String(dia).padStart(2, '0'), mes,
              subId: c.subId, categoria: c.categoria, subcategoria: c.subcategoria, monto,
              pago: r() < 0.6 ? 'Gabriel' : 'Gracia', comentario: r() < 0.3 ? 'Ejemplo' : '',
              compraId: '', cuota: '', creadoEn: '', modificadoEn: '',
            });
          }
        });
      }
      const ingresos = [];
      for (let k = 5; k >= 1; k--) {
        const mes = L.addMonths(mesActual, -k);
        ingresos.push({ mes, persona: 'Gabriel', monto: 2500000, comentario: '' });
        ingresos.push({ mes, persona: 'Gracia', monto: 1900000, comentario: '' });
      }
      return { categorias, gastos, ingresos };
    }

    function clone(x) { return JSON.parse(JSON.stringify(x)); }

    async function handle(action, payload) {
      if (!db) db = seed();
      await new Promise(r => setTimeout(r, 250));
      if (action === 'bootstrap') return clone(db);
      if (action === 'saveGastos') {
        for (const g of payload.gastos || []) {
          const e = L.validateGasto(g, db.categorias);
          if (e) throw new ApiError(e, 'INVALID');
        }
      }
      db = L.applyOp(db, { action, payload: clone(payload) });
      return { ok: true };
    }

    return { handle };
  })();

  root.Api = {
    DEMO, ApiError, NetError,
    getConfig, setConfig, validateConfig, clearAll, connect,
    request, refresh, enqueue, flush, sync,
    localData, snapshot, pendingGastoIds,
    pendingCount: () => outbox.length,
    status: () => ({ status, detail: statusDetail, pending: outbox.length }),
    on: fn => { listeners.add(fn); return () => listeners.delete(fn); },
  };
})(window);
