import { send, HttpError } from "../../_lib.js";
import { ID_RE, readDrop, deleteDrop, isExpired, storageConfigured } from "../../drops/_store.js";
import { dropIdFromRequest } from "./meta.js";

const GONE = { ok: false, exists: false, error: "Drop Vaporized. This secret was already read and destroyed (or expired).", code: "gone" };

// POST /api/drops/<id>/burn : returns the ciphertext once, then permanently deletes it.
export default async function handler(req, res) {
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  if (req.method !== "POST") {
    // Link preview bots and prefetchers use GET/HEAD: never burn on those.
    res.setHeader("Allow", "POST");
    return send(res, 405, { ok: false, error: "Method not allowed. Use POST to reveal and burn.", code: "method_not_allowed" });
  }
  try {
    if (!storageConfigured()) throw new HttpError(503, "Drop storage is not configured on the server.", "storage_missing");
    const id = dropIdFromRequest(req);
    if (!ID_RE.test(id)) return send(res, 404, GONE);
    const found = await readDrop(id);
    if (!found) return send(res, 404, GONE);
    const deleted = await deleteDrop(id, found.etag);
    if (!deleted) return send(res, 404, GONE); // lost a race with another burn
    if (isExpired(found.record)) return send(res, 404, { ...GONE, code: "expired" });
    // Confirm the object is really gone (consistent origin read).
    const again = await readDrop(id);
    if (again) await deleteDrop(id).catch(() => {});
    return send(res, 200, {
      ok: true,
      burned: true,
      ciphertext: found.record.ciphertext,
      iv: found.record.iv,
      hasPassphrase: found.record.hasPassphrase === true,
      salt: found.record.salt || null,
    });
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { ok: false, error: err.message, code: err.code });
    console.error("ghostdrop burn error:", err && err.name, err && err.message);
    return send(res, 502, { ok: false, error: "Could not reveal this drop right now. Please try again.", code: "storage_unavailable" });
  }
}
