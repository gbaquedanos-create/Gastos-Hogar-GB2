/**
 * Gastos Hogar — API sobre Google Sheets.
 *
 * Instalación (detalle en README.md):
 *   1. Pegar este archivo en Extensiones → Apps Script del Google Sheet y guardar. Recargar el Sheet.
 *   2. Menú Gastos Hogar → Preparar hojas. Pegar las categorías del Excel en Categorias!B2 y repetir.
 *   3. Menú Gastos Hogar → Generar clave nueva (queda en APP_KEY, propiedades del script).
 *   4. Implementar como aplicación web (Ejecutar como: yo · Acceso: cualquier persona).
 *
 * Todas las llamadas son POST con cuerpo JSON (Content-Type text/plain para evitar preflight CORS):
 *   { action, key, ...datos }  →  { ok: true, data } | { ok: false, error, code }
 */

var SHEET_CAT = 'Categorias';
var SHEET_GASTOS = 'Gastos';
var SHEET_ING = 'Ingresos';

var HEADERS = {
  Categorias: ['SubID', 'Categoria', 'Subcategoria', 'Presupuesto', 'Orden', 'Activa'],
  Gastos: ['ID', 'FechaPago', 'MesPresupuesto', 'SubID', 'Categoria', 'Subcategoria', 'Monto', 'Pagó',
    'Comentario', 'CompraID', 'Cuota', 'CreadoEn', 'ModificadoEn', 'Eliminado'],
  Ingresos: ['Mes', 'Persona', 'Monto', 'Comentario', 'ModificadoEn'],
};

// Columnas (1-based) que deben quedar como texto plano para que Sheets no las convierta en fechas.
var TEXT_COLUMNS = {
  Categorias: [1, 2, 3],
  Gastos: [1, 2, 3, 4, 5, 6, 8, 9, 10, 11],
  Ingresos: [1, 2, 4],
};

var PERSONAS = ['Gabriel', 'Gracia'];
var MAX_MONTO = 100000000;
var MAX_COMENTARIO = 300;
var MAX_CUOTAS = 48;
var MAX_ITEMS = 200;
var MAX_BODY = 200000;
var MAX_FAILS = 20;
var LOCK_SECONDS = 600;
var MIN_KEY_LENGTH = 20;

var MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
var FECHA_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
var ID_RE = /^[A-Za-z0-9-]{8,64}$/;
var CUOTA_RE = /^\d{1,2}\/\d{1,2}$/;

// ---------------------------------------------------------------------------
// Instalación
// ---------------------------------------------------------------------------

/** Menú "Gastos Hogar" en el Google Sheet. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Gastos Hogar')
    .addItem('Preparar hojas', 'setupDesdeMenu')
    .addItem('Generar clave nueva', 'generarClave')
    .addToUi();
}

function setupDesdeMenu() {
  SpreadsheetApp.getUi().alert('Gastos Hogar', setup(), SpreadsheetApp.getUi().ButtonSet.OK);
}

/**
 * Genera una APP_KEY aleatoria y la muestra una sola vez en pantalla (no se escribe en los registros).
 * También queda visible en Configuración del proyecto → Propiedades de la secuencia de comandos.
 */
function generarClave() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('APP_KEY')) {
    var r = ui.alert('Generar clave nueva',
      'Ya existe una clave. Si generas una nueva, tendrás que ingresarla otra vez en los dos celulares. ¿Continuar?',
      ui.ButtonSet.YES_NO);
    if (r !== ui.Button.YES) return;
  }
  var key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props.setProperty('APP_KEY', key);
  CacheService.getScriptCache().remove('authFails');
  ui.alert('Clave nueva',
    'Cópiala ahora y guárdala en un lugar seguro (por ejemplo, tu gestor de contraseñas). La necesitas en cada celular:\n\n' + key,
    ui.ButtonSet.OK);
}

/** Crea las hojas y encabezados (idempotente) y asigna SubID a las categorías nuevas. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(HEADERS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var headers = HEADERS[name];
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    TEXT_COLUMNS[name].forEach(function (col) {
      sh.getRange(1, col, sh.getMaxRows(), 1).setNumberFormat('@');
    });
  });
  var n = assignIds_();
  var msg = 'Listo. Categorías con SubID: ' + n + '.';
  if (n === 0) msg += ' Ahora pega las filas A2:C32 de la hoja Presupuesto del Excel en la celda B2 de la hoja Categorias y vuelve a usar "Preparar hojas".';
  if (!getAppKey_()) msg += ' Falta la clave: usa el menú Gastos Hogar → Generar clave nueva.';
  console.log(msg);
  return msg;
}

/** Completa SubID, Orden y Activa en las filas de Categorias que no los tengan. Devuelve cuántas filas tienen SubID. */
function assignIds_() {
  var sh = sheet_(SHEET_CAT);
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var range = sh.getRange(2, 1, last - 1, HEADERS.Categorias.length);
  var rows = range.getValues();
  var used = {};
  rows.forEach(function (r) { if (r[0]) used[String(r[0])] = true; });
  var count = 0;
  rows.forEach(function (r, i) {
    var cat = String(r[1] || '').trim();
    var sub = String(r[2] || '').trim();
    if (!cat || !sub) return;
    if (!r[0]) {
      var base = slug_(cat) + '-' + slug_(sub);
      var id = base;
      var k = 2;
      while (used[id]) id = base + '-' + (k++);
      used[id] = true;
      r[0] = id;
    }
    r[1] = cat;
    r[2] = sub;
    r[3] = toInt_(r[3]);
    if (r[4] === '' || r[4] === null) r[4] = i + 1;
    if (r[5] === '' || r[5] === null) r[5] = true;
    count++;
  });
  range.setValues(rows);
  return count;
}

// ---------------------------------------------------------------------------
// Entrada HTTP
// ---------------------------------------------------------------------------

function doGet() {
  return json_({ ok: true, app: 'gastos-hogar' });
}

function doPost(e) {
  var res;
  try {
    var body = parseBody_(e);
    checkKey_(body.key);
    res = { ok: true, data: route_(body) };
  } catch (err) {
    if (err && err.userMessage) {
      res = { ok: false, error: err.userMessage, code: err.code || 'INVALID' };
    } else {
      console.error(err && err.stack ? err.stack : err);
      res = { ok: false, error: 'Error interno del servidor: ' + (err && err.message ? err.message : String(err)), code: 'SERVER' };
    }
  }
  return json_(res);
}

function route_(body) {
  switch (body.action) {
    case 'bootstrap': return bootstrap_();
    case 'saveGastos': return withLock_(function () { return saveGastos_(body.gastos); });
    case 'deleteGastos': return withLock_(function () { return deleteGastos_(body.ids); });
    case 'saveIngreso': return withLock_(function () { return saveIngreso_(body); });
    case 'saveBudgets': return withLock_(function () { return saveBudgets_(body.items); });
    default: fail_('Acción desconocida.');
  }
}

function parseBody_(e) {
  var raw = e && e.postData && e.postData.contents;
  if (!raw) fail_('Solicitud vacía.');
  if (raw.length > MAX_BODY) fail_('Solicitud demasiado grande.');
  var body;
  try { body = JSON.parse(raw); } catch (_) { fail_('JSON inválido.'); }
  if (!body || typeof body !== 'object') fail_('Solicitud inválida.');
  return body;
}

// ---------------------------------------------------------------------------
// Seguridad
// ---------------------------------------------------------------------------

function getAppKey_() {
  return PropertiesService.getScriptProperties().getProperty('APP_KEY') || '';
}

function checkKey_(key) {
  var expected = getAppKey_();
  if (expected.length < MIN_KEY_LENGTH) {
    fail_('El servidor no tiene APP_KEY configurada (mínimo ' + MIN_KEY_LENGTH + ' caracteres).', 'CONFIG');
  }
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('authFails') || 0);
  if (fails >= MAX_FAILS) fail_('Demasiados intentos con clave incorrecta. Espera 10 minutos.', 'LOCKED');
  if (typeof key !== 'string' || !safeEqual_(key, expected)) {
    cache.put('authFails', String(fails + 1), LOCK_SECONDS);
    console.warn('Intento con clave incorrecta (#' + (fails + 1) + ')');
    fail_('Clave incorrecta.', 'AUTH');
  }
}

/** Comparación en tiempo constante. */
function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_('El servidor está ocupado, intenta de nuevo.', 'BUSY');
  try { return fn(); } finally { lock.releaseLock(); }
}

/** Evita que un texto se interprete como fórmula al escribirlo en la hoja. */
function sanitizeText_(s) {
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function unsanitizeText_(s) {
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s;
}

// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------

function bootstrap_() {
  return {
    categorias: readCategorias_(),
    gastos: readGastos_()
      .filter(function (g) { return !g.eliminado; })
      .map(function (g) { delete g._row; delete g.creadoEnRaw; return g; }),
    ingresos: readIngresos_(),
    serverTime: new Date().toISOString(),
  };
}

function saveGastos_(items) {
  if (!Array.isArray(items) || items.length === 0) fail_('No hay gastos para guardar.');
  if (items.length > MAX_CUOTAS) fail_('Demasiados gastos en una sola operación.');
  var subs = {};
  readCategorias_().forEach(function (c) { subs[c.subId] = c; });
  var sh = sheet_(SHEET_GASTOS);
  var existentes = {};
  readGastos_().forEach(function (g) { existentes[g.id] = g; });
  var now = new Date();
  var nuevas = [];
  var vistos = {};

  items.forEach(function (raw, i) {
    var g = validateGasto_(raw, i + 1);
    if (vistos[g.id]) fail_('Gasto ' + (i + 1) + ': ID repetido.');
    vistos[g.id] = true;
    var prev = existentes[g.id];
    var sub = subs[g.subId];
    if (!sub) fail_('Gasto ' + (i + 1) + ': la subcategoría no existe.');
    if (!sub.activa && (!prev || prev.subId !== g.subId)) fail_('Gasto ' + (i + 1) + ': la subcategoría está desactivada.');
    var fila = [
      g.id, g.fechaPago, g.mes, g.subId, sanitizeText_(sub.categoria), sanitizeText_(sub.subcategoria), g.monto, g.pago,
      sanitizeText_(g.comentario), g.compraId, g.cuota,
      prev ? prev.creadoEnRaw : now, now, prev ? prev.eliminado : false,
    ];
    if (prev) sh.getRange(prev._row, 1, 1, fila.length).setValues([fila]);
    else nuevas.push(fila);
  });

  if (nuevas.length) {
    var start = sh.getLastRow() + 1;
    ensureRows_(sh, start + nuevas.length - 1);
    TEXT_COLUMNS.Gastos.forEach(function (col) { sh.getRange(start, col, nuevas.length, 1).setNumberFormat('@'); });
    sh.getRange(start, 1, nuevas.length, nuevas[0].length).setValues(nuevas);
  }
  return { guardados: items.length };
}

function validateGasto_(raw, n) {
  var p = 'Gasto ' + n + ': ';
  if (!raw || typeof raw !== 'object') fail_(p + 'formato inválido.');
  var g = {
    id: String(raw.id || ''),
    fechaPago: String(raw.fechaPago || ''),
    mes: String(raw.mes || ''),
    subId: String(raw.subId || ''),
    monto: raw.monto,
    pago: String(raw.pago || ''),
    comentario: typeof raw.comentario === 'string' ? raw.comentario.trim() : '',
    compraId: String(raw.compraId || ''),
    cuota: String(raw.cuota || ''),
  };
  if (!ID_RE.test(g.id)) fail_(p + 'ID inválido.');
  if (!isValidDate_(g.fechaPago)) fail_(p + 'fecha de pago inválida.');
  if (!MES_RE.test(g.mes)) fail_(p + 'mes de presupuesto inválido.');
  if (typeof g.monto !== 'number' || Math.floor(g.monto) !== g.monto || g.monto === 0) fail_(p + 'el monto debe ser un entero distinto de cero.');
  if (Math.abs(g.monto) > MAX_MONTO) fail_(p + 'monto demasiado grande.');
  if (PERSONAS.indexOf(g.pago) < 0) fail_(p + 'quién pagó debe ser Gabriel o Gracia.');
  if (g.comentario.length > MAX_COMENTARIO) fail_(p + 'el comentario supera ' + MAX_COMENTARIO + ' caracteres.');
  if (g.compraId && !ID_RE.test(g.compraId)) fail_(p + 'ID de compra inválido.');
  if (g.cuota && !CUOTA_RE.test(g.cuota)) fail_(p + 'cuota inválida.');
  return g;
}

function deleteGastos_(ids) {
  if (!Array.isArray(ids) || ids.length === 0) fail_('No hay gastos para eliminar.');
  if (ids.length > MAX_ITEMS) fail_('Demasiados gastos en una sola operación.');
  var set = {};
  ids.forEach(function (id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) fail_('ID inválido.');
    set[id] = true;
  });
  var sh = sheet_(SHEET_GASTOS);
  var now = new Date();
  var count = 0;
  readGastos_().forEach(function (g) {
    if (set[g.id] && !g.eliminado) {
      sh.getRange(g._row, 13, 1, 2).setValues([[now, true]]);
      count++;
    }
  });
  return { eliminados: count };
}

function saveIngreso_(body) {
  var mes = String(body.mes || '');
  var persona = String(body.persona || '');
  var monto = body.monto;
  var comentario = typeof body.comentario === 'string' ? body.comentario.trim() : '';
  if (!MES_RE.test(mes)) fail_('Mes inválido.');
  if (PERSONAS.indexOf(persona) < 0) fail_('Persona inválida.');
  if (typeof monto !== 'number' || Math.floor(monto) !== monto || monto < 0 || monto > MAX_MONTO) {
    fail_('El ingreso debe ser un entero entre 0 y ' + MAX_MONTO + '.');
  }
  if (comentario.length > MAX_COMENTARIO) fail_('Comentario demasiado largo.');
  var sh = sheet_(SHEET_ING);
  var fila = [mes, persona, monto, sanitizeText_(comentario), new Date()];
  var last = sh.getLastRow();
  if (last >= 2) {
    var rows = sh.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (toMes_(rows[i][0]) === mes && String(rows[i][1]) === persona) {
        sh.getRange(i + 2, 1, 1, fila.length).setValues([fila]);
        return { guardado: true };
      }
    }
  }
  var start = last + 1;
  ensureRows_(sh, start);
  TEXT_COLUMNS.Ingresos.forEach(function (col) { sh.getRange(start, col, 1, 1).setNumberFormat('@'); });
  sh.getRange(start, 1, 1, fila.length).setValues([fila]);
  return { guardado: true };
}

function saveBudgets_(items) {
  if (!Array.isArray(items) || items.length === 0) fail_('No hay presupuestos para guardar.');
  if (items.length > MAX_ITEMS) fail_('Demasiados presupuestos en una sola operación.');
  var sh = sheet_(SHEET_CAT);
  var last = sh.getLastRow();
  if (last < 2) fail_('No hay categorías.');
  var ids = sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); });
  var col = sh.getRange(2, 4, last - 1, 1);
  var values = col.getValues();
  items.forEach(function (it) {
    if (!it || typeof it.subId !== 'string') fail_('Presupuesto inválido.');
    var p = it.presupuesto;
    if (typeof p !== 'number' || Math.floor(p) !== p || p < 0 || p > MAX_MONTO) {
      fail_('El presupuesto debe ser un entero entre 0 y ' + MAX_MONTO + '.');
    }
    var idx = ids.indexOf(it.subId);
    if (idx < 0) fail_('Subcategoría desconocida.');
    values[idx][0] = p;
  });
  col.setValues(values);
  return { guardados: items.length };
}

// ---------------------------------------------------------------------------
// Lectura de hojas
// ---------------------------------------------------------------------------

function readCategorias_() {
  var sh = sheet_(SHEET_CAT);
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEADERS.Categorias.length).getValues()
    .filter(function (r) { return r[0] && r[1] && r[2]; })
    .map(function (r) {
      return {
        subId: String(r[0]),
        categoria: unsanitizeText_(String(r[1])),
        subcategoria: unsanitizeText_(String(r[2])),
        presupuesto: toInt_(r[3]),
        orden: Number(r[4]) || 0,
        activa: !(r[5] === false || String(r[5]).toUpperCase() === 'FALSE' || String(r[5]).toUpperCase() === 'NO'),
      };
    });
}

function readGastos_() {
  var sh = sheet_(SHEET_GASTOS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEADERS.Gastos.length).getValues()
    .map(function (r, i) {
      return {
        _row: i + 2,
        id: String(r[0]),
        fechaPago: toFecha_(r[1]),
        mes: toMes_(r[2]),
        subId: String(r[3]),
        categoria: unsanitizeText_(String(r[4])),
        subcategoria: unsanitizeText_(String(r[5])),
        monto: toInt_(r[6]),
        pago: String(r[7]),
        comentario: unsanitizeText_(String(r[8])),
        compraId: String(r[9] || ''),
        cuota: String(r[10] || ''),
        creadoEn: toIso_(r[11]),
        creadoEnRaw: r[11],
        modificadoEn: toIso_(r[12]),
        eliminado: r[13] === true || String(r[13]).toUpperCase() === 'TRUE',
      };
    })
    .filter(function (g) { return g.id; });
}

function readIngresos_() {
  var sh = sheet_(SHEET_ING);
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEADERS.Ingresos.length).getValues()
    .filter(function (r) { return r[0] && r[1]; })
    .map(function (r) {
      return { mes: toMes_(r[0]), persona: String(r[1]), monto: toInt_(r[2]), comentario: unsanitizeText_(String(r[3] || '')) };
    });
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function sheet_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) fail_('Falta la hoja "' + name + '". Ejecuta setup() en Apps Script.', 'CONFIG');
  return sh;
}

/** Agrega filas al final si la hoja no alcanza hasta `lastRow`. */
function ensureRows_(sh, lastRow) {
  var max = sh.getMaxRows();
  if (lastRow > max) sh.insertRowsAfter(max, Math.max(lastRow - max, 100));
}

function fail_(msg, code) {
  var e = new Error(msg);
  e.userMessage = msg;
  e.code = code || 'INVALID';
  throw e;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function isValidDate_(s) {
  if (!FECHA_RE.test(s)) return false;
  var p = s.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}

function tz_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
}

/** Las celdas deberían ser texto, pero si alguien las editó a mano Sheets puede devolver un Date. */
function toFecha_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  return String(v || '');
}

function toMes_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM');
  return String(v || '');
}

function toIso_(v) {
  if (v instanceof Date) return v.toISOString();
  return String(v || '');
}

function toInt_(v) {
  if (typeof v === 'number') return Math.round(v);
  var s = String(v || '').trim();
  var neg = /^-|^\(/.test(s);
  var digits = s.replace(/\D/g, '');
  if (!digits) return 0;
  return neg ? -Number(digits) : Number(digits);
}

function slug_(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'x';
}
