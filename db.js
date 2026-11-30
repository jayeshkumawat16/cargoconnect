// db.js — Atomic IndexedDB Layer for CargoConnect
// Single-browser multi-partner persistence with atomic compound transactions.

const DB_NAME = 'CargoConnectDB';
const DB_VERSION = 1;

export const STORES = {
  SHIPMENTS: 'shipments',
  DOCUMENTS: 'documents',
  DOCUMENT_BLOBS: 'documentBlobs',
  AUDIT_LOGS: 'auditLogs',
  CHECKPOINTS: 'checkpoints',
  MESSAGES: 'messages',
  ALERTS: 'alerts',
  META: 'meta'
};

let dbPromise = null;

/**
 * Generate a collision-resistant unique ID.
 * @param {string} prefix
 * @returns {string}
 */
export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Promisify an IDBRequest.
 * @param {IDBRequest} request
 * @returns {Promise<any>}
 */
export function promisifyRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

/**
 * Open (and initialize/upgrade if needed) the CargoConnect IndexedDB database.
 * @returns {Promise<IDBDatabase>}
 */
export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORES.SHIPMENTS)) {
        const store = db.createObjectStore(STORES.SHIPMENTS, { keyPath: 'id' });
        store.createIndex('lifecycleStatus', 'lifecycleStatus', { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.DOCUMENTS)) {
        const store = db.createObjectStore(STORES.DOCUMENTS, { keyPath: 'id' });
        store.createIndex('shipmentId', 'shipmentId', { unique: false });
        store.createIndex('docType', 'docType', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.DOCUMENT_BLOBS)) {
        db.createObjectStore(STORES.DOCUMENT_BLOBS, { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains(STORES.AUDIT_LOGS)) {
        const store = db.createObjectStore(STORES.AUDIT_LOGS, { keyPath: 'id' });
        store.createIndex('shipmentId', 'shipmentId', { unique: false });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.CHECKPOINTS)) {
        const store = db.createObjectStore(STORES.CHECKPOINTS, { keyPath: 'id' });
        store.createIndex('shipmentId', 'shipmentId', { unique: false });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.MESSAGES)) {
        const store = db.createObjectStore(STORES.MESSAGES, { keyPath: 'id' });
        store.createIndex('shipmentId', 'shipmentId', { unique: false });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.ALERTS)) {
        const store = db.createObjectStore(STORES.ALERTS, { keyPath: 'id' });
        store.createIndex('shipmentId', 'shipmentId', { unique: false });
        store.createIndex('dedupeKey', 'dedupeKey', { unique: false });
        store.createIndex('severity', 'severity', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.META)) {
        db.createObjectStore(STORES.META, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Failed to open IndexedDB database'));
    };

    request.onblocked = () => {
      reject(new Error('Database upgrade blocked by another open tab. Please close other CargoConnect tabs and reload.'));
    };
  });

  return dbPromise;
}

/**
 * Execute an atomic IndexedDB transaction.
 * IMPORTANT: Never await non-IDB promises inside `fn` to prevent TransactionInactiveError.
 * @param {string|string[]} storeNames
 * @param {'readonly'|'readwrite'} mode
 * @param {(stores: Record<string, IDBObjectStore>, tx: IDBTransaction) => any} fn
 * @returns {Promise<any>}
 */
export async function runTransaction(storeNames, mode, fn) {
  const db = await openDB();
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];

  return new Promise((resolve, reject) => {
    let settled = false;
    const tx = db.transaction(names, mode);
    const storeMap = {};
    for (const name of names) {
      storeMap[name] = tx.objectStore(name);
    }

    let resultValue;

    tx.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve(resultValue);
      }
    };

    tx.onerror = () => {
      if (!settled) {
        settled = true;
        reject(tx.error || new Error('IndexedDB transaction error'));
      }
    };

    tx.onabort = () => {
      if (!settled) {
        settled = true;
        reject(tx.error || new Error('IndexedDB transaction aborted'));
      }
    };

    try {
      const maybePromise = fn(storeMap, tx);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise
          .then((val) => {
            resultValue = val;
          })
          .catch((err) => {
            if (!settled) {
              settled = true;
              try {
                tx.abort();
              } catch (_) {
                // Ignore abort error if already inactive
              }
              reject(err);
            }
          });
      } else {
        resultValue = maybePromise;
      }
    } catch (err) {
      if (!settled) {
        settled = true;
        try {
          tx.abort();
        } catch (_) {
          // Ignore abort error
        }
        reject(err);
      }
    }
  });
}

// ============================================================================
// Read Helpers
// ============================================================================

export async function getAllShipments() {
  return runTransaction(STORES.SHIPMENTS, 'readonly', async (stores) => {
    const items = await promisifyRequest(stores[STORES.SHIPMENTS].getAll());
    return items.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  });
}

export async function getShipmentById(id) {
  return runTransaction(STORES.SHIPMENTS, 'readonly', (stores) =>
    promisifyRequest(stores[STORES.SHIPMENTS].get(id))
  );
}

export async function getAllDocuments() {
  return runTransaction(STORES.DOCUMENTS, 'readonly', (stores) =>
    promisifyRequest(stores[STORES.DOCUMENTS].getAll())
  );
}

export async function getDocumentsByShipment(shipmentId) {
  return runTransaction(STORES.DOCUMENTS, 'readonly', (stores) => {
    const index = stores[STORES.DOCUMENTS].index('shipmentId');
    return promisifyRequest(index.getAll(shipmentId));
  });
}

export async function getDocumentById(docId) {
  return runTransaction(STORES.DOCUMENTS, 'readonly', (stores) =>
    promisifyRequest(stores[STORES.DOCUMENTS].get(docId))
  );
}

export async function getDocumentBlob(blobId) {
  return runTransaction(STORES.DOCUMENT_BLOBS, 'readonly', (stores) =>
    promisifyRequest(stores[STORES.DOCUMENT_BLOBS].get(blobId))
  );
}

export async function getAllAuditLogs() {
  return runTransaction(STORES.AUDIT_LOGS, 'readonly', async (stores) => {
    const logs = await promisifyRequest(stores[STORES.AUDIT_LOGS].getAll());
    return logs.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  });
}

export async function getAuditLogsByShipment(shipmentId) {
  return runTransaction(STORES.AUDIT_LOGS, 'readonly', async (stores) => {
    const index = stores[STORES.AUDIT_LOGS].index('shipmentId');
    const logs = await promisifyRequest(index.getAll(shipmentId));
    return logs.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  });
}

export async function getCheckpointsByShipment(shipmentId) {
  return runTransaction(STORES.CHECKPOINTS, 'readonly', async (stores) => {
    const index = stores[STORES.CHECKPOINTS].index('shipmentId');
    const items = await promisifyRequest(index.getAll(shipmentId));
    return items.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  });
}

export async function getMessagesByShipment(shipmentId) {
  return runTransaction(STORES.MESSAGES, 'readonly', async (stores) => {
    const index = stores[STORES.MESSAGES].index('shipmentId');
    const items = await promisifyRequest(index.getAll(shipmentId));
    return items.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  });
}

export async function getAllAlerts() {
  return runTransaction(STORES.ALERTS, 'readonly', async (stores) => {
    const alerts = await promisifyRequest(stores[STORES.ALERTS].getAll());
    const rank = { CRITICAL: 0, WARNING: 1, INFO: 2 };
    return alerts.sort((a, b) => {
      if (a.acknowledged !== b.acknowledged) return a.acknowledged ? 1 : -1;
      if ((rank[a.severity] ?? 9) !== (rank[b.severity] ?? 9)) {
        return (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9);
      }
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
  });
}

export async function getMeta(key) {
  return runTransaction(STORES.META, 'readonly', async (stores) => {
    const record = await promisifyRequest(stores[STORES.META].get(key));
    return record ? record.value : undefined;
  });
}

export async function setMeta(key, value) {
  return runTransaction(STORES.META, 'readwrite', (stores) => {
    stores[STORES.META].put({ key, value });
  });
}

// ============================================================================
// Atomic Compound Write Helpers
// ============================================================================

/**
 * Create a new shipment along with its initial immutable audit log entry atomically.
 */
export async function createShipmentAtomic(shipment, auditEntry) {
  return runTransaction([STORES.SHIPMENTS, STORES.AUDIT_LOGS], 'readwrite', (stores) => {
    stores[STORES.SHIPMENTS].add(shipment);
    stores[STORES.AUDIT_LOGS].add(auditEntry);
    return shipment;
  });
}

/**
 * Update a shipment and append an immutable audit log atomically.
 */
export async function updateShipmentWithAuditAtomic(shipment, auditEntry) {
  return runTransaction([STORES.SHIPMENTS, STORES.AUDIT_LOGS], 'readwrite', (stores) => {
    stores[STORES.SHIPMENTS].put(shipment);
    stores[STORES.AUDIT_LOGS].add(auditEntry);
    return shipment;
  });
}

/**
 * Atomically store a document blob, document metadata record, updated shipment, and audit log.
 */
export async function saveDocumentVersionAtomic({ blobRecord, docRecord, shipment, auditEntry }) {
  return runTransaction(
    [STORES.DOCUMENT_BLOBS, STORES.DOCUMENTS, STORES.SHIPMENTS, STORES.AUDIT_LOGS],
    'readwrite',
    (stores) => {
      stores[STORES.DOCUMENT_BLOBS].put(blobRecord);
      stores[STORES.DOCUMENTS].put(docRecord);
      stores[STORES.SHIPMENTS].put(shipment);
      stores[STORES.AUDIT_LOGS].add(auditEntry);
      return { docRecord, shipment };
    }
  );
}

/**
 * Atomically update document review metadata, updated shipment statuses, and audit log.
 */
export async function updateDocumentReviewAtomic({ docRecord, shipment, auditEntry }) {
  return runTransaction(
    [STORES.DOCUMENTS, STORES.SHIPMENTS, STORES.AUDIT_LOGS],
    'readwrite',
    (stores) => {
      stores[STORES.DOCUMENTS].put(docRecord);
      stores[STORES.SHIPMENTS].put(shipment);
      stores[STORES.AUDIT_LOGS].add(auditEntry);
      return { docRecord, shipment };
    }
  );
}

/**
 * Atomically log a transit checkpoint and append an audit log (plus optional shipment timestamp update).
 */
export async function addCheckpointAtomic({ checkpoint, shipment, auditEntry }) {
  return runTransaction(
    [STORES.CHECKPOINTS, STORES.SHIPMENTS, STORES.AUDIT_LOGS],
    'readwrite',
    (stores) => {
      stores[STORES.CHECKPOINTS].add(checkpoint);
      if (shipment) {
        stores[STORES.SHIPMENTS].put(shipment);
      }
      stores[STORES.AUDIT_LOGS].add(auditEntry);
      return checkpoint;
    }
  );
}

/**
 * Add a shipment chat message atomically.
 */
export async function addChatMessageAtomic(message) {
  return runTransaction(STORES.MESSAGES, 'readwrite', (stores) => {
    stores[STORES.MESSAGES].add(message);
    return message;
  });
}

/**
 * Synchronize computed alerts into IndexedDB atomically, preserving acknowledgement state.
 */
export async function syncAlertsAtomic(nextAlerts) {
  return runTransaction(STORES.ALERTS, 'readwrite', (stores) => {
    stores[STORES.ALERTS].clear();
    for (const alert of nextAlerts) {
      stores[STORES.ALERTS].put(alert);
    }
    return nextAlerts;
  });
}

/**
 * Toggle alert acknowledgement state atomically.
 */
export async function setAlertAcknowledged(alertId, acknowledged, role) {
  return runTransaction(STORES.ALERTS, 'readwrite', async (stores) => {
    const existing = await promisifyRequest(stores[STORES.ALERTS].get(alertId));
    if (!existing) {
      throw new Error('Alert no longer exists.');
    }
    const updated = {
      ...existing,
      acknowledged: Boolean(acknowledged),
      acknowledgedBy: acknowledged ? role : null,
      acknowledgedAt: acknowledged ? new Date().toISOString() : null
    };
    stores[STORES.ALERTS].put(updated);
    return updated;
  });
}

/**
 * Clear all object stores atomically (used by Reset Demo Data and Restore Backup).
 */
export async function clearAllStores() {
  const allStoreNames = Object.values(STORES);
  return runTransaction(allStoreNames, 'readwrite', (stores) => {
    for (const name of allStoreNames) {
      stores[name].clear();
    }
  });
}

/**
 * Seed an entire dataset atomically across all stores.
 */
export async function bulkSeedAtomic({
  shipments = [],
  documents = [],
  documentBlobs = [],
  auditLogs = [],
  checkpoints = [],
  messages = [],
  alerts = [],
  meta = []
}) {
  const allStoreNames = Object.values(STORES);
  return runTransaction(allStoreNames, 'readwrite', (stores) => {
    for (const name of allStoreNames) {
      stores[name].clear();
    }
    for (const item of shipments) stores[STORES.SHIPMENTS].put(item);
    for (const item of documents) stores[STORES.DOCUMENTS].put(item);
    for (const item of documentBlobs) stores[STORES.DOCUMENT_BLOBS].put(item);
    for (const item of auditLogs) stores[STORES.AUDIT_LOGS].put(item);
    for (const item of checkpoints) stores[STORES.CHECKPOINTS].put(item);
    for (const item of messages) stores[STORES.MESSAGES].put(item);
    for (const item of alerts) stores[STORES.ALERTS].put(item);
    for (const item of meta) stores[STORES.META].put(item);
  });
}

// ============================================================================
// JSON Backup & Restore (with Blob Base64 Encoding)
// ============================================================================

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode file blob'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64, mimeType) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

/**
 * Export the entire CargoConnect database (including binary document blobs) as a JSON-serializable object.
 */
export async function exportFullBackup() {
  const snapshot = await runTransaction(Object.values(STORES), 'readonly', async (stores) => {
    const [
      shipments,
      documents,
      rawBlobs,
      auditLogs,
      checkpoints,
      messages,
      alerts,
      meta
    ] = await Promise.all([
      promisifyRequest(stores[STORES.SHIPMENTS].getAll()),
      promisifyRequest(stores[STORES.DOCUMENTS].getAll()),
      promisifyRequest(stores[STORES.DOCUMENT_BLOBS].getAll()),
      promisifyRequest(stores[STORES.AUDIT_LOGS].getAll()),
      promisifyRequest(stores[STORES.CHECKPOINTS].getAll()),
      promisifyRequest(stores[STORES.MESSAGES].getAll()),
      promisifyRequest(stores[STORES.ALERTS].getAll()),
      promisifyRequest(stores[STORES.META].getAll())
    ]);
    return { shipments, documents, rawBlobs, auditLogs, checkpoints, messages, alerts, meta };
  });

  // Encode blobs outside the transaction so the IDB transaction never stalls
  const encodedBlobs = [];
  for (const item of snapshot.rawBlobs) {
    const base64 = item.blob instanceof Blob ? await blobToBase64(item.blob) : '';
    encodedBlobs.push({
      id: item.id,
      mimeType: item.mimeType,
      fileName: item.fileName,
      base64
    });
  }

  return {
    app: 'CargoConnect',
    schemaVersion: DB_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      shipments: snapshot.shipments,
      documents: snapshot.documents,
      documentBlobs: encodedBlobs,
      auditLogs: snapshot.auditLogs,
      checkpoints: snapshot.checkpoints,
      messages: snapshot.messages,
      alerts: snapshot.alerts,
      meta: snapshot.meta
    }
  };
}

/**
 * Validate and restore a full JSON backup atomically.
 * @param {object} payload
 */
export async function importFullBackup(payload) {
  if (!payload || typeof payload !== 'object' || payload.app !== 'CargoConnect' || !payload.data) {
    throw new Error('Invalid backup file: missing CargoConnect backup signature.');
  }
  const { data } = payload;
  const requiredArrays = [
    'shipments',
    'documents',
    'documentBlobs',
    'auditLogs',
    'checkpoints',
    'messages',
    'alerts'
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(data[key])) {
      throw new Error(`Invalid backup file: "${key}" must be an array.`);
    }
  }

  // Decode blobs before opening the IDB write transaction
  const decodedBlobs = data.documentBlobs.map((item) => {
    if (!item || !item.id || typeof item.base64 !== 'string') {
      throw new Error('Invalid backup file: corrupted document blob entry.');
    }
    return {
      id: item.id,
      mimeType: item.mimeType || 'application/octet-stream',
      fileName: item.fileName || 'document',
      blob: base64ToBlob(item.base64, item.mimeType)
    };
  });

  await bulkSeedAtomic({
    shipments: data.shipments,
    documents: data.documents,
    documentBlobs: decodedBlobs,
    auditLogs: data.auditLogs,
    checkpoints: data.checkpoints,
    messages: data.messages,
    alerts: data.alerts,
    meta: Array.isArray(data.meta) ? data.meta : [{ key: 'seeded', value: true }]
  });
}
