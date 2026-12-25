# GhostDrop

Burn-after-reading encrypted links. App 3 of the Youcognito Virtual Privacy Ecosystem: https://youcognito.com

Live: https://ghostdrop-beta.vercel.app

## How it works

- **Create:** the browser generates a random 256-bit key and encrypts the secret note (up to 16 KB) with AES-256-GCM using the Web Crypto API. If a passphrase is set, the content key becomes SHA-256(random key || PBKDF2-SHA256(passphrase, salt, 200,000 iterations)), so neither the link alone nor the passphrase alone can decrypt. The browser sends only `{ ciphertext, iv, expiresIn, hasPassphrase, salt? }` to `POST /api/drops`.
- **Link:** `https://ghostdrop-beta.vercel.app/d/<id>#<base64url key>`. The key stays in the URL fragment, which browsers never send over HTTP.
- **Open:** `GET /d/<id>` and `GET /api/drops/<id>/meta` only check that the drop exists, so link-preview bots (iMessage, Telegram, X, Discord, Slack) never burn a drop.
- **Reveal & Burn Forever:** `POST /api/drops/<id>/burn` reads the ciphertext, deletes it from storage with a conditional delete (only one of several simultaneous burns can win), confirms it is gone, and returns it. The browser decrypts locally. A wrong passphrase keeps the fetched ciphertext in the page so the recipient can retry without another server read.
- **Expiry:** 1 hour, 24 hours, or 7 days. Expired drops are deleted when touched, and storage auto-deletes leftovers after 8 days.

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Reports storage, `DROP_PEPPER`, and Base RPC status. |
| `POST /api/drops` | Stores encrypted data, returns `{ id, expiresAt }`. First drop per browser is free (signed HttpOnly `gd_trial` cookie). |
| `GET /api/drops/:id/meta` | `{ exists, hasPassphrase, expiresAt }` or 404. Never burns. |
| `POST /api/drops/:id/burn` | Returns ciphertext once and permanently deletes it. Second call returns 404. |
| `GET/POST /api/access` | Free-trial status, and verification of a 10,000,000 YOUCOG holder address or a 1.00 USDC Base donation. |

## Storage

Private Vercel Blob store `ghostdrop-drops` (Hobby free tier). Reads use `useCache: false` so a deleted drop is never served from the CDN cache.

## Environment

- `DROP_PEPPER`: random server secret for signing the free-trial cookie.
- `BLOB_READ_WRITE_TOKEN`: added automatically when the Blob store is linked.

## Develop

```
npm install
npm run build
BASE_URL=https://ghostdrop-beta.vercel.app node test/live-api.mjs
```
