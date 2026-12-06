// 云端聊天记录（D1）/ Cloud chat history on D1
//
// 客户端加密后上传，服务端只按 id 存取密文。绑定 HISTORY_DB 才启用；
// 建表语句见 worker/history.sql，绑定方式见 wrangler.toml 的注释。

const MAX_BYTES = 300 * 1024;
const ID_RE = /^[a-f0-9]{64}$/;
const CIPHER_RE = /^[A-Za-z0-9+/=]+$/;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 20;
const writeHits = new Map();

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

export function historyStatus(env) {
	return { enabled: !!(env.HISTORY_DB && typeof env.HISTORY_DB.prepare === 'function') };
}

function allowWrite(ip) {
	const now = Date.now();
	if (writeHits.size > 1000) writeHits.clear();
	const bucket = writeHits.get(ip);
	if (!bucket || now - bucket.start >= RATE_WINDOW_MS) {
		writeHits.set(ip, { start: now, count: 1 });
		return true;
	}
	if (bucket.count >= RATE_LIMIT) return false;
	bucket.count += 1;
	return true;
}

export async function handleHistory(request, env) {
	if (!historyStatus(env).enabled) {
		return json({ error: 'cloud history is not configured' }, 503);
	}
	const url = new URL(request.url);

	if (request.method === 'GET') {
		const id = url.searchParams.get('id') || '';
		if (!ID_RE.test(id)) return json({ error: 'bad id' }, 400);
		const row = await env.HISTORY_DB
			.prepare('SELECT ciphertext, updated_at FROM history WHERE id = ?')
			.bind(id)
			.first();
		if (!row) return json({ ok: false, error: 'not found' }, 404);
		return json({ ok: true, id, ciphertext: row.ciphertext, updatedAt: row.updated_at });
	}

	if (request.method === 'PUT') {
		const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
		if (!allowWrite(ip)) return json({ error: 'too many writes, try again later' }, 429);
		const body = await request.json().catch(() => null);
		if (!body || !ID_RE.test(String(body.id || ''))) return json({ error: 'bad id' }, 400);
		const ciphertext = typeof body.ciphertext === 'string' ? body.ciphertext : '';
		if (!ciphertext || ciphertext.length > MAX_BYTES || !CIPHER_RE.test(ciphertext)) {
			return json({ error: 'bad ciphertext' }, 413);
		}
		const updatedAt = Number(body.updatedAt);
		if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0) {
			return json({ error: 'bad updatedAt' }, 400);
		}
		await env.HISTORY_DB.prepare(
			'INSERT INTO history (id, ciphertext, updated_at) VALUES (?, ?, ?) ' +
			'ON CONFLICT(id) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at'
		).bind(String(body.id), ciphertext, updatedAt).run();
		return json({ ok: true });
	}

	if (request.method === 'DELETE') {
		const id = url.searchParams.get('id') || '';
		if (!ID_RE.test(id)) return json({ error: 'bad id' }, 400);
		await env.HISTORY_DB.prepare('DELETE FROM history WHERE id = ?').bind(id).run();
		return json({ ok: true });
	}

	return json({ error: 'method not allowed' }, 405);
}
