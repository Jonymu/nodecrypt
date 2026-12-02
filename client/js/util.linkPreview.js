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

// 把卡片做成一个元素：历史记录里直接复用，不再重新抓取
// Build the card element so stored history can reuse it without refetching
export function previewCardElement(data) {
	const url = safeHttpUrl(data && data.url);
	if (!url) return null;
	const title = String(data.title || '').slice(0, 140);
	const desc = String(data.description || '').slice(0, 220);
	const site = String(data.site || '').slice(0, 60);
	const image = safeHttpUrl(data.image);
	// 卡片本身不是链接：点正文展开预览、点图片看图、点站点名才跳转
	// The card is not a link: body expands, the image opens, only the site name navigates
	const card = document.createElement('div');
	card.className = 'link-preview';
	card.dataset.url = url;
	card.setAttribute('title', '');
	card.innerHTML = `
		<span class="link-preview-body">
			<a class="link-preview-site" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHTML(site || url)}</a>
			${title ? `<span class="link-preview-title">${escapeHTML(title)}</span>` : ''}
			${desc ? `<span class="link-preview-desc">${escapeHTML(desc)}</span>` : ''}
			<span class="link-preview-more">${escapeHTML(t('ui.preview_expand', '展开'))}</span>
		</span>
		${image ? `<img class="link-preview-img" src="${escapeHTML(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}`;
	return card;
}

function renderCard(container, data) {
	const card = previewCardElement(data);
	if (card) container.appendChild(card);
}

// 存档用：只留能安全渲染的字段
// What gets saved with the message: only the fields we can render safely
export function compactPreview(data) {
	if (!data || typeof data !== 'object') return null;
	const out = {
		url: safeHttpUrl(data.url).slice(0, 500),
		site: String(data.site || '').slice(0, 60),
		title: String(data.title || '').slice(0, 140),
		description: String(data.description || '').slice(0, 220),
		image: safeHttpUrl(data.image).slice(0, 500)
	};
	if (!out.url || (!out.title && !out.description && !out.image)) return null;
	return out;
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
export async function maybeRenderPreview(container, text, msgType, onData) {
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
	if (typeof onData === 'function') {
		// 存进本地记录，下次打开历史仍有卡片
		const compact = compactPreview(data);
		if (compact) onData(compact);
	}
}

// 历史消息：直接画存下来的卡片，不发请求
// History: draw the saved card, no network request
export function renderSavedPreview(container, data) {
	if (!container || container.querySelector('.link-preview')) return;
	const card = previewCardElement(data);
	if (card) container.appendChild(card);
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
