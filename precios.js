// ---------- MODO PRECIOS ----------
// Cambia el precio de venta (list_price, con IVA incluido) de productos en Odoo,
// seleccionándolos o subiendo un Excel (Referencia interna, Precio nuevo).
// Usa lo que ya define app.js: api, toast, esc, fmt$, etq, CFG, descargarXlsx.
"use strict";

const PRECIO_MAX = 100000;
const CAMBIO_GRANDE = 0.5; // avisar si sube o baja más de 50 %

const estadoP = {
  busqueda: { texto: '', offset: 0, limit: 100, total: 0, productos: [] },
  seleccion: new Map(),
  cambios: new Map(),     // id → { p, tecleado, origen }
  resultados: new Map(),  // id → resultado del servidor
  filtro: 'todos',
  bitacora: [],
};

// ---------- modo Descuentos / Precios ----------
document.querySelectorAll('.modos button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.modos button').forEach(x => x.setAttribute('aria-selected', x === b));
  for (const id of ['modoDesc', 'modoPrec']) document.getElementById(id).hidden = id !== b.dataset.modo;
  if (b.dataset.modo === 'modoPrec' && !$('#pUsuario').value) {
    try { $('#pUsuario').value = localStorage.getItem('desc_usuario') || ''; } catch (e) {}
  }
});

document.querySelectorAll('#modoPrec .pestanas button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#modoPrec .pestanas button').forEach(x => x.setAttribute('aria-selected', x === b));
  document.querySelectorAll('#modoPrec .vista').forEach(v => v.classList.toggle('activa', v.id === b.dataset.pv));
});

// ---------- utilidades de precio ----------
// "$1,299.00", "1299", 1299 → 1299 ; texto inválido → NaN
function leerPrecio(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(/\$|\s|mxn/gi, '');
  if (!s) return NaN;
  let t = s;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');      // 1,299.50
  else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');                // 1299,50
  if (!/^\d+(\.\d+)?$/.test(t)) return NaN;
  return parseFloat(t);
}
// hacia arriba al siguiente entero que termina en 9: 412.30 → 419, 409 → 409, 410 → 419
const terminacion9 = x => x <= 9 ? 9 : Math.ceil((x - 9) / 10) * 10 + 9;
const r2 = n => Math.round(n * 100) / 100;

function precioFinal(tecleado) {
  return $('#pRedondear').checked ? terminacion9(tecleado) : r2(tecleado);
}

function planearPrecio(p, tecleado) {
  if (!(tecleado > 0)) return { estado: 'error', tipo: 'error', msg: 'El precio debe ser mayor a 0' };
  if (tecleado > PRECIO_MAX) return { estado: 'error', tipo: 'error', msg: `Precio fuera de rango (máximo ${fmt$(PRECIO_MAX)})` };
  const nuevo = precioFinal(tecleado);
  const antes = r2(p.precio || 0);
  if (Math.abs(nuevo - antes) < 0.005) return { estado: 'sin_cambio', tipo: 'sin_cambio', nuevo, antes };
  const pct = antes > 0 ? (nuevo - antes) / antes : null;
  const plan = { estado: 'ok', tipo: nuevo > antes ? 'subir' : 'bajar', nuevo, antes, pct };
  const avisos = [];
  if (nuevo !== r2(tecleado)) avisos.push(`Redondeado de ${fmt$(tecleado)}`);
  if (pct != null && Math.abs(pct) > CAMBIO_GRANDE) avisos.push(`Cambio grande (${pct > 0 ? '+' : ''}${Math.round(pct * 100)} %): revísalo`);
  if (avisos.length) plan.msg = avisos.join(' · ');
  plan.grande = pct != null && Math.abs(pct) > CAMBIO_GRANDE;
  return plan;
}
const NOMBRE_TIPO_P = { subir: 'Sube', bajar: 'Baja', sin_cambio: 'Sin cambio', error: 'Error', verificado: 'Aplicado ✓' };
const pillP = { subir: 'p-activar', bajar: 'p-cambiar', sin_cambio: 'p-sin_cambio', error: 'p-error', verificado: 'p-verificado' };

// ---------- búsqueda y selección ----------
async function buscarP(offset = 0) {
  if (!CFG) return toast('Todavía no hay conexión con Odoo');
  const b = estadoP.busqueda;
  b.texto = $('#pQ').value.trim(); b.offset = offset;
  if (!b.texto) return toast('Escribe una referencia o parte del nombre');
  $('#pTbRes').innerHTML = '<tr><td colspan="5" class="vacio">Buscando…</td></tr>';
  try {
    const r = await api({ accion: 'buscar', texto: b.texto, offset, limit: b.limit });
    b.total = r.total; b.productos = r.productos;
    pintarResultadosP();
  } catch (e) {
    $('#pTbRes').innerHTML = `<tr><td colspan="5" class="vacio msg">${esc(e.message)}</td></tr>`;
  }
}
$('#pBtnBuscar').onclick = () => buscarP(0);
$('#pQ').addEventListener('keydown', e => { if (e.key === 'Enter') buscarP(0); });

function pintarResultadosP() {
  const b = estadoP.busqueda;
  if (!b.productos.length) {
    $('#pTbRes').innerHTML = '<tr><td colspan="5" class="vacio">No hay productos con ese criterio.</td></tr>';
  } else {
    $('#pTbRes').innerHTML = b.productos.map(p => {
      const s = estadoP.seleccion.has(p.id), en = estadoP.cambios.has(p.id);
      return `<tr class="${s ? 'sel' : ''}" data-id="${p.id}">
        <td><input type="checkbox" ${s ? 'checked' : ''} aria-label="Seleccionar ${esc(p.ref)}"></td>
        <td class="ref">${esc(p.ref || '—')}${en ? ' <span class="pill p-cambiar" title="Ya está en la lista de cambios">en lista</span>' : ''}</td>
        <td class="nom" title="${esc(p.nombre)}">${esc(p.nombre)}</td>
        <td class="num">${fmt$(p.precio)}</td>
        <td>${etq(p.actual)}</td></tr>`;
    }).join('');
  }
  const ini = b.total ? b.offset + 1 : 0, fin = b.offset + b.productos.length;
  $('#pInfoBusq').textContent = `${b.total.toLocaleString('es-MX')} productos · mostrando ${ini}–${fin}`;
  $('#pPaginacion').innerHTML = (b.offset > 0 ? `<button class="btn chico" id="pAnt2">Anteriores</button>` : '') +
    (fin < b.total ? `<button class="btn chico" id="pSig2">Siguientes ${b.limit}</button>` : '');
  if ($('#pAnt2')) $('#pAnt2').onclick = () => buscarP(Math.max(0, b.offset - b.limit));
  if ($('#pSig2')) $('#pSig2').onclick = () => buscarP(b.offset + b.limit);
  $('#pChkPagina').checked = b.productos.length > 0 && b.productos.every(p => estadoP.seleccion.has(p.id));
  pintarBarraP();
}

$('#pTbRes').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-id]'); if (!tr) return;
  const id = Number(tr.dataset.id);
  const p = estadoP.busqueda.productos.find(x => x.id === id);
  if (e.target.tagName !== 'INPUT') { const c = tr.querySelector('input'); c.checked = !c.checked; }
  if (tr.querySelector('input').checked) estadoP.seleccion.set(id, p); else estadoP.seleccion.delete(id);
  tr.classList.toggle('sel', estadoP.seleccion.has(id));
  $('#pChkPagina').checked = estadoP.busqueda.productos.every(x => estadoP.seleccion.has(x.id));
  pintarBarraP();
});
$('#pChkPagina').onchange = e => {
  for (const p of estadoP.busqueda.productos) e.target.checked ? estadoP.seleccion.set(p.id, p) : estadoP.seleccion.delete(p.id);
  pintarResultadosP();
};
$('#pBtnLimpiarSel').onclick = () => { estadoP.seleccion.clear(); pintarResultadosP(); };
$('#pBtnTodos').onclick = async () => {
  const b = estadoP.busqueda;
  if (b.total > 3000) return toast('Son más de 3,000 productos; afina la búsqueda o usa el Excel');
  $('#pBtnTodos').textContent = 'Cargando…';
  try {
    for (let off = 0; off < b.total; off += 500) {
      const r = await api({ accion: 'buscar', texto: b.texto, offset: off, limit: 500 });
      r.productos.forEach(p => estadoP.seleccion.set(p.id, p));
    }
  } catch (e) { toast(e.message); }
  $('#pBtnTodos').textContent = 'Seleccionar todos los resultados';
  pintarResultadosP();
};

function pintarBarraP() {
  const n = estadoP.seleccion.size;
  const v = leerPrecio($('#pPrecioBarra').value);
  const valido = v > 0 && v <= PRECIO_MAX;
  $('#pBarraSel').hidden = n === 0;
  $('#pNSel').textContent = `${n.toLocaleString('es-MX')} seleccionado${n === 1 ? '' : 's'}`;
  $('#pBtnTodos').hidden = !(estadoP.busqueda.total > estadoP.busqueda.productos.length);
  $('#pBtnAgregarSel').disabled = !valido || n === 0;
  if (valido) {
    const fin = precioFinal(v);
    $('#pBtnAgregarSel').textContent = `Poner ${fmt$(fin)} a ${n}`;
    $('#pHintBarra').textContent = fin !== r2(v) ? `Con el redondeo queda en ${fmt$(fin)}.` : 'Mismo precio para todos los seleccionados.';
  } else {
    $('#pBtnAgregarSel').textContent = 'Agregar a cambios';
    $('#pHintBarra').textContent = $('#pPrecioBarra').value.trim() ? 'Escribe un precio válido, ej. 399' : 'Mismo precio para todos los seleccionados.';
  }
}
$('#pPrecioBarra').addEventListener('input', pintarBarraP);
$('#pPrecioBarra').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('#pBtnAgregarSel').disabled) $('#pBtnAgregarSel').click(); });
$('#pBtnAgregarSel').onclick = () => {
  const v = leerPrecio($('#pPrecioBarra').value);
  let n = 0;
  for (const p of estadoP.seleccion.values()) { agregarCambioP(p, v, 'Selección'); n++; }
  estadoP.seleccion.clear();
  $('#pPrecioBarra').value = '';
  pintarResultadosP(); pintarCambiosP();
  toast(`${n} producto${n === 1 ? '' : 's'} agregado${n === 1 ? '' : 's'} a la lista`);
};

// ---------- Excel ----------
const pDrop = $('#pDrop');
['dragenter', 'dragover'].forEach(ev => pDrop.addEventListener(ev, e => { e.preventDefault(); pDrop.classList.add('encima'); }));
['dragleave', 'drop'].forEach(ev => pDrop.addEventListener(ev, e => { e.preventDefault(); pDrop.classList.remove('encima'); }));
pDrop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) leerExcelP(f); });
$('#pArchivo').onchange = e => { const f = e.target.files[0]; if (f) leerExcelP(f); e.target.value = ''; };

$('#pBtnPlantilla').onclick = () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([['Referencia interna', 'Precio nuevo'], ['CAP0082PN', 399], ['GK0192', 279], ['E4324BL', 349]]);
  ws['!cols'] = [{ wch: 22 }, { wch: 16 }];
  const nota = XLSX.utils.aoa_to_sheet([['Instrucciones'],
    ['Columna A: referencia interna del producto, tal como está en Odoo.'],
    ['Columna B: precio de venta nuevo CON IVA, en pesos. Ej. 399'],
    ['Si la app tiene activado el redondeo, el precio sube a la terminación en 9 (412 → 419).'],
    ['Para poner o quitar descuentos usa el modo Descuentos y su propia plantilla.']]);
  nota['!cols'] = [{ wch: 90 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Precios');
  XLSX.utils.book_append_sheet(wb, nota, 'Instrucciones');
  descargarXlsx(wb, 'plantilla_precios.xlsx');
};

function interpretarP(txt, raw) {
  const rx = { ref: /ref|c[oó]d|sku|clave|default|art[ií]culo|modelo/i, precio: /precio|price|nuevo|venta|\$/i };
  let iRef = 0, iPre = 1, inicio = 0;
  const h = (txt[0] || []).map(String);
  const r = h.findIndex(x => rx.ref.test(x)), d = h.findIndex(x => rx.precio.test(x) && !rx.ref.test(x));
  if (r >= 0 && d >= 0) { iRef = r; iPre = d; inicio = 1; }
  else if (h.length && !(leerPrecio(raw[0] && raw[0][1]) > 0)) inicio = 1; // la primera fila parece encabezado
  const filas = [];
  for (let i = inicio; i < txt.length; i++) {
    const ref = String(txt[i][iRef] ?? '').trim();
    if (!ref) continue;
    let pr = raw[i][iPre];
    if (typeof pr === 'string') pr = pr.trim();
    filas.push({ fila: i + 1, ref, precioRaw: pr });
  }
  return filas;
}

async function leerExcelP(file) {
  if (!CFG) return toast('Todavía no hay conexión con Odoo');
  const cont = $('#pResExcel');
  cont.innerHTML = '<p class="sub">Leyendo archivo…</p>';
  let filas;
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const txt = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    const raw = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    filas = interpretarP(txt, raw);
  } catch (e) {
    cont.innerHTML = `<div class="aviso err">No se pudo leer el archivo: ${esc(e.message)}</div>`; return;
  }
  if (!filas.length) { cont.innerHTML = '<div class="aviso err">El archivo no tiene filas con referencia.</div>'; return; }

  // 1. precio válido
  for (const f of filas) {
    const v = leerPrecio(f.precioRaw);
    if (f.precioRaw === '' || f.precioRaw == null) f.error = 'Falta el precio';
    else if (!(v > 0)) f.error = `"${f.precioRaw}" no es un precio válido`;
    else if (v > PRECIO_MAX) f.error = `Precio fuera de rango (máximo ${fmt$(PRECIO_MAX)})`;
    else f.precio = v;
  }
  // 2. referencias repetidas
  const porRef = new Map();
  for (const f of filas) { const k = f.ref.toUpperCase(); (porRef.get(k) || porRef.set(k, []).get(k)).push(f); }
  for (const lista of porRef.values()) {
    if (lista.length < 2) continue;
    const ps = new Set(lista.filter(f => f.precio).map(f => f.precio));
    if (ps.size > 1) lista.forEach(f => { if (!f.error) f.error = `Referencia repetida con precios distintos (${[...ps].map(fmt$).join(' / ')})`; });
    else lista.slice(1).forEach(f => { if (!f.error) f.duplicada = true; });
  }
  // 3. buscar en Odoo
  cont.innerHTML = `<p class="sub">Buscando ${porRef.size.toLocaleString('es-MX')} referencias en Odoo…</p>`;
  const refs = [...new Set(filas.filter(f => !f.duplicada).map(f => f.ref))];
  const res = {};
  try {
    for (let i = 0; i < refs.length; i += 1000) {
      const r = await api({ accion: 'resolver', refs: refs.slice(i, i + 1000) });
      Object.assign(res, r.resultado);
    }
  } catch (e) { cont.innerHTML = `<div class="aviso err">${esc(e.message)}</div>`; return; }
  const resU = new Map(Object.entries(res).map(([k, v]) => [k.toUpperCase(), v]));
  for (const f of filas) {
    if (f.duplicada) continue;
    const ps = resU.get(f.ref.toUpperCase()) || [];
    if (!ps.length) { if (!f.error) f.error = 'No existe en Odoo (o está archivado)'; continue; }
    if (ps.length > 1) { if (!f.error) f.error = `La referencia está en ${ps.length} productos distintos`; continue; }
    f.p = ps[0];
  }
  // 4. variantes del mismo producto con precios distintos (el precio es del producto, no de la variante)
  const porTmpl = new Map();
  for (const f of filas) if (f.p && !f.error) (porTmpl.get(f.p.id) || porTmpl.set(f.p.id, []).get(f.p.id)).push(f);
  for (const lista of porTmpl.values()) {
    const ps = new Set(lista.map(f => f.precio));
    if (ps.size > 1) lista.forEach(f => f.error = `Varias referencias son el mismo producto (${f.p.ref || f.p.nombre}) con precios distintos`);
    else lista.slice(1).forEach(f => f.duplicada = true);
  }
  // 5. plan
  for (const f of filas) if (f.p && !f.error && !f.duplicada) f.plan = planearPrecio(f.p, f.precio);
  pintarExcelP(filas, file.name);
}

function pintarExcelP(filas, nombre) {
  const validas = filas.filter(f => f.plan && f.plan.estado !== 'error');
  const errores = filas.filter(f => f.error || (f.plan && f.plan.estado === 'error'));
  const sinCambio = validas.filter(f => f.plan.estado === 'sin_cambio');
  const aplicables = validas.filter(f => f.plan.estado === 'ok');
  const grandes = aplicables.filter(f => f.plan.grande).length;
  const dup = filas.filter(f => f.duplicada).length;
  const cont = $('#pResExcel');
  cont.innerHTML = `
    <div class="fila"><b>${esc(nombre)}</b><span class="sub">${filas.length.toLocaleString('es-MX')} filas leídas</span></div>
    <div class="resumen">
      <div><b class="num">${aplicables.length}</b><span>con cambio de precio</span></div>
      <div><b class="num">${sinCambio.length}</b><span>ya tienen ese precio</span></div>
      <div><b class="num" style="color:${errores.length ? 'var(--err)' : 'inherit'}">${errores.length}</b><span>con error</span></div>
      <div><b class="num">${dup}</b><span>repetidas (se ignoran)</span></div>
    </div>
    ${grandes ? `<div class="aviso warn">${grandes} producto${grandes === 1 ? '' : 's'} cambia${grandes === 1 ? '' : 'n'} más de 50 %. Se marcan en la lista para que los revises antes de aplicar.</div>` : ''}
    ${errores.length ? `<div><div class="fila" style="margin-bottom:6px"><b>Filas con error</b><a class='ayuda' href='manual.html#precios-excel' target='_blank' rel='noopener' title='Por qué una fila tiene error' aria-label='Por qué una fila tiene error'>?</a><button class="btn chico" id="pBtnErrXlsx">Descargar errores</button></div>
    <div class="tabla-wrap" style="max-height:30vh"><table><thead><tr><th>Fila</th><th>Referencia</th><th>Precio</th><th>Problema</th></tr></thead><tbody>
    ${errores.map(f => `<tr><td class="num">${f.fila}</td><td class="ref">${esc(f.ref)}</td><td>${esc(f.precioRaw)}</td><td class="msg">${esc(f.error || f.plan.msg)}</td></tr>`).join('')}
    </tbody></table></div></div>` : '<div class="aviso" style="background:var(--ok-bg);color:var(--ok)">Todas las referencias existen y los precios son válidos.</div>'}
    <div class="fila"><button class="btn prim" id="pBtnAgregarExcel" ${aplicables.length ? '' : 'disabled'}>Agregar ${aplicables.length} a cambios</button>
    ${errores.length ? '<span class="sub">Las filas con error no se agregan.</span>' : ''}</div>`;
  if ($('#pBtnAgregarExcel')) $('#pBtnAgregarExcel').onclick = () => {
    aplicables.forEach(f => agregarCambioP(f.p, f.precio, 'Excel fila ' + f.fila));
    pintarCambiosP(); toast(`${aplicables.length} productos agregados a la lista`);
    $('#pBtnAgregarExcel').disabled = true; $('#pBtnAgregarExcel').textContent = 'Agregados';
  };
  if ($('#pBtnErrXlsx')) $('#pBtnErrXlsx').onclick = () => {
    const ws = XLSX.utils.aoa_to_sheet([['Fila', 'Referencia interna', 'Precio', 'Problema'], ...errores.map(f => [f.fila, f.ref, f.precioRaw, f.error || f.plan.msg])]);
    ws['!cols'] = [{ wch: 6 }, { wch: 22 }, { wch: 14 }, { wch: 70 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Errores');
    descargarXlsx(wb, 'errores_precios.xlsx');
  };
}

// ---------- lista de cambios ----------
function agregarCambioP(p, tecleado, origen) {
  estadoP.resultados.delete(p.id);
  estadoP.cambios.set(p.id, { p, tecleado, origen });
}
// el plan se recalcula al pintar, para que el interruptor de redondeo afecte a toda la lista
const planDe = c => planearPrecio(c.p, c.tecleado);

function estadoFilaP(c, plan) {
  const r = estadoP.resultados.get(c.p.id);
  if (r) return r.estado === 'verificado' ? 'verificado' : (r.estado === 'sin_cambio' ? 'sin_cambio' : 'error');
  return plan.estado === 'error' ? 'error' : plan.tipo;
}

function pintarCambiosP() {
  const lista = [...estadoP.cambios.values()].map(c => ({ c, plan: planDe(c) }));
  const cuenta = {};
  lista.forEach(x => { const k = estadoFilaP(x.c, x.plan); cuenta[k] = (cuenta[k] || 0) + 1; });
  const pend = lista.filter(x => !estadoP.resultados.has(x.c.p.id) && x.plan.estado === 'ok');
  $('#pCuenta').textContent = lista.length ? `${lista.length.toLocaleString('es-MX')} productos` : 'Vacío';
  $('#pBtnVaciar').hidden = !lista.length;
  $('#pBtnAplicar').disabled = !pend.length;
  $('#pBtnAplicar').textContent = pend.length ? `Aplicar ${pend.length.toLocaleString('es-MX')} precios en Odoo` : 'Aplicar precios en Odoo';
  $('#pGrpBitacora').hidden = !estadoP.bitacora.length;

  const orden = ['todos', 'subir', 'bajar', 'sin_cambio', 'error', 'verificado'];
  $('#pFiltros').innerHTML = lista.length ? orden.filter(k => k === 'todos' || cuenta[k]).map(k =>
    `<button aria-pressed="${estadoP.filtro === k}" data-f="${k}">${k === 'todos' ? 'Todos' : NOMBRE_TIPO_P[k]} <span class="num">${k === 'todos' ? lista.length : cuenta[k]}</span></button>`).join('') : '';
  if (estadoP.filtro !== 'todos' && !cuenta[estadoP.filtro]) estadoP.filtro = 'todos';

  if (!lista.length) { $('#pTbCambios').innerHTML = '<tr><td colspan="6" class="vacio">Agrega productos desde la búsqueda o sube un Excel.</td></tr>'; return; }
  const vis = lista.filter(x => estadoP.filtro === 'todos' || estadoFilaP(x.c, x.plan) === estadoP.filtro);
  const MAX = 800;
  $('#pTbCambios').innerHTML = vis.slice(0, MAX).map(({ c, plan }) => {
    const r = estadoP.resultados.get(c.p.id), k = estadoFilaP(c, plan);
    const antes = r && r.antes != null ? r.antes : plan.antes;
    const nuevo = r && r.nuevo != null ? r.nuevo : plan.nuevo;
    const msg = (r && r.msg) || plan.msg || '';
    const pct = antes > 0 && nuevo != null ? (nuevo - antes) / antes : null;
    const cambio = nuevo != null && antes != null && k !== 'error'
      ? `<span class="${nuevo > antes ? 'sube' : (nuevo < antes ? 'baja' : '')}">${nuevo > antes ? '+' : ''}${fmt$(nuevo - antes).replace('$-', '-$')}${pct != null && pct !== 0 ? ` <span class="sub">(${pct > 0 ? '+' : ''}${(pct * 100).toFixed(1)} %)</span>` : ''}</span>` : '';
    return `<tr data-id="${c.p.id}" class="${plan.grande && k !== 'verificado' ? 'fila-alerta' : ''}">
      <td class="ref">${esc(c.p.ref || '—')}</td>
      <td class="nom" title="${esc(c.p.nombre)}">${esc(c.p.nombre)}<div class="msg gris">${esc(c.origen)}${c.p.actual && c.p.actual !== SIN ? ` · con descuento ${esc(c.p.actual)}` : ''}</div></td>
      <td class="num" style="white-space:nowrap">${fmt$(antes)}<span class="flecha">→</span><b>${nuevo != null ? fmt$(nuevo) : '—'}</b></td>
      <td class="num" style="white-space:nowrap">${cambio}</td>
      <td><span class="pill ${pillP[k]}">${NOMBRE_TIPO_P[k]}</span>${msg ? `<div class="msg ${plan.grande || k === 'error' ? '' : 'gris'}">${esc(msg)}</div>` : ''}</td>
      <td><button class="x" title="Quitar de la lista" aria-label="Quitar ${esc(c.p.ref)} de la lista">×</button></td></tr>`;
  }).join('') + (vis.length > MAX ? `<tr><td colspan="6" class="vacio">Mostrando ${MAX} de ${vis.length}. Usa los filtros para ver el resto.</td></tr>` : '');
}
$('#pFiltros').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; estadoP.filtro = b.dataset.f; pintarCambiosP(); });
$('#pTbCambios').addEventListener('click', e => {
  if (!e.target.classList.contains('x')) return;
  const id = Number(e.target.closest('tr').dataset.id);
  estadoP.cambios.delete(id); estadoP.resultados.delete(id); pintarCambiosP();
  if (estadoP.busqueda.productos.length) pintarResultadosP();
});
$('#pBtnVaciar').onclick = () => {
  if (!confirm('¿Vaciar toda la lista de cambios de precio?')) return;
  estadoP.cambios.clear(); estadoP.resultados.clear(); pintarCambiosP();
  if (estadoP.busqueda.productos.length) pintarResultadosP();
};
$('#pRedondear').onchange = () => { pintarCambiosP(); pintarBarraP(); };
$('#pUsuario').onchange = () => { try { localStorage.setItem('desc_usuario', $('#pUsuario').value.trim()); } catch (e) {} };

// ---------- aplicar ----------
const pendientesP = () => [...estadoP.cambios.values()]
  .map(c => ({ c, plan: planDe(c) }))
  .filter(x => !estadoP.resultados.has(x.c.p.id) && x.plan.estado === 'ok');

$('#pBtnAplicar').onclick = () => {
  const pend = pendientesP();
  if (!$('#pUsuario').value.trim()) { $('#pUsuario').focus(); return toast('Escribe tu nombre en "Aplicado por"'); }
  const suben = pend.filter(x => x.plan.tipo === 'subir').length, bajan = pend.length - suben;
  const grandes = pend.filter(x => x.plan.grande).length;
  const errores = [...estadoP.cambios.values()].filter(c => planDe(c).estado === 'error').length;
  $('#pResumenConf').innerHTML = `<table>
    ${suben ? `<tr><td>Suben de precio</td><td class="num">${suben}</td></tr>` : ''}
    ${bajan ? `<tr><td>Bajan de precio</td><td class="num">${bajan}</td></tr>` : ''}
    <tr><td style="border-top:1px solid var(--linea);padding-top:6px">Total a cambiar</td><td class="num" style="border-top:1px solid var(--linea);padding-top:6px">${pend.length}</td></tr></table>`;
  $('#pNotaConf').textContent = 'Se cambia el precio de venta con IVA en Odoo; se refleja en todas las sucursales que usan la lista de precios Predeterminado.' +
    (grandes ? ` ${grandes} cambia${grandes === 1 ? '' : 'n'} más de 50 %.` : '') +
    (errores ? ` ${errores} con error no se tocan.` : '');
  $('#pDlgConfirmar').showModal();
};
$('#pBtnCancelarConf').onclick = () => $('#pDlgConfirmar').close();
$('#pBtnSiConf').onclick = async () => {
  $('#pDlgConfirmar').close();
  const pend = pendientesP();
  const usuario = $('#pUsuario').value.trim();
  const redondeo = $('#pRedondear').checked ? 'Terminación en 9' : 'Sin redondeo';
  const barra = $('#pProgreso'); barra.hidden = false;
  $('#pBtnAplicar').disabled = true; $('#pBtnAplicar').textContent = 'Aplicando…';
  let hechos = 0, ok = 0, mal = 0;
  const LOTE = 150;
  for (let i = 0; i < pend.length; i += LOTE) {
    const lote = pend.slice(i, i + LOTE);
    try {
      const r = await api({ accion: 'aplicarPrecios', cambios: lote.map(x => ({ id: x.c.p.id, precio: x.plan.nuevo })) });
      for (const { c, plan } of lote) {
        const res = r.resultados[c.p.id] || { estado: 'error', msg: 'Sin respuesta para este producto' };
        estadoP.resultados.set(c.p.id, res);
        if (res.estado === 'verificado') ok++; else if (res.estado !== 'sin_cambio') mal++;
        const antes = res.antes != null ? res.antes : plan.antes, nuevo = res.nuevo != null ? res.nuevo : plan.nuevo;
        estadoP.bitacora.push([new Date().toLocaleString('es-MX'), usuario, c.p.ref, c.p.nombre, antes, nuevo, r2(nuevo - antes),
          antes > 0 ? r2((nuevo - antes) / antes * 100) : '', c.tecleado, redondeo,
          res.estado === 'verificado' ? 'Aplicado y verificado' : (res.estado === 'sin_cambio' ? 'Sin cambio' : 'Error'), res.msg || '', c.origen]);
        if (res.despues) c.p = res.despues;
      }
    } catch (e) {
      for (const { c } of lote) { estadoP.resultados.set(c.p.id, { estado: 'error', msg: e.message }); mal++; }
    }
    hechos += lote.length;
    barra.firstElementChild.style.width = (hechos / pend.length * 100) + '%';
    pintarCambiosP();
  }
  setTimeout(() => { barra.hidden = true; barra.firstElementChild.style.width = 0; }, 800);
  pintarCambiosP();
  toast(mal ? `${ok} precios cambiados y verificados · ${mal} con error (filtra “Error” para verlos)` : `${ok} precios cambiados y verificados en Odoo`, 6000);
};

$('#pBtnBitacora').onclick = () => {
  const ws = XLSX.utils.aoa_to_sheet([['Fecha y hora', 'Aplicado por', 'Referencia', 'Producto', 'Precio antes', 'Precio nuevo', 'Diferencia $', 'Diferencia %', 'Precio escrito por el usuario', 'Redondeo', 'Resultado', 'Mensaje', 'Origen'], ...estadoP.bitacora]);
  ws['!cols'] = [{ wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 36 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 20 }, { wch: 50 }, { wch: 16 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Bitácora precios');
  descargarXlsx(wb, 'bitacora_precios.xlsx');
};
