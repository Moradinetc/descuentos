// Descargas de Excel — etcétera accesorios
// Entrega plantilla, errores y bitácora como una descarga HTTP normal (Content-Disposition),
// para que funcione aunque el navegador tenga extensiones que interceptan descargas.
// No consulta Odoo ni guarda nada: solo convierte a .xlsx los datos que manda la página.
//
// GET  /api/descarga?n=<nombre.xlsx>&d=<json en base64url>     (archivos chicos)
// POST /api/descarga  (formulario: n=<nombre.xlsx>, d=<json>)   (archivos grandes)
// d = { hojas: [ { n: "Nombre hoja", f: [[celdas], ...], c: [anchos] } ] }

const XLSX = require('xlsx');

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function leerParametros(req) {
  const q = req.query || {};
  if (req.method === 'GET') {
    const d = String(q.d || '');
    const json = Buffer.from(d.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return { n: q.n, json };
  }
  let b = req.body;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') b = Object.fromEntries(new URLSearchParams(b));
  b = b || {};
  return { n: b.n, json: b.d };
}

function nombreSeguro(n) {
  const limpio = String(n || 'archivo.xlsx').replace(/[^\w.\- áéíóúñÁÉÍÓÚÑ]/g, '').trim() || 'archivo.xlsx';
  return /\.xlsx$/i.test(limpio) ? limpio : limpio + '.xlsx';
}

module.exports = async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.statusCode = 405; return res.end('Método no permitido');
    }
    const { n, json } = leerParametros(req);
    const datos = JSON.parse(json || '{}');
    const hojas = Array.isArray(datos.hojas) ? datos.hojas.slice(0, 10) : [];
    if (!hojas.length) { res.statusCode = 400; return res.end('Sin datos para el archivo'); }

    const wb = XLSX.utils.book_new();
    hojas.forEach((h, i) => {
      const filas = Array.isArray(h.f) ? h.f.slice(0, 50000) : [];
      const ws = XLSX.utils.aoa_to_sheet(filas);
      if (Array.isArray(h.c)) ws['!cols'] = h.c.map(w => ({ wch: Number(w) || 12 }));
      const nombreHoja = String(h.n || 'Hoja ' + (i + 1)).replace(/[\\\/\?\*\[\]:]/g, '').slice(0, 31) || 'Hoja ' + (i + 1);
      XLSX.utils.book_append_sheet(wb, ws, nombreHoja);
    });
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true });

    const nombre = nombreSeguro(n);
    const ascii = nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '_');
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nombre)}`);
    res.setHeader('Content-Length', buf.length);
    res.setHeader('Cache-Control', 'no-store');
    res.end(buf);
  } catch (e) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('No se pudo generar el archivo: ' + e.message);
  }
};
