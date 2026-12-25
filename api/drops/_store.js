import { get, put, del, head, BlobNotFoundError, BlobPreconditionFailedError } from "@vercel/blob";

// Persistent storage for encrypted drops: a PRIVATE Vercel Blob store.
// Only ciphertext is ever stored. Reads bypass the CDN cache (useCache: false)
// so a deleted (burned) drop can never be served from an edge cache.

export const EXPIRY_MS = { "1h": 3600e3, "24h": 86400e3, "7d": 7 * 86400e3 };
export const ID_RE = /^[A-Za-z0-9_-]{16}$/;

const pathFor = (id) => "drops/" + id + ".json";

export function storageConfigured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN));
}

function isNotFound(err) {
  if (!err) return false;
  if (BlobNotFoundError && err instanceof BlobNotFoundError) return true;
  return err.name === "BlobNotFoundError" || /not.?found|does not exist/i.test(String(err.message || ""));
}

async function streamToText(stream) {
  return await new Response(stream).text();
}

export async function saveDrop(id, record) {
  await put(pathFor(id), JSON.stringify(record), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: false,
    contentType: "application/json",
    cacheControlMaxAge: 60,
    ttlDays: 8, // safety net: storage auto-deletes leftovers after 8 days (max expiry is 7d)
  });
}

// Returns { record, etag } or null when missing.
export async function readDrop(id) {
  let res;
  try {
    res = await get(pathFor(id), { access: "private", useCache: false });
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
  if (!res || res.statusCode === 404 || !res.stream) return null;
  const text = await streamToText(res.stream);
  let record;
  try { record = JSON.parse(text); } catch { return null; }
  // Compressed responses carry a weak ETag (W/"...") which never satisfies a strong If-Match,
  // so normalize to the strong form before using it for the conditional delete.
  const rawEtag = (res.blob && res.blob.etag) || (res.headers && typeof res.headers.get === "function" && res.headers.get("etag")) || null;
  const etag = rawEtag ? String(rawEtag).replace(/^W\//, "") : null;
  return { record, etag };
}

// Deletes the drop. With an etag, uses a conditional delete so that when two
// burns race, only the first one succeeds. Returns true if this call deleted it.
export async function deleteDrop(id, etag) {
  try {
    if (etag) await del(pathFor(id), { ifMatch: etag });
    else await del(pathFor(id));
    return true;
  } catch (err) {
    if (BlobPreconditionFailedError && err instanceof BlobPreconditionFailedError) return false;
    if (err && (err.name === "BlobPreconditionFailedError" || /precondition/i.test(String(err.message || "")))) return false;
    if (isNotFound(err)) return false;
    throw err;
  }
}

export async function dropExists(id) {
  try {
    const h = await head(pathFor(id));
    return Boolean(h);
  } catch (err) {
    if (isNotFound(err)) return false;
    throw err;
  }
}

export function isExpired(record, now = Date.now()) {
  return !record || typeof record.expiresAt !== "number" || record.expiresAt <= now;
}
