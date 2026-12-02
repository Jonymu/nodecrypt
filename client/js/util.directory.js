// 公开房间：主页目录的接口 + 面板 / 发布对话框
// Public rooms: directory API + login-page panel + publish dialog

import { sha256 } from 'js-sha256';
import { t } from './util.i18n.js';
import { escapeHTML } from './util.string.js';
import { roomsData, activeRoomIndex } from './room.js';

// 只是用来证明「同一个房间的人才能改/撤下列表」，不含房间密码本身
// Only proves ownership of the listing; the room password never leaves the client
export function roomToken(name, password) {
	return sha256(String(name || '').trim().toLowerCase() + '::' + String(password || ''));
}

async function request(path, options) {
	const response = await fetch(path, options);
	if (!response.ok) {
		const error = new Error('http ' + response.status);
		error.status = response.status;
		throw error;
	}
	return response.json();
}

export async function listPublicRooms() {
	const data = await request('/api/rooms', { headers: { accept: 'application/json' } });
	return Array.isArray(data && data.rooms) ? data.rooms : [];
}

export async function publishRoom({ name, description, password, hasPassword }) {
	return request('/api/rooms', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			name,
			description: description || '',
			hasPassword: !!hasPassword,
			token: roomToken(name, password)
		})
	});
}

export async function unpublishRoom({ name, password }) {
	const query = '?name=' + encodeURIComponent(name) + '&token=' + encodeURIComponent(roomToken(name, password));
	return request('/api/rooms' + query, { method: 'DELETE' });
}

/* ------------------------------------------------------------------ */
/* 主页：公开房间面板                                                   */
/* ------------------------------------------------------------------ */

let panelEl = null;
let pickHandler = null;

function ensurePanel() {
	if (panelEl && document.body.contains(panelEl)) return panelEl;
	panelEl = document.createElement('div');
	panelEl.id = 'public-panel';
	panelEl.className = 'history-panel history-hidden';
	panelEl.innerHTML = `
		<div class="history-panel-mask" id="public-panel-mask"></div>
		<aside class="history-panel-card" role="dialog" aria-modal="true">
			<div class="history-panel-head">
				<h2 class="history-panel-title" id="public-panel-title"></h2>
				<button type="button" class="history-panel-close" id="public-panel-close">&times;</button>
			</div>
			<div class="history-panel-body" id="public-panel-body"></div>
			<div class="history-panel-foot">
				<button type="button" class="history-panel-clear" id="public-panel-refresh"></button>
			</div>
		</aside>`;
	document.body.appendChild(panelEl);
	panelEl.querySelector('#public-panel-mask').addEventListener('click', closePublicPanel);
	panelEl.querySelector('#public-panel-close').addEventListener('click', closePublicPanel);
	panelEl.querySelector('#public-panel-refresh').addEventListener('click', () => renderPanel(true));
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && !panelEl.classList.contains('history-hidden')) closePublicPanel();
	});
	return panelEl;
}

function itemEl(room) {
	const item = document.createElement('div');
	item.className = 'history-item public-item';
	item.tabIndex = 0;
	const avatar = document.createElement('div');
	avatar.className = 'history-avatar public-avatar';
	avatar.textContent = '#';
	const main = document.createElement('div');
	main.className = 'history-main';
	const name = document.createElement('div');
	name.className = 'history-name';
	name.innerHTML = escapeHTML(room.name) + (room.hasPassword ? `<span class="public-lock" title="${escapeHTML(t('dir.need_password', '需要密码'))}">🔒</span>` : '');
	const meta = document.createElement('div');
	meta.className = 'history-meta';
	meta.textContent = `${room.members || 0} ${t('dir.online', '人在线')}`;
	main.appendChild(name);
	main.appendChild(meta);
	if (room.description) {
		const desc = document.createElement('div');
		desc.className = 'history-last';
		desc.textContent = room.description;
		main.appendChild(desc);
	}
	item.appendChild(avatar);
	item.appendChild(main);
	const pick = () => {
		closePublicPanel();
		if (pickHandler) pickHandler(room);
	};
	item.addEventListener('click', pick);
	item.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			pick();
		}
	});
	return item;
}

async function renderPanel(spin) {
	const panel = ensurePanel();
	panel.querySelector('#public-panel-title').textContent = t('dir.title', '公开房间');
	panel.querySelector('#public-panel-refresh').textContent = t('dir.refresh', '刷新列表');
	const body = panel.querySelector('#public-panel-body');
	if (spin) {
		body.innerHTML = `<div class="history-empty"><p>${escapeHTML(t('dir.loading', '正在加载…'))}</p></div>`;
	}
	let rooms = [];
	try {
		rooms = (await listPublicRooms()).filter((room) => (room.members || 0) > 0);
	} catch (error) {
		body.innerHTML = '';
		const empty = document.createElement('div');
		empty.className = 'history-empty';
		const p = document.createElement('p');
		p.textContent = t('dir.unavailable', '当前服务器没有开启房间目录');
		const hint = document.createElement('span');
		hint.textContent = t('dir.unavailable_hint', '可以照常输入房间名直接进入');
		empty.appendChild(p);
		empty.appendChild(hint);
		body.appendChild(empty);
		return;
	}
	body.innerHTML = '';
	if (!rooms.length) {
		const empty = document.createElement('div');
		empty.className = 'history-empty';
		const p = document.createElement('p');
		p.textContent = t('dir.empty', '还没有公开的房间');
		const hint = document.createElement('span');
		hint.textContent = t('dir.empty_hint', '进入房间后可以在「更多」里公开到主页');
		empty.appendChild(p);
		empty.appendChild(hint);
		body.appendChild(empty);
		return;
	}
	const hint = document.createElement('p');
	hint.className = 'dir-hint';
	hint.textContent = t('dir.only_active', '只显示当前有人在的房间');
	body.appendChild(hint);
	rooms.forEach((room) => body.appendChild(itemEl(room)));
}

export function openPublicPanel(onPick) {
	pickHandler = onPick || null;
	const panel = ensurePanel();
	panel.classList.remove('history-hidden');
	renderPanel(true);
}

export function closePublicPanel() {
	if (panelEl) panelEl.classList.add('history-hidden');
}

/* ------------------------------------------------------------------ */
/* 聊天内：公开到主页                                                   */
/* ------------------------------------------------------------------ */

function closeModal(modal) {
	if (modal && modal.parentNode) modal.remove();
}

export function openPublishDialog() {
	const rd = roomsData[activeRoomIndex];
	if (!rd) return;
	const modal = document.createElement('div');
	modal.className = 'nc-modal';
	modal.innerHTML = `
		<div class="nc-modal-mask"></div>
		<div class="nc-modal-card" role="dialog" aria-modal="true">
			<h3 class="nc-modal-title">${escapeHTML(t('dir.publish_title', '公开到主页'))}</h3>
			<p class="nc-modal-desc">${escapeHTML(t('dir.publish_desc', '公开后其他人能在首页看到这个房间名；聊天内容依然只有房间成员能解密。'))}</p>
			<label class="nc-modal-check">
				<input type="checkbox" id="dir-publish-check">
				<span>${escapeHTML(t('dir.publish_check', '在首页「公开房间」里显示'))}</span>
			</label>
			<label class="nc-modal-field">
				<span>${escapeHTML(t('dir.publish_desc_label', '一句话简介（可选）'))}</span>
				<textarea id="dir-publish-desc" maxlength="200" rows="2" placeholder="${escapeHTML(t('dir.publish_desc_ph', '想聊点什么…'))}"></textarea>
			</label>
			<p class="nc-modal-note" id="dir-publish-note"></p>
			<div class="nc-modal-actions">
				<button type="button" class="nc-modal-btn secondary" id="dir-publish-cancel">${escapeHTML(t('ui.cancel', '取消'))}</button>
				<button type="button" class="nc-modal-btn primary" id="dir-publish-save">${escapeHTML(t('ui.save', '保存'))}</button>
			</div>
		</div>`;
	document.body.appendChild(modal);
	const check = modal.querySelector('#dir-publish-check');
	const descInput = modal.querySelector('#dir-publish-desc');
	const note = modal.querySelector('#dir-publish-note');
	const titleEl = modal.querySelector('.nc-modal-title');
	check.checked = !!rd.isPublicListed;
	descInput.value = rd.publicDescription || '';
	note.textContent = rd.password
		? t('dir.password_note', '这个房间有密码：公开后别人仍需要密码才能进入')
		: t('dir.no_password_note', '这个房间没有密码：公开后任何人都能进入');

	modal.querySelector('.nc-modal-mask').addEventListener('click', () => closeModal(modal));
	modal.querySelector('#dir-publish-cancel').addEventListener('click', () => closeModal(modal));
	modal.querySelector('#dir-publish-save').addEventListener('click', async () => {
		const btn = modal.querySelector('#dir-publish-save');
		btn.disabled = true;
		try {
			if (check.checked) {
				await publishRoom({
					name: rd.roomName,
					description: descInput.value,
					password: rd.password,
					hasPassword: !!rd.password
				});
				rd.isPublicListed = true;
				rd.publicDescription = descInput.value.trim();
				if (window.addSystemMsg) window.addSystemMsg(t('dir.published', '已公开到主页'));
			} else {
				await unpublishRoom({ name: rd.roomName, password: rd.password });
				rd.isPublicListed = false;
				if (window.addSystemMsg) window.addSystemMsg(t('dir.unpublished', '已从主页移除'));
			}
			closeModal(modal);
		} catch (error) {
			titleEl.textContent = t('dir.publish_failed', '公开失败');
			note.textContent = error && error.status === 403
				? t('dir.publish_forbidden', '这个房间名已经被别人公开，无法修改')
				: t('dir.publish_offline', '服务器不支持房间目录，或网络不可用');
			btn.disabled = false;
		}
	});
}
