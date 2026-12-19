/*
 * Gastos Hogar — interfaz.
 * Todo texto dinámico pasa por esc() antes de entrar al HTML (los datos vienen del Sheet).
 */
(function () {
  'use strict';

  const L = window.Logic;
  const Api = window.Api;
  const fmt = L.formatCLP;
  const $ = (sel, root) => (root || document).querySelector(sel);

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);

  const ICON_WARN = '<svg class="ico ico-warn" viewBox="0 0 16 16" aria-hidden="true"><circle class="ico-bg" cx="8" cy="8" r="7"/><path class="ico-fg" d="M8 4.6v4M8 11.3v.1"/></svg>';
  const ICON_OVER = '<svg class="ico ico-over" viewBox="0 0 16 16" aria-hidden="true"><path class="ico-bg" d="M8 1.6 15 14.2H1z"/><path class="ico-fg" d="M8 6.2v3.8M8 12.2v.1"/></svg>';
  const CHEVRON = '<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>';

  const state = {
    data: L.emptyData(),
    mes: L.monthKey(new Date()),
    tab: 'mes',
    expanded: new Set(),
    mov: { cat: '', subId: '', persona: '', q: '' },
    evo: 'total',
    lastSync: 0,
  };

  // ---------------------------------------------------------------------------
  // Arranque
  // ---------------------------------------------------------------------------

  function boot() {
    registerServiceWorker();
    Api.on(onApiEvent);
    const tab = location.hash.slice(1);
    if (Object.prototype.hasOwnProperty.call(VIEWS, tab)) state.tab = tab;
    const cfg = Api.getConfig();
    if (!cfg || !cfg.persona) { renderSetup(null); return; }
    showApp();
    syncNow(false);
  }

  function showApp() {
    $('#setup').hidden = true;
    $('#app').hidden = false;
    $('#demoBanner').hidden = !Api.DEMO;
    state.data = Api.localData();
    renderAll();
    renderSyncStatus();
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
    navigator.serviceWorker.register('sw.js').catch(err => console.error('No se pudo registrar el service worker', err));
  }

  function onApiEvent(evt) {
    if (evt.type === 'data') {
      state.data = Api.localData();
      if (!$('#app').hidden) renderView();
    } else if (evt.type === 'status') {
      renderSyncStatus();
    } else if (evt.type === 'rejected') {
      toast('No se pudo guardar: ' + evt.message, 'error');
    }
  }

  function syncNow(manual) {
    state.lastSync = Date.now();
    Api.sync()
      .then(() => { if (manual) toast('Datos actualizados'); })
      .catch(err => {
        if (manual || !(err instanceof Api.NetError)) toast(errorText(err), 'error');
      });
  }

  function errorText(err) {
    if (err instanceof Api.NetError) return 'Sin conexión. Se muestran los últimos datos guardados.';
    if (err && err.code === 'AUTH') return 'Clave incorrecta. Revísala en Ajustes → Cambiar URL o clave.';
    return (err && err.message) || 'Error inesperado.';
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !$('#app').hidden && Date.now() - state.lastSync > 30000) syncNow(false);
  });

  // ---------------------------------------------------------------------------
  // Render general
  // ---------------------------------------------------------------------------

  function renderAll() {
    $('#monthTitle').textContent = L.monthLabel(state.mes);
    document.querySelectorAll('[data-tab]').forEach(b => {
      const on = b.dataset.tab === state.tab;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    renderView();
  }

  const VIEWS = { mes: viewMes, movs: viewMovs, evo: viewEvo, cuentas: viewCuentas };

  function renderView() {
    const view = $('#view');
    const act = document.activeElement;
    const keep = act && view.contains(act) && act.id
      ? { id: act.id, value: act.value, s: act.selectionStart, e: act.selectionEnd } : null;
    view.innerHTML = VIEWS[state.tab]();
    if (state.tab === 'evo') mountEvo();
    if (keep) {
      const n = document.getElementById(keep.id);
      if (n) {
        if (typeof keep.value === 'string' && n.tagName === 'INPUT') n.value = keep.value;
        n.focus();
        try { n.setSelectionRange(keep.s, keep.e); } catch (_) { /* no todos los inputs lo permiten */ }
      }
    }
  }

  function renderSyncStatus() {
    const s = Api.status();
    const btn = $('#btnSync');
    const label = $('#syncLabel');
    const textos = {
      ok: '',
      saving: 'Guardando…',
      offline: 'Sin conexión' + (s.pending ? ' · ' + s.pending + ' pendiente' + (s.pending === 1 ? '' : 's') : ''),
      auth: 'Revisa la clave',
      error: 'Error al sincronizar',
    };
    btn.className = 'sync sync-' + s.status;
    label.textContent = textos[s.status] || '';
    btn.setAttribute('aria-label', (textos[s.status] || 'Sincronizado') + '. Tocar para sincronizar.');
  }

  function emptyHtml(msg) {
    return `<div class="empty">${esc(msg)}</div>`;
  }

  // ---------------------------------------------------------------------------
  // Medidores y estado de presupuesto (color + ícono + texto, nunca solo color)
  // ---------------------------------------------------------------------------

  function meter(gastado, presupuesto) {
    const s = L.budgetStatus(gastado, presupuesto);
    const pct = s.pct == null ? (gastado > 0 ? 1 : 0) : Math.max(0, Math.min(1, s.pct));
    return `<div class="meter meter-${s.level}" aria-hidden="true"><span style="width:${(pct * 100).toFixed(1)}%"></span></div>`;
  }

  function statusTag(gastado, presupuesto) {
    const s = L.budgetStatus(gastado, presupuesto);
    if (s.pct == null) {
      return gastado > 0 ? `<span class="status status-over">${ICON_OVER}Sin presupuesto</span>` : '';
    }
    const p = Math.round(s.pct * 100) + '%';
    if (s.level === 'over') return `<span class="status status-over">${ICON_OVER}${p}</span>`;
    if (s.level === 'warn') return `<span class="status status-warn">${ICON_WARN}${p}</span>`;
    return `<span class="status">${p}</span>`;
  }

  // ---------------------------------------------------------------------------
  // Vista: Mes
  // ---------------------------------------------------------------------------

  function viewMes() {
    if (!state.data.categorias.length) {
      return emptyHtml('No hay categorías todavía. Revisa la hoja Categorias del Google Sheet y ejecuta setup().');
    }
    const agg = L.aggregate(state.data, state.mes);
    const st = L.budgetStatus(agg.gastado, agg.presupuesto);
    const liq = L.settlement(state.data, state.mes);
    const pie = st.restante >= 0
      ? `Quedan <strong>${esc(fmt(st.restante))}</strong>`
      : `<span class="status status-over">${ICON_OVER}Excedido por <strong>${esc(fmt(-st.restante))}</strong></span>`;

    let html = `
      <section class="card hero">
        <div class="hero-label">Gastado en ${esc(L.monthLabel(state.mes))}</div>
        <div class="hero-value">${esc(fmt(agg.gastado))}</div>
        <div class="hero-sub">de ${esc(fmt(agg.presupuesto))} ${statusTag(agg.gastado, agg.presupuesto)}</div>
        ${meter(agg.gastado, agg.presupuesto)}
        <div class="hero-foot"><span>${pie}</span>
          <span class="muted">Gabriel ${esc(fmt(liq.pagado.Gabriel))} · Gracia ${esc(fmt(liq.pagado.Gracia))}</span></div>
      </section>
      <section class="card list">`;

    for (const c of agg.categorias) {
      const open = state.expanded.has(c.nombre);
      html += `
        <button class="row cat-row${open ? ' open' : ''}" data-action="toggle-cat" data-cat="${esc(c.nombre)}" aria-expanded="${open}">
          <div class="row-top">
            <span class="row-title">${CHEVRON}${esc(c.nombre)}</span>
            <span class="row-amount">${esc(fmt(c.gastado))}<span class="muted"> / ${esc(fmt(c.presupuesto))}</span></span>
          </div>
          ${meter(c.gastado, c.presupuesto)}
          <div class="row-bottom">${statusTag(c.gastado, c.presupuesto)}
            <span class="muted">${c.count} movimiento${c.count === 1 ? '' : 's'}</span></div>
        </button>`;
      if (open) {
        html += '<div class="subs">';
        for (const s of c.subs) {
          html += `
            <button class="row sub-row" data-action="open-sub" data-sub="${esc(s.subId)}">
              <div class="row-top">
                <span class="row-title">${esc(s.nombre)}${s.activa ? '' : ' <span class="muted">(inactiva)</span>'}</span>
                <span class="row-amount">${esc(fmt(s.gastado))}<span class="muted"> / ${esc(fmt(s.presupuesto))}</span></span>
              </div>
              ${meter(s.gastado, s.presupuesto)}
              <div class="row-bottom">${statusTag(s.gastado, s.presupuesto)}<span class="muted">Ver movimientos ›</span></div>
            </button>`;
        }
        html += '</div>';
      }
    }
    html += '</section>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // Vista: Movimientos
  // ---------------------------------------------------------------------------

  function viewMovs() {
    const tree = L.categoryTree(state.data.categorias, false);
    const sub = state.mov.subId ? L.subIndex(state.data.categorias).get(state.mov.subId) : null;
    const persona = state.mov.persona;
    const segBtn = (v, t) => `<button data-action="mov-persona" data-value="${v}" aria-pressed="${persona === v}">${t}</button>`;
    return `
      <div class="filters">
        <select id="fCat" aria-label="Filtrar por categoría">
          <option value="">Todas las categorías</option>
          ${tree.map(c => `<option value="${esc(c.nombre)}"${state.mov.cat === c.nombre ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('')}
        </select>
        <div class="seg seg-small" role="group" aria-label="Filtrar por quién pagó">
          ${segBtn('', 'Todos')}${segBtn('Gabriel', 'Gabriel')}${segBtn('Gracia', 'Gracia')}
        </div>
        <input id="fQ" type="search" placeholder="Buscar en comentarios…" value="${esc(state.mov.q)}" autocomplete="off" aria-label="Buscar">
        ${sub ? `<button class="chip chip-on" data-action="clear-sub">${esc(sub.subcategoria)} ✕</button>` : ''}
      </div>
      <div id="movList">${movListHtml()}</div>`;
  }

  function fechaLabel(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const s = new Date(y, m - 1, d).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function movListHtml() {
    const list = L.filterMovimientos(state.data, state.mes, state.mov);
    if (!list.length) {
      const hayFiltro = state.mov.cat || state.mov.subId || state.mov.persona || state.mov.q;
      return emptyHtml(hayFiltro ? 'Sin movimientos para este filtro.' : 'Aún no hay gastos en ' + L.monthLabel(state.mes) + '. Toca + para agregar uno.');
    }
    const pend = Api.pendingGastoIds();
    const total = list.reduce((s, g) => s + g.monto, 0);
    let html = `<div class="list-summary">${list.length} movimiento${list.length === 1 ? '' : 's'} · <strong>${esc(fmt(total))}</strong></div><section class="card list">`;
    let lastDate = null;
    for (const g of list) {
      if (g.fechaPago !== lastDate) {
        lastDate = g.fechaPago;
        html += `<div class="group-head">${esc(fechaLabel(g.fechaPago))}</div>`;
      }
      const extras = [];
      if (g.cuota) extras.push('Cuota ' + esc(g.cuota));
      if (L.monthKey(g.fechaPago) !== g.mes) extras.push('Pagado en ' + esc(L.monthLabel(L.monthKey(g.fechaPago)).toLowerCase()));
      if (pend.has(g.id)) extras.push('<span class="pending">Sin enviar</span>');
      html += `
        <button class="row mov" data-action="edit-gasto" data-id="${esc(g.id)}">
          <div class="row-top">
            <span class="row-title">${esc(g.subcategoria)}</span>
            <span class="row-amount${g.monto < 0 ? ' refund' : ''}">${esc(fmt(g.monto))}</span>
          </div>
          <div class="row-bottom">
            <span class="muted">${esc(g.categoria)}${extras.length ? ' · ' + extras.join(' · ') : ''}</span>
            <span class="who who-${g.pago === 'Gracia' ? 'b' : 'a'}">${esc(g.pago)}</span>
          </div>
          ${g.comentario ? `<div class="note">${esc(g.comentario)}</div>` : ''}
        </button>`;
    }
    return html + '</section>';
  }

  // ---------------------------------------------------------------------------
  // Vista: Evolución
  // ---------------------------------------------------------------------------

  function evoFiltro() {
    const v = state.evo;
    if (v.indexOf('cat:') === 0) return { tipo: 'cat', nombre: v.slice(4) };
    if (v.indexOf('sub:') === 0) return { tipo: 'sub', subId: v.slice(4) };
    return { tipo: 'total' };
  }

  function evoTitulo() {
    const f = evoFiltro();
    if (f.tipo === 'cat') return f.nombre;
    if (f.tipo === 'sub') {
      const s = L.subIndex(state.data.categorias).get(f.subId);
      return s ? s.subcategoria + ' (' + s.categoria + ')' : 'Subcategoría';
    }
    return 'Total del hogar';
  }

  function viewEvo() {
    const tree = L.categoryTree(state.data.categorias, false);
    const options = ['<option value="total">Total del hogar</option>'].concat(tree.map(c =>
      `<optgroup label="${esc(c.nombre)}">
        <option value="cat:${esc(c.nombre)}">${esc(c.nombre)} — toda la categoría</option>
        ${c.subs.map(s => `<option value="sub:${esc(s.subId)}">${esc(s.subcategoria)}</option>`).join('')}
      </optgroup>`)).join('');
    const ev = L.evolution(state.data, evoFiltro(), state.mes, 12);
    const actual = ev.meses[ev.meses.length - 1];

    const rows = ev.meses.slice().reverse().map(d => {
      let diff = '<span class="muted">—</span>';
      if ((d.conDatos || d.gastado) && ev.presupuesto > 0) {
        const r = ev.presupuesto - d.gastado;
        diff = r >= 0 ? `${esc(fmt(r))} bajo`
          : `<span class="status status-over">${ICON_OVER}${esc(fmt(-r))} sobre</span>`;
      }
      return `<tr data-action="evo-goto" data-mes="${d.mes}" tabindex="0">
        <td>${esc(L.monthLabel(d.mes))}</td>
        <td class="num">${d.conDatos || d.gastado ? esc(fmt(d.gastado)) : '<span class="muted">—</span>'}</td>
        <td class="num">${diff}</td></tr>`;
    }).join('');

    return `
      <div class="filters"><select id="evoSel" aria-label="Qué mostrar">${options}</select></div>
      <div class="tiles">
        <div class="tile"><div class="tile-label">Promedio</div><div class="tile-value">${ev.promedio == null ? '—' : esc(fmt(ev.promedio))}</div></div>
        <div class="tile"><div class="tile-label">Presupuesto</div><div class="tile-value">${esc(fmt(ev.presupuesto))}</div></div>
        <div class="tile"><div class="tile-label">${esc(L.monthLabel(actual.mes))}</div><div class="tile-value">${esc(fmt(actual.gastado))}</div>
          <div class="tile-delta">${statusTag(actual.gastado, ev.presupuesto)}</div></div>
      </div>
      <section class="card">
        <h2 class="card-title">${esc(evoTitulo())} · últimos 12 meses</h2>
        <div id="evoChart"></div>
      </section>
      <section class="card">
        <table class="table"><thead><tr><th>Mes</th><th class="num">Gastado</th><th class="num">vs. presupuesto</th></tr></thead>
        <tbody>${rows}</tbody></table>
      </section>`;
  }

  function mountEvo() {
    const sel = $('#evoSel');
    sel.value = state.evo;
    if (sel.value !== state.evo) { state.evo = 'total'; sel.value = 'total'; }
    drawChart();
  }

  function drawChart() {
    const box = $('#evoChart');
    if (!box) return;
    const ev = L.evolution(state.data, evoFiltro(), state.mes, 12);
    window.Chart.render(box, {
      meses: ev.meses,
      presupuesto: ev.presupuesto,
      seleccionado: state.mes,
      fmt, fmtCompact: L.formatCompact, label: L.monthLabel, short: L.monthShort,
      onSelect: mes => { state.mes = mes; state.tab = 'mes'; renderAll(); },
    });
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (state.tab === 'evo') drawChart(); }, 150);
  });

  // ---------------------------------------------------------------------------
  // Vista: Cuentas
  // ---------------------------------------------------------------------------

  function viewCuentas() {
    const s = L.settlement(state.data, state.mes);
    let resultado;
    if (s.transferencia === null) {
      resultado = `<div class="hero-label">Transferencia del mes</div>
        <p class="muted">Ingresa el sueldo de Gracia para calcular cuánto transfiere.</p>`;
    } else {
      const t = s.transferencia;
      const quien = t > 0 ? 'Gracia transfiere a Gabriel' : t < 0 ? 'Gabriel transfiere a Gracia' : 'Están a mano';
      resultado = `<div class="hero-label">${quien}</div>
        <div class="hero-value">${esc(fmt(Math.abs(t)))}</div>
        <div class="hero-sub">Sueldo de Gracia ${esc(fmt(s.ingreso.Gracia))} − gastos que pagó Gracia ${esc(fmt(s.pagado.Gracia))}</div>`;
    }
    const ingInput = p => `
      <label class="money-row"><span>${p}</span>
        <span class="money-box">$<input id="ing-${p}" class="money-input" data-ingreso="${p}" inputmode="numeric" autocomplete="off"
          placeholder="0" value="${s.ingreso[p] ? esc(L.formatThousands(s.ingreso[p])) : ''}"></span></label>`;
    let ahorro = '<p class="muted">Ingresa los sueldos para ver el ahorro del mes.</p>';
    if (s.ahorro !== null) {
      const falta = s.ingresosCompletos ? '' : `<p class="muted">Falta el sueldo de ${s.ingreso.Gabriel === null ? 'Gabriel' : 'Gracia'}.</p>`;
      ahorro = `<div class="kv"><span>Ingresos</span><span>${esc(fmt(s.totalIngresos))}</span></div>
        <div class="kv"><span>Gastos</span><span>${esc(fmt(s.totalGastos))}</span></div>
        <div class="kv total"><span>${s.ahorro >= 0 ? 'Ahorro' : 'Déficit'}</span><span>${esc(fmt(Math.abs(s.ahorro)))}</span></div>${falta}`;
    }
    return `
      <section class="card hero">${resultado}</section>
      <section class="card">
        <h2 class="card-title">Sueldos de ${esc(L.monthLabel(state.mes))}</h2>
        ${ingInput('Gabriel')}${ingInput('Gracia')}
        <p class="hint">Se guarda al salir del campo.</p>
      </section>
      <section class="card">
        <h2 class="card-title">Gastos pagados</h2>
        <div class="kv"><span><span class="who who-a">Gabriel</span></span><span>${esc(fmt(s.pagado.Gabriel))}</span></div>
        <div class="kv"><span><span class="who who-b">Gracia</span></span><span>${esc(fmt(s.pagado.Gracia))}</span></div>
        <div class="kv total"><span>Total</span><span>${esc(fmt(s.totalGastos))}</span></div>
      </section>
      <section class="card">
        <h2 class="card-title">Ahorro del mes</h2>${ahorro}
      </section>`;
  }

  function saveIngreso(input) {
    const persona = input.dataset.ingreso;
    const n = L.parseMonto(input.value);
    const monto = isNaN(n) ? 0 : n;
    if (monto > L.MAX_MONTO) { toast('El monto es demasiado grande.', 'error'); return; }
    const actual = state.data.ingresos.find(i => i.mes === state.mes && i.persona === persona);
    if ((actual ? actual.monto : 0) === monto) return;
    try {
      Api.enqueue('saveIngreso', { mes: state.mes, persona, monto, comentario: '' });
      toast('Sueldo de ' + persona + ' guardado');
    } catch (err) {
      console.error(err);
      toast(errorText(err), 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Panel inferior (sheet) y diálogos
  // ---------------------------------------------------------------------------

  let closeTimer = null;

  function openSheet(html, onMount) {
    clearTimeout(closeTimer);
    const sh = $('#sheet');
    $('#sheetBody').innerHTML = html;
    sh.hidden = false;
    document.body.classList.add('locked');
    requestAnimationFrame(() => sh.classList.add('open'));
    if (onMount) onMount($('#sheetBody'));
  }

  function closeSheet() {
    const sh = $('#sheet');
    sh.classList.remove('open');
    document.body.classList.remove('locked');
    form = null;
    closeTimer = setTimeout(() => { sh.hidden = true; $('#sheetBody').innerHTML = ''; }, 220);
  }

  function choose(title, message, options) {
    return new Promise(resolve => {
      const d = $('#dialog');
      d.innerHTML = `<div class="dialog-card" role="alertdialog" aria-modal="true" aria-labelledby="dlgTitle">
        <h3 id="dlgTitle">${esc(title)}</h3>${message ? `<p>${esc(message)}</p>` : ''}
        <div class="dialog-actions">${options.map((o, i) =>
          `<button type="button" data-i="${i}" class="${o.danger ? 'danger' : ''}${o.cancel ? ' cancel' : ''}">${esc(o.label)}</button>`).join('')}</div></div>`;
      d.hidden = false;
      const done = v => { d.hidden = true; d.innerHTML = ''; d.removeEventListener('click', onClick); resolve(v); };
      const onClick = e => {
        const b = e.target.closest('button[data-i]');
        if (b) done(options[Number(b.dataset.i)].value);
        else if (e.target === d) done(null);
      };
      d.addEventListener('click', onClick);
      const first = d.querySelector('button');
      if (first) first.focus();
    });
  }

  let toastTimer = null;
  function toast(msg, kind) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (kind === 'error' ? ' toast-error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, kind === 'error' ? 4500 : 2200);
  }

  // ---------------------------------------------------------------------------
  // Formulario de gasto
  // ---------------------------------------------------------------------------

  let form = null;

  function openGastoForm(g) {
    const cfg = Api.getConfig();
    const subs = L.subIndex(state.data.categorias);
    const hoy = L.todayISO();
    if (g) {
      const sub = subs.get(g.subId);
      form = {
        id: g.id, editing: true, monto: Math.abs(g.monto), devolucion: g.monto < 0,
        cat: sub ? sub.categoria : g.categoria, subId: g.subId, pago: g.pago,
        fechaPago: g.fechaPago, mes: g.mes, mesManual: true, comentario: g.comentario || '',
        cuotasOn: false, cuotas: 3, compraId: g.compraId || '', cuota: g.cuota || '', otroMes: false,
      };
    } else {
      const pre = state.tab === 'movs' && state.mov.subId ? subs.get(state.mov.subId) : null;
      form = {
        id: '', editing: false, monto: NaN, devolucion: false,
        cat: pre ? pre.categoria : '', subId: pre ? pre.subId : '', pago: cfg.persona,
        fechaPago: hoy, mes: L.monthKey(hoy), mesManual: false, comentario: '',
        cuotasOn: false, cuotas: 3, compraId: '', cuota: '', otroMes: false,
      };
    }
    openSheet(formHtml(), mountForm);
  }

  function formHtml() {
    const f = form;
    const tree = L.categoryTree(state.data.categorias, true);
    return `
      <div class="sheet-head">
        <button type="button" class="link" data-action="f-cancel">Cancelar</button>
        <h2>${f.editing ? 'Editar gasto' : 'Nuevo gasto'}</h2>
        <button type="button" class="link strong" data-action="f-save">Guardar</button>
      </div>
      <div class="form">
        <div class="amount-field">
          <span id="fSign">${f.devolucion ? '−$' : '$'}</span>
          <input id="fMonto" inputmode="numeric" autocomplete="off" placeholder="0" aria-label="Monto"
            value="${isNaN(f.monto) ? '' : esc(L.formatThousands(f.monto))}">
        </div>
        <div class="seg" id="fTipo" role="group" aria-label="Tipo de movimiento">
          <button type="button" data-action="f-tipo" data-value="gasto">Gasto</button>
          <button type="button" data-action="f-tipo" data-value="devolucion">Devolución</button>
        </div>
        <div class="field">
          <div class="label">Categoría</div>
          <div class="chips" id="fCats">${tree.map(c =>
            `<button type="button" class="chip" data-action="f-cat" data-value="${esc(c.nombre)}">${esc(c.nombre)}</button>`).join('')}</div>
        </div>
        <div class="field" id="fSubsWrap">
          <div class="label">Subcategoría</div>
          <div class="chips" id="fSubs"></div>
        </div>
        <div class="field">
          <div class="label">Pagó</div>
          <div class="seg" id="fPago">${L.PERSONAS.map(p =>
            `<button type="button" data-action="f-pago" data-value="${p}">${p}</button>`).join('')}</div>
        </div>
        <label class="field">
          <span class="label">Fecha de pago</span>
          <input type="date" id="fFecha" value="${esc(f.fechaPago)}" required>
        </label>
        <div class="field">
          <div class="label">Mes de presupuesto</div>
          <div class="chips" id="fMes"></div>
          <input type="month" id="fMesOtro" hidden aria-label="Otro mes de presupuesto">
          <div class="hint" id="fMesHint"></div>
        </div>
        <label class="field">
          <span class="label">Comentario</span>
          <input id="fComent" maxlength="${L.MAX_COMENTARIO}" placeholder="Opcional" autocomplete="off" value="${esc(f.comentario)}">
        </label>
        ${f.editing ? (f.cuota ? `<p class="hint">Cuota ${esc(f.cuota)} de una compra en cuotas. Los cambios aplican solo a esta cuota.</p>` : '') : `
        <div class="field">
          <label class="switch-row"><span>Compra en cuotas</span><input type="checkbox" id="fCuotasOn" role="switch"></label>
          <div id="fCuotasBox" hidden>
            <div class="stepper">
              <button type="button" data-action="f-cuotas" data-delta="-1" aria-label="Menos cuotas">−</button>
              <span><strong id="fCuotasN">${f.cuotas}</strong> cuotas</span>
              <button type="button" data-action="f-cuotas" data-delta="1" aria-label="Más cuotas">+</button>
            </div>
            <div class="hint" id="fCuotasPrev"></div>
          </div>
        </div>`}
        <p class="form-error" id="fErr" role="alert"></p>
        ${f.editing ? '<button type="button" class="danger-btn" data-action="f-delete">Eliminar gasto</button>' : ''}
      </div>`;
  }

  function mountForm(root) {
    const monto = $('#fMonto', root);
    monto.addEventListener('input', () => {
      form.monto = L.parseMonto(monto.value);
      monto.value = isNaN(form.monto) ? '' : L.formatThousands(form.monto);
      updateCuotas();
    });
    $('#fFecha', root).addEventListener('change', e => {
      if (!L.isValidDate(e.target.value)) return;
      form.fechaPago = e.target.value;
      if (!form.mesManual) form.mes = L.monthKey(form.fechaPago);
      updateMes();
    });
    $('#fComent', root).addEventListener('input', e => { form.comentario = e.target.value; });
    $('#fMesOtro', root).addEventListener('change', e => {
      if (L.isValidMes(e.target.value)) { form.mes = e.target.value; form.mesManual = true; updateMes(); }
    });
    const cuotasOn = $('#fCuotasOn', root);
    if (cuotasOn) {
      cuotasOn.addEventListener('change', () => { form.cuotasOn = cuotasOn.checked; updateCuotas(); });
    }
    updateTipo(); updateCats(); updatePago(); updateMes(); updateCuotas();
    if (!form.editing) setTimeout(() => monto.focus(), 250);
  }

  function setPressed(container, value) {
    container.querySelectorAll('[data-value]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === value)));
  }

  function updateTipo() {
    setPressed($('#fTipo'), form.devolucion ? 'devolucion' : 'gasto');
    $('#fSign').textContent = form.devolucion ? '−$' : '$';
    const on = $('#fCuotasOn');
    if (on) {
      on.disabled = form.devolucion;
      if (form.devolucion) { on.checked = false; form.cuotasOn = false; }
      updateCuotas();
    }
  }

  function updateCats() {
    setPressed($('#fCats'), form.cat);
    const tree = L.categoryTree(state.data.categorias, true);
    const cat = tree.find(c => c.nombre === form.cat);
    const subs = cat ? cat.subs : [];
    // Si se edita un gasto de una subcategoría inactiva, se muestra igual para no perderla.
    const actual = L.subIndex(state.data.categorias).get(form.subId);
    if (actual && !actual.activa && actual.categoria === form.cat) subs.push(actual);
    $('#fSubsWrap').hidden = !cat && !actual;
    $('#fSubs').innerHTML = subs.map(s =>
      `<button type="button" class="chip" data-action="f-sub" data-value="${esc(s.subId)}">${esc(s.subcategoria)}</button>`).join('');
    setPressed($('#fSubs'), form.subId);
  }

  function updatePago() { setPressed($('#fPago'), form.pago); }

  function updateMes() {
    const base = L.monthKey(form.fechaPago);
    const opciones = [L.addMonths(base, -1), base, L.addMonths(base, 1)];
    const enOpciones = opciones.indexOf(form.mes) >= 0 && !form.otroMes;
    $('#fMes').innerHTML = opciones.map(m =>
      `<button type="button" class="chip" data-action="f-mes" data-value="${m}">${esc(L.monthLabel(m))}</button>`).join('')
      + `<button type="button" class="chip" data-action="f-mes" data-value="otro">Otro…</button>`;
    setPressed($('#fMes'), enOpciones ? form.mes : 'otro');
    const otro = $('#fMesOtro');
    otro.hidden = enOpciones;
    otro.value = form.mes;
    const hint = $('#fMesHint');
    hint.textContent = form.mes !== base
      ? 'Pagado en ' + L.monthLabel(base).toLowerCase() + ', cuenta para el presupuesto de ' + L.monthLabel(form.mes).toLowerCase() + '.'
      : '';
    updateCuotas();
  }

  function updateCuotas() {
    const box = $('#fCuotasBox');
    if (!box) return;
    box.hidden = !form.cuotasOn;
    $('#fCuotasN').textContent = form.cuotas;
    const prev = $('#fCuotasPrev');
    if (!form.cuotasOn) return;
    if (isNaN(form.monto) || form.monto <= 0) { prev.textContent = 'Ingresa el monto total de la compra.'; return; }
    try {
      const c = L.splitCuotas(form.monto, form.cuotas, form.mes);
      const ultima = c[c.length - 1];
      let txt = form.cuotas + ' cuotas de ' + fmt(ultima.monto) + ', de ' + L.monthLabel(c[0].mes) + ' a ' + L.monthLabel(ultima.mes) + '.';
      if (c[0].monto !== ultima.monto) txt += ' La primera es de ' + fmt(c[0].monto) + ' para que la suma calce.';
      prev.textContent = txt;
    } catch (err) {
      prev.textContent = err.message;
    }
  }

  function formError(msg) {
    const e = $('#fErr');
    if (e) e.textContent = msg || '';
  }

  function saveForm() {
    formError('');
    if (isNaN(form.monto) || form.monto <= 0) return formError('Ingresa un monto mayor a cero.');
    if (!form.subId) return formError('Elige una categoría y una subcategoría.');
    if (!L.isValidDate(form.fechaPago)) return formError('La fecha de pago no es válida.');
    const cuotas = form.cuotasOn && !form.editing ? form.cuotas : 1;
    let gastos;
    try {
      gastos = L.buildGastos({
        id: form.id, fechaPago: form.fechaPago, mes: form.mes, subId: form.subId,
        monto: form.devolucion ? -form.monto : form.monto, pago: form.pago, comentario: form.comentario,
        cuotas, compraId: form.compraId, cuota: form.cuota,
      }, L.uuid);
    } catch (err) {
      return formError(err.message);
    }
    for (const g of gastos) {
      const e = L.validateGasto(g, state.data.categorias);
      if (e) return formError(e);
    }
    try {
      Api.enqueue('saveGastos', { gastos });
    } catch (err) {
      console.error(err);
      return formError(errorText(err));
    }
    const msg = cuotas > 1 ? 'Compra guardada en ' + cuotas + ' cuotas'
      : form.editing ? 'Gasto actualizado' : form.devolucion ? 'Devolución guardada' : 'Gasto guardado';
    closeSheet();
    toast(msg);
  }

  async function deleteFromForm() {
    const f = form;
    let ids = [f.id];
    if (f.compraId) {
      const compra = state.data.gastos.filter(g => g.compraId === f.compraId);
      const v = await choose('¿Qué quieres eliminar?', 'Este gasto es la cuota ' + f.cuota + ' de una compra en cuotas.', [
        { label: 'Solo esta cuota', value: 'one' },
        { label: 'Toda la compra (' + compra.length + ' cuotas)', value: 'all', danger: true },
        { label: 'Cancelar', value: null, cancel: true },
      ]);
      if (!v) return;
      if (v === 'all') ids = compra.map(g => g.id);
    } else {
      const v = await choose('¿Eliminar este gasto?', null, [
        { label: 'Eliminar', value: 'one', danger: true },
        { label: 'Cancelar', value: null, cancel: true },
      ]);
      if (!v) return;
    }
    try {
      Api.enqueue('deleteGastos', { ids });
    } catch (err) {
      console.error(err);
      return formError(errorText(err));
    }
    closeSheet();
    toast(ids.length > 1 ? ids.length + ' cuotas eliminadas' : 'Gasto eliminado');
  }

  // ---------------------------------------------------------------------------
  // Ajustes
  // ---------------------------------------------------------------------------

  function openSettings() {
    const cfg = Api.getConfig();
    const tree = L.categoryTree(state.data.categorias, true);
    const total = tree.reduce((s, c) => s + c.subs.reduce((a, x) => a + (x.presupuesto || 0), 0), 0);
    const snap = Api.snapshot();
    const html = `
      <div class="sheet-head">
        <span></span><h2>Ajustes</h2>
        <button type="button" class="link strong" data-action="s-close">Listo</button>
      </div>
      <div class="form">
        <div class="field">
          <div class="label">Este celular es de</div>
          <div class="seg" id="sPersona">${L.PERSONAS.map(p =>
            `<button type="button" data-action="s-persona" data-value="${p}" aria-pressed="${cfg.persona === p}">${p}</button>`).join('')}</div>
          <p class="hint">Se usa como "Pagó" por defecto al agregar gastos.</p>
        </div>
        <div class="field">
          <div class="label">Sincronización</div>
          <p class="hint">${Api.pendingCount() ? Api.pendingCount() + ' cambio(s) sin enviar. ' : 'Todo enviado. '}
            ${snap && snap.at ? 'Última actualización: ' + esc(new Date(snap.at).toLocaleString('es-CL')) + '.' : ''}</p>
          <button type="button" class="secondary-btn" data-action="sync">Sincronizar ahora</button>
        </div>
        <div class="field">
          <div class="label">Presupuesto mensual · total <span id="sBudgetTotal">${esc(fmt(total))}</span></div>
          ${tree.map(c => `
            <div class="budget-group">
              <div class="budget-cat">${esc(c.nombre)}</div>
              ${c.subs.map(s => `
                <label class="money-row"><span>${esc(s.subcategoria)}</span>
                  <span class="money-box">$<input class="money-input" data-budget="${esc(s.subId)}" inputmode="numeric" autocomplete="off"
                    value="${esc(L.formatThousands(s.presupuesto || 0))}"></span></label>`).join('')}
            </div>`).join('')}
          <button type="button" class="primary-btn" data-action="s-save-budgets">Guardar presupuestos</button>
          <p class="hint">Para agregar, renombrar o desactivar subcategorías, edita la hoja Categorias del Google Sheet (columna Activa = FALSE).</p>
        </div>
        <div class="field">
          <div class="label">Conexión</div>
          ${Api.DEMO
            ? '<p class="hint">Modo demo: los datos son inventados y no se guardan en ningún lado. <a href="./">Salir del modo demo</a></p>'
            : `<p class="hint">Conectado a la app web de Apps Script.</p>
               <button type="button" class="secondary-btn" data-action="s-reconnect">Cambiar URL o clave</button>
               <button type="button" class="danger-btn" data-action="s-logout">Desconectar este celular</button>`}
        </div>
        <p class="hint center">Gastos Hogar · v1</p>
      </div>`;
    openSheet(html, root => {
      root.addEventListener('input', e => {
        if (!e.target.matches('[data-budget]')) return;
        let t = 0;
        root.querySelectorAll('[data-budget]').forEach(i => { const n = L.parseMonto(i.value); t += isNaN(n) ? 0 : n; });
        $('#sBudgetTotal').textContent = fmt(t);
      });
    });
  }

  function saveBudgets() {
    const subs = L.subIndex(state.data.categorias);
    const items = [];
    for (const input of document.querySelectorAll('#sheetBody [data-budget]')) {
      const n = L.parseMonto(input.value);
      const presupuesto = isNaN(n) ? 0 : n;
      if (presupuesto > L.MAX_MONTO) { toast('Un presupuesto es demasiado grande.', 'error'); return; }
      const c = subs.get(input.dataset.budget);
      if (c && c.presupuesto !== presupuesto) items.push({ subId: c.subId, presupuesto });
    }
    if (!items.length) { toast('No hay cambios en los presupuestos'); return; }
    try {
      Api.enqueue('saveBudgets', { items });
      toast(items.length + ' presupuesto(s) actualizado(s)');
    } catch (err) {
      console.error(err);
      toast(errorText(err), 'error');
    }
  }

  async function logout() {
    const n = Api.pendingCount();
    const v = await choose('¿Desconectar este celular?', n
      ? 'Hay ' + n + ' cambio(s) sin enviar que se perderán.'
      : 'Se borran la clave y los datos guardados en este celular. Los datos del Google Sheet no se tocan.', [
      { label: 'Desconectar', value: true, danger: true },
      { label: 'Cancelar', value: null, cancel: true },
    ]);
    if (!v) return;
    Api.clearAll();
    closeSheet();
    renderSetup(null);
  }

  // ---------------------------------------------------------------------------
  // Configuración inicial
  // ---------------------------------------------------------------------------

  function renderSetup(prev) {
    $('#app').hidden = true;
    const s = $('#setup');
    s.hidden = false;
    let persona = prev && prev.persona ? prev.persona : '';
    s.innerHTML = `
      <form class="setup-card" id="setupForm" novalidate>
        <h1>Gastos Hogar</h1>
        <p class="muted">Configura este celular. Solo se hace una vez.</p>
        <label class="field"><span class="label">URL de la app web (Apps Script)</span>
          <input id="sUrl" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"
            placeholder="https://script.google.com/macros/s/…/exec" value="${prev ? esc(prev.url) : ''}"></label>
        <label class="field"><span class="label">Clave</span>
          <input id="sKey" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false"
            placeholder="${prev ? 'Deja en blanco para mantener la actual' : 'La APP_KEY del script'}"></label>
        <div class="field"><div class="label">¿Quién usa este celular?</div>
          <div class="seg" id="sWho">${L.PERSONAS.map(p =>
            `<button type="button" data-value="${p}" aria-pressed="${persona === p}">${p}</button>`).join('')}</div></div>
        <p class="form-error" id="sErr" role="alert"></p>
        <button type="submit" class="primary-btn" id="sGo">Conectar</button>
        ${prev ? '<button type="button" class="secondary-btn" id="sCancel">Cancelar</button>' : ''}
        <p class="hint center"><a href="?demo=1">Probar con datos de ejemplo</a></p>
      </form>`;
    $('#sWho').addEventListener('click', e => {
      const b = e.target.closest('[data-value]');
      if (!b) return;
      persona = b.dataset.value;
      setPressed($('#sWho'), persona);
    });
    const cancel = $('#sCancel');
    if (cancel) cancel.addEventListener('click', () => showApp());
    $('#setupForm').addEventListener('submit', async e => {
      e.preventDefault();
      const cfg = {
        url: $('#sUrl').value.trim(),
        key: $('#sKey').value || (prev ? prev.key : ''),
        persona,
      };
      const err = Api.validateConfig(cfg);
      const errBox = $('#sErr');
      if (err) { errBox.textContent = err; return; }
      const go = $('#sGo');
      go.disabled = true;
      go.textContent = 'Conectando…';
      errBox.textContent = '';
      try {
        await Api.connect(cfg);
        showApp();
        toast('Conectado. ¡Listo para registrar gastos!');
      } catch (ex) {
        console.error('Fallo al conectar', ex);
        errBox.textContent = ex instanceof Api.NetError
          ? 'No se pudo conectar. Revisa tu conexión a internet y la URL.'
          : ex.message;
      } finally {
        go.disabled = false;
        go.textContent = 'Conectar';
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Eventos
  // ---------------------------------------------------------------------------

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-action], [data-tab]');
    if (!t) return;
    if (t.dataset.tab) {
      state.tab = t.dataset.tab;
      renderAll();
      window.scrollTo(0, 0);
      return;
    }
    const v = t.dataset.value;
    switch (t.dataset.action) {
      case 'prev-month': state.mes = L.addMonths(state.mes, -1); renderAll(); break;
      case 'next-month': state.mes = L.addMonths(state.mes, 1); renderAll(); break;
      case 'this-month': state.mes = L.monthKey(new Date()); renderAll(); break;
      case 'toggle-cat': {
        const c = t.dataset.cat;
        if (state.expanded.has(c)) state.expanded.delete(c); else state.expanded.add(c);
        renderView();
        break;
      }
      case 'open-sub':
        state.mov = { cat: '', subId: t.dataset.sub, persona: '', q: '' };
        state.tab = 'movs';
        renderAll();
        window.scrollTo(0, 0);
        break;
      case 'clear-sub': state.mov.subId = ''; renderView(); break;
      case 'mov-persona': state.mov.persona = v; renderView(); break;
      case 'edit-gasto': {
        const g = state.data.gastos.find(x => x.id === t.dataset.id);
        if (g) openGastoForm(g);
        break;
      }
      case 'new-gasto': openGastoForm(null); break;
      case 'evo-goto': state.mes = t.dataset.mes; state.tab = 'mes'; renderAll(); window.scrollTo(0, 0); break;
      case 'open-settings': openSettings(); break;
      case 'sync': syncNow(true); break;
      case 'sheet-backdrop': closeSheet(); break;

      case 'f-cancel': closeSheet(); break;
      case 'f-save': saveForm(); break;
      case 'f-delete': deleteFromForm(); break;
      case 'f-tipo': form.devolucion = v === 'devolucion'; updateTipo(); break;
      case 'f-cat':
        if (form.cat !== v) { form.cat = v; form.subId = ''; }
        updateCats();
        break;
      case 'f-sub': form.subId = v; setPressed($('#fSubs'), v); break;
      case 'f-pago': form.pago = v; updatePago(); break;
      case 'f-mes':
        if (v === 'otro') { form.otroMes = true; updateMes(); $('#fMesOtro').focus(); }
        else { form.mes = v; form.mesManual = true; form.otroMes = false; updateMes(); }
        break;
      case 'f-cuotas':
        form.cuotas = Math.min(L.MAX_CUOTAS, Math.max(L.MIN_CUOTAS, form.cuotas + Number(t.dataset.delta)));
        updateCuotas();
        break;

      case 's-close': closeSheet(); break;
      case 's-persona': {
        const cfg = Api.getConfig();
        cfg.persona = v;
        Api.setConfig(cfg);
        setPressed($('#sPersona'), v);
        break;
      }
      case 's-save-budgets': saveBudgets(); break;
      case 's-reconnect': { const cfg = Api.getConfig(); closeSheet(); renderSetup(cfg); break; }
      case 's-logout': logout(); break;
      default: break;
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#sheet').hidden && $('#dialog').hidden) closeSheet();
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr[data-action]')) { e.preventDefault(); e.target.click(); }
  });

  document.addEventListener('input', e => {
    const t = e.target;
    if (t.matches('.money-input')) {
      const n = L.parseMonto(t.value);
      t.value = isNaN(n) ? '' : L.formatThousands(n);
    }
    if (t.id === 'fQ') {
      state.mov.q = t.value;
      $('#movList').innerHTML = movListHtml();
    }
  });

  document.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'fCat') { state.mov.cat = t.value; state.mov.subId = ''; renderView(); }
    if (t.id === 'evoSel') { state.evo = t.value; renderView(); }
    if (t.matches('[data-ingreso]')) saveIngreso(t);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
