import { send, HttpError } from "../../_lib.js";
import { ID_RE, readDrop, deleteDrop, isExpired, storageConfigured } from "../../drops/_store.js";

export function dropIdFromRequest(req) {
  const q = req.query || {};
  let id = typeof q.id === "string" ? q.id : "";
  if (!id) {
    const m = String(req.url || "").match(/\/api\/drops\/([^/?#]+)/);
    if (m) id = decodeURIComponent(m[1]);
  }
  return id;
}

const GONE = { ok: false, exists: false, error: "Drop Vaporized. This secret was already read and destroyed (or expired).", code: "gone" };

// GET /api/drops/<id>/meta : existence check only. NEVER burns or returns ciphertext.
export default async function handler(req, res) {
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { ok: false, error: "Method not allowed. Use GET.", code: "method_not_allowed" });
  }
  try {
    if (!storageConfigured()) throw new HttpError(503, "Drop storage is not configured on the server.", "storage_missing");
    const id = dropIdFromRequest(req);
    if (!ID_RE.test(id)) return send(res, 404, GONE);
    const found = await readDrop(id);
    if (!found) return send(res, 404, GONE);
    if (isExpired(found.record)) {
      await deleteDrop(id).catch(() => {});
      return send(res, 404, { ...GONE, code: "expired" });
    }
    return send(res, 200, {
      ok: true,
      exists: true,
      hasPassphrase: found.record.hasPassphrase === true,
      expiresAt: new Date(found.record.expiresAt).toISOString(),
    });
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { ok: false, error: err.message, code: err.code });
    console.error("ghostdrop meta error:", err && err.name, err && err.message);
    return send(res, 502, { ok: false, error: "Could not check this drop right now. Please try again.", code: "storage_unavailable" });
  }
}
