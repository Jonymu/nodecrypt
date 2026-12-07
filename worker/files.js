// 账号版文件存储 / Account-mode file storage
//
// 文件本体优先交给 Telegram（参考 K-Vault：机器人 sendDocument / getFile），D1 只
// 存元数据；未配置 Telegram 时退回 R2（binding FILES），再退回 KV（binding
// FILES_KV）。下载要求登录，文件 id 是不可猜的 UUID。
//
// Telegram 配置见 worker/telegram.js 顶部注释。

import {
	telegramConfigured,
	telegramFetchFile,
	telegramMaxBytes,
	telegramUpload
} from './telegram.js';
import { consumeRateLimit } from './rate-limit.js';

const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 20;

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

function storageOf(env) {
	if (telegramConfigured(env)) return 'telegram';
	if (env.FILES && typeof env.FILES.put === 'function') return 'r2';
	if (env.FILES_KV && typeof env.FILES_KV.put === 'function') return 'kv';
	return null;
}

function maxBytesOf(env, storage) {
	if (storage === 'telegram') return telegramMaxBytes(env);
	return DEFAULT_MAX_BYTES;
}

function formatMb(bytes) {
	return Math.round(bytes / (1024 * 1024)) + 'MB';
}

async function allowUpload(env, ip) {
	const result = await consumeRateLimit(env, 'upload:' + ip, RATE_LIMIT, RATE_WINDOW_MS);
	return result.allowed;
}

function safeName(name) {
	return String(name || 'file').replace(/[\\/\r\n"]/g, '_').slice(0, 180) || 'file';
}

async function upload(request, env, user) {
	const storage = storageOf(env);
	if (!storage) return json({ error: 'file storage is not configured' }, 503);
	const maxBytes = maxBytesOf(env, storage);
	const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
	if (!(await allowUpload(env, ip))) return json({ error: 'too many uploads, try again later' }, 429);

	let form = null;
	try {
		form = await request.formData();
	} catch (error) {
		return json({ error: 'invalid multipart body' }, 400);
	}
	const file = form.get('file');
	if (!file || typeof file === 'string') return json({ error: 'missing file' }, 400);
	if (file.size <= 0 || file.size > maxBytes) {
		return json({ error: 'file must be 1 byte - ' + formatMb(maxBytes) }, 413);
	}

	const id = crypto.randomUUID();
	const name = safeName(file.name);
	let storageKey = '';
	try {
		if (storage === 'telegram') {
			const uploaded = await telegramUpload(env, file);
			storageKey = uploaded.fileId;
		} else if (storage === 'r2') {
			storageKey = 'files/' + id;
			await env.FILES.put(storageKey, await file.arrayBuffer(), {
				httpMetadata: { contentType: file.type || 'application/octet-stream' }
			});
		} else {
			storageKey = 'files/' + id;
			await env.FILES_KV.put(storageKey, await file.arrayBuffer(), {
				metadata: { name, mime: file.type || '' }
			});
		}
	} catch (error) {
		console.error('[files] store failed', error && (error.message || error));
		return json({ error: storage === 'telegram' ? 'failed to store file on telegram' : 'failed to store file' }, 500);
	}

	await env.DB.prepare(
		'INSERT INTO files (id, owner_id, name, size, mime, storage, storage_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
	).bind(id, user.id, name, file.size, file.type || '', storage, storageKey, Date.now()).run();

	return json({
		file: { id, name, size: file.size, mime: file.type || '' },
		url: '/api/files/' + id
	}, 201);
}

function disposition(mime, name, forceDownload = false) {
	const inline = !forceDownload && (/^(image|video|audio)\//i.test(mime) || mime === 'application/pdf');
	return (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(name);
}

async function download(request, env, id) {
	const forceDownload = new URL(request.url).searchParams.get('download') === '1';
	const row = await env.DB.prepare(
		'SELECT id, name, size, mime, storage, storage_key FROM files WHERE id = ?'
	).bind(id).first();
	if (!row) return json({ error: 'not found' }, 404);

	const mime = row.mime || 'application/octet-stream';

	if (row.storage === 'telegram') {
		const upstream = await telegramFetchFile(env, row.storage_key, {
			range: request.headers.get('range'),
			method: request.method
		});
		if (!upstream) return json({ error: 'file is no longer available on telegram' }, 404);
		const headers = new Headers();
		headers.set('content-type', mime);
		headers.set('content-disposition', disposition(mime, row.name, forceDownload));
		headers.set('cache-control', 'private, max-age=3600');
		headers.set('x-content-type-options', 'nosniff');
		const length = upstream.headers.get('content-length');
		const range = upstream.headers.get('content-range');
		if (length) headers.set('content-length', length);
		else headers.set('content-length', String(row.size));
		if (upstream.headers.get('accept-ranges')) headers.set('accept-ranges', upstream.headers.get('accept-ranges'));
		else headers.set('accept-ranges', 'bytes');
		if (range) headers.set('content-range', range);
		return new Response(upstream.body, { status: upstream.status, headers });
	}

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

	const headers = {
		'content-type': mime,
		'content-length': String(row.size),
		'content-disposition': disposition(mime, row.name, forceDownload),
		'cache-control': 'private, max-age=3600',
		'x-content-type-options': 'nosniff'
	};
	return new Response(body, { status: 200, headers });
}

export async function handleFiles(request, env, url, user) {
	if (!env.DB) return json({ error: 'accounts are not configured' }, 503);

	if (url.pathname === '/api/files/config' && request.method === 'GET') {
		const storage = storageOf(env);
		return json({ storage: storage || 'none', maxBytes: storage ? maxBytesOf(env, storage) : 0 });
	}

	if (url.pathname === '/api/files' && request.method === 'POST') {
		return upload(request, env, user);
	}
	const match = /^\/api\/files\/([0-9a-f-]{36})$/i.exec(url.pathname);
	if (match && (request.method === 'GET' || request.method === 'HEAD')) {
		return download(request, env, match[1]);
	}
	return json({ error: 'not found' }, 404);
}
