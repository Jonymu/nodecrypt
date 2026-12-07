// 链接预览：抓取目标网页的 OpenGraph 元信息
// Link previews: fetch OpenGraph metadata for a URL
//
// 只返回标题/描述/站点/封面图，缓存一天。抓取失败一律返回空对象，
// 前端会安静地不显示卡片。
// Only title/description/site/image come back, cached for a day. Failures
// return an empty object so the client just skips the card.

import { consumeRateLimit } from './rate-limit.js';

const MAX_BYTES = 200 * 1024;
const TIMEOUT_MS = 6000;

// 防止 /api/unfurl 被当成免费抓取代理（30 次/分钟/IP）
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 30;
const USER_AGENT = 'Mozilla/5.0 (compatible; SkylarkLinkPreview/1.0; +https://github.com/Jonymu/skylark-chat)';

// 明显的内网/本机地址直接拒绝，避免被当成内网探测工具
// Refuse obvious loopback/private targets so this can't be used to probe a LAN
function isPrivateHost(hostname) {
	const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
	if (!host) return true;
	if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
	if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
	const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
	if (!v4) return false;
	const [a, b] = [Number(v4[1]), Number(v4[2])];
	if (a === 0 || a === 10 || a === 127) return true;
	if (a === 169 && b === 254) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	return false;
}

function decodeEntities(value) {
	return String(value || '')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;|&apos;/gi, "'")
		.replace(/&nbsp;/gi, ' ')
		.replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
		.replace(/&amp;/gi, '&')
		.replace(/\s+/g, ' ')
		.trim();
}

function metaMap(html) {
	const map = {};
	const tags = html.match(/<meta\b[^>]*>/gi) || [];
	for (const tag of tags) {
		const key = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag);
		if (!key) continue;
		const content = /content\s*=\s*["']([^"']*)["']/i.exec(tag);
		if (!content) continue;
		const name = key[1].trim().toLowerCase();
		if (!(name in map)) map[name] = content[1];
	}
	return map;
}

function absoluteUrl(value, base) {
	if (!value) return '';
	try {
		const url = new URL(decodeEntities(value), base);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
		return url.toString();
	} catch (error) {
		return '';
	}
}

// 只读到 </head> 为止：元信息都在头部，没必要把整页都下下来
// Read only up to </head>: metadata lives there, no need to download the page
async function readHead(response) {
	const decoder = new TextDecoder('utf-8');
	if (!response.body || typeof response.body.getReader !== 'function') {
		const buffer = await response.arrayBuffer();
		return decoder.decode(buffer.slice(0, MAX_BYTES));
	}
	const reader = response.body.getReader();
	let html = '';
	let total = 0;
	try {
		while (total < MAX_BYTES) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			html += decoder.decode(value, { stream: true });
			if (/<\/head\s*>/i.test(html)) break;
		}
	} finally {
		try { reader.cancel(); } catch (error) { /* ignore */ }
	}
	html += decoder.decode();
	return html;
}

function jsonResponse(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': status === 200 ? 'public, max-age=3600' : 'no-store',
			'access-control-allow-origin': '*'
		}
	});
}

export async function handleUnfurl(request, env, ctx) {
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return jsonResponse({ error: 'method not allowed' }, 405);
	}
	const raw = new URL(request.url).searchParams.get('url');
	if (!raw) return jsonResponse({ error: 'missing url' }, 400);
	let target;
	try {
		target = new URL(raw);
	} catch (error) {
		return jsonResponse({ error: 'bad url' }, 400);
	}
	if (target.protocol !== 'http:' && target.protocol !== 'https:') {
		return jsonResponse({ error: 'unsupported protocol' }, 400);
	}
	if (isPrivateHost(target.hostname)) {
		return jsonResponse({ error: 'blocked host' }, 400);
	}

	// Cloudflare 不会自动缓存 Worker 响应；这里显式用 Cache API，避免同一
	// 链接在每次渲染消息时都重新抓一遍。
	const cacheKeyUrl = new URL(target.toString());
	cacheKeyUrl.hash = '';
	const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
	const cacheKey = cache ? new Request('https://skylark-unfurl.internal/?url=' + encodeURIComponent(cacheKeyUrl.toString())) : null;
	if (cache && cacheKey) {
		const hit = await cache.match(cacheKey);
		if (hit) return hit;
	}

	const limited = await consumeRateLimit(env, 'unfurl:' + (request.headers.get('CF-Connecting-IP') || 'unknown'), RATE_LIMIT, RATE_WINDOW_MS);
	if (!limited.allowed) {
		return jsonResponse({ error: 'rate limited' }, 429);
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		const pageResponse = await fetch(target.toString(), {
			redirect: 'follow',
			signal: controller.signal,
			headers: {
				'user-agent': USER_AGENT,
				accept: 'text/html,application/xhtml+xml',
				'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8'
			}
		});
		if (!pageResponse.ok) return jsonResponse({});
		// 跟随跳转后可能落到内网地址，再检查一次
		// A redirect can land on a private host, check the final one too
		try {
			const finalUrl = new URL(pageResponse.url);
			if (isPrivateHost(finalUrl.hostname)) return jsonResponse({});
		} catch (error) { /* ignore */ }
		const type = pageResponse.headers.get('content-type') || '';
		if (type && !/text\/html|application\/xhtml/i.test(type)) return jsonResponse({});
		const html = await readHead(pageResponse);
		const meta = metaMap(html);
		const titleTag = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(html);
		const site = meta['og:site_name'] || target.hostname.replace(/^www\./, '');
		const data = {
			url: target.toString(),
			site: decodeEntities(site).slice(0, 60),
			title: decodeEntities(meta['og:title'] || meta['twitter:title'] || (titleTag ? titleTag[1] : '')).slice(0, 140),
			description: decodeEntities(meta['og:description'] || meta['twitter:description'] || meta.description || '').slice(0, 220),
			image: absoluteUrl(meta['og:image'] || meta['twitter:image'] || meta['og:image:url'], target.toString())
		};
		const response = jsonResponse(data);
		if (cache && cacheKey && data.title) {
			const put = cache.put(cacheKey, response.clone()).catch((error) => {
				console.warn('[unfurl] cache put failed', error && (error.message || error));
			});
			if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
		}
		return response;
	} catch (error) {
		console.error('[unfurl] failed', error && (error.stack || error.message));
		return jsonResponse({});
	} finally {
		clearTimeout(timer);
	}
}
