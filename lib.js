'use strict';
/* Funciones puras de Tickets Asisval (sin DOM): esquema de hojas, PDF, normalización, duplicados. */
(function () {
  const PEND = '[PENDIENTE]';

  const KINDS = {
    factura: {
      label: 'Factura / ticket',
      sheet: 'Facturas',
      tag: 'FACT',
      cols: ['Código', 'Fecha', 'Proveedor', 'NIF', 'Nº factura', 'Base imponible', 'IVA', 'Total', 'Forma de pago',
        'Obra / Expediente', 'Descripción', 'PDF documento', 'PDF justificante tarjeta', 'Tramitado', 'Alta',
        'Estado modificado', 'ID PDF', 'ID PDF tarjeta'],
      idx: { id: 0, fecha: 1, proveedor: 2, nif: 3, numero: 4, base: 5, iva: 6, total: 7, pago: 8, obra: 9, desc: 10,
        link: 11, linkCard: 12, estado: 13, alta: 14, estMod: 15, pdfId: 16, cardId: 17 },
      hidden: [16, 17], money: [5, 6, 7], widths: { 2: 200, 9: 170, 10: 240 },
      stateLabel: 'Tramitado', stateDone: 'Tramitada',
      fields: [
        { k: 'fecha', l: 'Fecha', t: 'date', pend: 1 },
        { k: 'proveedor', l: 'Proveedor', pend: 1 },
        { k: 'nif', l: 'NIF', pend: 1 },
        { k: 'numero', l: 'Nº factura / ticket', pend: 1 },
        { k: 'base', l: 'Base imponible', t: 'num', pend: 1 },
        { k: 'iva', l: 'IVA (importe)', t: 'num', pend: 1 },
        { k: 'total', l: 'Total', t: 'num', pend: 1 },
        { k: 'pago', l: 'Forma de pago', t: 'pago', pend: 1 },
        { k: 'obra', l: 'Obra / Expediente', pend: 1 },
        { k: 'desc', l: 'Descripción (opcional)' }
      ]
    },
    albaran: {
      label: 'Albarán',
      sheet: 'Albaranes',
      tag: 'ALB',
      cols: ['Código', 'Fecha', 'Proveedor', 'Nº albarán', 'Descripción material', 'Unidades', 'Importe',
        'Obra / Expediente', 'Factura vinculada', 'PDF albarán', 'Facturado', 'Alta', 'Estado modificado', 'ID PDF'],
      idx: { id: 0, fecha: 1, proveedor: 2, numero: 3, desc: 4, unidades: 5, importe: 6, obra: 7, facturaVinc: 8,
        link: 9, estado: 10, alta: 11, estMod: 12, pdfId: 13 },
      hidden: [13], money: [6], widths: { 2: 200, 4: 260, 7: 170 },
      stateLabel: 'Facturado', stateDone: 'Facturado',
      fields: [
        { k: 'fecha', l: 'Fecha', t: 'date', pend: 1 },
        { k: 'proveedor', l: 'Proveedor', pend: 1 },
        { k: 'numero', l: 'Nº albarán', pend: 1 },
        { k: 'desc', l: 'Descripción del material', pend: 1 },
        { k: 'unidades', l: 'Unidades (si constan)' },
        { k: 'importe', l: 'Importe (si consta)', t: 'num' },
        { k: 'obra', l: 'Obra / Expediente', pend: 1 },
        { k: 'facturaVinc', l: 'Factura vinculada (próximamente)', disabled: 1 }
      ]
    }
  };

  KINDS.emitida = {
    label: 'Factura emitida', sheet: 'Facturas emitidas', tag: 'EMIT',
    cols: ['Código', 'Fecha', 'Cliente', 'Obra / Reparación', 'Nº factura', 'Importe total', 'Cobrado', 'Pendiente de cobrar', 'Notas',
      'Factura', 'Cobrada', 'Alta', 'Estado modificado', 'ID PDF'],
    idx: { id: 0, fecha: 1, proveedor: 2, reparacion: 3, numero: 4, total: 5, cobrado: 6, saldo: 7, desc: 8, link: 9, estado: 10, alta: 11, estMod: 12, pdfId: 13 },
    hidden: [13], money: [5, 6, 7], widths: { 2: 220, 3: 220, 7: 150, 8: 200 },
    stateLabel: 'Cobrada', stateDone: 'Cobrada',
    fields: [
      { k: 'proveedor', l: 'Cliente / Comunidad', pend: 1 },
      { k: 'reparacion', l: 'Obra / Tipo de reparación', pend: 1 },
      { k: 'numero', l: 'Nº factura', pend: 1 },
      { k: 'total', l: 'Importe total', t: 'num', pend: 1 },
      { k: 'fecha', l: 'Fecha', t: 'date', pend: 1 },
      { k: 'desc', l: 'Notas' }
    ]
  };
  KINDS.cheque = {
    label: 'Cheque', sheet: 'Cobros cheques', tag: 'CHEQUE',
    cols: ['Código', 'Fecha', 'Cliente', 'Obra / Reparación', 'Factura emitida', 'Total a cobrar', 'Importe cheque', 'Pendiente de cobrar', 'Tipo de pago',
      'Nº cheque', 'Banco', 'Notas', 'Foto cheque', 'Ingresado', 'Alta', 'Estado modificado', 'ID PDF', 'ID deuda', 'Foto factura', 'ID PDF factura'],
    idx: { id: 0, fecha: 1, proveedor: 2, reparacion: 3, factura: 4, total: 5, importe: 6, saldo: 7, tipo: 8, numero: 9, banco: 10, desc: 11,
      link: 12, estado: 13, alta: 14, estMod: 15, pdfId: 16, deuda: 17, linkCard: 18, cardId: 19 },
    hidden: [16, 17, 19], money: [5, 6, 7], widths: { 2: 220, 3: 220, 4: 120, 7: 150, 11: 200 },
    stateLabel: 'Ingresado', stateDone: 'Ingresado',
    fields: [
      { k: 'deuda', l: 'Factura o deuda pendiente', t: 'deuda' },
      { k: 'proveedor', l: 'Cliente / Comunidad', pend: 1 },
      { k: 'reparacion', l: 'Obra / Tipo de reparación', pend: 1 },
      { k: 'total', l: 'Importe total de la factura', t: 'num', pend: 1 },
      { k: 'tipo', l: 'Tipo de pago', t: 'sel', opts: ['Total', 'Parcial'], pend: 1 },
      { k: 'importe', l: 'Importe de este cheque', t: 'num', pend: 1 },
      { k: 'fecha', l: 'Fecha del cheque', t: 'date', pend: 1 },
      { k: 'numero', l: 'Nº cheque', pend: 1 },
      { k: 'banco', l: 'Banco' },
      { k: 'desc', l: 'Notas' }
    ]
  };

  // Deudas: facturas emitidas y cobros sin factura, con lo cobrado y lo pendiente.
  function debts(rows, exceptId, invoices = []) {
    const m = new Map(), round = (n) => Math.round(n * 100) / 100;
    for (const f of invoices) {
      const total = Number(f.total) || 0;
      m.set(f.id, { id: f.id, proveedor: f.proveedor, reparacion: f.reparacion, total, cobrado: 0, pendiente: total, pdfId: f.pdfId });
    }
    for (const r of rows) {
      if (r.id === exceptId) continue;
      const k = r.deuda || r.id;
      const d = m.get(k) || { id: k, proveedor: r.proveedor, reparacion: r.reparacion, total: Number(r.total) || 0, cobrado: 0 };
      d.cobrado = round(d.cobrado + (Number(r.importe) || 0));
      d.pendiente = round(d.total - d.cobrado);
      m.set(k, d);
    }
    return [...m.values()];
  }

  /* ---------- fechas y números ---------- */
  const pad = (n) => String(n).padStart(2, '0');

  function normDate(v) {
    if (v == null) return '';
    const s = String(v).trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    let y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/.exec(s);
      if (!m) return '';
      d = +m[1]; mo = +m[2]; y = +m[3];
      if (y < 100) y += 2000;
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return '';
    return `${y}-${pad(mo)}-${pad(d)}`;
  }
  const isoToEs = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const esToIso = (s) => normDate(s);
  const serialToIso = (n) => new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
  // número de serie de Sheets en hora local del dispositivo
  const dateToSerial = (ms = Date.now(), tzOffsetMin = new Date().getTimezoneOffset()) =>
    Math.round(((ms - tzOffsetMin * 60000) / 86400000 + 25569) * 100000) / 100000;

  function normNum(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'number') return isFinite(v) ? String(Math.round(v * 100) / 100) : '';
    let s = String(v).replace(/[^\d,.\-]/g, '');
    if (!/\d/.test(s)) return '';
    const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
    if (lc > -1 && ld > -1) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (lc > -1) s = s.replace(/,/g, '.');
    else if (ld > -1 && ((s.match(/\./g) || []).length > 1 || /^-?[1-9]\d{0,2}\.\d{3}$/.test(s))) s = s.replace(/\./g, '');
    const n = Number(s);
    return isFinite(n) ? String(Math.round(n * 100) / 100) : '';
  }
  const fmtMoney = (v) => (v === '' || v == null || isNaN(Number(v))) ? '' :
    Number(v).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const fmtDate = (iso) => isoToEs(iso);

  const normKey = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

  /* ---------- filas de la hoja <-> registros ---------- */
  function toRow(kind, r) {
    const K = KINDS[kind], I = K.idx, row = new Array(K.cols.length).fill('');
    for (const f of K.fields) {
      const v = r[f.k], i = I[f.k];
      if (f.t === 'date') row[i] = v ? isoToEs(v) : (f.pend ? PEND : '');
      else if (f.t === 'num') row[i] = (v === '' || v == null || isNaN(Number(v))) ? (f.pend ? PEND : '') : Number(v);
      else { const s = String(v == null ? '' : v).trim(); row[i] = s ? "'" + s : (f.pend ? PEND : ''); }
    }
    row[I.id] = r.id;
    const url = (id) => `https://drive.google.com/file/d/${id}/view`;
    if (r.pdfId) row[I.link] = `=HYPERLINK("${url(r.pdfId)}";"Ver PDF")`;
    if (I.linkCard != null && r.cardId) row[I.linkCard] = `=HYPERLINK("${url(r.cardId)}";"${kind === 'cheque' ? 'Ver factura' : 'Ver justificante'}")`;
    row[I.estado] = !!r.estado;
    row[I.alta] = r.alta === '' || r.alta == null ? '' : r.alta;
    row[I.estMod] = r.estMod === '' || r.estMod == null ? '' : r.estMod;
    row[I.pdfId] = r.pdfId || '';
    if (kind === 'emitida') {
      row[I.cobrado] = Number(r.cobrado) || 0;
      row[I.saldo] = Number(r.total) ? Math.round((Number(r.total) - row[I.cobrado]) * 100) / 100 : PEND;
    }
    if (kind === 'cheque') {
      row[I.factura] = r.factura || 'Sin factura';
      row[I.deuda] = r.deuda || r.id;
      const col = (i) => `${String.fromCharCode(65 + i)}:${String.fromCharCode(65 + i)}`, me = (i) => `INDEX(${col(i)};ROW())`;
      // sin referencias a la fila: la fórmula sigue valiendo al ordenar la hoja
      row[I.saldo] = `=ROUND(${me(I.total)}-SUMIF(${col(I.deuda)};${me(I.deuda)};${col(I.importe)});2)`;
    }
    if (I.cardId != null) row[I.cardId] = r.cardId || '';
    return row;
  }

  function fromRow(kind, row) {
    const K = KINDS[kind], I = K.idx, r = {};
    const g = (i) => (row[i] === undefined || row[i] === null ? '' : row[i]);
    for (const f of K.fields) {
      const v = g(I[f.k]);
      if (f.t === 'date') r[f.k] = typeof v === 'number' ? serialToIso(v) : (v === PEND ? '' : esToIso(v));
      else if (f.t === 'num') r[f.k] = typeof v === 'number' ? String(v) : '';
      else r[f.k] = v === PEND ? '' : String(v);
    }
    r.id = String(g(I.id));
    r.pdfId = String(g(I.pdfId));
    if (kind === 'cheque') { r.deuda = String(g(I.deuda)) || r.id; r.factura = String(g(I.factura)); }
    if (kind === 'emitida') r.cobrado = Number(g(I.cobrado)) || 0;
    r.cardId = I.cardId != null ? String(g(I.cardId)) : '';
    const st = g(I.estado);
    r.estado = st === true || String(st).toUpperCase() === 'TRUE';
    r.alta = g(I.alta);
    r.estMod = g(I.estMod);
    return r;
  }

  /* ---------- duplicados ---------- */
  function findDuplicate(kind, rec, rows) {
    const prov = normKey(rec.proveedor);
    if (!prov || !rec.fecha) return null;
    const tkey = KINDS[kind].idx.importe != null ? 'importe' : 'total';
    const n1 = normKey(rec.numero);
    for (const row of rows) {
      if (row.id === rec.id) continue;
      if (normKey(row.proveedor) !== prov || row.fecha !== rec.fecha) continue;
      let compared = 0, ok = true;
      const n2 = normKey(row.numero);
      if (n1 && n2) { compared++; if (n1 !== n2) ok = false; }
      const t1 = rec[tkey], t2 = row[tkey];
      if (t1 !== '' && t1 != null && t2 !== '' && t2 != null) { compared++; if (Math.abs(Number(t1) - Number(t2)) > 0.005) ok = false; }
      if (ok && compared > 0) return row;
    }
    return null;
  }

  /* ---------- IA: prompts y respuesta ---------- */
  function promptFor(kind) {
    const base = 'Eres un extractor de datos de documentos españoles. Las imágenes son las páginas de UN solo documento. ' +
      'Devuelve ÚNICAMENTE un objeto JSON, sin texto adicional. Reglas: no inventes ni calcules datos que no aparezcan; ' +
      'si un dato no figura o no se lee con seguridad, devuelve "" (cadena vacía). Fechas en formato YYYY-MM-DD. ' +
      'Importes como número con punto decimal, sin símbolo de moneda.';
    if (kind === 'factura') return base + ' Claves: ' +
      '"fecha", "proveedor" (razón social o nombre comercial del emisor), "nif" (NIF/CIF del emisor), ' +
      '"numero" (número de factura o de ticket), "base" (base imponible), "iva" (importe del IVA, no el porcentaje), ' +
      '"total", "forma_pago" (una de: efectivo, tarjeta, transferencia, otro).';
    if (kind === 'emitida') return base + ' El documento es una factura que NOSOTROS hemos emitido a un cliente. Claves: "fecha", "proveedor" (el CLIENTE que la recibe, ' +
      'normalmente una comunidad de propietarios; NUNCA la empresa que la emite), "reparacion" (tipo de trabajo, breve), "numero" (número de factura), "total".';
    if (kind === 'cheque') return base + ' El documento es un cheque o pagaré. Claves: "fecha", "proveedor" (quien firma y paga, NO el beneficiario ni el banco), ' +
      '"numero" (número del cheque), "banco", "importe".';
    return base + ' Claves: "fecha", "proveedor", "numero" (número de albarán), ' +
      '"descripcion" (descripción breve del material, máximo 120 caracteres), ' +
      '"unidades" (cantidad total o resumen breve, p. ej. "10 uds"), "importe" (importe total solo si consta; muchos albaranes no llevan precios).';
  }

  function normPago(v) {
    const s = normKey(v);
    if (!s) return '';
    if (/efectivo|metalico|cash/.test(s)) return 'Efectivo';
    if (/tarjeta|visa|mastercard|datafono|credito|debito|card/.test(s)) return 'Tarjeta';
    if (/transfer|bizum|ingreso/.test(s)) return 'Transferencia';
    return 'Otro';
  }

  function parseAIJson(kind, text) {
    let t = String(text || '').replace(/```json|```/gi, '').trim();
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('La IA no devolvió JSON');
    let j;
    try { j = JSON.parse(t.slice(a, b + 1)); } catch (e) { throw new Error('JSON de la IA no válido'); }
    const s = (v) => (v == null ? '' : String(v).trim());
    if (kind === 'factura') {
      return { fecha: normDate(j.fecha), proveedor: s(j.proveedor), nif: s(j.nif).toUpperCase(), numero: s(j.numero),
        base: normNum(j.base), iva: normNum(j.iva), total: normNum(j.total), pago: normPago(j.forma_pago || j.pago),
        obra: '', desc: '' };
    }
    if (kind === 'emitida') return { fecha: normDate(j.fecha), proveedor: s(j.proveedor), reparacion: s(j.reparacion), numero: s(j.numero), total: normNum(j.total), desc: '' };
    if (kind === 'cheque') return { fecha: normDate(j.fecha), proveedor: s(j.proveedor), numero: s(j.numero), banco: s(j.banco),
      importe: normNum(j.importe), deuda: '', reparacion: '', tipo: '', total: '', desc: '' };
    return { fecha: normDate(j.fecha), proveedor: s(j.proveedor), numero: s(j.numero), desc: s(j.descripcion || j.desc).slice(0, 200),
      unidades: s(j.unidades), importe: normNum(j.importe), obra: '', facturaVinc: '' };
  }

  /* ---------- PDF mínimo (una imagen JPEG por página) ---------- */
  function jpegInfo(u) {
    if (u[0] !== 0xFF || u[1] !== 0xD8) throw new Error('No es un JPEG');
    let i = 2;
    while (i < u.length - 9) {
      if (u[i] !== 0xFF) { i++; continue; }
      const m = u[i + 1];
      if (m === 0xFF) { i++; continue; }
      if ((m >= 0xD0 && m <= 0xD7) || m === 0x01 || m === 0xD8) { i += 2; continue; }
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
        return { h: (u[i + 5] << 8) | u[i + 6], w: (u[i + 7] << 8) | u[i + 8], comps: u[i + 9] };
      }
      i += 2 + ((u[i + 2] << 8) | u[i + 3]);
    }
    throw new Error('JPEG sin cabecera de tamaño');
  }

  function buildPdfBytes(jpegs) {
    const enc = new TextEncoder(), parts = [], offs = [];
    let off = 0;
    const push = (x) => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); off += u.length; };
    const n = jpegs.length, total = 2 + 3 * n;
    push('%PDF-1.4\n');
    offs[1] = off; push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offs[2] = off; push(`2 0 obj\n<< /Type /Pages /Count ${n} /Kids [${jpegs.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>\nendobj\n`);
    jpegs.forEach((j, i) => {
      const { w, h, comps } = jpegInfo(j);
      const W = 595.28, H = Math.round((W * h / w) * 100) / 100;
      const p = 3 + 3 * i, c = p + 1, im = p + 2;
      const cs = comps === 1 ? '/DeviceGray' : comps === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      offs[p] = off;
      push(`${p} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${c} 0 R >>\nendobj\n`);
      const stream = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      offs[c] = off;
      push(`${c} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
      offs[im] = off;
      push(`${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.length} >>\nstream\n`);
      push(j);
      push('\nendstream\nendobj\n');
    });
    const xref = off;
    let x = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
    push(x + `trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(off);
    let p = 0;
    for (const u of parts) { out.set(u, p); p += u.length; }
    return out;
  }

  // Extrae los JPEG de un PDF generado por buildPdfBytes (para mostrarlos en la app)
  function pdfToJpegs(u8) {
    const s = new TextDecoder('latin1').decode(u8);
    const re = /\/DCTDecode \/Length (\d+) >>\nstream\n/g;
    const out = [];
    let m;
    while ((m = re.exec(s))) { const st = m.index + m[0].length; out.push(u8.slice(st, st + Number(m[1]))); }
    return out;
  }

  const PREFIX = { factura: 'FAC', albaran: 'ALB', cheque: 'CH', emitida: 'FE' };
  function nextCode(kind, rows, last = 0) {
    const re = new RegExp(`^${PREFIX[kind]}(\\d+)$`);
    const n = rows.reduce((m, r) => Math.max(m, +((re.exec(r.id) || [])[1] || 0)), last);
    return PREFIX[kind] + String(n + 1).padStart(4, '0');
  }

  const api = { nextCode, debts, PEND, KINDS, normDate, isoToEs, esToIso, serialToIso, dateToSerial, normNum, fmtMoney, fmtDate, normKey, slug,
    toRow, fromRow, findDuplicate, promptFor, normPago, parseAIJson, jpegInfo, buildPdfBytes, pdfToJpegs };
  globalThis.TA = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
