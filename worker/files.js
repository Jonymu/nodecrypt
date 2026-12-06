// 账号版文件存储 / Account-mode file storage
//
// 参考 K-Vault 的后端思路：Worker 接收 multipart，写入 Cloudflare 存储，D1 只存
// 元数据。优先用 R2（binding FILES），没有 R2 时退回 KV（binding FILES_KV，单文件
// 上限 20MB）。下载要求登录，文件 id 是不可猜的 UUID。

const MAX_BYTES = 20 * 1024 * 1024;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 20;
const uploadHits = new Map();

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

function storageOf(env) {
	if (env.FILES && typeof env.FILES.put === 'function') return 'r2';
	if (env.FILES_KV && typeof env.FILES_KV.put === 'function') return 'kv';
	return null;
}

function allowUpload(ip) {
	const now = Date.now();
	if (uploadHits.size > 1000) uploadHits.clear();
	const bucket = uploadHits.get(ip);
	if (!bucket || now - bucket.start >= RATE_WINDOW_MS) {
		uploadHits.set(ip, { start: now, count: 1 });
		return true;
	}
	if (bucket.count >= RATE_LIMIT) return false;
	bucket.count += 1;
	return true;
}

function safeName(name) {
	return String(name || 'file').replace(/[\\/\r\n"]/g, '_').slice(0, 180) || 'file';
}

async function upload(request, env, user) {
	const storage = storageOf(env);
	if (!storage) return json({ error: 'file storage is not configured' }, 503);
	const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
	if (!allowUpload(ip)) return json({ error: 'too many uploads, try again later' }, 429);

	let form = null;
	try {
		form = await request.formData();
	} catch (error) {
		return json({ error: 'invalid multipart body' }, 400);
	}
	const file = form.get('file');
	if (!file || typeof file === 'string') return json({ error: 'missing file' }, 400);
	if (file.size <= 0 || file.size > MAX_BYTES) return json({ error: 'file must be 1 byte - 20MB' }, 413);

	const id = crypto.randomUUID();
	const key = 'files/' + id;
	const buffer = await file.arrayBuffer();
	try {
		if (storage === 'r2') {
			await env.FILES.put(key, buffer, {
				httpMetadata: { contentType: file.type || 'application/octet-stream' }
			});
		} else {
			await env.FILES_KV.put(key, buffer, {
				metadata: { name: safeName(file.name), mime: file.type || '' }
			});
		}
	} catch (error) {
		console.error('[files] store failed', error && (error.message || error));
		return json({ error: 'failed to store file' }, 500);
	}

	await env.DB.prepare(
		'INSERT INTO files (id, owner_id, name, size, mime, storage, storage_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
	).bind(id, user.id, safeName(file.name), file.size, file.type || '', storage, key, Date.now()).run();

	return json({
		file: { id, name: safeName(file.name), size: file.size, mime: file.type || '' },
		url: '/api/files/' + id
	}, 201);
}

async function download(env, id) {
	const row = await env.DB.prepare(
		'SELECT id, name, size, mime, storage, storage_key FROM files WHERE id = ?'
	).bind(id).first();
	if (!row) return json({ error: 'not found' }, 404);

	let body = null;
	if (row.storage === 'r2' && env.FILES) {
		const object = await env.FILES.get(row.storage_key);
		if (!object) return json({ error: 'not found' }, 404);
		body = object.body;
	} else if (env.FILES_KV) {
		const value = await env.FILES_KV.get(row.storage_key, 'arrayBuffer');
		if (!value) return json({ error: 'not found' }, 404);
		body = value;
	} else {
		return json({ error: 'file storage is not configured' }, 503);
	}

	const mime = row.mime || 'application/octet-stream';
	const inline = /^(image|video|audio)\//i.test(mime) || mime === 'application/pdf';
	const headers = {
		'content-type': mime,
		'content-length': String(row.size),
		'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
		'cache-control': 'private, max-age=3600',
		'x-content-type-options': 'nosniff'
	};
	return new Response(body, { status: 200, headers });
}

export async function handleFiles(request, env, url, user) {
	if (!env.DB) return json({ error: 'accounts are not configured' }, 503);

	if (url.pathname === '/api/files' && request.method === 'POST') {
		return upload(request, env, user);
	}
	const match = /^\/api\/files\/([0-9a-f-]{36})$/i.exec(url.pathname);
	if (match && request.method === 'GET') {
		return download(env, match[1]);
	}
	return json({ error: 'not found' }, 404);
}
