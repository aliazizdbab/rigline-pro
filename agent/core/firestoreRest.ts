/**
 * RigLine Pro Agent Core — Pure Cloud Firestore REST API v1 Client
 *
 * Uses the signed-in user's Firebase ID token (or Service Account OAuth token)
 * so all reads and writes are strictly enforced by `firestore.rules`.
 */

import { firebaseConfig } from '../../src/services/firebase';

const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`;
const FIRESTORE_RUN_QUERY = `${FIRESTORE_BASE}:runQuery`;
const FIRESTORE_BATCH_WRITE = `${FIRESTORE_BASE}:batchWrite`;

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val) && Math.abs(val) <= 9_007_199_254_740_991) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map(toFirestoreValue),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function docToPlain<T>(doc: FirestoreDocument): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out as T;
}

function toFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

function docResourceName(docPath: string): string {
  const clean = docPath.replace(/^\/+/, '');
  return `projects/${firebaseConfig.projectId}/databases/(default)/documents/${clean}`;
}

async function fetchJson<T>(url: string, bearerToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Firestore HTTP ${res.status}: ${text.slice(0, 400)}`);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

export async function fsGetDoc<T>(docPath: string, bearerToken: string): Promise<T | null> {
  const url = `${FIRESTORE_BASE}/${docPath.replace(/^\/+/, '')}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${bearerToken}` },
  });
  if (res.status === 404) return null;
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Firestore GET ${docPath} HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const doc = JSON.parse(text) as FirestoreDocument;
  return docToPlain<T>(doc);
}

export async function fsListCollection<T>(colPath: string, bearerToken: string): Promise<T[]> {
  const results: T[] = [];
  let pageToken = '';
  do {
    const qp = new URLSearchParams({ pageSize: '500' });
    if (pageToken) qp.set('pageToken', pageToken);
    const url = `${FIRESTORE_BASE}/${colPath.replace(/^\/+/, '')}?${qp.toString()}`;
    const body = await fetchJson<{ documents?: FirestoreDocument[]; nextPageToken?: string }>(
      url,
      bearerToken,
    );
    for (const d of body.documents ?? []) {
      results.push(docToPlain<T>(d));
    }
    pageToken = body.nextPageToken ?? '';
  } while (pageToken);
  return results;
}

export async function fsQueryWorkspacesForUser<T>(uid: string, bearerToken: string): Promise<T[]> {
  const rows = await fetchJson<Array<{ document?: FirestoreDocument }>>(
    FIRESTORE_RUN_QUERY,
    bearerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'workspaces' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'memberUids' },
              op: 'ARRAY_CONTAINS',
              value: { stringValue: uid },
            },
          },
        },
      }),
    },
  );
  return rows.filter((r) => Boolean(r.document)).map((r) => docToPlain<T>(r.document!));
}

export async function fsSetDoc(
  docPath: string,
  data: Record<string, unknown>,
  bearerToken: string,
): Promise<void> {
  const url = `${FIRESTORE_BASE}/${docPath.replace(/^\/+/, '')}`;
  await fetchJson(url, bearerToken, {
    method: 'PATCH',
    body: JSON.stringify({ fields: toFields(data) }),
  });
}

export async function fsUpdateFields(
  docPath: string,
  data: Record<string, unknown>,
  bearerToken: string,
): Promise<void> {
  const cleanPath = docPath.replace(/^\/+/, '');
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  if (keys.length === 0) return;
  const qp = new URLSearchParams();
  for (const k of keys) qp.append('updateMask.fieldPaths', k);
  const url = `${FIRESTORE_BASE}/${cleanPath}?${qp.toString()}`;
  await fetchJson(url, bearerToken, {
    method: 'PATCH',
    body: JSON.stringify({ fields: toFields(data) }),
  });
}

export async function fsDeleteDoc(docPath: string, bearerToken: string): Promise<void> {
  const url = `${FIRESTORE_BASE}/${docPath.replace(/^\/+/, '')}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok && res.status !== 404) {
    const text = await res.text();
    throw new Error(`Firestore DELETE ${docPath} HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
}

export interface FirestoreBatchOp {
  type: 'set' | 'delete';
  path: string;
  data?: Record<string, unknown>;
}

export async function fsCommitBatch(
  ops: readonly FirestoreBatchOp[],
  bearerToken: string,
): Promise<void> {
  if (ops.length === 0) return;
  const CHUNK = 400;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const chunk = ops.slice(i, i + CHUNK);
    const writes = chunk.map((op) => {
      const name = docResourceName(op.path);
      if (op.type === 'delete') {
        return { delete: name };
      }
      return {
        update: {
          name,
          fields: toFields(op.data ?? {}),
        },
      };
    });
    await fetchJson(FIRESTORE_BATCH_WRITE, bearerToken, {
      method: 'POST',
      body: JSON.stringify({ writes }),
    });
  }
}
