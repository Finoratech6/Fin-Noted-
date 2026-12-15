(() => {
  'use strict';
  const DB = 'note-vector', STORE = 'notes';
  let dbp = null;

  function open() {
    if (!dbp) dbp = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB tidak tersedia di browser ini.'));
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => req.result.close();
        resolve(req.result);
      };
      req.onerror = () => { dbp = null; reject(req.error || new Error('Gagal membuka database.')); };
    });
    return dbp;
  }

  // Semua penulisan berjalan dalam satu transaksi: jika gagal, tidak ada yang berubah.
  function write(ops) {
    return open().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, 'readwrite');
      try { ops(t.objectStore(STORE)); } catch (err) { t.abort(); return reject(err); }
      t.oncomplete = () => resolve();
      t.onerror = t.onabort = () => reject(t.error || new Error('Penulisan database gagal.'));
    }));
  }

  window.NVDB = {
    getAll: () => open().then((db) => new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error || new Error('Gagal membaca catatan.'));
    })),
    put: (note) => write((s) => s.put(note)),
    putMany: (notes) => write((s) => notes.forEach((n) => s.put(n))),
    removeMany: (ids) => write((s) => ids.forEach((id) => s.delete(id)))
  };
})();
