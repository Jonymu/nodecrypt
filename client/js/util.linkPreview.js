// Telegram 式的链接预览：文字里出现网址时，在气泡下方补一张卡片
// Telegram-style link previews: append a card under a bubble that contains a URL
//
// 隐私说明：预览需要读取目标网页的标题/描述，浏览器直接抓会被 CORS 拦住，
// 所以走本站 /api/unfurl 中转，服务器会看到这条链接（看不到消息内容）。
// 可以在设置里关掉。
// Privacy: the URL is fetched through /api/unfurl, so the server sees that
// single link (never the message text). It can be turned off in settings.

import { escapeHTML } from './util.string.js';
import { t } from './util.i18n.js';

const URL_RE = /https?:\/\/[^\s<>"'`]+/i;
const cache = new Map();
const MAX_CACHE = 60;

function enabled() {
	try {
		const raw = localStorage.getItem('settings');
		const settings = raw ? JSON.parse(raw) : {};
		return settings.linkPreview !== false;
	} catch (error) {
		return true;
	}
}

export function extractUrl(text) {
	if (typeof text !== 'string') return '';
	const match = text.match(URL_RE);
	if (!match) return '';
	// 去掉句子末尾的标点，避免把句号当成链接的一部分
	return match[0].replace(/[)\],.!?:;，。！？：；、）】」]+$/, '');
}

function safeHttpUrl(value) {
	if (typeof value !== 'string') return '';
	if (!/^https?:\/\//i.test(value)) return '';
	return value;
}

function renderCard(container, data) {
	const url = safeHttpUrl(data.url);
	if (!url) return;
	const title = String(data.title || '').slice(0, 140);
	const desc = String(data.description || '').slice(0, 220);
	const site = String(data.site || '').slice(0, 60);
	const image = safeHttpUrl(data.image);
	const card = document.createElement('a');
	card.className = 'link-preview';
	card.href = url;
	card.target = '_blank';
	card.rel = 'noopener noreferrer nofollow';
	card.innerHTML = `
		<span class="link-preview-body">
			${site ? `<span class="link-preview-site">${escapeHTML(site)}</span>` : ''}
			${title ? `<span class="link-preview-title">${escapeHTML(title)}</span>` : ''}
			${desc ? `<span class="link-preview-desc">${escapeHTML(desc)}</span>` : ''}
		</span>
		${image ? `<img class="link-preview-img" src="${escapeHTML(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}`;
	container.appendChild(card);
}

async function requestPreview(url) {
	if (cache.has(url)) return cache.get(url);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 6000);
	try {
		const response = await fetch('/api/unfurl?url=' + encodeURIComponent(url), {
			signal: controller.signal,
			headers: { accept: 'application/json' }
		});
		if (!response.ok) {
			cache.set(url, null);
			return null;
		}
		const data = await response.json();
		if (!data || (!data.title && !data.description && !data.image)) {
			cache.set(url, null);
			return null;
		}
		data.url = safeHttpUrl(data.url) || url;
		if (cache.size > MAX_CACHE) cache.clear();
		cache.set(url, data);
		return data;
	} catch (error) {
		cache.set(url, null);
		return null;
	} finally {
		clearTimeout(timer);
	}
}

// 在气泡内容后面补预览；失败/关闭时什么都不做
// Append the card after the bubble content; silently do nothing otherwise
export async function maybeRenderPreview(container, text, msgType) {
	if (!container) return;
	if (msgType !== 'text' && msgType !== 'text_private') return;
	if (!enabled()) return;
	const url = extractUrl(text);
	if (!url) return;
	if (container.querySelector('.link-preview')) return;
	const data = await requestPreview(url);
	if (!data || !container.isConnected) return;
	if (container.querySelector('.link-preview')) return;
	renderCard(container, data);
}

// 撤回后把卡片一起清掉
// Drop the card when the message is recalled
export function cancelPreview(mid) {
	if (!mid) return;
	document.querySelectorAll('#chat-area [data-mid]').forEach((el) => {
		if (el.dataset.mid !== mid) return;
		el.querySelectorAll('.link-preview').forEach((card) => card.remove());
	});
}
