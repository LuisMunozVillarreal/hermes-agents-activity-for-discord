// Extension-origin IndexedDB is not Discord-origin content-script storage.
export async function settings(mode = 'readonly', value) {
  const db = await new Promise((resolve,reject) => {
    const req = indexedDB.open('activity-options',1);
    req.onupgradeneeded = () => req.result.createObjectStore('options');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve,reject) => {
      const tx = db.transaction('options',mode);
      const store = tx.objectStore('options');
      const req = mode === 'readonly' ? store.get('connection') :
        value ? store.put(value,'connection') : store.delete('connection');
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
