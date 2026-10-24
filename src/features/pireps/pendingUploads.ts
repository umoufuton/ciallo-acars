import { ApiError } from '@/lib/api';
import { triggerPirepScoring, uploadPirepWithFallback } from '@/features/pireps/api';

const DB_NAME = 'ciallo_acars_pending_pireps';
const DB_VERSION = 1;
const STORE_NAME = 'pending_pirep_uploads';

export type PendingPirepUploadMetadata = {
  flightNumber?: string | null;
  departureIcao?: string | null;
  arrivalIcao?: string | null;
  dispatchId?: string | number | null;
};

export type PendingPirepUploadInput = {
  idempotencyKey: string;
  payload: unknown;
  metadata?: PendingPirepUploadMetadata;
};

export type PendingPirepUpload = PendingPirepUploadInput & {
  id: string;
  createdAt: string;
  attempts: number;
  lastAttemptAt: string | null;
  lastError: string | null;
};

export type PendingPirepFlushResult = {
  checked: number;
  uploaded: number;
  failed: number;
  remaining: number;
  errors: Array<{ id: string; message: string }>;
};

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open pending PIREP database'));
  });
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
  });
}

function errorMessage(error: unknown) {
  if (error instanceof ApiError) return `${error.message} (HTTP ${error.status})`;
  if (error instanceof Error) return error.message;
  return String(error);
}

function normalizeIdempotencyKey(value: string) {
  return value.trim();
}

export async function savePendingPirepUpload(input: PendingPirepUploadInput, lastError: string | null = null) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) {
    throw new Error('pending PIREP upload is missing an idempotency key');
  }

  const db = await openDb();
  let next: PendingPirepUpload | null = null;

  try {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const existingRequest = store.get(idempotencyKey);

    existingRequest.onsuccess = () => {
      const existing = existingRequest.result as PendingPirepUpload | undefined;
      next = {
        id: idempotencyKey,
        idempotencyKey,
        payload: input.payload,
        metadata: input.metadata,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        attempts: existing?.attempts ?? 0,
        lastAttemptAt: existing?.lastAttemptAt ?? null,
        lastError: lastError ?? existing?.lastError ?? null,
      };
      store.put(next);
    };

    await transactionDone(transaction);
  } finally {
    db.close();
  }

  if (!next) {
    throw new Error('Failed to save pending PIREP upload');
  }

  return next;
}

export async function listPendingPirepUploads() {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const records = await requestResult<PendingPirepUpload[]>(transaction.objectStore(STORE_NAME).getAll());
    return records.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  } finally {
    db.close();
  }
}

export async function removePendingPirepUpload(id: string) {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(id);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

async function markPendingPirepUploadFailed(upload: PendingPirepUpload, message: string) {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put({
      ...upload,
      attempts: upload.attempts + 1,
      lastAttemptAt: new Date().toISOString(),
      lastError: message,
    });
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function uploadPendingPirepUpload(token: string, upload: PendingPirepUpload) {
  try {
    const response = await uploadPirepWithFallback(token, upload.payload, {
      idempotencyKey: upload.idempotencyKey,
    });

    try {
      await removePendingPirepUpload(upload.id);
    } catch (error) {
      console.error('[pendingPireps.remove] failed after upload', {
        id: upload.id,
        error,
      });
    }

    const pirepId = response.pirep?.id;
    if (pirepId != null) {
      void triggerPirepScoring(token, pirepId).catch((scoreError) => {
        console.error('[pendingPireps.score] failed', {
          pirepId,
          error: scoreError,
        });
      });
    }

    return response;
  } catch (error) {
    try {
      await markPendingPirepUploadFailed(upload, errorMessage(error));
    } catch (storageError) {
      console.error('[pendingPireps.markFailed] failed', {
        id: upload.id,
        error: storageError,
      });
    }
    throw error;
  }
}

export async function flushPendingPirepUploads(token: string): Promise<PendingPirepFlushResult> {
  const uploads = await listPendingPirepUploads();
  let uploaded = 0;
  let failed = 0;
  const errors: PendingPirepFlushResult['errors'] = [];

  for (const upload of uploads) {
    try {
      await uploadPendingPirepUpload(token, upload);
      uploaded += 1;
    } catch (error) {
      const message = errorMessage(error);
      failed += 1;
      errors.push({ id: upload.id, message });

      if (error instanceof ApiError && error.status === 401) {
        break;
      }
    }
  }

  const remaining = Math.max(0, uploads.length - uploaded);
  return {
    checked: uploads.length,
    uploaded,
    failed,
    remaining,
    errors,
  };
}
