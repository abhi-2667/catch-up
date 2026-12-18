let database;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("catch-up-outbox", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("messages", { keyPath: ["ownerId", "clientId"] })
        .createIndex("ownerId", "ownerId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    database = null;
    throw error;
  });
  return database;
}

async function transact(mode, operate) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("messages", mode);
    const request = operate(tx.objectStore("messages"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

export const listOutbox = (ownerId) => transact("readonly", (store) => store.index("ownerId").getAll(ownerId));
export const saveOutbox = (entry) => transact("readwrite", (store) => store.put(entry));
export const removeOutbox = (ownerId, clientId) => transact("readwrite", (store) => store.delete([ownerId, clientId]));
