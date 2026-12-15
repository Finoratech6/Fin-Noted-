(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  const fmt = (t) => new Date(t).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  const hm = (t) => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const wc = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
  const nf = (n) => n.toLocaleString('id-ID');
  const excerpt = (t) => t.replace(/(^|\n)\s*(#+|>|-|\d+\.)\s+/g, ' ').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);

  const S = { notes: [], view: 'home', editing: null, query: '', filter: { nb: '', cat: '', tag: '' }, sort: 'updated', focus: false, preview: false, timer: null, pending: null };
  const TITLES = { all: 'Semua Catatan', favorites: 'Favorit', pinned: 'Disematkan', trash: 'Sampah' };
  const SUBS = { all: 'Semua catatan aktif', favorites: 'Catatan yang kamu tandai favorit', pinned: 'Catatan yang disematkan', trash: 'Catatan di sampah bisa dipulihkan' };
  const MD = { h: ['## ', 1], q: ['> ', 1], ul: ['- ', 1], ol: ['1. ', 1], ck: ['- [ ] ', 1], b: ['**', '**'], i: ['*', '*'], u: ['<u>', '</u>'], code: ['```\n', '\n```'], link: ['[', '](https://)'] };
  let prefs = { fs: 15 };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem('nv-prefs') || '{}') }; } catch {}

  const find = (id) => S.notes.find((n) => n.id === id);
  const active = () => S.notes.filter((n) => !n.deletedAt);
  const trashed = () => S.notes.filter((n) => n.deletedAt);
  const isBlank = (n) => !n.title.trim() && !n.body.trim();

  function sanitize(n) {
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !n.id) return null;
    const s = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
    const t = (v) => (Number.isFinite(v) ? v : Date.now());
    return {
      id: n.id.slice(0, 64), title: s(n.title, 300), body: s(n.body, 500000),
      notebook: s(n.notebook, 80).trim(), category: s(n.category, 80).trim(),
      tags: Array.isArray(n.tags) ? [...new Set(n.tags.map((x) => s(x, 40).trim()).filter(Boolean))].slice(0, 30) : [],
      pinned: !!n.pinned, favorite: !!n.favorite,
      deletedAt: Number.isFinite(n.deletedAt) ? n.deletedAt : null,
      createdAt: t(n.createdAt), updatedAt: t(n.updatedAt)
    };
  }

  function status(text, kind = '') { $$('[data-save]').forEach((el) => { el.textContent = text; el.className = 'save ' + kind; }); }

  let toastTimer;
  function toast(msg, kind = '') {
    const el = $('#toast');
    el.textContent = msg; el.className = 'toast show ' + kind;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.className = 'toast'), 3800);
  }

  // Dialog konfirmasi buatan sendiri (confirm() tidak tersedia di halaman yang dipublikasikan).
  function ask({ title, text, ok = 'Lanjutkan', danger = false }) {
    return new Promise((resolve) => {
      const m = $('#modal'), okB = $('#modal-ok'), cancelB = $('#modal-cancel');
      $('#modal-title').textContent = title; $('#modal-text').textContent = text;
      okB.textContent = ok; okB.className = 'btn ' + (danger ? 'danger-solid' : 'primary');
      const done = (v) => { m.hidden = true; okB.onclick = cancelB.onclick = m.onclick = null; resolve(v); };
      okB.onclick = () => done(true);
      cancelB.onclick = () => done(false);
      m.onclick = (e) => { if (e.target === m) done(false); };
      m.hidden = false;
      cancelB.focus();
    });
  }

  async function saveNote(n) {
    n.updatedAt = Date.now();
    try {
      await NVDB.put(n);
      status('Tersimpan ' + hm(n.updatedAt));
      return true;
    } catch (err) {
      console.error(err);
      status('Gagal menyimpan', 'error');
      toast('Penyimpanan gagal. Perubahan terakhir mungkin belum tersimpan. Ekspor cadangan JSON sebagai pengaman.', 'error');
      return false;
    }
  }

  function schedule(n) {
    S.pending = n;
    status('Menyimpan…');
    clearTimeout(S.timer);
    S.timer = setTimeout(flush, 700);
  }

  async function flush() {
    clearTimeout(S.timer); S.timer = null;
    const n = S.pending; S.pending = null;
    if (n) await saveNote(n);
  }

  // Dipanggil saat meninggalkan editor: catatan kosong dibuang, catatan lain disimpan.
  async function leave() {
    const n = S.editing && find(S.editing);
    if (n && isBlank(n) && !n.deletedAt) {
      if (S.pending === n) { S.pending = null; clearTimeout(S.timer); S.timer = null; }
      S.notes = S.notes.filter((x) => x !== n);
      S.editing = null;
      try { await NVDB.removeMany([n.id]); } catch (err) { console.error(err); }
      return;
    }
    await flush();
  }

  async function load() {
    try { S.notes = (await NVDB.getAll()).map(sanitize).filter(Boolean); }
    catch (err) { console.error(err); S.notes = []; toast('Database tidak bisa dibuka. Periksa pengaturan penyimpanan browser.', 'error'); }
  }

  function tally(get) {
    const m = new Map();
    active().forEach((n) => [].concat(get(n)).filter(Boolean).forEach((k) => m.set(k, (m.get(k) || 0) + 1)));
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'id'));
  }

  const opts = (list, val, label) => `<option value="">${label}</option>` + list.map(([k, c]) => `<option value="${esc(k)}"${k === val ? ' selected' : ''}>${esc(k)} (${c})</option>`).join('');

  function listNotes() {
    const q = S.query.trim().toLowerCase(), f = S.filter;
    const arr = S.notes
      .filter((n) => (S.view === 'trash' ? n.deletedAt : !n.deletedAt && (S.view !== 'favorites' || n.favorite) && (S.view !== 'pinned' || n.pinned)))
      .filter((n) => !q || [n.title, n.body, n.notebook, n.category, n.tags.join(' ')].join('\n').toLowerCase().includes(q))
      .filter((n) => (!f.nb || n.notebook === f.nb) && (!f.cat || n.category === f.cat) && (!f.tag || n.tags.includes(f.tag)));
    const cmp = {
      updated: (a, b) => b.updatedAt - a.updatedAt,
      created: (a, b) => b.createdAt - a.createdAt,
      title: (a, b) => (a.title || '').localeCompare(b.title || '', 'id')
    }[S.sort];
    return arr.sort(cmp);
  }

  function row(n) {
    const del = !!n.deletedAt;
    const tags = [n.notebook, n.category, ...n.tags].filter(Boolean).slice(0, 4).map(esc).join(' · ');
    const acts = del
      ? `<button class="btn ghost" data-act="restore" data-id="${n.id}">Pulihkan</button><button class="btn ghost danger" data-act="purge" data-id="${n.id}">Hapus permanen</button>`
      : `<button class="icon" data-act="fav" data-id="${n.id}" aria-pressed="${n.favorite}">Favorit</button><button class="icon" data-act="pin" data-id="${n.id}" aria-pressed="${n.pinned}">Sematkan</button><button class="icon" data-act="trash" data-id="${n.id}">Hapus</button>`;
    return `<li class="item${del ? '' : ' link'}"${del ? '' : ` data-open="${n.id}"`}>
      <div class="item-body"><h3>${esc(n.title.trim()) || 'Tanpa judul'}</h3>
      <p>${esc(excerpt(n.body)) || 'Belum ada isi'}</p>
      <div class="meta">${del ? 'Dihapus ' + fmt(n.deletedAt) : 'Diubah ' + fmt(n.updatedAt)}${tags ? ' · ' + tags : ''}</div></div>
      <div class="item-acts">${acts}</div></li>`;
  }

  const rows = (arr, empty = '') => (arr.length ? `<ul class="list">${arr.map(row).join('')}</ul>` : `<p class="sub">${empty}</p>`);
  const chips = (arr, kind, empty) => (arr.length ? `<div class="chips">${arr.map(([k, c]) => `<button class="chip" data-chip="${kind}" data-val="${esc(k)}">${esc(k)}<span>${c}</span></button>`).join('')}</div>` : `<p class="sub">${empty}</p>`);

  function greet() {
    const h = new Date().getHours();
    return h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 18 ? 'Selamat sore' : 'Selamat malam';
  }

  function homeHTML() {
    const a = active(), words = a.reduce((s, n) => s + wc(n.body), 0);
    const pinned = a.filter((n) => n.pinned), favs = a.filter((n) => n.favorite && !n.pinned).slice(0, 5);
    const recent = [...a].sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 6);
    const bin = trashed().sort((x, y) => y.deletedAt - x.deletedAt).slice(0, 3);
    return `<div class="wrap">
      <header class="page-head"><div><h1>${greet()}</h1><p class="sub">Apa yang ingin kamu tulis hari ini?</p></div><button class="btn primary" data-act="new">Catatan baru</button></header>
      <div class="stats-row"><div><b>${nf(a.length)}</b><span>Total catatan</span></div><div><b>${nf(words)}</b><span>Total kata</span></div><div><b>${nf(trashed().length)}</b><span>Di sampah</span></div></div>
      <h2>Terbaru</h2>${rows(recent, 'Belum ada catatan. Mulai dengan menulis catatan pertama kamu.')}
      ${pinned.length ? `<h2>Disematkan</h2>${rows(pinned)}` : ''}
      ${favs.length ? `<h2>Favorit</h2>${rows(favs)}` : ''}
      <h2>Buku catatan</h2>${chips(tally((n) => n.notebook), 'nb', 'Belum ada buku catatan.')}
      <h2>Kategori</h2>${chips(tally((n) => n.category), 'cat', 'Belum ada kategori.')}
      <h2>Tag</h2>${chips(tally((n) => n.tags), 'tag', 'Belum ada tag.')}
      ${bin.length ? `<h2>Baru dihapus</h2>${rows(bin)}` : ''}
    </div>`;
  }

  function notebooksHTML() {
    const nbs = tally((n) => n.notebook), loose = active().filter((n) => !n.notebook).length;
    return `<div class="wrap"><header class="page-head"><div><h1>Buku Catatan</h1><p class="sub">Kelompokkan catatan ke dalam buku catatan</p></div></header>
      ${nbs.length ? `<ul class="list">${nbs.map(([k, c]) => `<li class="item link" data-nb="${esc(k)}"><div class="item-body"><h3>${esc(k)}</h3><div class="meta">${c} catatan</div></div></li>`).join('')}</ul>` : '<p class="empty">Belum ada buku catatan. Isi kolom "Buku catatan" di editor untuk membuatnya.</p>'}
      ${loose ? `<p class="sub">${nf(loose)} catatan belum masuk buku catatan.</p>` : ''}</div>`;
  }

  function settingsHTML() {
    const fs = (v, t) => `<option value="${v}"${+prefs.fs === v ? ' selected' : ''}>${t}</option>`;
    return `<div class="wrap"><header class="page-head"><div><h1>Pengaturan</h1><p class="sub">Tampilan, data, dan informasi aplikasi</p></div></header>
      <h2>Tampilan</h2>
      <div class="setting"><div><strong>Ukuran teks</strong><p>Berlaku untuk editor dan daftar catatan.</p></div><select data-pref="fs" aria-label="Ukuran teks">${fs(14, 'Kecil')}${fs(15, 'Sedang')}${fs(17, 'Besar')}</select></div>
      <h2>Data</h2>
      <p class="sub">${nf(active().length)} catatan aktif dan ${nf(trashed().length)} di sampah, tersimpan di browser ini.</p>
      <div class="setting"><div><strong>Ekspor cadangan</strong><p>Unduh semua catatan sebagai berkas JSON.</p></div><button class="btn" data-act="export">Ekspor JSON</button></div>
      <div class="setting"><div><strong>Impor cadangan</strong><p>Hanya menerima berkas JSON dari Note Vector. Berkas divalidasi sebelum diimpor.</p></div><button class="btn" data-act="import">Impor JSON</button></div>
      <div class="setting"><div><strong>Kosongkan sampah</strong><p>Hapus permanen semua catatan di sampah.</p></div><button class="btn danger" data-act="empty-trash">Kosongkan</button></div>
      <h2>Privasi</h2><p class="sub">Catatan disimpan di browser ini dengan IndexedDB dan tidak dikirim ke server mana pun. Data belum dienkripsi, jadi jaga perangkat dan berkas cadangan kamu.</p>
      <h2>Tentang</h2><p class="sub">Note Vector versi 1.0.0 · FinoraTech<br>Think Clearly. Write Freely.</p></div>`;
  }

  function controls() {
    const f = S.filter, sorts = { updated: 'Terakhir diubah', created: 'Terbaru dibuat', title: 'Judul A–Z' };
    return `<div class="controls">
      <select data-filter="nb" aria-label="Filter buku catatan">${opts(tally((n) => n.notebook), f.nb, 'Semua buku catatan')}</select>
      <select data-filter="cat" aria-label="Filter kategori">${opts(tally((n) => n.category), f.cat, 'Semua kategori')}</select>
      <select data-filter="tag" aria-label="Filter tag">${opts(tally((n) => n.tags), f.tag, 'Semua tag')}</select>
      <select data-filter="sort" aria-label="Urutkan">${Object.entries(sorts).map(([k, l]) => `<option value="${k}"${S.sort === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
    </div>`;
  }

  function listHTML() {
    const trash = S.view === 'trash';
    return `<div class="wrap"><header class="page-head"><div><h1>${TITLES[S.view]}</h1><p class="sub">${SUBS[S.view]}</p></div>${trash ? '<button class="btn danger" data-act="empty-trash">Kosongkan sampah</button>' : ''}</header>
      ${trash ? '' : controls()}
      <ul class="list" id="list"></ul></div>`;
  }

  function emptyMsg() {
    if (S.query.trim() || S.filter.nb || S.filter.cat || S.filter.tag) return '<li class="empty">Tidak ada catatan yang cocok dengan pencarian atau filter.</li>';
    const m = { trash: 'Sampah kosong.', favorites: 'Belum ada catatan favorit.', pinned: 'Belum ada catatan yang disematkan.', all: 'Belum ada catatan. Tulis catatan pertama kamu.' };
    return `<li class="empty">${m[S.view]}</li>`;
  }

  function renderList() {
    const el = $('#list');
    if (!el) return;
    const arr = listNotes();
    el.innerHTML = arr.length ? arr.map(row).join('') : emptyMsg();
  }

  function renderMd(src) {
    let out = '', code = false, list = '';
    const close = () => { if (list) { out += `</${list}>`; list = ''; } };
    const open = (tag) => { if (list !== tag) { close(); out += `<${tag}>`; list = tag; } };
    const inline = (t) => t
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/&lt;u&gt;(.+?)&lt;\/u&gt;/g, '<u>$1</u>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    for (const raw of esc(src).split('\n')) {
      let m;
      if (raw.startsWith('```')) { close(); out += code ? '</code></pre>' : '<pre><code>'; code = !code; }
      else if (code) out += raw + '\n';
      else if ((m = raw.match(/^(#{1,3}) (.*)/))) { close(); const h = m[1].length + 1; out += `<h${h}>${inline(m[2])}</h${h}>`; }
      else if ((m = raw.match(/^&gt; ?(.*)/))) { close(); out += `<blockquote>${inline(m[1])}</blockquote>`; }
      else if ((m = raw.match(/^- \[( |x|X)\] (.*)/))) { open('ul'); out += `<li><input type="checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> ${inline(m[2])}</li>`; }
      else if ((m = raw.match(/^- (.*)/))) { open('ul'); out += `<li>${inline(m[1])}</li>`; }
      else if ((m = raw.match(/^\d+\. (.*)/))) { open('ol'); out += `<li>${inline(m[1])}</li>`; }
      else if (raw.trim()) { close(); out += `<p>${inline(raw)}</p>`; }
      else close();
    }
    close();
    if (code) out += '</code></pre>';
    return out;
  }

  function editorHTML(n) {
    const dl = (id, arr) => `<datalist id="${id}">${arr.map(([k]) => `<option value="${esc(k)}">`).join('')}</datalist>`;
    return `<div class="wrap">
      <div class="editor-head">
        <button class="btn ghost" data-act="back">← Kembali</button>
        <div class="head-r"><span class="save" data-save></span>
          <button class="icon" data-act="focus" aria-pressed="${S.focus}">Fokus</button>
          <button class="icon" data-act="preview" aria-pressed="${S.preview}">${S.preview ? 'Tulis' : 'Pratinjau'}</button>
          <button class="icon" data-act="dup">Duplikat</button>
          <button class="icon" data-act="trash">Hapus</button></div>
      </div>
      <input class="title-in" id="ed-title" placeholder="Judul catatan" aria-label="Judul" value="${esc(n.title)}">
      <div class="meta-row">
        <label class="field">Buku catatan<input id="ed-nb" list="dl-nb" value="${esc(n.notebook)}" maxlength="80"></label>
        <label class="field">Kategori<input id="ed-cat" list="dl-cat" value="${esc(n.category)}" maxlength="80"></label>
        <label class="field">Tag<input id="ed-tags" value="${esc(n.tags.join(', '))}" placeholder="pisahkan dengan koma" maxlength="400"></label>
      </div>
      ${dl('dl-nb', tally((x) => x.notebook))}${dl('dl-cat', tally((x) => x.category))}
      <div class="toolbar" role="toolbar" aria-label="Format teks"${S.preview ? ' hidden' : ''}>
        <button data-md="h" title="Judul">H</button><button data-md="b" title="Tebal (Ctrl+B)"><b>B</b></button><button data-md="i" title="Miring (Ctrl+I)"><i>I</i></button><button data-md="u" title="Garis bawah"><u>U</u></button><button data-md="q" title="Kutipan">❝</button><button data-md="ul" title="Daftar">•</button><button data-md="ol" title="Daftar bernomor">1.</button><button data-md="ck" title="Checklist">☐</button><button data-md="code" title="Blok kode">&lt;/&gt;</button><button data-md="link" title="Tautan">↗</button>
      </div>
      <textarea class="body-in" id="ed-body" placeholder="Mulai menulis…" aria-label="Isi catatan"${S.preview ? ' hidden' : ''}>${esc(n.body)}</textarea>
      <div class="preview" id="ed-preview"${S.preview ? '' : ' hidden'}></div>
      <div class="stats-bar" id="ed-stats"></div>
    </div>`;
  }

  function updateStats(n) {
    const w = wc(n.body), min = Math.max(1, Math.ceil(w / 200));
    $('#ed-stats').innerHTML = `<span>Kata ${nf(w)}</span><span>Karakter ${nf(n.body.length)}</span><span>Waktu baca ${w ? min + ' menit' : '0 menit'}</span><span>Terakhir diubah ${fmt(n.updatedAt)}</span><span>Dibuat ${fmt(n.createdAt)}</span>`;
  }

  function bindEditor(n) {
    const onInput = () => {
      n.title = $('#ed-title').value.slice(0, 300);
      n.body = $('#ed-body').value;
      n.notebook = $('#ed-nb').value.trim().slice(0, 80);
      n.category = $('#ed-cat').value.trim().slice(0, 80);
      n.tags = [...new Set($('#ed-tags').value.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 30);
      updateStats(n);
      schedule(n);
    };
    ['#ed-title', '#ed-body', '#ed-nb', '#ed-cat', '#ed-tags'].forEach((s) => $(s).addEventListener('input', onInput));
    $('#ed-body').addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (k === 'b' || k === 'i')) { e.preventDefault(); applyMd(k); }
    });
    if (S.preview) $('#ed-preview').innerHTML = renderMd(n.body) || '<p class="sub">Belum ada isi.</p>';
    updateStats(n);
  }

  function applyMd(k) {
    const ta = $('#ed-body');
    if (!ta || !MD[k]) return;
    const [pre, post] = MD[k];
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    if (post === 1) {
      const ls = s ? v.lastIndexOf('\n', s - 1) + 1 : 0;
      const le = v.indexOf('\n', e), end = le === -1 ? v.length : le;
      ta.setRangeText(v.slice(ls, end).split('\n').map((l) => pre + l).join('\n'), ls, end, 'select');
    } else {
      const sel = v.slice(s, e) || 'teks';
      ta.setRangeText(pre + sel + post, s, e, 'select');
      ta.selectionStart = s + pre.length;
      ta.selectionEnd = s + pre.length + sel.length;
    }
    ta.focus();
    ta.dispatchEvent(new Event('input'));
  }

  function render() {
    $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === S.view));
    const note = S.editing ? find(S.editing) : null;
    if (S.editing && !note) S.editing = null;
    if (!note) S.focus = false;
    $('#app').classList.toggle('focus', S.focus && !!note);
    const v = $('#view');
    if (note) { v.innerHTML = editorHTML(note); bindEditor(note); }
    else if (S.view === 'home') v.innerHTML = homeHTML();
    else if (S.view === 'notebooks') v.innerHTML = notebooksHTML();
    else if (S.view === 'settings') v.innerHTML = settingsHTML();
    else { v.innerHTML = listHTML(); renderList(); }
  }

  function closeMenu() { $('#app').classList.remove('menu'); }

  async function go(view, filter) {
    await leave();
    Object.assign(S, { view, editing: null, preview: false, focus: false, query: '', filter: filter || { nb: '', cat: '', tag: '' } });
    $('#search').value = '';
    closeMenu(); render(); $('#view').scrollTop = 0;
  }

  async function openNote(id) {
    await leave();
    Object.assign(S, { editing: id, preview: false, focus: false });
    render(); $('#view').scrollTop = 0;
  }

  // Catatan baru hanya disimpan ke database setelah pengguna mulai mengetik.
  async function createNote() {
    await leave();
    const now = Date.now();
    const n = { id: uid(), title: '', body: '', notebook: S.filter.nb, category: S.filter.cat, tags: S.filter.tag ? [S.filter.tag] : [], pinned: false, favorite: false, deletedAt: null, createdAt: now, updatedAt: now };
    S.notes.push(n);
    Object.assign(S, { editing: n.id, preview: false, focus: false });
    render();
    $('#ed-title').focus();
  }

  async function duplicate() {
    await flush();
    const src = find(S.editing);
    if (!src) return;
    const now = Date.now();
    const copy = { ...src, id: uid(), title: `${src.title.trim() || 'Tanpa judul'} (salinan)`, tags: [...src.tags], pinned: false, deletedAt: null, createdAt: now, updatedAt: now };
    S.notes.push(copy);
    Object.assign(S, { editing: copy.id, preview: false, focus: false });
    if (await saveNote(copy)) toast('Catatan diduplikasi.', 'success');
    render();
  }

  async function trashNote(id) {
    const n = find(id);
    if (!n) return;
    if (!(await ask({ title: 'Pindahkan ke Sampah?', text: 'Catatan ini bisa dipulihkan dari Sampah kapan saja.', ok: 'Pindahkan', danger: true }))) return;
    await flush();
    n.deletedAt = Date.now();
    if (S.editing === id) Object.assign(S, { editing: null, focus: false });
    await saveNote(n);
    render();
    toast('Catatan dipindahkan ke Sampah.');
  }

  async function toggle(id, key) {
    const n = find(id);
    if (!n) return;
    n[key] = !n[key];
    await saveNote(n);
    render();
  }

  async function restore(id) {
    const n = find(id);
    if (!n) return;
    n.deletedAt = null;
    await saveNote(n);
    render();
    toast('Catatan dipulihkan.', 'success');
  }

  async function purge(id) {
    const n = find(id);
    if (!n) return;
    if (!(await ask({ title: 'Hapus permanen?', text: `"${n.title.trim() || 'Tanpa judul'}" akan dihapus selamanya dan tidak bisa dikembalikan.`, ok: 'Hapus permanen', danger: true }))) return;
    try { await NVDB.removeMany([id]); }
    catch (err) { console.error(err); return toast('Gagal menghapus catatan.', 'error'); }
    S.notes = S.notes.filter((x) => x.id !== id);
    render();
    toast('Catatan dihapus permanen.');
  }

  async function emptyTrash() {
    const ids = trashed().map((n) => n.id);
    if (!ids.length) return toast('Sampah sudah kosong.');
    if (!(await ask({ title: 'Kosongkan sampah?', text: `${nf(ids.length)} catatan akan dihapus permanen dan tidak bisa dikembalikan.`, ok: 'Kosongkan', danger: true }))) return;
    try { await NVDB.removeMany(ids); }
    catch (err) { console.error(err); return toast('Gagal mengosongkan sampah.', 'error'); }
    S.notes = active();
    render();
    toast('Sampah dikosongkan.');
  }

  function exportJSON() {
    try {
      const body = JSON.stringify({ app: 'Note Vector', format: 1, exportedAt: new Date().toISOString(), notes: S.notes }, null, 2);
      const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `note-vector-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('Cadangan JSON sedang diunduh.', 'success');
    } catch (err) { console.error(err); toast('Ekspor gagal. Coba lagi.', 'error'); }
  }

  async function importJSON(file) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return toast('Berkas terlalu besar (maksimal 20 MB).', 'error');
    let data;
    try { data = JSON.parse(await file.text()); }
    catch { return toast('Berkas bukan JSON yang valid.', 'error'); }
    const arr = Array.isArray(data) ? data : Array.isArray(data?.notes) ? data.notes : null;
    if (!arr) return toast('Format berkas tidak dikenali. Pilih cadangan dari Note Vector.', 'error');
    const clean = arr.map(sanitize).filter(Boolean);
    if (!clean.length) return toast('Tidak ada catatan valid di dalam berkas.', 'error');
    const clash = clean.filter((n) => find(n.id)).length;
    const ok = await ask({
      title: 'Impor catatan?',
      text: `${nf(clean.length)} catatan akan diimpor.${clash ? ` ${nf(clash)} catatan dengan ID yang sama akan diganti oleh versi di berkas.` : ''}`,
      ok: 'Impor'
    });
    if (!ok) return;
    await flush();
    try { await NVDB.putMany(clean); }
    catch (err) { console.error(err); return toast('Impor gagal disimpan. Tidak ada data yang berubah.', 'error'); }
    const map = new Map(S.notes.map((n) => [n.id, n]));
    clean.forEach((n) => map.set(n.id, n));
    S.notes = [...map.values()];
    render();
    toast(`${nf(clean.length)} catatan berhasil diimpor.`, 'success');
  }

  async function onAct(act, id) {
    const cur = id || S.editing;
    switch (act) {
      case 'new': return createNote();
      case 'back': await leave(); Object.assign(S, { editing: null, focus: false }); return render();
      case 'focus': S.focus = !S.focus; return render();
      case 'preview': S.preview = !S.preview; return render();
      case 'dup': return duplicate();
      case 'trash': return trashNote(cur);
      case 'fav': return toggle(id, 'favorite');
      case 'pin': return toggle(id, 'pinned');
      case 'restore': return restore(id);
      case 'purge': return purge(id);
      case 'empty-trash': return emptyTrash();
      case 'export': return exportJSON();
      case 'import': return $('#import-file').click();
    }
  }

  function applyPrefs() {
    const v = [14, 15, 17].includes(+prefs.fs) ? +prefs.fs : 15;
    document.documentElement.style.setProperty('--fs', v + 'px');
  }
  function savePrefs() { try { localStorage.setItem('nv-prefs', JSON.stringify(prefs)); } catch {} }

  // Event wiring
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) go(b.dataset.view); });
  $('#new-btn').addEventListener('click', createNote);
  $('#menu-btn').addEventListener('click', () => $('#app').classList.toggle('menu'));
  $('#scrim').addEventListener('click', closeMenu);

  $('#view').addEventListener('click', (e) => {
    const t = e.target;
    const act = t.closest('[data-act]'); if (act) return onAct(act.dataset.act, act.dataset.id);
    const md = t.closest('[data-md]'); if (md) return applyMd(md.dataset.md);
    const row = t.closest('[data-open]'); if (row) return openNote(row.dataset.open);
    const nb = t.closest('[data-nb]'); if (nb) return go('all', { nb: nb.dataset.nb, cat: '', tag: '' });
    const chip = t.closest('[data-chip]');
    if (chip) { const f = { nb: '', cat: '', tag: '' }; f[chip.dataset.chip] = chip.dataset.val; go('all', f); }
  });

  $('#view').addEventListener('change', (e) => {
    const f = e.target.dataset.filter, p = e.target.dataset.pref;
    if (f === 'sort') { S.sort = e.target.value; renderList(); }
    else if (f) { S.filter[f] = e.target.value; renderList(); }
    if (p === 'fs') { prefs.fs = +e.target.value; savePrefs(); applyPrefs(); }
  });

  $('#search').addEventListener('input', async (e) => {
    S.query = e.target.value;
    const inList = ['all', 'favorites', 'pinned', 'trash'].includes(S.view) && !S.editing;
    if (S.query.trim() && !inList) {
      await leave();
      Object.assign(S, { view: 'all', editing: null, preview: false, focus: false });
      render();
    } else if (inList) renderList();
  });

  document.addEventListener('change', (e) => {
    if (e.target.id !== 'import-file') return;
    const file = e.target.files[0];
    e.target.value = '';
    importJSON(file);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#modal').hidden) return $('#modal-cancel').click();
      if (S.focus) { S.focus = false; return render(); }
      return closeMenu();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#search').focus(); }
  });

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', flush);

  async function init() {
    applyPrefs();
    navigator.storage?.persist?.().catch(() => {});
    await load();
    const blanks = S.notes.filter((n) => isBlank(n) && !n.deletedAt);
    if (blanks.length) {
      S.notes = S.notes.filter((n) => !blanks.includes(n));
      try { await NVDB.removeMany(blanks.map((n) => n.id)); toast(`${nf(blanks.length)} catatan kosong dibersihkan.`); }
      catch (err) { console.error(err); }
    }
    render();
    status('Siap');
  }
  init();
})();
