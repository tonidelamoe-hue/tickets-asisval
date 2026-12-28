'use strict';
/* Tickets Asisval — PWA. Sin dependencias ni paso de compilación. */
const { KINDS, PEND, toRow, fromRow, normNum, parseAIJson, promptFor, findDuplicate, buildPdfBytes, pdfToJpegs,
  dateToSerial, fmtMoney, fmtDate, debts, nextCode } = TA;
const CFG = window.CONFIG;
const SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';

/* ================= utilidades ================= */
const $ = (s, e = document) => e.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const colLetter = (i) => String.fromCharCode(65 + i);
class AuthError extends Error { constructor(m) { super(m || 'Sesión de Google no activa'); this.name = 'AuthError'; } }
class AIError extends Error { constructor(m, kind) { super(m); this.kind = kind || 'other'; } }

let toastT;
function toast(msg, ms = 3800) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}
function busy(msg) {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="mbox"><span class="spin"></span>${esc(msg)}</div>`;
  document.body.appendChild(m);
  return () => m.remove();
}
function modal(html, btns) {
  return new Promise((res) => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="mbox">${html}<div class="mbtn">${btns.map((b, i) => `<button data-i="${i}" class="${b.cls || ''}">${b.t}</button>`).join('')}</div></div>`;
    m.onclick = (e) => { const b = e.target.closest('button[data-i]'); if (b) { m.remove(); res(btns[b.dataset.i].v); } };
    document.body.appendChild(m);
  });
}
const confirmDlg = (msg, okText = 'Aceptar') => modal(`<p>${esc(msg)}</p>`, [{ t: okText, v: true, cls: 'pri' }, { t: 'Cancelar', v: false }]);
const blobToB64 = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(b); });
const todayKey = () => new Date().toISOString().slice(0, 10);

function fail(e) {
  console.error(e);
  if (e instanceof AuthError) { toast('Conecta con Google para continuar (botón "Conectar").'); render(); return; }
  if (!navigator.onLine || (e instanceof TypeError && /fetch|load failed|network/i.test(e.message))) { toast('Sin conexión: NO se ha guardado. Reintenta con cobertura.', 8000); return; }
  toast(e.message || String(e), 6000);
}

/* ================= ajustes (solo en este dispositivo) ================= */
const DEF = { provider: 'gemini', geminiKey: '', claudeKey: '', geminiModel: CFG.GEMINI_MODEL, claudeModel: CFG.CLAUDE_MODEL };
const getS = () => ({ ...DEF, ...JSON.parse(localStorage.getItem('ta_settings') || '{}') });
const setS = (o) => localStorage.setItem('ta_settings', JSON.stringify({ ...getS(), ...o }));
const keyFor = (p) => (p === 'claude' ? getS().claudeKey : getS().geminiKey).trim();

/* ================= cola local (IndexedDB) ================= */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('tickets-asisval', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('pending', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction('pending', mode); const rq = fn(t.objectStore('pending'));
      t.oncomplete = () => res(rq && rq.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  put(it) { return this.tx('readwrite', (s) => s.put(it)); },
  get(id) { return this.tx('readonly', (s) => s.get(id)); },
  all() { return this.tx('readonly', (s) => s.getAll()).then((l) => l.filter((x) => x.id !== 'draft')); },
  del(id) { return this.tx('readwrite', (s) => s.delete(id)); }
};

/* ================= sesión de Google ================= */
const Auth = {
  token: null, exp: 0, client: null, _res: null, _rej: null,
  load() { try { const t = JSON.parse(localStorage.getItem('ta_tok') || 'null'); if (t && t.exp > Date.now() + 60000) { this.token = t.token; this.exp = t.exp; } } catch (e) { /* nada */ } },
  set(token, ms) { this.token = token; this.exp = Date.now() + ms; localStorage.setItem('ta_tok', JSON.stringify({ token, exp: this.exp })); },
  clear() { this.token = null; this.exp = 0; localStorage.removeItem('ta_tok'); },
  valid() { return !!this.token && Date.now() < this.exp - 60000; },
  configured() { return !/PENDIENTE/.test(CFG.GOOGLE_CLIENT_ID); },
  init() {
    if (this.client) return true;
    if (!(window.google && google.accounts && google.accounts.oauth2) || !this.configured()) return false;
    this.client = google.accounts.oauth2.initTokenClient({
      client_id: CFG.GOOGLE_CLIENT_ID, scope: SCOPES,
      callback: (r) => {
        if (r.error || !r.access_token) { this._rej && this._rej(new Error('Google: ' + (r.error_description || r.error || 'sin token'))); return; }
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, ...SCOPES.split(' '))) { this._rej && this._rej(new Error('Faltan permisos: acepta todos en la pantalla de Google.')); return; }
        this.set(r.access_token, (Number(r.expires_in) || 3600) * 1000); this._res && this._res();
      },
      error_callback: (e) => this._rej && this._rej(new Error(e.type === 'popup_failed_to_open'
        ? 'No se pudo abrir la ventana de Google. Prueba "Conectar (alternativa)" en Ajustes.' : 'Inicio de sesión cancelado.'))
    });
    return true;
  },
  // Debe llamarse dentro de un toque del usuario (si no, iOS bloquea la ventana).
  request() {
    return new Promise((res, rej) => {
      if (!this.configured()) return rej(new Error('Falta GOOGLE_CLIENT_ID en config.js'));
      if (!this.init()) return rej(new Error('Google no disponible (¿sin conexión?)'));
      this._res = res; this._rej = rej;
      const hint = /@/.test(CFG.GMAIL) ? CFG.GMAIL : undefined;
      this.client.requestAccessToken({ prompt: '', hint });
    });
  },
  redirect() { // alternativa si la ventana emergente no funciona en la app instalada
    const state = uid(); localStorage.setItem('ta_state', state);
    const p = new URLSearchParams({ client_id: CFG.GOOGLE_CLIENT_ID, redirect_uri: location.origin + location.pathname,
      response_type: 'token', scope: SCOPES, include_granted_scopes: 'true', state });
    if (/@/.test(CFG.GMAIL)) p.set('login_hint', CFG.GMAIL);
    location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + p;
  },
  consumeHash() {
    if (!location.hash.includes('access_token=')) return;
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.get('state') === localStorage.getItem('ta_state')) this.set(p.get('access_token'), (Number(p.get('expires_in')) || 3600) * 1000);
    history.replaceState(null, '', location.pathname + location.search);
  }
};
const withAuth = (fn) => (Auth.valid() ? Promise.resolve() : Auth.request()).then(fn);

async function gfetch(url, opt = {}) {
  if (!Auth.valid()) throw new AuthError();
  const r = await fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + Auth.token, ...(opt.headers || {}) } });
  if (r.status === 401) { Auth.clear(); throw new AuthError(); }
  if (!r.ok) { const t = await r.text(); throw new Error(`Google ${r.status}: ${t.slice(0, 180)}`); }
  return r;
}
const jget = async (url) => (await gfetch(url)).json();
const jsend = async (url, method, body) => (await gfetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

/* ================= Drive y Sheets ================= */
const S = {
  view: 'home', tab: 'facturas', rows: { factura: [], albaran: [], emitida: [], cheque: [] }, ids: {}, pend: [], cap: null, rev: null, det: null,
  f: { q: '', field: 'todo', from: '', to: '', arch: 'mostrar' }, busy: new Set(), running: false, ensuring: null
};
const saveIds = () => localStorage.setItem('ta_ids', JSON.stringify(S.ids));

async function findOne(name, mime) {
  const q = `name='${name.replace(/'/g, "\\'")}' and mimeType='${mime}' and trashed=false`;
  const r = await jget(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&orderBy=createdTime&pageSize=10&fields=files(id,name)`);
  return (r.files || [])[0] || null;
}
async function shareAnyone(id) {
  await jsend(`https://www.googleapis.com/drive/v3/files/${id}/permissions`, 'POST', { type: 'anyone', role: 'reader', allowFileDiscovery: false });
}
// Facturas emitidas y cheques: carpeta y hojas privadas, sin enlace público.
const PRIVATE_FOLDER = 'Cobros Asisval';
const isPrivate = (kind) => kind === 'emitida' || kind === 'cheque';
async function unshare(id) {
  try { await gfetch(`https://www.googleapis.com/drive/v3/files/${id}/permissions/anyoneWithLink`, { method: 'DELETE' }); }
  catch (e) { if (!/^Google 404/.test(e.message)) throw e; }
}
async function toPrivate(id) {
  const ps = (await jget(`https://www.googleapis.com/drive/v3/files/${id}?fields=parents`)).parents || [];
  if (!ps.includes(S.ids.priv)) await jsend(`https://www.googleapis.com/drive/v3/files/${id}?addParents=${S.ids.priv}&removeParents=${ps.join(',')}`, 'PATCH', {});
}
async function gidOf(spreadsheetId, title) {
  const r = await jget(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title)`);
  const s = (r.sheets || []).find((x) => x.properties.title === title) || r.sheets[0];
  return s.properties.sheetId;
}
async function createSheet(kind) {
  const K = KINDS[kind];
  const c = await jsend('https://sheets.googleapis.com/v4/spreadsheets', 'POST', {
    properties: { title: K.sheet, locale: 'es_ES', timeZone: 'Europe/Madrid' },
    sheets: [{ properties: { title: K.sheet, gridProperties: { frozenRowCount: 1 } } }]
  });
  const id = c.spreadsheetId, gid = c.sheets[0].properties.sheetId, n = K.cols.length, I = K.idx;
  await jsend(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(K.sheet)}!A1?valueInputOption=USER_ENTERED`, 'PUT', { values: [K.cols] });
  const rng = (r0, r1, c0, c1) => ({ sheetId: gid, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
  const reqs = [
    { repeatCell: { range: rng(0, 1, 0, n), cell: { userEnteredFormat: { backgroundColor: { red: 0.12, green: 0.16, blue: 0.23 },
      textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } } } }, fields: 'userEnteredFormat(backgroundColor,textFormat)' } },
    { setBasicFilter: { filter: { range: { sheetId: gid, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: n } } } },
    { repeatCell: { range: rng(1, 3000, I.estado, I.estado + 1), cell: { dataValidation: { condition: { type: 'BOOLEAN' } } }, fields: 'dataValidation' } },
    { repeatCell: { range: rng(1, 3000, I.fecha, I.fecha + 1), cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } }, fields: 'userEnteredFormat.numberFormat' } },
    { repeatCell: { range: rng(1, 3000, I.alta, I.alta + 1), cell: { userEnteredFormat: { numberFormat: { type: 'DATE_TIME', pattern: 'dd/mm/yyyy hh:mm' } } }, fields: 'userEnteredFormat.numberFormat' } },
    { repeatCell: { range: rng(1, 3000, I.estMod, I.estMod + 1), cell: { userEnteredFormat: { numberFormat: { type: 'DATE_TIME', pattern: 'dd/mm/yyyy hh:mm' } } }, fields: 'userEnteredFormat.numberFormat' } },
    ...K.money.map((m) => ({ repeatCell: { range: rng(1, 3000, m, m + 1), cell: { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0.00' } } }, fields: 'userEnteredFormat.numberFormat' } })),
    { addConditionalFormatRule: { index: 0, rule: { ranges: [rng(1, 3000, 0, n)], booleanRule: {
      condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: `=$${colLetter(I.estado)}2=TRUE` }] },
      format: { backgroundColor: { red: 0.94, green: 0.94, blue: 0.94 }, textFormat: { foregroundColor: { red: 0.6, green: 0.6, blue: 0.6 } } } } } } },
    ...K.hidden.map((h) => ({ updateDimensionProperties: { range: { sheetId: gid, dimension: 'COLUMNS', startIndex: h, endIndex: h + 1 }, properties: { hiddenByUser: true }, fields: 'hiddenByUser' } })),
    ...Object.entries(K.widths).map(([c, w]) => ({ updateDimensionProperties: { range: { sheetId: gid, dimension: 'COLUMNS', startIndex: +c, endIndex: +c + 1 }, properties: { pixelSize: w }, fields: 'pixelSize' } }))
  ];
  if (kind === 'cheque') reqs.push({ addConditionalFormatRule: { index: 0, rule: { ranges: [rng(1, 3000, I.saldo, I.saldo + 1)], booleanRule: {
    condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: `=AND($A2<>"";$${colLetter(I.saldo)}2<=0)` }] },
    format: { backgroundColor: { red: 0.8, green: 0.94, blue: 0.8 } } } } } });
  await jsend(`https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, 'POST', { requests: reqs });
  return { id, gid };
}

function ensureResources() {
  if (S.ensuring) return S.ensuring;
  S.ensuring = (async () => {
    let f = await findOne(CFG.FOLDER_NAME, FOLDER_MIME);
    if (!f) {
      f = await jsend('https://www.googleapis.com/drive/v3/files?fields=id', 'POST', { name: CFG.FOLDER_NAME, mimeType: FOLDER_MIME });
      await shareAnyone(f.id);
    }
    S.ids.folder = f.id;
    let pf = await findOne(PRIVATE_FOLDER, FOLDER_MIME);
    if (!pf) pf = await jsend('https://www.googleapis.com/drive/v3/files?fields=id', 'POST', { name: PRIVATE_FOLDER, mimeType: FOLDER_MIME });
    await unshare(pf.id);
    S.ids.priv = pf.id;
    for (const kind of ['factura', 'albaran', 'emitida', 'cheque']) {
      const K = KINDS[kind];
      let sh = await findOne(K.sheet, SHEET_MIME);
      if (!sh) {
        const c = await createSheet(kind); sh = { id: c.id }; S.ids[kind + 'Gid'] = c.gid;
        if (!isPrivate(kind)) await shareAnyone(sh.id);
      } else if (S.ids[kind] !== sh.id || S.ids[kind + 'Gid'] == null) {
        S.ids[kind + 'Gid'] = await gidOf(sh.id, K.sheet);
      }
      S.ids[kind] = sh.id;
      if (isPrivate(kind)) await unshare(sh.id);
      await fixHeader(kind);
      await fixLinks(kind).catch((e) => console.warn('enlaces', e));
    }
    saveIds();
  })().finally(() => { S.ensuring = null; });
  return S.ensuring;
}

// La cabecera debe estar en la fila 1: si no, la app no ve el registro que ocupa su sitio.
async function fixHeader(kind) {
  const K = KINDS[kind], sheetId = S.ids[kind + 'Gid'];
  const col = (await jget(`${A1(kind, 'A1:A')}?valueRenderOption=UNFORMATTED_VALUE`)).values || [];
  const h = col.findIndex((v) => v[0] === 'ID' || v[0] === 'Código');
  const showA = { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 1 }, properties: { hiddenByUser: false, pixelSize: 90 }, fields: 'hiddenByUser,pixelSize' } };
  if (h === 0) {
    if (col[0][0] === 'ID') await jsend(`https://sheets.googleapis.com/v4/spreadsheets/${S.ids[kind]}:batchUpdate`, 'POST', { requests: [
      { updateCells: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 1 }, rows: [{ values: [{ userEnteredValue: { stringValue: K.cols[0] } }] }], fields: 'userEnteredValue' } }, showA] });
    return;
  }
  const rows = { sheetId, dimension: 'ROWS', startIndex: h < 0 ? 0 : h, endIndex: h < 0 ? 1 : h + 1 };
  const row1 = { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: K.cols.length };
  await jsend(`https://sheets.googleapis.com/v4/spreadsheets/${S.ids[kind]}:batchUpdate`, 'POST', { requests: [
    h < 0 ? { insertDimension: { range: rows } } : { moveDimension: { source: rows, destinationIndex: 0 } },
    { setDataValidation: { range: row1 } },
    { updateCells: { range: row1, rows: [{ values: K.cols.map((c) => ({ userEnteredValue: { stringValue: c },
      userEnteredFormat: { backgroundColor: { red: 0.12, green: 0.16, blue: 0.23 }, textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } } } })) }],
      fields: 'userEnteredValue,userEnteredFormat' } },
    { setBasicFilter: { filter: { range: { sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: K.cols.length } } } },
    showA
  ] });
}

// Repara los enlaces "#ERROR!": con la hoja en español la fórmula separa con ";" y no con ",".
async function fixLinks(kind) {
  const K = KINDS[kind], sheetId = S.ids[kind + 'Gid'];
  const rows = (await jget(`${A1(kind, 'A1:' + colLetter(K.cols.length - 1))}?valueRenderOption=FORMULA`)).values || [];
  const requests = [];
  rows.forEach((row, i) => [K.idx.link, K.idx.linkCard].forEach((c) => {
    const v = c == null ? '' : String(row[c] || '');
    if (!/^=HYPERLINK\("[^"]*","/i.test(v)) return;
    requests.push({ updateCells: { range: { sheetId, startRowIndex: i, endRowIndex: i + 1, startColumnIndex: c, endColumnIndex: c + 1 },
      rows: [{ values: [{ userEnteredValue: { formulaValue: v.replace('","', '";"') } }] }], fields: 'userEnteredValue' } });
  }));
  if (requests.length) await jsend(`https://sheets.googleapis.com/v4/spreadsheets/${S.ids[kind]}:batchUpdate`, 'POST', { requests });
}

const A1 = (kind, range) => `https://sheets.googleapis.com/v4/spreadsheets/${S.ids[kind]}/values/${encodeURIComponent(KINDS[kind].sheet + '!' + range)}`;

async function loadRows(kind) {
  const K = KINDS[kind];
  const r = await jget(`${A1(kind, 'A2:' + colLetter(K.cols.length - 1))}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  const rows = (r.values || []).map((v, i) => { const o = fromRow(kind, v); o._row = i + 2; return o; }).filter((o) => /^[FAC][a-z0-9]{2,}$/i.test(o.id)); // ignora cabeceras repetidas o filas manuales
  S.rows[kind] = rows;
  localStorage.setItem('ta_cache_' + kind, JSON.stringify(rows));
  return rows;
}
async function sortSheet(kind) {
  const K = KINDS[kind];
  await jsend(`https://sheets.googleapis.com/v4/spreadsheets/${S.ids[kind]}:batchUpdate`, 'POST', { requests: [{ sortRange: {
    range: { sheetId: S.ids[kind + 'Gid'], startRowIndex: 1, startColumnIndex: 0, endColumnIndex: K.cols.length },
    sortSpecs: [{ dimensionIndex: K.idx.estado, sortOrder: 'ASCENDING' }, { dimensionIndex: K.idx.fecha, sortOrder: 'DESCENDING' }] } }] });
}
async function appendRecord(kind, rec) {
  await jsend(`${A1(kind, 'A1')}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, 'POST', { values: [toRow(kind, rec)] });
  await sortSheet(kind).catch((e) => console.warn('orden', e)); // la fila ya está escrita
}
async function updateRecord(kind, rec) {
  const K = KINDS[kind];
  const ids = await jget(`${A1(kind, 'A2:A')}?valueRenderOption=UNFORMATTED_VALUE`);
  const i = (ids.values || []).findIndex((v) => String(v[0]) === rec.id);
  if (i < 0) throw new Error('No encuentro la fila en la hoja (¿se borró?).');
  const row = i + 2, last = colLetter(K.cols.length - 1);
  await jsend(`${A1(kind, `A${row}:${last}${row}`)}?valueInputOption=USER_ENTERED`, 'PUT', { values: [toRow(kind, rec)] });
  await sortSheet(kind).catch((e) => console.warn('orden', e));
}
async function uploadPdf(blob, name, kind) {
  const b = 'tab' + uid();
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [isPrivate(kind) ? S.ids.priv : S.ids.folder], mimeType: 'application/pdf' })}\r\n--${b}\r\nContent-Type: application/pdf\r\n\r\n`, blob, `\r\n--${b}--`]);
  const r = await gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
  return (await r.json()).id;
}
const renameFile = (id, name) => jsend(`https://www.googleapis.com/drive/v3/files/${id}`, 'PATCH', { name });
const trashFile = (id) => jsend(`https://www.googleapis.com/drive/v3/files/${id}`, 'PATCH', { trashed: true }).catch(() => null);
const folderUrl = () => `https://drive.google.com/drive/folders/${S.ids.folder}`;
const sheetUrl = (k) => `https://docs.google.com/spreadsheets/d/${S.ids[k]}/edit`;
const fileUrl = (id) => `https://drive.google.com/file/d/${id}/view`;

/* ================= extracción con IA ================= */
async function callGemini(prompt, imgs, s) {
  if (!s.geminiKey.trim()) throw new AIError('Falta la clave de Gemini (Ajustes).', 'auth');
  const model = encodeURIComponent(s.geminiModel.trim());
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const body = JSON.stringify({ contents: [{ parts: [{ text: prompt }, ...imgs.map((d) => ({ inline_data: { mime_type: 'image/jpeg', data: d } }))] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' } });
  let r;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': s.geminiKey.trim() }, body });
  } catch (e) {
    if (!navigator.onLine) throw new AIError('Sin conexión', 'offline');
    r = await fetch(`${url}?key=${encodeURIComponent(s.geminiKey.trim())}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  }
  if (r.status === 429) throw new AIError('Gemini: límite de uso alcanzado (429). Reintenta luego o cambia a Claude.', 'quota');
  if (r.status === 400 || r.status === 401 || r.status === 403) throw new AIError(`Gemini rechazó la petición (${r.status}). Revisa clave y modelo.`, 'auth');
  if (r.status === 503) throw new AIError('Gemini saturado (503). Reintenta en unos minutos.', 'other');
  if (!r.ok) throw new AIError(`Gemini error ${r.status}`, 'other');
  const j = await r.json();
  const t = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map((p) => p.text || '').join('');
  if (!t) throw new AIError('Gemini no devolvió texto (¿documento ilegible o bloqueado?).', 'other');
  return t;
}
async function callClaude(prompt, imgs, s) {
  if (!s.claudeKey.trim()) throw new AIError('Falta la clave de Claude (Ajustes).', 'auth');
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: {
      'content-type': 'application/json', 'x-api-key': s.claudeKey.trim(), 'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: s.claudeModel.trim(), max_tokens: 1024, messages: [{ role: 'user', content: [
      ...imgs.map((d) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: d } })), { type: 'text', text: prompt }] }] }) });
  } catch (e) { throw new AIError('Sin conexión', 'offline'); }
  if (r.status === 429 || r.status === 529) throw new AIError(`Claude saturado o sin cupo (${r.status}).`, 'quota');
  if (r.status === 401 || r.status === 403 || r.status === 400 || r.status === 404) throw new AIError(`Claude rechazó la petición (${r.status}). Revisa clave y modelo.`, 'auth');
  if (!r.ok) throw new AIError(`Claude error ${r.status}`, 'other');
  const j = await r.json();
  return (j.content || []).map((p) => p.text || '').join('');
}
async function extract(it, prov) {
  const s = getS(); prov = prov || s.provider;
  if (!navigator.onLine) throw new AIError('Sin conexión', 'offline');
  const imgs = await Promise.all(it.pages.map(blobToB64));
  const text = prov === 'claude' ? await callClaude(promptFor(it.kind), imgs, s) : await callGemini(promptFor(it.kind), imgs, s);
  return parseAIJson(it.kind, text);
}

/* ================= cola de pendientes ================= */
async function processItem(it, manual) {
  if (S.busy.has(it.id) || (S.rev && S.rev.item.id === it.id)) return; // en revisión: evita subir el PDF dos veces
  S.busy.add(it.id);
  try {
    if (Auth.valid() && navigator.onLine) { // el PDF sube a Drive aunque la IA falle
      try {
        if (!S.ids.folder || !S.ids.priv) await ensureResources();
        if (!it.pdfId) { it.pdfId = await uploadPdf(it.pdf, `pendiente_${it.id}.pdf`, it.kind); await DB.put(it); }
        if (it.cardPdf && !it.cardId) { it.cardId = await uploadPdf(it.cardPdf, `pendiente_${it.id}_tarjeta.pdf`, it.kind); await DB.put(it); }
      } catch (e) { if (!(e instanceof AuthError)) console.warn('subida', e); }
    }
    if (it.status === 'nuevo' || it.status === 'error') {
      if (!manual && it.status === 'error') {
        if (it.errKind === 'auth') return;
        if (it.errKind === 'quota' && Date.now() - (it.errAt || 0) < 3600e3) return;
      }
      if (!navigator.onLine || !keyFor(getS().provider)) return;
      const prov = getS().provider;
      try { it.data = await extract(it, prov); it.status = 'extraido'; it.by = prov; it.err = ''; it.errKind = ''; }
      catch (e) { it.status = 'error'; it.err = e.message; it.errKind = e.kind || 'other'; it.errAt = Date.now(); }
      await putIfExists(it);
    }
  } finally { S.busy.delete(it.id); }
}
// Un escaneo ya guardado o descartado no debe reaparecer; los PDF ya subidos no se vuelven a subir.
async function putIfExists(it) {
  const cur = await DB.get(it.id); if (!cur) return;
  it.pdfId = it.pdfId || cur.pdfId; it.cardId = it.cardId || cur.cardId;
  await DB.put(it);
}
async function processQueue(manual) {
  if (S.running) return; S.running = true;
  try {
    for (const it of (await DB.all()).sort((a, b) => a.created - b.created)) {
      await processItem(it, manual);
      const cur = await DB.get(it.id);
      if (cur && cur.errKind === 'quota' && !manual) break; // no machacar la API si el tope está agotado
    }
  } finally { S.running = false; await refreshPend(); if (['pending', 'home'].includes(S.view)) render(); }
}
async function refreshPend() {
  S.pend = (await DB.all()).sort((a, b) => a.created - b.created);
  const b = $('#badge'); b.hidden = !S.pend.length; b.textContent = S.pend.length;
}
async function discardItem(it) {
  if (it.pdfId && Auth.valid()) await trashFile(it.pdfId);
  if (it.cardId && Auth.valid()) await trashFile(it.cardId);
  await DB.del(it.id);
}

/* ================= captura ================= */
async function photoToJpeg(file, enhance) {
  const url = URL.createObjectURL(file); const img = new Image(); img.src = url; await img.decode();
  let w = img.naturalWidth, h = img.naturalHeight; const sc = Math.min(1, 1800 / Math.max(w, h));
  w = Math.round(w * sc); h = Math.round(h * sc);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, w, h); URL.revokeObjectURL(url);
  if (enhance) autoLevels(ctx, w, h);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
}
function autoLevels(ctx, w, h) { // gris + contraste por percentiles: ayuda con tickets térmicos
  const d = ctx.getImageData(0, 0, w, h), p = d.data, hist = new Uint32Array(256), tot = w * h;
  for (let i = 0; i < p.length; i += 4) { const g = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; p[i] = p[i + 1] = p[i + 2] = g; hist[g]++; }
  let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= tot * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= tot * 0.02) { hi = v; break; } }
  if (hi - lo >= 40) { const k = 255 / (hi - lo); for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (p[i] - lo) * k)); p[i] = p[i + 1] = p[i + 2] = v; } }
  ctx.putImageData(d, 0, 0);
}
async function mkPdf(blobs) {
  const u8 = await Promise.all(blobs.map(async (b) => new Uint8Array(await b.arrayBuffer())));
  return new Blob([buildPdfBytes(u8)], { type: 'application/pdf' });
}
function startCapture(kind) { S.cap = { kind, main: [], card: [], enhance: true, target: 'main', urls: new Map() }; go('capture'); }
// Las fotos se guardan según se hacen: si iOS cierra la app antes de "Continuar", no se pierden.
const saveDraft = () => { const c = S.cap; return DB.put({ id: 'draft', kind: c.kind, main: c.main, card: c.card, enhance: c.enhance }).catch((e) => { console.warn(e); toast('Aviso: no se ha podido guardar la foto en el móvil. Termina sin salir de la app.', 6000); }); };
const urlOf = (b) => { if (!S.cap.urls.has(b)) S.cap.urls.set(b, URL.createObjectURL(b)); return S.cap.urls.get(b); };

async function finishCapture() {
  const c = S.cap; const done = busy('Preparando PDF…');
  try {
    const it = { id: uid(), kind: c.kind, created: Date.now(), status: 'nuevo', pages: c.main, cardPages: c.card,
      pdf: await mkPdf(c.main), cardPdf: c.card.length ? await mkPdf(c.card) : null, pdfId: null, cardId: null, data: {}, err: '', errKind: '' };
    await DB.put(it); // desde aquí el escaneo ya no se pierde
    await DB.del('draft');
    c.urls.forEach((u) => URL.revokeObjectURL(u)); S.cap = null;
    await refreshPend(); openReview(it, true);
  } catch (e) { fail(e); } finally { done(); }
}

/* ================= revisión ================= */
function openReview(it, auto) {
  S.rev = { item: it, state: it.status === 'extraido' ? 'listo' : it.status === 'error' ? 'error' : 'espera', urls: [], auto: !!auto };
  S.rev.urls = it.pages.map((b) => URL.createObjectURL(b));
  go('review');
}
// Campos que el usuario ha cambiado a mano en el formulario de revisión.
function typedEdits() {
  if (!S.rev || S.view !== 'review' || !$('#frm')) return {};
  const old = S.rev.item.data || {};
  return Object.fromEntries(Object.entries(readForm(S.rev.item.kind)).filter(([k, v]) => v !== '' && v !== String(old[k] == null ? '' : old[k])));
}
async function reviewExtract(prov) {
  const rev = S.rev, it = rev.item;
  it.data = { ...it.data, ...typedEdits() };
  rev.state = 'leyendo'; render(); S.busy.add(it.id);
  try {
    const data = await extract(it, prov);
    const edits = S.rev === rev ? typedEdits() : {};
    const keep = Object.fromEntries(['obra', 'desc', 'deuda', 'tipo'].concat(it.kind === 'cheque' ? ['reparacion', 'total'] : []).filter((k) => it.data[k]).map((k) => [k, it.data[k]]));
    it.data = { ...data, ...keep, ...edits };
    it.status = 'extraido'; it.by = prov || getS().provider; it.err = ''; it.errKind = ''; rev.state = 'listo';
  }
  catch (e) { it.data = { ...it.data, ...(S.rev === rev ? typedEdits() : {}) }; it.status = 'error'; it.err = e.message; it.errKind = e.kind || 'other'; it.errAt = Date.now(); rev.state = 'error'; }
  finally { S.busy.delete(it.id); }
  await putIfExists(it); if (S.rev === rev && S.view === 'review') render();
}
function leaveReview() { if (S.rev) S.rev.urls.forEach((u) => URL.revokeObjectURL(u)); S.rev = null; }

const hasKeyAny = () => !!(keyFor('gemini') || keyFor('claude'));
function recFromForm(kind, data, extra) { return { id: extra.code, ...data, pdfId: extra.pdfId, cardId: extra.cardId || '', estado: false, alta: dateToSerial(), estMod: '' }; }

function dupDialog(kind, d) {
  const imp = KINDS[kind].idx.importe != null ? d.importe : d.total;
  return modal(`<h3>Posible duplicado</h3><p>Ya hay una fila guardada igual:</p>
    <div class="card"><b>${esc(d.proveedor)}</b><br>${esc(fmtDate(d.fecha))} · Nº ${esc(d.numero || '—')}<br>${imp ? esc(fmtMoney(imp)) + '<br>' : ''}Obra: ${esc(d.obra || PEND)}${d.estado ? '<br><span class="tag">Archivada</span>' : ''}</div>`,
    [{ t: 'Cancelar (no guardar)', v: false, cls: 'pri' }, { t: 'Guardar igualmente', v: true }]);
}

const allDebts = (exceptId) => debts(S.rows.cheque, exceptId, S.rows.emitida);
const totalPend = () => allDebts().reduce((a, d) => a + Math.max(0, d.pendiente), 0);
// Anota en "Facturas emitidas" lo cobrado y lo pendiente según los cheques.
async function syncEmitidas() {
  const ds = allDebts(); let changed = false;
  for (const f of S.rows.emitida) {
    const d = ds.find((x) => x.id === f.id);
    if (d && Math.abs(d.cobrado - f.cobrado) > 0.004) { await updateRecord('emitida', { ...f, cobrado: d.cobrado }); changed = true; }
  }
  if (changed) await loadRows('emitida');
}
// Enlaza el cheque con su deuda y comprueba los importes. Devuelve false si no se debe guardar.
async function prepCheque(rec, rows) {
  const open = debts(rows, rec.id, S.rows.emitida), nk = TA.normKey;
  let d = open.find((x) => x.id === rec.deuda);
  if (!d) {
    const same = open.find((x) => x.pendiente > 0 && nk(x.proveedor) && nk(x.proveedor) === nk(rec.proveedor) && nk(x.reparacion) === nk(rec.reparacion) );
    if (same && await confirmDlg(`${same.proveedor} ya debe ${fmtMoney(same.pendiente)} (${same.reparacion}${same.pdfId ? ', factura ' + same.id : ''}). ¿Descontar este cheque de esa deuda?`, 'Sí, descontar')) d = same;
  }
  if (!d && !rec.proveedor) { toast('Falta el cliente.'); return false; }
  if (!d && !rec.reparacion) { toast('Falta el tipo de reparación.'); return false; }
  if (!(Number(rec.importe) > 0)) { toast('Falta el importe del cheque.'); return false; }
  if (d) Object.assign(rec, { deuda: d.id, proveedor: d.proveedor, reparacion: d.reparacion, factura: d.pdfId ? d.id : 'Sin factura', cardId: d.pdfId || '', total: String(d.total) });
  else { rec.deuda = rec.id; rec.factura = 'Sin factura'; if (rec.tipo === 'Total' && !rec.total) rec.total = rec.importe; }
  if (!rec.tipo) { toast('Elige pago Total o Parcial.'); return false; }
  if (!(Number(rec.total) > 0)) { toast('Falta el importe total a cobrar.'); return false; }
  const left = Math.round(((d ? d.pendiente : Number(rec.total)) - Number(rec.importe)) * 100) / 100;
  if (rec.tipo === 'Total' && left > 0) { toast(`No cubre todo: quedan ${fmtMoney(left)}. Marca "Parcial".`, 6000); return false; }
  if (left < 0) return confirmDlg(`El cheque supera lo pendiente en ${fmtMoney(-left)}. ¿Guardar igualmente?`, 'Guardar');
  return true;
}
async function doSaveReview(data) {
  if (!S.rev || S.saving) return;
  S.saving = true;
  const it = S.rev.item; let done = busy('Guardando…');
  try {
    const cur = await DB.get(it.id); if (!cur) return;
    it.pdfId = it.pdfId || cur.pdfId; it.cardId = it.cardId || cur.cardId;
    await ensureResources();
    const rows = await loadRows(it.kind);
    // Código correlativo; si es un reintento de un guardado a medias se conserva el mismo.
    const written = !!it.code && rows.some((r) => r.id === it.code && r.pdfId === it.pdfId);
    if (!it.code || (!written && rows.some((r) => r.id === it.code))) it.code = nextCode(it.kind, rows, Number(localStorage.getItem('ta_seq_' + it.kind)) || 0);
    const rec = recFromForm(it.kind, data, { code: it.code, pdfId: it.pdfId, cardId: it.cardId });
    if (it.kind === 'emitida' && !(rec.proveedor && Number(rec.total) > 0)) { toast('Faltan el cliente o el importe total.'); return; }
    if (it.kind === 'cheque') { await loadRows('emitida'); done(); if (!await prepCheque(rec, rows)) return; done = busy('Guardando…'); }
    const dup = findDuplicate(it.kind, rec, rows);
    if (dup) { done(); const ok = await dupDialog(it.kind, dup); if (!ok) return; done = busy('Guardando…'); }
    if (!it.pdfId) { it.pdfId = await uploadPdf(it.pdf, 'tmp.pdf', it.kind); await DB.put(it); }
    if (it.cardPdf && !it.cardId) { it.cardId = await uploadPdf(it.cardPdf, 'tmp.pdf', it.kind); await DB.put(it); }
    rec.pdfId = it.pdfId; rec.cardId = it.cardId || rec.cardId || '';
    await DB.put(it);
    if (isPrivate(it.kind)) for (const fid of [it.pdfId, it.cardId].filter(Boolean)) await toPrivate(fid);
    await renameFile(it.pdfId, rec.id + '.pdf'); if (it.cardId) await renameFile(it.cardId, rec.id + (it.kind === 'cheque' ? '_factura.pdf' : '_tarjeta.pdf'));
    if (written) await updateRecord(it.kind, rec); // ya se escribió en un intento anterior
    else await appendRecord(it.kind, rec);
    localStorage.setItem('ta_seq_' + it.kind, rec.id.replace(/\D/g, ''));
    await DB.del(it.id); leaveReview(); await refreshPend(); await loadRows(it.kind).then(() => it.kind === 'cheque' && syncEmitidas()).catch((e) => console.warn(e));
    S.tab = TABS[it.kind];
    toast(`Guardado como ${rec.id} ✔`); go('home');
  } catch (e) { fail(e); } finally { S.saving = false; done(); }
}

/* ================= filas y filtros ================= */
const TABS = { factura: 'facturas', albaran: 'albaranes', cheque: 'cheques', emitida: 'emitidas' };
const kindOfTab = () => Object.keys(TABS).find((k) => TABS[k] === S.tab);
function visibleRows(kind) {
  const f = S.f, q = TA.normKey(f.q);
  let rows = S.rows[kind].filter((r) => {
    if (f.arch === 'ocultar' && r.estado) return false;
    if (f.from && (!r.fecha || r.fecha < f.from)) return false;
    if (f.to && (!r.fecha || r.fecha > f.to)) return false;
    if (q) {
      const pick = { todo: [r.id, r.proveedor, r.reparacion, r.obra, r.desc, r.numero], proveedor: [r.proveedor], obra: [r.obra, r.reparacion], desc: [r.desc] }[f.field];
      if (!pick.some((x) => TA.normKey(x).includes(q))) return false;
    }
    return true;
  });
  rows = rows.slice().sort((a, b) => (a.estado - b.estado) || String(b.fecha).localeCompare(String(a.fecha)) || (Number(b.alta) || 0) - (Number(a.alta) || 0));
  return rows;
}
function cardHtml(r, kind) {
  const K = KINDS[kind], amt = K.idx.importe != null ? r.importe : r.total;
  const d = (kind === 'cheque' || kind === 'emitida') && allDebts().find((x) => x.id === (kind === 'cheque' ? r.deuda : r.id));
  const saldo = d ? `<div class="rsub"><b>${d.pendiente > 0 ? 'Pendiente: ' + esc(fmtMoney(d.pendiente)) : 'Cobrado del todo ✔'}</b> de ${esc(fmtMoney(d.total))}${kind === 'cheque' && d.pdfId ? ' · ' + esc(d.id) : ''}</div>` : '';
  return `<div class="card row ${r.estado ? 'arch' : ''}" data-act="open" data-id="${esc(r.id)}">
    <div class="rtop"><span>${esc(r.proveedor || PEND)}</span><span>${amt !== '' ? esc(fmtMoney(amt)) : ''}</span></div>
    <div class="rsub">${/^(FAC|ALB|CH|FE)\d+$/.test(r.id) ? `<b>${esc(r.id)}</b> · ` : ''}${esc(fmtDate(r.fecha) || PEND)} · Nº ${esc(r.numero || PEND)}${K.idx.obra != null ? ' · ' + esc(r.obra || 'obra ' + PEND) : ''}${r.desc ? ' · ' + esc(r.desc) : ''}</div>${r.reparacion ? `<div class="rsub">🔧 ${esc(r.reparacion)}</div>` : ''}${saldo}
    <div class="rfoot"><label class="sw" data-stop><input type="checkbox" data-act="toggle" data-id="${esc(r.id)}" ${r.estado ? 'checked' : ''}> ${K.stateLabel}</label>
    ${r.estado ? '<span class="tag">Archivada</span>' : ''}</div></div>`;
}

/* ================= vistas ================= */
const go = (v) => { S.view = v; render(); window.scrollTo(0, 0); };
const pendKinds = () => S.pend.filter((p) => p.status === 'extraido').length;

function connBanner() {
  if (!Auth.configured()) return '<div class="banner err">Falta configurar GOOGLE_CLIENT_ID en config.js (ver guía).</div>';
  if (!Auth.valid()) return '<div class="banner warn"><span>Google sin conectar (caduca cada hora).</span><button class="pri" data-act="connect">Conectar</button></div>';
  return '';
}
function pendBanner() {
  if (!S.pend.length) return '';
  return `<div class="banner info"><span>${S.pend.length} pendiente(s) · ${pendKinds()} por revisar</span><button data-act="nav" data-v="pending">Ver</button></div>`;
}

function vHome() {
  const kind = kindOfTab(), rows = visibleRows(kind), f = S.f;
  return `${connBanner()}${pendBanner()}
  <div class="seg"><button data-act="tab" data-v="facturas" class="${S.tab === 'facturas' ? 'on' : ''}">Facturas</button>
  <button data-act="tab" data-v="albaranes" class="${S.tab === 'albaranes' ? 'on' : ''}">Albaranes</button>
  <button data-act="tab" data-v="emitidas" class="${S.tab === 'emitidas' ? 'on' : ''}">Emitidas</button>
  <button data-act="tab" data-v="cheques" class="${S.tab === 'cheques' ? 'on' : ''}">Cheques</button></div>
  ${kind === 'cheque' || kind === 'emitida' ? `<div class="banner info"><span>Total pendiente de cobrar: <b>${esc(fmtMoney(totalPend()))}</b></span></div>` : ''}
  <input id="q" type="search" placeholder="Buscar proveedor, obra, descripción…" value="${esc(f.q)}">
  <details class="flt"><summary>Filtros</summary><div class="g">
    <label class="muted">Buscar en<select id="ffield">${[['todo', 'Todo'], ['proveedor', 'Proveedor'], ['obra', 'Obra / Expediente'], ['desc', 'Descripción']].map(([v, l]) => `<option value="${v}" ${f.field === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="muted">Archivadas<select id="farch"><option value="mostrar" ${f.arch === 'mostrar' ? 'selected' : ''}>Al final</option><option value="ocultar" ${f.arch === 'ocultar' ? 'selected' : ''}>Ocultar</option></select></label>
    <label class="muted">Desde<input id="ffrom" type="date" value="${esc(f.from)}"></label>
    <label class="muted">Hasta<input id="fto" type="date" value="${esc(f.to)}"></label></div></details>
  <div id="list">${listHtml(kind, rows)}</div>
  <div class="bar2" style="display:grid;grid-template-columns:1fr 1fr"><button class="pri" data-act="scan" data-k="factura">📷 Factura / ticket</button><button class="pri" data-act="scan" data-k="albaran">📦 Albarán</button><button class="pri" data-act="scan" data-k="emitida">🧾 Factura emitida</button><button class="pri" data-act="scan" data-k="cheque">💶 Cheque</button></div>`;
}
const listHtml = (kind, rows) => rows.length ? rows.map((r) => cardHtml(r, kind)).join('') :
  `<p class="muted">${S.rows[kind].length ? 'Sin resultados con estos filtros.' : 'Aún no hay datos (o falta conectar con Google).'}</p>`;
const refreshList = () => { const l = $('#list'); if (l) l.innerHTML = listHtml(kindOfTab(), visibleRows(kindOfTab())); };

function vCapture() {
  const c = S.cap, K = KINDS[c.kind];
  const grid = (arr, t) => `<div class="thumbs">${arr.map((b, i) => `<div class="th"><img src="${urlOf(b)}"><button data-act="rmpage" data-t="${t}" data-i="${i}">✕</button></div>`).join('')}</div>`;
  return `<div class="top"><h1>${K.label}</h1><button data-act="capcancel">Cancelar</button></div>
  <h3>Documento (${c.main.length} pág.)</h3>${grid(c.main, 'main')}
  <div class="actions"><button class="pri" data-act="shot" data-t="main">📷 Hacer foto${c.main.length ? ' de otra página' : ''}</button>
  <button data-act="gallery" data-t="main">Elegir de la galería</button></div>
  ${c.kind === 'factura' ? `<h3>Justificante del datáfono (opcional, ${c.card.length} pág.)</h3>${grid(c.card, 'card')}
  <div class="actions"><button data-act="shot" data-t="card">📷 Foto del justificante de tarjeta</button></div>` : ''}
  <label class="sw"><input type="checkbox" id="enh" ${c.enhance ? 'checked' : ''}> Mejorar contraste (recomendado en tickets)</label>
  <div class="actions"><button class="ok" data-act="capdone" ${c.main.length ? '' : 'disabled'}>Continuar →</button></div>`;
}

function formHtml(kind, d, locked) {
  return '<form id="frm" autocomplete="off" onsubmit="return false">' + KINDS[kind].fields.map((f) => {
    const v = d[f.k] == null ? '' : d[f.k]; const pend = f.pend && v === '';
    const ph = f.pend ? PEND : '';
    let inp;
    if (f.t === 'sel') inp = `<select name="${f.k}">${['', ...f.opts].map((o) => `<option value="${o}" ${o === v ? 'selected' : ''}>${o || '—'}</option>`).join('')}</select>`;
    else if (f.t === 'deuda') inp = `<select name="deuda"><option value="">Sin factura (deuda nueva)</option>${allDebts().filter((d) => d.pendiente > 0 || d.id === v).map((d) => `<option value="${esc(d.id)}" ${d.id === v ? 'selected' : ''}>${d.pdfId ? esc(d.id) : 'Sin factura'} · ${esc(d.proveedor)} · ${esc(d.reparacion)} · quedan ${esc(fmtMoney(d.pendiente))}</option>`).join('')}</select>`;
    else if (f.t === 'date') inp = `<input type="date" name="${f.k}" value="${esc(v)}">`;
    else if (f.t === 'num') inp = `<input type="text" inputmode="decimal" name="${f.k}" value="${esc(v)}" placeholder="${ph}">`;
    else if (f.t === 'pago') inp = `<select name="pago">${['', 'Efectivo', 'Tarjeta', 'Transferencia', 'Otro'].map((o) => `<option value="${o}" ${o === v ? 'selected' : ''}>${o || '—'}</option>`).join('')}</select>`;
    else if ((kind === 'cheque' || kind === 'emitida') && (f.k === 'proveedor' || f.k === 'reparacion')) inp = `<input type="text" name="${f.k}" value="${esc(v)}" placeholder="${ph}" list="l_${f.k}"><datalist id="l_${f.k}">${[...new Set([...S.rows.emitida, ...S.rows.cheque].map((r) => r[f.k]).filter(Boolean))].map((o) => `<option value="${esc(o)}">`).join('')}</datalist>`;
    else inp = `<input type="text" name="${f.k}" value="${esc(v)}" placeholder="${ph}" ${f.disabled || locked ? 'disabled' : ''} ${f.k === 'nif' ? 'autocapitalize="characters"' : ''}>`;
    return `<label class="fld ${pend ? 'pend' : ''}" ${f.pend ? 'data-pend="1"' : ''}><span>${f.l} <em>${PEND}</em></span>${inp}</label>`;
  }).join('') + '</form>';
}
function readForm(kind) {
  const out = {};
  for (const f of KINDS[kind].fields) {
    const el = document.querySelector(`#frm [name="${f.k}"]`); if (!el) continue;
    out[f.k] = f.t === 'num' ? normNum(el.value) : el.value.trim();
  }
  return out;
}

function vReview() {
  const { item: it, state, urls } = S.rev, K = KINDS[it.kind], s = getS();
  const other = s.provider === 'gemini' ? 'claude' : 'gemini';
  let msg = '';
  if (state === 'leyendo') msg = '<div class="banner info"><span><span class="spin"></span>Leyendo con IA…</span></div>';
  else if (state === 'error') msg = `<div class="banner err"><span>${esc(it.err || 'No se pudo leer.')} El escaneo está a salvo en Pendientes.</span></div>`;
  else if (state === 'espera') msg = `<div class="banner warn"><span>${hasKeyAny() ? 'Sin conexión: se leerá solo cuando vuelva.' : 'Falta la clave de API (Ajustes).'} Puedes rellenar a mano.</span></div>`;
  else msg = `<div class="banner info"><span>Leído con ${it.by === 'claude' ? 'Claude' : it.by === 'gemini' ? 'Gemini' : 'entrada manual'}. Revisa antes de guardar.</span></div>`;
  return `<div class="top"><h1>Revisar ${K.label.toLowerCase()}</h1><button data-act="revback">‹ Salir</button></div>${msg}
  <div class="thumbs">${urls.map((u) => `<div class="th"><img src="${u}"></div>`).join('')}${it.cardPages.length ? `<div class="muted">+ ${it.cardPages.length} pág. de justificante de tarjeta</div>` : ''}</div>
  ${formHtml(it.kind, it.data || {})}
  <div class="actions"><button class="ok" data-act="revsave" ${state === 'leyendo' ? 'disabled' : ''}>Guardar en Drive y hoja</button>
  <button data-act="revretry" ${state === 'leyendo' ? 'disabled' : ''}>Reintentar lectura (${s.provider === 'claude' ? 'Claude' : 'Gemini'})</button>
  ${keyFor(other) ? `<button data-act="revother" ${state === 'leyendo' ? 'disabled' : ''}>Leer con ${other === 'claude' ? 'Claude' : 'Gemini'}</button>` : ''}
  <button data-act="revleave">Dejar en pendientes</button><button class="danger" data-act="revdel">Descartar</button></div>`;
}

function vDetail() {
  const { kind, id } = S.det, r = S.rows[kind].find((x) => x.id === id);
  if (!r) return '<p>Registro no encontrado.</p><button data-act="back">Volver</button>';
  const K = KINDS[kind];
  return `<div class="top"><h1>${esc(r.proveedor || PEND)}</h1><button data-act="back">‹ Volver</button></div>
  <div id="docs" class="docs card muted">Cargando documento…</div>
  <label class="sw"><input type="checkbox" id="dstate" ${r.estado ? 'checked' : ''}> ${K.stateLabel}${r.estado ? ' (archivada)' : ''}</label>
  ${formHtml(kind, r).replace('name="deuda"', 'name="deuda" disabled')}
  <div class="actions"><button class="ok" data-act="detsave">Guardar cambios</button></div>`;
}
async function loadDocs() {
  const { kind, id } = S.det, r = S.rows[kind].find((x) => x.id === id), el = $('#docs'); if (!r || !el) return;
  const items = [['Documento', r.pdfId], [kind === 'cheque' ? 'Factura emitida' : 'Justificante de tarjeta', r.cardId]].filter((x) => x[1]);
  const links = items.map(([l, i]) => `<a href="${fileUrl(i)}" target="_blank" rel="noopener">${l} en Drive</a>`).join(' · ');
  if (!Auth.valid()) { el.innerHTML = `<p>Conecta con Google para ver el PDF aquí.</p><p>${links}</p>`; return; }
  el.innerHTML = '<span class="spin"></span>Cargando…'; let html = '';
  for (const [label, fid] of items) {
    try {
      const blob = await (await gfetch(`https://www.googleapis.com/drive/v3/files/${fid}?alt=media`)).blob();
      const jp = pdfToJpegs(new Uint8Array(await blob.arrayBuffer()));
      html += `<h3>${label}</h3>` + (jp.length ? jp.map((j) => `<img src="${URL.createObjectURL(new Blob([j], { type: 'image/jpeg' }))}">`).join('')
        : `<iframe src="${URL.createObjectURL(blob)}"></iframe>`);
    } catch (e) { html += `<p class="muted">No se pudo cargar "${label}": ${esc(e.message)}</p>`; }
  }
  if (S.view === 'detail' && $('#docs')) $('#docs').innerHTML = html + `<p>${links}</p>`;
}

function vPending() {
  const days = (t) => Math.floor((Date.now() - t) / 864e5);
  const lbl = (p) => p.status === 'extraido' ? 'Listo para revisar' : p.status === 'error' ? 'Error: ' + p.err : 'Esperando lectura con IA';
  return `<div class="top"><h1>Pendientes (${S.pend.length})</h1><button class="pri" data-act="retryall">Reintentar todo</button></div>
  ${S.pend.length >= 5 ? '<div class="banner warn">Se están acumulando. Revísalos: en iPhone el almacenamiento local puede borrarse.</div>' : ''}
  ${S.pend.length ? S.pend.map((p) => `<div class="card"><b>${KINDS[p.kind].label}</b> · ${new Date(p.created).toLocaleString('es-ES')}${days(p.created) >= 3 ? ` <span class="tag">${days(p.created)} días</span>` : ''}
    <div class="rsub">${esc(lbl(p))}${p.pdfId ? ' · PDF ya en Drive' : ' · PDF aún solo en el móvil'}</div>
    <div class="actions"><button class="pri" data-act="pendopen" data-id="${p.id}">${p.status === 'extraido' ? 'Revisar' : 'Abrir / rellenar a mano'}</button>
    <button data-act="pendretry" data-id="${p.id}">Reintentar</button><button class="danger" data-act="penddel" data-id="${p.id}">Eliminar</button></div></div>`).join('') : '<p class="muted">No hay nada pendiente.</p>'}
  <div class="note">Aviso iOS: el almacenamiento de Safari puede borrarse si limpias datos del navegador o pasan semanas sin abrir la app. Por eso el PDF se sube a Drive en cuanto hay Google conectado, y esta lista debe mantenerse corta.</div>`;
}

function vSettings() {
  const s = getS(), ok = Auth.valid();
  const link = (label, url) => url ? `<div class="card"><b>${label}</b><div class="url">${esc(url)}</div><button data-act="copy" data-v="${esc(url)}">Copiar enlace</button></div>` : '';
  return `<h1>Ajustes</h1>
  <h3>Motor de IA</h3>
  <div class="card"><label class="sw"><input type="radio" name="prov" value="gemini" ${s.provider === 'gemini' ? 'checked' : ''}> Gemini (capa gratuita)</label>
  <label class="sw"><input type="radio" name="prov" value="claude" ${s.provider === 'claude' ? 'checked' : ''}> Claude (reserva, de pago)</label></div>
  <label class="fld"><span>Clave de API de Gemini</span><input type="password" data-set="geminiKey" value="${esc(s.geminiKey)}" autocomplete="off"></label>
  <label class="fld"><span>Modelo Gemini</span><input data-set="geminiModel" value="${esc(s.geminiModel)}"></label>
  <label class="fld"><span>Clave de API de Claude</span><input type="password" data-set="claudeKey" value="${esc(s.claudeKey)}" autocomplete="off"></label>
  <label class="fld"><span>Modelo Claude</span><input data-set="claudeModel" value="${esc(s.claudeModel)}"></label>
  <div class="note"><b>Gemini gratis:</b> hay tope diario y por minuto (valores exactos en AI Studio). Según los términos de Google, en la cuota gratuita pueden usar lo enviado para mejorar sus productos y revisores humanos podrían leerlo; los términos actuales indican que en EEE/Suiza/Reino Unido se aplican las condiciones de pago (sin ese uso) también a la cuota gratuita. Comprueba <i>ai.google.dev/gemini-api/terms</i>. Las facturas llevan NIF y datos de clientes: si quieres cero cesión, cambia a Claude o activa facturación en Gemini.</div>
  <div class="note"><b>Claves:</b> se guardan solo en este iPhone (nunca en el código ni en el repositorio). Quien use tu móvil desbloqueado puede verlas. Si se añaden compañeros, las claves deben pasar a un servidor intermedio.</div>
  <h3>Google</h3>
  <div class="card">${ok ? '✔ Conectado (caduca en ~1 h)' : 'Sin conectar'}<div class="actions">
  <button class="pri" data-act="connect">${ok ? 'Reconectar' : 'Conectar con Google'}</button>
  <button data-act="connect2">Conectar (alternativa, sin ventana emergente)</button>
  ${ok ? '<button data-act="logout">Cerrar sesión</button>' : ''}</div></div>
  <h3>Enlaces fijos (solo lectura para contabilidad)</h3>
  ${S.ids.folder ? link('Carpeta de PDF', folderUrl()) + link('Hoja Facturas', sheetUrl('factura')) + link('Hoja Albaranes', sheetUrl('albaran')) +
    '<button data-act="reshare">Reaplicar permiso "cualquiera con el enlace · lector"</button>' : '<p class="muted">Se crearán al conectar con Google.</p>'}
  <div class="note">Cualquiera con el enlace puede leer los PDF y las hojas (incluidos NIF y datos de clientes). No los difundas fuera de contabilidad.</div>
  ${S.ids.priv ? `<h3>Privado (no se comparte)</h3><div class="card">${[['Carpeta Cobros Asisval', `https://drive.google.com/drive/folders/${S.ids.priv}`], ['Hoja Facturas emitidas', sheetUrl('emitida')], ['Hoja Cobros cheques', sheetUrl('cheque')]].map(([l, u]) => `<div><a href="${esc(u)}" target="_blank" rel="noopener">${l}</a></div>`).join('')}</div>` : ''}
  <p class="muted">Almacenamiento persistente: <span id="persist">…</span></p>`;
}

/* ================= render y eventos ================= */
const after = {
  review() { if (S.rev && S.rev.auto && S.rev.state === 'espera' && hasKeyAny() && navigator.onLine) { S.rev.auto = false; reviewExtract(); } },
  detail() { loadDocs(); },
  settings() { if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then((p) => { const e = $('#persist'); if (e) e.textContent = p ? 'sí' : 'no (iOS puede borrar datos si no usas la app)'; }); }
};
function render() {
  const v = { home: vHome, capture: vCapture, review: vReview, detail: vDetail, pending: vPending, settings: vSettings }[S.view];
  $('#view').innerHTML = v();
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.nav === (['capture', 'review', 'detail'].includes(S.view) ? 'home' : S.view)));
  $('#nav').style.display = S.view === 'capture' ? 'none' : 'flex';
  if (after[S.view]) after[S.view]();
}

async function onToggle(kind, id, checked, cb) {
  const r = S.rows[kind].find((x) => x.id === id); if (!r) return;
  const p = Auth.valid() ? Promise.resolve() : Auth.request();
  try {
    await p; const prev = r.estado; r.estado = checked; r.estMod = dateToSerial();
    try { await ensureResources(); await updateRecord(kind, r); await loadRows(kind); toast(checked ? `${KINDS[kind].stateDone}: archivada` : 'Devuelta a activos'); }
    catch (e) { r.estado = prev; throw e; }
  } catch (e) { fail(e); } finally { cb && cb(); }
}

document.addEventListener('click', async (e) => {
  const nb = e.target.closest('#nav button');
  if (nb) { if (S.view === 'review') { const it = S.rev.item, edits = typedEdits(); if (Object.keys(edits).length) { it.data = { ...it.data, ...edits }; it.status = 'extraido'; it.by = it.by || 'manual'; await putIfExists(it); } leaveReview(); } S.view = nb.dataset.nav; if (S.view === 'pending') await refreshPend(); render(); return; }
  if (e.target.closest('[data-stop]') && e.target.tagName !== 'INPUT') { return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act, d = el.dataset;
  try {
    switch (act) {
      case 'tab': S.tab = d.v; render(); break;
      case 'nav': S.view = d.v; await refreshPend(); render(); break;
      case 'scan': startCapture(d.k); break;
      case 'open': if (e.target.closest('[data-stop]')) return; S.det = { kind: kindOfTab(), id: d.id }; go('detail'); break;
      case 'toggle': onToggle(kindOfTab(), d.id, el.checked, render); break;
      case 'connect': Auth.request().then(() => { toast('Google conectado'); kick(); render(); }).catch(fail); break;
      case 'connect2': Auth.redirect(); break;
      case 'logout': Auth.clear(); render(); break;
      case 'copy': navigator.clipboard.writeText(d.v).then(() => toast('Enlace copiado')); break;
      case 'reshare': withAuth(async () => { await shareAnyone(S.ids.folder); await shareAnyone(S.ids.factura); await shareAnyone(S.ids.albaran); toast('Permisos aplicados'); }).catch(fail); break;
      case 'back': S.det = null; go('home'); refreshList(); break;
      case 'shot': S.cap.target = d.t; $('#cam').click(); break;
      case 'gallery': S.cap.target = d.t; $('#gal').click(); break;
      case 'rmpage': S.cap[d.t].splice(+d.i, 1); saveDraft(); render(); break;
      case 'capcancel': if (!S.cap.main.length && !S.cap.card.length || await confirmDlg('¿Descartar las fotos hechas?', 'Descartar')) { S.cap.urls.forEach((u) => URL.revokeObjectURL(u)); S.cap = null; await DB.del('draft'); go('home'); } break;
      case 'capdone': finishCapture(); break;
      case 'revsave': { const it = S.rev.item, data = readForm(it.kind); it.data = data; it.status = 'extraido'; it.by = it.by || 'manual';
        putIfExists(it).catch((x) => console.warn(x)); withAuth(() => doSaveReview(data)).catch(fail); break; }
      case 'revretry': reviewExtract(); break;
      case 'revother': reviewExtract(getS().provider === 'gemini' ? 'claude' : 'gemini'); break;
      case 'revleave': {
        const it = S.rev.item, data = readForm(it.kind);
        if (Object.values(data).some((v) => v) && it.status !== 'extraido') { it.status = 'extraido'; it.by = 'manual'; }
        if (it.status === 'extraido') it.data = data;
        await DB.put(it); leaveReview(); await refreshPend(); go('pending'); break;
      }
      case 'revdel': if (await confirmDlg('¿Descartar este escaneo? No se podrá recuperar.', 'Descartar')) { const it = S.rev.item; leaveReview(); await discardItem(it); await refreshPend(); go('home'); } break;
      case 'detsave': {
        const { kind, id } = S.det, r = S.rows[kind].find((x) => x.id === id);
        const upd = { ...r, ...readForm(kind) }, st = $('#dstate').checked;
        if (st !== r.estado) { upd.estado = st; upd.estMod = dateToSerial(); }
        withAuth(async () => { const done = busy('Guardando…'); try { await ensureResources(); await updateRecord(kind, upd);
          const debtId = kind === 'cheque' ? upd.deuda : kind === 'emitida' ? upd.id : null;
          if (debtId) for (const x of S.rows.cheque.filter((c) => c.id !== upd.id && c.deuda === debtId && c.total !== upd.total)) await updateRecord('cheque', { ...x, total: upd.total });
          await loadRows(kind); if (debtId) { await loadRows('cheque'); await syncEmitidas(); } toast('Cambios guardados'); S.det = null; go('home'); } finally { done(); } }).catch(fail);
        break;
      }
      case 'retryall': { const done = busy('Procesando pendientes…'); try { await processQueue(true); } finally { done(); } break; }
      case 'pendopen': { const it = await DB.get(d.id); openReview(it, false); break; }
      case 'pendretry': { const done = busy('Reintentando…'); try { await processItem(await DB.get(d.id), true); await refreshPend(); } finally { done(); } render(); break; }
      case 'penddel': if (await confirmDlg('¿Eliminar este pendiente?', 'Eliminar')) { await discardItem(await DB.get(d.id)); await refreshPend(); render(); } break;
    }
  } catch (err) { fail(err); }
});

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'q') { S.f.q = t.value; refreshList(); }
  else if (t.closest && t.closest('#frm')) { const l = t.closest('.fld'); if (l && l.dataset.pend) l.classList.toggle('pend', t.value.trim() === ''); }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.name === 'deuda' && t.value) {
    const d = allDebts().find((x) => x.id === t.value);
    if (d) for (const k of ['proveedor', 'reparacion', 'total']) {
      const el = $(`#frm [name="${k}"]`); el.value = d[k] || ''; el.closest('.fld').classList.remove('pend');
    }
  }
  if (t.id === 'ffield') { S.f.field = t.value; refreshList(); }
  else if (t.id === 'farch') { S.f.arch = t.value; refreshList(); }
  else if (t.id === 'ffrom') { S.f.from = t.value; refreshList(); }
  else if (t.id === 'fto') { S.f.to = t.value; refreshList(); }
  else if (t.id === 'enh') S.cap.enhance = t.checked;
  else if (t.name === 'prov') setS({ provider: t.value });
  else if (t.dataset && t.dataset.set) setS({ [t.dataset.set]: t.value });
  else if (t.id === 'cam' || t.id === 'gal') onPhoto(t);
  else if (t.id === 'dstate') { /* se aplica al guardar */ }
});
async function onPhoto(inp) {
  const file = inp.files && inp.files[0]; inp.value = ''; if (!file || !S.cap) return;
  const done = busy('Procesando foto…');
  try { const b = await photoToJpeg(file, S.cap.enhance); S.cap[S.cap.target].push(b); await saveDraft(); } catch (e) { fail(e); } finally { done(); }
  if (S.view === 'capture') render();
}

/* ================= arranque ================= */
async function refreshAll() {
  await ensureResources();
  await Promise.all(['factura', 'albaran', 'emitida', 'cheque'].map(loadRows));
  await syncEmitidas();
  if (S.view === 'home') render();
}
async function kick() {
  try {
    await refreshPend();
    if (navigator.onLine) await processQueue(false);
    if (Auth.valid() && navigator.onLine) await refreshAll();
  } catch (e) { if (!(e instanceof AuthError)) console.warn(e); }
}
function loadGis() {
  if (window.google && google.accounts) return;
  const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
  s.onload = () => { Auth.init(); }; document.head.appendChild(s);
}
(async function main() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  await DB.open();
  S.ids = JSON.parse(localStorage.getItem('ta_ids') || '{}');
  for (const k of ['factura', 'albaran', 'emitida', 'cheque']) { try { S.rows[k] = JSON.parse(localStorage.getItem('ta_cache_' + k) || '[]').filter((o) => /^[FAC][a-z0-9]{2,}$/i.test(o.id)); } catch (e) { S.rows[k] = []; } }
  Auth.load(); Auth.consumeHash();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const dr = await DB.get('draft');
  if (dr && (dr.main.length || dr.card.length)) { S.cap = { ...dr, target: 'main', urls: new Map() }; S.view = 'capture'; toast('Recuperadas las fotos sin terminar. Pulsa "Continuar".', 6000); }
  render(); loadGis();
  window.addEventListener('online', () => { loadGis(); kick(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
  await kick();
})();
