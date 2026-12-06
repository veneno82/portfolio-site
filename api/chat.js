// Serverless function: the private chat log at /tool/chat (Mauro's requests, word for word,
// with Claude's answer to each one as the reply).
//   GET  /api/chat  -> needs the notes login cookie; returns { log, ts }
//   POST /api/chat  -> needs the writer token (Authorization: Bearer <token>); body { log: [...] }
//                      replaces the whole log. Only the token's SHA-256 lives here; the token
//                      itself stays on the PC that writes the log.
// Not listed in middleware.js on purpose: the writer has no cookie, so this route checks both itself.
import { createHash, timingSafeEqual } from 'crypto';
import { requireAuth, readBody, kv, kvConfigured } from './_auth.js';

const WRITER_SHA256 = 'ff5d7c785bd66cc3e43181ee0de03ee2fdfaec876f1610bb5c14c55b853b7d6e';
const MAX_BYTES = 900000;   // stays under Upstash's 1 MB request limit

function isWriter(req) {
  const m = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/);
  if (!m) return false;
  const got = createHash('sha256').update(m[1]).digest();
  const want = Buffer.from(WRITER_SHA256, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!kvConfigured()) return res.status(500).json({ error: 'KV not configured' });

  if (req.method === 'GET') {
    if (!requireAuth(req, res)) return;
    const [log, ts] = await Promise.all([kv(['GET', 'chat_log']), kv(['GET', 'chat_ts'])]);
    let entries = [];
    try { if (log) entries = JSON.parse(log); } catch (_) {}
    return res.json({ log: entries, ts: Number(ts) || 0 });
  }

  if (req.method === 'POST') {
    if (!isWriter(req)) return res.status(401).json({ error: 'unauthorized' });
    const { log } = readBody(req);
    if (!Array.isArray(log)) return res.status(400).json({ error: 'log must be an array' });
    const text = JSON.stringify(log);
    if (Buffer.byteLength(text) > MAX_BYTES) return res.status(413).json({ error: 'log too big' });
    const ts = Date.now();
    await kv(['SET', 'chat_log', text]);
    await kv(['SET', 'chat_ts', String(ts)]);
    return res.json({ ok: true, ts, entries: log.length });
  }

  res.status(405).end();
}
