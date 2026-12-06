// K-Vault 文件上传代理 / K-Vault upload proxy
//
// 浏览器把文件发到本 Worker，Worker 带着服务端 token 转发到 K-Vault，
// token 不会出现在前端。文件按原样保存（明文），适合自部署自用。
// 配置：KVAULT_URL、KVAULT_TOKEN、KVAULT_FOLDER（可选）、KVAULT_MAX_MB（可选）。

const DEFAULT_FOLDER = 'nodecrypt';
const DEFAULT_MAX_MB = 25;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 30;
const uploadHits = new Map();

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

export function kvaultConfig(env) {
	const base = String(env.KVAULT_URL || '').replace(/\/+$/, '');
	const token = String(env.KVAULT_TOKEN || '');
	const maxMb = Number(env.KVAULT_MAX_MB);
	const maxBytes = Math.max(1, Number.isFinite(maxMb) && maxMb > 0 ? maxMb : DEFAULT_MAX_MB) * 1024 * 1024;
	return {
		enabled: !!(base && token),
		base,
		token,
		folder: String(env.KVAULT_FOLDER || DEFAULT_FOLDER),
		maxBytes
	};
}

export function kvaultStatus(env) {
	const config = kvaultConfig(env);
	return {
		enabled: config.enabled,
		maxBytes: config.enabled ? config.maxBytes : 0
	};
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
	return String(name || 'file').replace(/[\\/\r\n]/g, '_').slice(0, 180) || 'file';
}

export async function handleKvaultUpload(request, env) {
	const config = kvaultConfig(env);
	if (!config.enabled) return json({ error: 'K-Vault is not configured' }, 503);

	const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
	if (!allowUpload(ip)) return json({ error: 'too many uploads, try again later' }, 429);

	const declared = Number(request.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > config.maxBytes) {
		return json({ error: 'file too large' }, 413);
	}

	let form = null;
	try {
		form = await request.formData();
	} catch (error) {
		return json({ error: 'invalid multipart body' }, 400);
	}

	const file = form.get('file');
	if (!file || typeof file === 'string') return json({ error: 'missing file' }, 400);
	if (file.size > config.maxBytes) return json({ error: 'file too large' }, 413);

	const outgoing = new FormData();
	outgoing.append('file', file, safeName(file.name));
	if (config.folder) outgoing.append('folderPath', config.folder);

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 60 * 1000);
	try {
		const response = await fetch(config.base + '/api/v1/upload', {
			method: 'POST',
			headers: { authorization: `Bearer ${config.token}` },
			body: outgoing,
			signal: controller.signal
		});
		const data = await response.json().catch(() => null);
		if (response.status === 413) return json({ error: 'file too large' }, 413);
		if (!response.ok) {
			return json({
				error: 'K-Vault upload failed',
				status: response.status,
				detail: data && (data.error || data.message) || null
			}, 502);
		}
		const links = (data && data.links) || {};
		const url = links.share || links.download;
		if (!url) return json({ error: 'K-Vault returned no link' }, 502);
		return json({
			ok: true,
			url,
			download: links.download || url,
			name: safeName(file.name),
			size: file.size,
			mime: file.type || ''
		});
	} catch (error) {
		return json({ error: 'K-Vault unreachable' }, 502);
	} finally {
		clearTimeout(timer);
	}
}
