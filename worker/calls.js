// 1:1 通话 ICE 配置 / 1:1 call ICE configuration
//
// 默认只返回公共 STUN。配置 TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL
// 可接任意标准 TURN；配置 CF_TURN_KEY_ID + CF_TURN_API_TOKEN 可向
// Cloudflare Realtime 动态申请短期 TURN 凭证。

const DEFAULT_ICE = [
	{ urls: 'stun:stun.cloudflare.com:3478' },
	{ urls: 'stun:stun.l.google.com:19302' }
];

let cloudflareCache = null;

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

function splitUrls(value) {
	return String(value || '')
		.split(/[,\s]+/)
		.map((item) => item.trim())
		.filter(Boolean);
}

function normalizeIceServers(value) {
	if (!value) return [];
	if (Array.isArray(value)) return value.filter((item) => item && item.urls);
	if (value.urls) return [value];
	return [];
}

export function staticTurnServers(env) {
	const urls = splitUrls(env && (env.TURN_URLS || env.TURN_URL));
	if (!urls.length || !env.TURN_USERNAME || !env.TURN_CREDENTIAL) return [];
	return [{ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL }];
}

async function cloudflareTurnServers(env) {
	if (!env || !env.CF_TURN_KEY_ID || !env.CF_TURN_API_TOKEN) return [];
	const now = Date.now();
	if (cloudflareCache && cloudflareCache.expiresAt > now) return cloudflareCache.servers;
	try {
		const res = await fetch(
			'https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(env.CF_TURN_KEY_ID) + '/credentials/generate',
			{
				method: 'POST',
				headers: {
					authorization: 'Bearer ' + env.CF_TURN_API_TOKEN,
					'content-type': 'application/json'
				},
				body: JSON.stringify({ ttl: 86400 })
			}
		);
		if (!res.ok) return [];
		const payload = await res.json().catch(() => null);
		const servers = normalizeIceServers(payload && (payload.iceServers || payload));
		if (!servers.length) return [];
		cloudflareCache = { servers, expiresAt: now + 60 * 60 * 1000 };
		return servers;
	} catch (error) {
		console.warn('[calls] TURN credentials failed', error && (error.message || error));
		return [];
	}
}

export async function iceServersFor(env) {
	return [...DEFAULT_ICE, ...staticTurnServers(env), ...(await cloudflareTurnServers(env))];
}

export async function handleCalls(request, env, url, user) {
	if (url.pathname !== '/api/calls/config' || request.method !== 'GET') {
		return json({ error: 'not found' }, 404);
	}
	if (!user) return json({ error: 'unauthorized' }, 401);
	const iceServers = await iceServersFor(env);
	return json({ iceServers });
}
