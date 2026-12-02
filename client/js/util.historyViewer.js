// 本地聊天记录查看器（只读，不连接服务器）
// Local read-only chat history viewer (never opens a WebSocket)
//
// 历史房间点进去默认只看本机存下来的记录：不加入房间、不打扰房间里的人，
// 需要继续聊时再点「进入房间」。
// Clicking a room in the history drawer only shows what is stored on this
// device. Nothing is sent to the server until the user explicitly enters.

import { t } from './util.i18n.js';
import { avatarHTML } from './util.avatar.js';
import { escapeHTML, textToHTML } from './util.string.js';
import { loadRecord } from './util.history.js';
import { previewCardElement } from './util.linkPreview.js';
import { showImageModal } from './chat.js';

let viewerEl = null;
let currentKey = '';
let currentTab = 'room';
let currentRecord = null;
let onEnterCb = null;
let onDeleteCb = null;

function timeLabel(ts) {
	const date = new Date(ts || 0);
	return date.getHours().toString().padStart(2, '0') + ':' + date.getMinutes().toString().padStart(2, '0');
}

function dayLabel(ts) {
	const date = new Date(ts || 0);
	const today = new Date();
	const sameDay = date.toDateString() === today.toDateString();
	if (sameDay) return t('ui.today', '今天');
	const yesterday = new Date(today.getTime() - 86400000);
	if (date.toDateString() === yesterday.toDateString()) return t('ui.yesterday', '昨天');
	const mm = (date.getMonth() + 1).toString().padStart(2, '0');
	const dd = date.getDate().toString().padStart(2, '0');
	return `${date.getFullYear()}-${mm}-${dd}`;
}

function quoteHtml(quote) {
	if (!quote || (!quote.text && !quote.name)) return '';
	const name = escapeHTML(quote.name || '');
	const text = escapeHTML(quote.text || '').replace(/\n/g, ' ');
	return `<div class="hv-quote"><span class="hv-quote-name">${name}</span><span class="hv-quote-text">${text}</span></div>`;
}

// 一条记录 → 一个节点（复用聊天区的 bubble 样式，但完全是静态 HTML）
// One stored message -> one node: reuses bubble classes but stays static HTML
function messageNode(msg) {
	const ts = msg.timestamp || 0;
	if (msg.type === 'system') {
		const el = document.createElement('div');
		el.className = 'bubble system';
		el.innerHTML = `<span class="bubble-content">${textToHTML(String(msg.text || ''))}</span>`;
		return el;
	}
	const isMe = msg.type === 'me';
	const wrap = document.createElement('div');
	wrap.className = 'hv-row' + (isMe ? ' hv-row-me' : '');
	wrap.dataset.mid = msg.mid || '';

	const avatar = document.createElement('span');
	avatar.className = 'avatar hv-avatar';
	avatar.innerHTML = avatarHTML(msg.userName || '');

	const bubble = document.createElement('div');
	bubble.className = 'bubble ' + (isMe ? 'me' : 'other');
	if (msg.mention) bubble.classList.add('mention-me');

	const head = isMe ? '' : `<div class="bubble-other-name">${escapeHTML(msg.userName || t('ui.anonymous', '匿名用户'))}</div>`;
	let body;
	if (msg.recalled) {
		body = `<span class="bubble-content hv-recalled">${t('msg.recalled', '消息已撤回')}</span>`;
	} else if (msg.msgType === 'image_thumb' && msg.text && Array.isArray(msg.text.images)) {
		const caption = typeof msg.text.text === 'string' && msg.text.text ? textToHTML(msg.text.text) : '';
		const imgs = msg.text.images.map((src) => {
			const safe = escapeHTML(String(src)).replace(/javascript:/gi, '');
			return `<img src="${safe}" class="hv-thumb" alt="">`;
		}).join('');
		body = `<span class="bubble-content">${caption}${imgs}</span>`;
	} else {
		const text = typeof msg.text === 'string' ? msg.text : '';
		body = `<span class="bubble-content">${textToHTML(text)}</span>`;
	}
	// 撤回的消息不再显示引用内容
	const quotePart = msg.recalled ? '' : quoteHtml(msg.quote);
	bubble.innerHTML = head + quotePart + body + `<span class="bubble-meta">${timeLabel(ts)}</span>`;
	if (!msg.recalled && msg.preview) {
		const card = previewCardElement(msg.preview);
		const content = bubble.querySelector('.bubble-content');
		if (card && content) content.appendChild(card);
	}

	if (!isMe) wrap.appendChild(avatar);
	wrap.appendChild(bubble);
	return wrap;
}

function threadMessages(record, tab) {
	if (tab === 'room') return Array.isArray(record.messages) ? record.messages : [];
	const thread = record.privates && record.privates[tab];
	return thread && Array.isArray(thread.messages) ? thread.messages : [];
}

function bodyHtml(record, tab) {
	const msgs = threadMessages(record, tab);
	if (!msgs.length) {
		const empty = tab === 'room'
			? t('ui.history_viewer_empty', '这条记录还没有消息')
			: t('ui.history_viewer_private_empty', '还没有私聊消息');
		return `<div class="hv-empty">${empty}</div>`;
	}
	const holder = document.createElement('div');
	let lastDay = '';
	msgs.forEach((msg) => {
		const day = dayLabel(msg.timestamp);
		if (day !== lastDay) {
			lastDay = day;
			const sep = document.createElement('div');
			sep.className = 'hv-day';
			sep.textContent = day;
			holder.appendChild(sep);
		}
		holder.appendChild(messageNode(msg));
	});
	return holder.innerHTML;
}

function ensureViewer() {
	if (viewerEl) return viewerEl;
	viewerEl = document.createElement('div');
	viewerEl.id = 'history-viewer';
	viewerEl.className = 'hv-root hv-hidden';
	viewerEl.innerHTML = `
		<div class="hv-mask" id="hv-mask"></div>
		<section class="hv-card" role="dialog" aria-modal="true">
			<header class="hv-head">
				<div class="hv-head-main">
					<div class="hv-title" id="hv-title"></div>
					<div class="hv-sub" id="hv-sub"></div>
				</div>
				<button type="button" class="hv-close" id="hv-close" aria-label="close">&times;</button>
			</header>
			<div class="hv-banner" id="hv-banner"></div>
			<div class="hv-tabs" id="hv-tabs"></div>
			<div class="hv-body" id="hv-body"></div>
			<footer class="hv-foot">
				<button type="button" class="hv-btn hv-btn-danger" id="hv-del"></button>
				<span class="hv-note" id="hv-note"></span>
				<button type="button" class="hv-btn hv-btn-primary" id="hv-enter"></button>
			</footer>
		</section>`;
	document.body.appendChild(viewerEl);
		viewerEl.querySelector('#hv-mask').addEventListener('click', closeHistoryViewer);
	// 记录里的预览图片也能点开看大图
	viewerEl.querySelector('#hv-body').addEventListener('click', (event) => {
		const img = event.target.closest('.link-preview-img');
		if (!img) return;
		event.preventDefault();
		showImageModal(img.src);
	});
	viewerEl.querySelector('#hv-close').addEventListener('click', closeHistoryViewer);
	viewerEl.querySelector('#hv-enter').addEventListener('click', () => {
		const rec = loadRecord(currentKey);
		if (!rec) return;
		closeHistoryViewer();
		if (onEnterCb) onEnterCb(rec);
	});
	viewerEl.querySelector('#hv-del').addEventListener('click', () => {
		const rec = loadRecord(currentKey);
		if (!rec) return;
		if (!window.confirm(t('ui.history_delete_confirm', '删除这条本地记录？只在你看得到的地方生效。'))) return;
		if (onDeleteCb) onDeleteCb(rec);
		closeHistoryViewer();
	});
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && viewerEl && !viewerEl.classList.contains('hv-hidden')) closeHistoryViewer();
	});
	return viewerEl;
}

// 房间消息和每个私聊线程各一个标签，不混在一起看
// One tab for the room timeline and one per private thread
function renderTabs() {
	const el = ensureViewer();
	const bar = el.querySelector('#hv-tabs');
	const rec = currentRecord;
	if (!bar || !rec) return;
	const tabs = [{ key: 'room', label: t('ui.history_room_tab', '房间') }];
	const privates = rec.privates && typeof rec.privates === 'object' ? rec.privates : {};
	Object.keys(privates).forEach((key) => {
		const thread = privates[key];
		if (!thread || !Array.isArray(thread.messages) || !thread.messages.length) return;
		tabs.push({ key, label: '@' + (thread.name || key) });
	});
	bar.innerHTML = '';
	bar.hidden = tabs.length <= 1;
	tabs.forEach((tab) => {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'hv-tab' + (tab.key === currentTab ? ' active' : '');
		btn.textContent = tab.label;
		btn.addEventListener('click', () => {
			currentTab = tab.key;
			renderTabs();
			renderBody();
		});
		bar.appendChild(btn);
	});
}

function renderBody() {
	const el = ensureViewer();
	const rec = currentRecord;
	if (!el || !rec) return;
	const msgs = threadMessages(rec, currentTab);
	const el2 = el.querySelector('#hv-sub');
	if (el2) {
		let label;
		if (currentTab === 'room') {
			label = `${rec.userName || ''} · ${msgs.length} ${t('ui.messages_unit', '条')}`;
		} else {
			const peer = (rec.privates[currentTab] || {}).name || currentTab;
			label = `${rec.userName || ''} · ` + t('ui.history_private_line', '与 {name} 的私聊 · {count} 条')
				.replace('{name}', peer)
				.replace('{count}', msgs.length);
		}
		el2.textContent = `${label} · ${dayLabel(rec.updatedAt)} ${timeLabel(rec.updatedAt)}`;
	}
	const body = el.querySelector('#hv-body');
	body.innerHTML = bodyHtml(rec, currentTab);
	body.scrollTop = body.scrollHeight;
}

export function openHistoryViewer(recordKey, options = {}) {
	if (!recordKey) return;
	const rec = loadRecord(recordKey);
	if (!rec) return;
	currentKey = recordKey;
	currentRecord = rec;
	currentTab = 'room';
	onEnterCb = options.onEnter || null;
	onDeleteCb = options.onDelete || null;

	const el = ensureViewer();
	el.querySelector('#hv-title').textContent = '#' + (rec.name || '');
	el.querySelector('#hv-banner').textContent = t('ui.history_viewer_note', '这是保存在本机的记录，查看时不会连接房间');
	el.querySelector('#hv-note').textContent = t('ui.history_viewer_local', '仅本机可见');
	el.querySelector('#hv-enter').textContent = t('ui.history_viewer_enter', '进入房间');
	el.querySelector('#hv-del').textContent = t('ui.history_viewer_delete', '删除记录');
	el.classList.remove('hv-hidden');
	renderTabs();
	renderBody();
}

export function closeHistoryViewer() {
	if (viewerEl) viewerEl.classList.add('hv-hidden');
}

export function isHistoryViewerOpen() {
	return !!(viewerEl && !viewerEl.classList.contains('hv-hidden'));
}
