/*
 * Gráfico de columnas (gasto por mes) con línea de presupuesto, en SVG sin librerías.
 * Specs: columnas <= 24px con punta redondeada 4px y base recta, grilla hairline sólida,
 * línea de referencia punteada 1.5px en tinta secundaria con nombre y monto,
 * tooltip por columna (hover, foco y toque) y etiqueta directa solo en el mes seleccionado.
 * Los textos se insertan con textContent (nunca innerHTML).
 */
(function (root) {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const H = 240;               // alto total, incluye la banda del eje X
  const M = { top: 26, right: 8, bottom: 26, left: 52 };
  const BAR_MAX = 24;
  const R = 4;

  function el(name, attrs, parent) {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }

  /** Path de columna: punta redondeada, base recta sobre y0. */
  function barPath(x, w, y0, y1) {
    const up = y1 < y0;
    const h = Math.abs(y0 - y1);
    const r = Math.min(R, h, w / 2);
    if (h === 0) return '';
    if (up) {
      return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
    }
    return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
  }

  /**
   * opts: { meses: [{ mes, gastado, conDatos }], presupuesto, seleccionado, onSelect(mes),
   *         fmt(n), fmtCompact(n), label(mes), short(mes) }
   */
  function render(container, opts) {
    container.textContent = '';
    container.classList.add('chart');
    const W = Math.max(280, container.clientWidth || 320);
    const pw = W - M.left - M.right;
    const ph = H - M.top - M.bottom;
    const n = opts.meses.length;
    const band = pw / n;
    const bw = Math.min(BAR_MAX, Math.max(6, band * 0.62));

    const values = opts.meses.map(d => d.gastado);
    let max = Math.max(0, opts.presupuesto || 0, ...values);
    let min = Math.min(0, ...values);
    if (max === 0 && min === 0) max = 1;
    const step = niceStep((max - min) / 4);
    max = Math.ceil(max * 1.06 / step) * step;
    min = Math.floor(min / step) * step;
    const y = v => M.top + ph - ((v - min) / (max - min)) * ph;
    const y0 = y(0);

    const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': 'Gasto por mes' }, container);

    // Grilla y eje Y
    const grid = el('g', { class: 'grid' }, svg);
    for (let v = min; v <= max + step / 2; v += step) {
      const yy = Math.round(y(v)) + 0.5;
      el('line', { x1: M.left, x2: W - M.right, y1: yy, y2: yy, class: v === 0 ? 'baseline' : 'gridline' }, grid);
      const t = el('text', { x: M.left - 6, y: yy + 4, class: 'tick', 'text-anchor': 'end' }, grid);
      t.textContent = opts.fmtCompact(v);
    }

    // Columnas
    const bars = el('g', { class: 'bars' }, svg);
    const marks = [];
    opts.meses.forEach((d, i) => {
      const cx = M.left + band * i + band / 2;
      const p = el('path', { d: barPath(cx - bw / 2, bw, y0, y(d.gastado)), class: 'bar' }, bars);
      marks.push(p);
      const t = el('text', { x: cx, y: H - 8, class: 'tick' + (d.mes === opts.seleccionado ? ' tick-strong' : ''), 'text-anchor': 'middle' }, svg);
      t.textContent = opts.short(d.mes);
    });

    // Línea de presupuesto (sobre las columnas), con su nombre y monto al final
    let refY = null;
    if (opts.presupuesto > 0) {
      const yy = Math.round(y(opts.presupuesto)) + 0.5;
      refY = yy - 6;
      el('line', { x1: M.left, x2: W - M.right, y1: yy, y2: yy, class: 'refline' }, svg);
      const t = el('text', { x: W - M.right, y: refY, class: 'reflabel', 'text-anchor': 'end' }, svg);
      t.textContent = 'Presupuesto ' + opts.fmt(opts.presupuesto);
    }

    // Etiqueta directa solo en el mes seleccionado, centrada sobre su columna y sin salirse del gráfico.
    // Si choca con la etiqueta del presupuesto se omite (el valor sigue en el tooltip y en la tabla).
    const si = opts.meses.findIndex(d => d.mes === opts.seleccionado);
    if (si >= 0 && opts.meses[si].gastado !== 0) {
      const d = opts.meses[si];
      const text = opts.fmtCompact(d.gastado);
      const half = text.length * 3.4;
      const cx = Math.min(Math.max(M.left + band * si + band / 2, M.left + half), W - half);
      const yy = Math.max(12, d.gastado > 0 ? y(d.gastado) - 6 : y(d.gastado) + 14);
      const chocaRef = refY !== null && Math.abs(yy - refY) < 14 && cx + half > W - M.right - 130;
      // ¿La etiqueta invade una columna vecina más alta que la línea base del texto?
      const chocaVecina = [si - 1, si + 1].some(j => {
        if (j < 0 || j >= n) return false;
        const vx = M.left + band * j + band / 2;
        const solapaX = Math.abs(vx - cx) < half + bw / 2;
        return solapaX && y(opts.meses[j].gastado) < yy + 2 && opts.meses[j].gastado > 0;
      });
      if (!chocaRef && !chocaVecina) {
        const t = el('text', { x: cx, y: yy, class: 'caplabel', 'text-anchor': 'middle' }, svg);
        t.textContent = text;
      }
    }

    // Tooltip y zonas de toque (banda completa, más grande que la marca)
    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.hidden = true;
    container.appendChild(tip);
    let active = -1;

    function show(i) {
      if (active >= 0) marks[active].classList.remove('hover');
      active = i;
      marks[i].classList.add('hover');
      const d = opts.meses[i];
      tip.textContent = '';
      const v = document.createElement('strong');
      v.textContent = d.conDatos || d.gastado ? opts.fmt(d.gastado) : 'Sin registros';
      const l = document.createElement('span');
      l.textContent = opts.label(d.mes);
      tip.append(v, l);
      if (opts.presupuesto > 0 && (d.conDatos || d.gastado)) {
        const diff = opts.presupuesto - d.gastado;
        const s = document.createElement('span');
        s.textContent = diff >= 0 ? 'Bajo presupuesto por ' + opts.fmt(diff) : 'Sobre presupuesto por ' + opts.fmt(-diff);
        tip.appendChild(s);
      }
      if (opts.onSelect) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'link';
        b.textContent = 'Ver mes →';
        b.addEventListener('click', () => opts.onSelect(d.mes));
        tip.appendChild(b);
      }
      tip.hidden = false;
      const cx = M.left + band * i + band / 2;
      const tw = tip.offsetWidth;
      tip.style.left = Math.min(Math.max(4, cx - tw / 2), W - tw - 4) + 'px';
      tip.style.top = '4px';
    }

    function hide() {
      if (active >= 0) marks[active].classList.remove('hover');
      active = -1;
      tip.hidden = true;
    }

    const hits = el('g', { class: 'hits' }, svg);
    opts.meses.forEach((d, i) => {
      const r = el('rect', {
        x: M.left + band * i, y: M.top, width: band, height: ph, fill: 'transparent', tabindex: 0,
        role: 'button', 'aria-label': opts.label(d.mes) + ': ' + opts.fmt(d.gastado),
      }, hits);
      r.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') show(i); });
      r.addEventListener('click', () => show(i));
      r.addEventListener('focus', () => show(i));
      r.addEventListener('keydown', e => {
        if ((e.key === 'Enter' || e.key === ' ') && opts.onSelect) { e.preventDefault(); opts.onSelect(d.mes); }
        if (e.key === 'Escape') hide();
      });
    });
    svg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  }

  root.Chart = { render };
})(window);
