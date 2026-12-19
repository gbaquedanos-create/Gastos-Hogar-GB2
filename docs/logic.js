/*
 * Lógica pura de Gastos Hogar.
 * Sin DOM ni red: todo lo de aquí se puede probar en tests.html.
 */
(function (root) {
  'use strict';

  const PERSONAS = ['Gabriel', 'Gracia'];
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
    'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const MAX_MONTO = 100000000;
  const MAX_COMENTARIO = 300;
  const MIN_CUOTAS = 2;
  const MAX_CUOTAS = 48;
  const WARN_PCT = 0.8;
  const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
  const FECHA_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  const ID_RE = /^[A-Za-z0-9-]{8,64}$/;

  // ---------- Fechas y meses ----------

  function pad2(n) { return String(n).padStart(2, '0'); }

  function isValidMes(mes) { return typeof mes === 'string' && MES_RE.test(mes); }

  function isValidDate(s) {
    if (typeof s !== 'string' || !FECHA_RE.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /** 'YYYY-MM' desde un Date (hora local) o un string 'YYYY-MM-DD'. */
  function monthKey(d) {
    if (typeof d === 'string') {
      if (!/^\d{4}-\d{2}/.test(d)) throw new Error('Fecha inválida: ' + d);
      return d.slice(0, 7);
    }
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function todayISO(now) {
    const d = now || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function addMonths(mes, n) {
    if (!isValidMes(mes)) throw new Error('Mes inválido: ' + mes);
    const [y, m] = mes.split('-').map(Number);
    const idx = y * 12 + (m - 1) + n;
    return Math.floor(idx / 12) + '-' + pad2((idx % 12) + 1);
  }

  /** Lista de `count` meses que termina en `endMes`, del más antiguo al más reciente. */
  function monthRange(endMes, count) {
    const out = [];
    for (let i = count - 1; i >= 0; i--) out.push(addMonths(endMes, -i));
    return out;
  }

  function monthLabel(mes) {
    const [y, m] = mes.split('-').map(Number);
    return MESES[m - 1] + ' ' + y;
  }

  function monthShort(mes) {
    return MESES_CORTOS[Number(mes.slice(5, 7)) - 1];
  }

  // ---------- Montos ----------

  const clpFmt = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
  const numFmt = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });

  /** $12.990 y, para devoluciones, -$12.990 (es-CL por defecto pone "$-12.990"). */
  function formatCLP(n) {
    const v = n || 0;
    return (v < 0 ? '-' : '') + clpFmt.format(Math.abs(v));
  }
  function formatThousands(n) { return numFmt.format(n || 0); }

  /** Formato corto para ejes: $1,2 M, $350 mil, $900. */
  function formatCompact(n) {
    const sign = n < 0 ? '-' : '';
    const a = Math.abs(n);
    if (a >= 1e6) return sign + '$' + String(Math.round(a / 1e5) / 10).replace('.', ',') + ' M';
    if (a >= 1e3) return sign + '$' + Math.round(a / 1e3) + ' mil';
    return sign + '$' + a;
  }

  /** Convierte lo que escribe el usuario ("12.500", "$12500") a entero positivo. NaN si no hay dígitos. */
  function parseMonto(str) {
    if (typeof str === 'number') return Number.isFinite(str) ? Math.trunc(Math.abs(str)) : NaN;
    const digits = String(str == null ? '' : str).replace(/\D/g, '');
    return digits ? Number(digits) : NaN;
  }

  // ---------- Validación y construcción de gastos ----------

  function validateGasto(g, categorias) {
    if (!g || typeof g !== 'object') return 'Gasto inválido.';
    if (!ID_RE.test(g.id || '')) return 'ID de gasto inválido.';
    if (!isValidDate(g.fechaPago)) return 'La fecha de pago no es válida.';
    if (!isValidMes(g.mes)) return 'El mes de presupuesto no es válido.';
    if (!categorias.some(c => c.subId === g.subId)) return 'Elige una subcategoría.';
    if (!Number.isInteger(g.monto) || g.monto === 0) return 'Ingresa un monto distinto de cero.';
    if (Math.abs(g.monto) > MAX_MONTO) return 'El monto es demasiado grande.';
    if (PERSONAS.indexOf(g.pago) < 0) return 'Indica quién pagó.';
    if (typeof g.comentario !== 'string' || g.comentario.length > MAX_COMENTARIO) {
      return 'El comentario puede tener hasta ' + MAX_COMENTARIO + ' caracteres.';
    }
    return null;
  }

  /**
   * Reparte una compra en cuotas, una por mes de presupuesto desde `mesInicial`.
   * El resto de la división va en la primera cuota, para que la suma calce exacto.
   */
  function splitCuotas(total, n, mesInicial) {
    if (!Number.isInteger(total) || total === 0) throw new Error('El monto total debe ser un entero distinto de cero.');
    if (!Number.isInteger(n) || n < MIN_CUOTAS || n > MAX_CUOTAS) {
      throw new Error('Las cuotas deben ser entre ' + MIN_CUOTAS + ' y ' + MAX_CUOTAS + '.');
    }
    const sign = total < 0 ? -1 : 1;
    const abs = Math.abs(total);
    if (abs < n) throw new Error('El monto es muy chico para ' + n + ' cuotas.');
    const base = Math.floor(abs / n);
    const resto = abs - base * n;
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({ mes: addMonths(mesInicial, i), monto: sign * (base + (i === 0 ? resto : 0)), cuota: (i + 1) + '/' + n });
    }
    return out;
  }

  /**
   * Construye los gastos que se envían al servidor a partir del formulario.
   * input: { id?, fechaPago, mes, subId, monto (con signo), pago, comentario, cuotas?, compraId?, cuota? }
   */
  function buildGastos(input, idGen) {
    const comentario = String(input.comentario || '').trim();
    const base = { fechaPago: input.fechaPago, subId: input.subId, pago: input.pago, comentario };
    if (!input.cuotas || input.cuotas <= 1) {
      return [Object.assign({}, base, {
        id: input.id || idGen(), mes: input.mes, monto: input.monto,
        compraId: input.compraId || '', cuota: input.cuota || '',
      })];
    }
    const compraId = idGen();
    return splitCuotas(input.monto, input.cuotas, input.mes).map(c => Object.assign({}, base, {
      id: idGen(), mes: c.mes, monto: c.monto, compraId, cuota: c.cuota,
    }));
  }

  // ---------- Operaciones sobre los datos (las mismas que ejecuta el servidor) ----------

  function emptyData() { return { categorias: [], gastos: [], ingresos: [] }; }

  /** Aplica una operación localmente (UI optimista y reaplicar pendientes sobre datos frescos). */
  function applyOp(data, op) {
    const p = op.payload || {};
    switch (op.action) {
      case 'saveGastos': {
        const subs = subIndex(data.categorias);
        const gastos = data.gastos.slice();
        for (const g of p.gastos || []) {
          const sub = subs.get(g.subId);
          const i = gastos.findIndex(x => x.id === g.id);
          const prev = i >= 0 ? gastos[i] : null;
          const next = Object.assign({}, prev, g, {
            categoria: sub ? sub.categoria : (prev && prev.categoria) || '',
            subcategoria: sub ? sub.subcategoria : (prev && prev.subcategoria) || '',
          });
          if (i >= 0) gastos[i] = next; else gastos.push(next);
        }
        return Object.assign({}, data, { gastos });
      }
      case 'deleteGastos': {
        const ids = new Set(p.ids || []);
        return Object.assign({}, data, { gastos: data.gastos.filter(g => !ids.has(g.id)) });
      }
      case 'saveIngreso': {
        const ingresos = data.ingresos.filter(i => !(i.mes === p.mes && i.persona === p.persona));
        ingresos.push({ mes: p.mes, persona: p.persona, monto: p.monto, comentario: p.comentario || '' });
        return Object.assign({}, data, { ingresos });
      }
      case 'saveBudgets': {
        const nuevos = new Map((p.items || []).map(it => [it.subId, it.presupuesto]));
        const categorias = data.categorias.map(c => nuevos.has(c.subId)
          ? Object.assign({}, c, { presupuesto: nuevos.get(c.subId) }) : c);
        return Object.assign({}, data, { categorias });
      }
      default:
        throw new Error('Operación desconocida: ' + op.action);
    }
  }

  // ---------- Cálculos ----------

  function subIndex(categorias) {
    const m = new Map();
    for (const c of categorias) m.set(c.subId, c);
    return m;
  }

  function catOf(g, subs) {
    const c = subs.get(g.subId);
    return c ? c.categoria : (g.categoria || 'Sin categoría');
  }

  function gastosDelMes(gastos, mes) {
    return gastos.filter(g => !g.eliminado && (!mes || g.mes === mes));
  }

  function sortedCategorias(categorias) {
    return categorias.slice().sort((a, b) => (a.orden || 0) - (b.orden || 0));
  }

  /** Categorías en orden, cada una con sus subcategorías activas. */
  function categoryTree(categorias, soloActivas) {
    const map = new Map();
    for (const c of sortedCategorias(categorias)) {
      if (soloActivas && !c.activa) continue;
      if (!map.has(c.categoria)) map.set(c.categoria, { nombre: c.categoria, subs: [] });
      map.get(c.categoria).subs.push(c);
    }
    return Array.from(map.values());
  }

  /** Avance del mes por categoría y subcategoría (usa el mes de presupuesto). */
  function aggregate(data, mes) {
    const subs = subIndex(data.categorias);
    const cats = new Map();
    const ensureCat = nombre => {
      if (!cats.has(nombre)) cats.set(nombre, { nombre, gastado: 0, presupuesto: 0, count: 0, subs: new Map() });
      return cats.get(nombre);
    };
    for (const c of sortedCategorias(data.categorias)) {
      const cat = ensureCat(c.categoria);
      const presupuesto = c.activa ? (c.presupuesto || 0) : 0;
      cat.subs.set(c.subId, { subId: c.subId, nombre: c.subcategoria, gastado: 0, presupuesto, count: 0, activa: !!c.activa });
      cat.presupuesto += presupuesto;
    }
    for (const g of gastosDelMes(data.gastos, mes)) {
      const cat = ensureCat(catOf(g, subs));
      if (!cat.subs.has(g.subId)) {
        cat.subs.set(g.subId, { subId: g.subId, nombre: g.subcategoria || '(sin nombre)', gastado: 0, presupuesto: 0, count: 0, activa: false });
      }
      const sub = cat.subs.get(g.subId);
      sub.gastado += g.monto; sub.count++;
      cat.gastado += g.monto; cat.count++;
    }
    const categorias = Array.from(cats.values())
      .map(c => Object.assign({}, c, { subs: Array.from(c.subs.values()).filter(s => s.activa || s.count > 0) }))
      .filter(c => c.subs.length > 0);
    return {
      mes,
      gastado: categorias.reduce((s, c) => s + c.gastado, 0),
      presupuesto: categorias.reduce((s, c) => s + c.presupuesto, 0),
      categorias,
    };
  }

  /** Semáforo: ok bajo 80%, warn entre 80% y 100%, over sobre 100% (o gasto sin presupuesto). */
  function budgetStatus(gastado, presupuesto) {
    if (presupuesto > 0) {
      const pct = gastado / presupuesto;
      return { pct, level: pct > 1 ? 'over' : pct >= WARN_PCT ? 'warn' : 'ok', restante: presupuesto - gastado };
    }
    return { pct: null, level: gastado > 0 ? 'over' : 'ok', restante: -gastado };
  }

  /**
   * Liquidación por mes de presupuesto.
   * transferencia > 0: Gracia transfiere a Gabriel. transferencia < 0: Gabriel transfiere a Gracia.
   * Un ingreso en 0 o sin registrar se considera "no ingresado" (null).
   */
  function settlement(data, mes) {
    const pagado = { Gabriel: 0, Gracia: 0 };
    for (const g of gastosDelMes(data.gastos, mes)) {
      if (Object.prototype.hasOwnProperty.call(pagado, g.pago)) pagado[g.pago] += g.monto;
    }
    const ingreso = { Gabriel: null, Gracia: null };
    for (const i of data.ingresos) {
      if (i.mes === mes && Object.prototype.hasOwnProperty.call(ingreso, i.persona)) {
        ingreso[i.persona] = i.monto > 0 ? i.monto : null;
      }
    }
    const totalGastos = pagado.Gabriel + pagado.Gracia;
    const totalIngresos = (ingreso.Gabriel || 0) + (ingreso.Gracia || 0);
    const algunIngreso = ingreso.Gabriel !== null || ingreso.Gracia !== null;
    return {
      mes, pagado, ingreso, totalGastos, totalIngresos,
      transferencia: ingreso.Gracia === null ? null : ingreso.Gracia - pagado.Gracia,
      ahorro: algunIngreso ? totalIngresos - totalGastos : null,
      ingresosCompletos: ingreso.Gabriel !== null && ingreso.Gracia !== null,
    };
  }

  /**
   * Evolución mensual de un filtro: { tipo: 'total' } | { tipo: 'cat', nombre } | { tipo: 'sub', subId }.
   * El promedio usa solo los meses en que se registró algún gasto (de cualquier categoría),
   * para que los meses anteriores al uso de la app no lo bajen.
   */
  function evolution(data, filtro, endMes, count) {
    const meses = monthRange(endMes, count || 12);
    const subs = subIndex(data.categorias);
    const match = g => filtro.tipo === 'total' ? true
      : filtro.tipo === 'cat' ? catOf(g, subs) === filtro.nombre
        : g.subId === filtro.subId;
    const porMes = new Map(meses.map(m => [m, 0]));
    const conDatos = new Set();
    for (const g of gastosDelMes(data.gastos)) {
      if (!porMes.has(g.mes)) continue;
      conDatos.add(g.mes);
      if (match(g)) porMes.set(g.mes, porMes.get(g.mes) + g.monto);
    }
    const activos = data.categorias.filter(c => c.activa);
    const presupuesto = filtro.tipo === 'total' ? activos.reduce((s, c) => s + (c.presupuesto || 0), 0)
      : filtro.tipo === 'cat' ? activos.filter(c => c.categoria === filtro.nombre).reduce((s, c) => s + (c.presupuesto || 0), 0)
        : (activos.find(c => c.subId === filtro.subId) || { presupuesto: 0 }).presupuesto || 0;
    const mesesConDatos = meses.filter(m => conDatos.has(m));
    const promedio = mesesConDatos.length
      ? Math.round(mesesConDatos.reduce((s, m) => s + porMes.get(m), 0) / mesesConDatos.length)
      : null;
    return {
      meses: meses.map(m => ({ mes: m, gastado: porMes.get(m), conDatos: conDatos.has(m) })),
      presupuesto,
      promedio,
    };
  }

  function normalize(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  /** Movimientos de un mes con filtros { cat, subId, persona, q }, del más reciente al más antiguo. */
  function filterMovimientos(data, mes, f) {
    const subs = subIndex(data.categorias);
    const q = normalize(f && f.q).trim();
    return gastosDelMes(data.gastos, mes)
      .filter(g => !f || !f.cat || catOf(g, subs) === f.cat)
      .filter(g => !f || !f.subId || g.subId === f.subId)
      .filter(g => !f || !f.persona || g.pago === f.persona)
      .filter(g => !q || normalize([g.comentario, g.subcategoria, g.categoria].join(' ')).indexOf(q) >= 0)
      .sort((a, b) => (b.fechaPago || '').localeCompare(a.fechaPago || '')
        || String(b.creadoEn || '').localeCompare(String(a.creadoEn || '')));
  }

  function uuid() {
    const c = root.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    if (c && typeof c.getRandomValues === 'function') {
      const b = c.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
      const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
      return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
    }
    throw new Error('Este navegador no permite generar identificadores seguros.');
  }

  root.Logic = {
    PERSONAS, MESES, MAX_MONTO, MAX_COMENTARIO, MIN_CUOTAS, MAX_CUOTAS,
    isValidMes, isValidDate, monthKey, todayISO, addMonths, monthRange, monthLabel, monthShort,
    formatCLP, formatThousands, formatCompact, parseMonto,
    validateGasto, splitCuotas, buildGastos,
    emptyData, applyOp, subIndex, catOf, categoryTree, aggregate, budgetStatus, settlement, evolution,
    filterMovimientos, normalize, uuid,
  };
})(typeof window !== 'undefined' ? window : globalThis);
