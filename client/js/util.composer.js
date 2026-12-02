// 输入区：引用条 + @ 提醒候选
// Composer helpers: quote bar + @ mention suggestions

import {
	roomsData,
	activeRoomIndex
} from './room.js';
import { escapeHTML } from './util.string.js';
import { $, $id, on } from './util.dom.js';
import { t } from './util.i18n.js';

let quoted = null;
let popEl = null;
let activeQuery = '';
let candidates = [];

// 每条消息一个随机 id：撤回、引用都靠它认消息
// Every message gets a random id so recall and quoting can find it again
export function newMessageId() {
	const rand = Math.random().toString(36).slice(2, 8);
	return Date.now().toString(36) + '-' + rand;
}

export function getQuote() {
	return quoted ? { ...quoted } : null;
}

export function setQuote(msg) {
	if (!msg) {
		clearQuote();
		return;
	}
	const text = typeof msg.text === 'string' ? msg.text : previewOf(msg.text, msg.msgType);
	quoted = {
		mid: msg.mid || '',
		name: msg.type === 'me' ? t('ui.me_short', '我') : (msg.userName || t('ui.anonymous', '匿名用户')),
		text: String(text || '').replace(/\s+/g, ' ').slice(0, 140)
	};
	renderQuoteBar();
	// 手机上不主动抢焦点：一抢就弹键盘，界面会整体上跳
	// Do not grab focus on phones: it opens the keyboard and shifts the layout
	const input = $('.input-message-input');
	const desktop = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
	if (input && desktop && typeof input.focus === 'function') {
		input.focus({ preventScroll: true });
	}
	// 原本贴着底部才跟到底部，正在翻旧消息时不要把人拽走
	// Only stay pinned if we were already at the bottom
	const area = document.getElementById('chat-area');
	if (!area) return;
	const nearBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 90;
	if (!nearBottom) return;
	requestAnimationFrame(() => {
		const el = document.getElementById('chat-area');
		if (el) el.scrollTop = el.scrollHeight;
	});
}

export function clearQuote() {
	quoted = null;
	renderQuoteBar();
}

function previewOf(data, msgType) {
	if (data && typeof data === 'object') {
		if (Array.isArray(data.images) && data.images.length) return data.text || '[' + t('ui.image', '图片') + ']';
		if (data.fileName) return '[' + t('ui.file', '文件') + '] ' + data.fileName;
	}
	if (typeof data === 'string') return data;
	return '';
}

let barEl = null;

// 引用条和录音条共用的容器：输入区里的正常一行，出现时把输入框整体撑高，
// 不会被聊天区盖住，也不会压住最后一条消息
// Shared holder for the quote and voice bars: a normal row inside the composer,
// so the composer grows instead of overlapping the chat
export function composerExtras() {
	const area = $('.chat-input-area');
	if (!area) return null;
	let host = document.getElementById('composer-extras');
	if (!host) {
		host = document.createElement('div');
		host.className = 'composer-extras';
		host.id = 'composer-extras';
		area.insertBefore(host, area.firstChild);
	}
	return host;
}

function ensureQuoteBar() {
	if (barEl && document.body.contains(barEl)) return barEl;
	const host = composerExtras();
	if (!host) return null;
	barEl = document.createElement('div');
	barEl.className = 'composer-quote';
	barEl.id = 'composer-quote';
	barEl.hidden = true;
	barEl.innerHTML = `
		<span class="composer-quote-icon">
			<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
				<polyline points="9 14 4 9 9 4"></polyline>
				<path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>
			</svg>
		</span>
		<span class="composer-quote-body">
			<span class="composer-quote-name"></span>
			<span class="composer-quote-text"></span>
		</span>
		<button type="button" class="composer-quote-close" aria-label="cancel">&times;</button>`;
	// 放进输入区前面，跟着输入框一起显示
	host.appendChild(barEl);
	barEl.querySelector('.composer-quote-close').addEventListener('click', clearQuote);
	return barEl;
}

function renderQuoteBar() {
	const bar = ensureQuoteBar();
	if (!bar) return;
	if (!quoted) {
		bar.hidden = true;
		return;
	}
	bar.querySelector('.composer-quote-name').textContent = quoted.name;
	bar.querySelector('.composer-quote-text').textContent = quoted.text || t('ui.quote_empty', '（无文字内容）');
	bar.hidden = false;
}

/* ------------------------------------------------------------------ */
/* @ 提醒                                                              */
/* ------------------------------------------------------------------ */

// 从文本里认出所有被 @ 的成员名（发送时用来带提醒标记）
// Detect every mentioned member name so the sent message can carry a flag
export function detectMentions(text, userList) {
	const names = [];
	if (!text || !Array.isArray(userList)) return names;
	userList.forEach((user) => {
		const name = user && (user.userName || user.username || user.name);
		if (!name || names.indexOf(name) >= 0) return;
		const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const re = new RegExp('(^|\\s)@' + escaped + '(?=[\\s,.!?:;，。！？：；]|$)', 'u');
		if (re.test(text)) names.push(name);
	});
	return names;
}

function ensurePop() {
	if (popEl && document.body.contains(popEl)) return popEl;
	popEl = document.createElement('div');
	popEl.className = 'mention-pop';
	popEl.id = 'mention-pop';
	popEl.hidden = true;
	document.body.appendChild(popEl);
	// 点击候选：把 @查询 换成 @名字
	popEl.addEventListener('click', (event) => {
		const item = event.target.closest('.mention-item');
		if (!item) return;
		insertMention(item.dataset.name || '');
	});
	return popEl;
}

function currentQuery() {
	const input = $('.input-message-input');
	if (!input) return null;
	const sel = window.getSelection();
	if (!sel || !sel.rangeCount) return null;
	if (!input.contains(sel.focusNode)) return null;
	const range = document.createRange();
	range.selectNodeContents(input);
	range.setEnd(sel.focusNode, sel.focusOffset);
	const before = range.toString();
	const m = before.match(/(?:^|\s)@([^\s@]{0,15})$/u);
	if (!m) return null;
	return m[1];
}

function insertMention(name) {
	const input = $('.input-message-input');
	if (!input) return;
	const query = activeQuery || '';
	for (let i = 0; i < query.length + 1; i++) {
		document.execCommand('delete', false, null);
	}
	document.execCommand('insertText', false, '@' + name + ' ');
	hidePop();
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

function hidePop() {
	if (popEl) popEl.hidden = true;
	activeQuery = '';
	candidates = [];
}

function positionPop() {
	const pop = ensurePop();
	const area = $('.chat-input-area');
	if (!pop || !area) return;
	const rect = area.getBoundingClientRect();
	pop.style.left = Math.max(8, rect.left + 10) + 'px';
	pop.style.bottom = Math.max(8, window.innerHeight - rect.top + 8) + 'px';
}

function updateSuggestions() {
	const rd = roomsData[activeRoomIndex];
	if (!rd || !rd.chat) {
		hidePop();
		return;
	}
	const query = currentQuery();
	if (query === null) {
		hidePop();
		return;
	}
	const list = (rd.userList || [])
		.map((u) => u.userName || u.username || u.name || '')
		.filter((n) => n && n !== rd.myUserName)
		.filter((n) => !query || n.toLowerCase().indexOf(query.toLowerCase()) === 0)
		.slice(0, 6);
	if (!list.length) {
		hidePop();
		return;
	}
	activeQuery = query;
	candidates = list;
	const pop = ensurePop();
	pop.innerHTML = `<div class="mention-title">${t('ui.mention_title', '提醒谁')}</div>` +
		list.map((n) => `<button type="button" class="mention-item" data-name="${escapeHTML(n)}">@${escapeHTML(n)}</button>`).join('');
	pop.hidden = false;
	positionPop();
}

export function setupComposer() {
	const input = $('.input-message-input');
	if (!input) return;
	on(input, 'input', updateSuggestions);
	on(input, 'keydown', (event) => {
		if (event.key === 'Escape') {
			hidePop();
			return;
		}
		if ((event.key === 'Tab' || event.key === 'Enter') && popEl && !popEl.hidden && candidates.length) {
			event.preventDefault();
			insertMention(candidates[0]);
		}
	});
	on(window, 'click', (event) => {
		if (popEl && !popEl.hidden && !popEl.contains(event.target)) hidePop();
	});
	on(window, 'resize', () => {
		if (popEl && !popEl.hidden) positionPop();
	});
	renderQuoteBar();
}
