import { send, pepperConfigured, rpc } from "./_lib.js";
import { storageConfigured } from "./drops/_store.js";

export default async function handler(req, res) {
  let baseRpc = false;
  let blockNumber = null;
  try {
    const b = await rpc("eth_blockNumber", []);
    blockNumber = Number(BigInt(b));
    baseRpc = true;
  } catch { baseRpc = false; }
  const pepper = pepperConfigured();
  const storage = storageConfigured();
  send(res, 200, {
    ok: baseRpc && pepper && storage,
    service: "ghostdrop",
    version: "1.0.0",
    pepperConfigured: pepper,
    storageConfigured: storage,
    storage: "vercel-blob-private",
    baseRpc,
    baseBlockNumber: blockNumber,
    time: new Date().toISOString(),
  });
}
