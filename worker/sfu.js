// SFU 代理（Cloudflare Realtime SFU）/ Server-side SFU proxy
//
// 为什么要有这一层：
// Cloudflare Realtime 的 App Secret 只能放在服务端。浏览器绝不能拿到它，
// 因此所有 SFU API 调用都经由 Worker 转发，前端只看到我们自己的 /api/sfu/*。
//
// 需要配置（wrangler secret / 环境变量）：
//   CF_REALTIME_APP_ID      Cloudflare Realtime 应用 ID
//   CF_REALTIME_APP_SECRET  Cloudflare Realtime 应用密钥
// 没配置时这里返回 501，前端会自动退回 P2P mesh（功能可用，只是上行 N-1 路）。

import { consumeRateLimit } from './rate-limit.js';

const RTC_BASE = 'https://rtc.live.cloudflare.com/v1/apps';

export function sfuConfigured(env) {
	return !!(env && env.CF_REALTIME_APP_ID && env.CF_REALTIME_APP_SECRET);
}

function reply(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json',
			'Cache-Control': 'no-store'
		}
	});
}

function badRequest(message) {
	return reply({ error: message }, 400);
}

async function readBody(request) {
	try {
		return await request.json();
	} catch (error) {
		return null;
	}
}

async function rtc(env, method, path, body) {
	const res = await fetch(`${RTC_BASE}/${env.CF_REALTIME_APP_ID}${path}`, {
		method,
		headers: {
			'Authorization': `Bearer ${env.CF_REALTIME_APP_SECRET}`,
			'Content-Type': 'application/json'
		},
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	let payload = null;
	try {
		payload = await res.json();
	} catch (error) {
		payload = null;
	}
	if (!res.ok) {
		const detail = (payload && (payload.error || payload.message)) || `HTTP ${res.status}`;
		const error = new Error(detail);
		error.status = res.status;
		error.payload = payload;
		throw error;
	}
	return payload || {};
}

/**
 * @param {Request} request
 * @param {object} env
 * @param {URL} url 形如 https://host/api/sfu/session/{id}/publish
 */
export async function handleSfu(request, env, url, user) {
	if (!sfuConfigured(env)) {
		return reply({ error: 'SFU 未配置（缺少 CF_REALTIME_APP_ID / CF_REALTIME_APP_SECRET）' }, 501);
	}
	if (!user || !user.id) return reply({ error: 'unauthorized' }, 401);
	const limited = await consumeRateLimit(env, 'sfu:' + user.id, 240, 60 * 1000);
	if (!limited.allowed) return reply({ error: 'too many SFU requests' }, 429);
	const rest = url.pathname.replace(/^\/api\/sfu\/?/, '');
	const parts = rest.split('/').filter(Boolean);
	const method = request.method.toUpperCase();

	// POST /api/sfu/session
	if (parts.length === 1 && parts[0] === 'session' && method === 'POST') {
		try {
			const created = await rtc(env, 'POST', '/sessions/new');
			if (!created.sessionId) return reply({ error: 'SFU 未返回 sessionId' }, 502);
			return reply({ sessionId: created.sessionId });
		} catch (error) {
			return reply({ error: error.message, detail: error.payload || null }, error.status || 502);
		}
	}

	if (parts.length !== 3 || parts[0] !== 'session') return reply({ error: 'Not Found' }, 404);
	const sessionId = parts[1];
	const action = parts[2];
	if (!/^[A-Za-z0-9_-]{8,128}$/.test(sessionId)) return badRequest('sessionId 非法');

	// POST /api/sfu/session/{id}/publish
	if (action === 'publish' && method === 'POST') {
		const body = await readBody(request);
		if (!body || !body.sdp || !Array.isArray(body.tracks) || body.tracks.length === 0) {
			return badRequest('缺少 sdp 或 tracks');
		}
		const tracks = body.tracks
			.filter((t) => t && t.mid && t.trackName)
			.map((t) => ({ location: 'local', mid: String(t.mid), trackName: String(t.trackName) }));
		if (tracks.length === 0) return badRequest('tracks 无有效条目');
		try {
			const res = await rtc(env, 'POST', `/sessions/${sessionId}/tracks/new`, {
				sessionDescription: body.sdp,
				tracks
			});
			const failed = (res.tracks || []).filter((t) => t && t.error);
			if (!res.sessionDescription && failed.length) {
				return reply({ error: 'SFU 拒绝了发布', tracks: res.tracks }, 502);
			}
			return reply({
				answer: res.sessionDescription || null,
				results: res.tracks || [],
				requiresImmediateRenegotiation: !!res.requiresImmediateRenegotiation
			});
		} catch (error) {
			return reply({ error: error.message, detail: error.payload || null }, error.status || 502);
		}
	}

	// POST /api/sfu/session/{id}/subscribe
	if (action === 'subscribe' && method === 'POST') {
		const body = await readBody(request);
		if (!body || !Array.isArray(body.tracks) || body.tracks.length === 0) {
			return badRequest('缺少 tracks');
		}
		const tracks = body.tracks
			.filter((t) => t && t.sessionId && t.trackName)
			.map((t) => ({ location: 'remote', sessionId: String(t.sessionId), trackName: String(t.trackName) }));
		if (tracks.length === 0) return badRequest('tracks 无有效条目');
		try {
			const res = await rtc(env, 'POST', `/sessions/${sessionId}/tracks/new`, { tracks });
			// 把 mid 和发布者对应起来，浏览器 ontrack 里靠 mid 认人
			const results = (res.tracks || []).map((t, index) => ({
				mid: t ? t.mid : null,
				trackName: (t && t.trackName) || tracks[index].trackName,
				sessionId: (t && t.sessionId) || tracks[index].sessionId,
				error: t ? t.error : 'missing'
			}));
			return reply({
				offer: res.sessionDescription || null,
				results,
				requiresImmediateRenegotiation: !!res.requiresImmediateRenegotiation
			});
		} catch (error) {
			return reply({ error: error.message, detail: error.payload || null }, error.status || 502);
		}
	}

	// PUT /api/sfu/session/{id}/renegotiate
	if (action === 'renegotiate' && method === 'PUT') {
		const body = await readBody(request);
		if (!body || !body.sdp) return badRequest('缺少 sdp');
		try {
			await rtc(env, 'PUT', `/sessions/${sessionId}/renegotiate`, { sessionDescription: body.sdp });
			return reply({ ok: true });
		} catch (error) {
			return reply({ error: error.message, detail: error.payload || null }, error.status || 502);
		}
	}

	// POST /api/sfu/session/{id}/close
	if (action === 'close' && method === 'POST') {
		const body = await readBody(request);
		const mids = (body && Array.isArray(body.mids) ? body.mids : []).filter(Boolean).map(String);
		if (mids.length === 0) return reply({ ok: true, closed: 0 });
		try {
			// force: 只停转发，不做 SDP 协商，用于“某人离开”
			await rtc(env, 'PUT', `/sessions/${sessionId}/tracks/close`, {
				tracks: mids.map((mid) => ({ mid })),
				force: true
			});
			return reply({ ok: true, closed: mids.length });
		} catch (error) {
			return reply({ error: error.message, detail: error.payload || null }, error.status || 502);
		}
	}

	return reply({ error: 'Not Found' }, 404);
}
