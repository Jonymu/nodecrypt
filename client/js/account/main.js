// 账号模式前端 / Account-mode client
//
// 单页：登录 -> 会话列表 -> 消息；轮询同步（实时推送后续接入 DO）。

import * as api from './api.js';
import { initSecret, closeSecret, getSecretSessions, startSecret, sendSecretMessage } from './secret.js';
import { initChatSocket, closeChatSocket } from './chatSocket.js';

const $ = (selector, root = document) => root.querySelector(selector);

const state = {
	me: null,
	authMode: 'login',
	chats: [],
	active: null,
	activeSecret: null,
	messages: [],
	lastAt: 0,
	chatTimer: null,
	messageTimer: null,
	polling: false,
	selected: new Map(),
	searchTimer: null,
	maxFileBytes: 20 * 1024 * 1024
};

const els = {
	authView: $('#auth-view'),
	appView: $('#app-view'),
	authForm: $('#auth-form'),
	authSub: $('#auth-sub'),
	authSubmit: $('#auth-submit'),
	authSwitch: $('#auth-switch'),
	authError: $('#auth-error'),
	handle: $('#auth-username'),
	display: $('#auth-display'),
	displayField: $('#display-field'),
	password: $('#auth-password'),
	meName: $('#me-name'),
	meId: $('#me-id'),
	chatList: $('#chat-list'),
	chatTitle: $('#chat-title'),
	chatSub: $('#chat-sub'),
	messages: $('#messages'),
	composer: $('#composer'),
	input: $('#message-input'),
	back: $('#back'),
	modal: $('#modal'),
	modalError: $('#modal-error'),
	userSearch: $('#user-search'),
	userResults: $('#user-results'),
	groupTitle: $('#group-title'),
	groupSearch: $('#group-search'),
	groupResults: $('#group-results'),
	groupSelected: $('#group-selected'),
	createGroup: $('#create-group'),
	attachFile: $('#attach-file'),
	fileInput: $('#file-input'),
	secretSearch: $('#secret-search'),
	secretResults: $('#secret-results')
};

function setAuthError(message) {
	els.authError.textContent = message || '';
}

let toastTimer = null;
function toast(message) {
	let el = document.getElementById('toast');
	if (!el) {
		el = document.createElement('div');
		el.id = 'toast';
		el.className = 'toast';
		document.body.appendChild(el);
	}
	el.textContent = message;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => el.remove(), 3500);
}

function showAuth(mode) {
	state.authMode = mode;
	els.appView.classList.add('hidden');
	els.authView.classList.remove('hidden');
	els.authSub.textContent = mode === 'login' ? '用 ID 和密码登录' : '创建账号：ID 唯一，名称随意';
	els.authSubmit.textContent = mode === 'login' ? '登录' : '注册';
	els.authSwitch.textContent = mode === 'login' ? '没有账号？注册' : '已有账号？登录';
	els.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
	els.displayField.classList.toggle('hidden', mode === 'login');
	setAuthError('');
	els.handle.focus();
}

function showApp() {
	els.authView.classList.add('hidden');
	els.appView.classList.remove('hidden');
	els.meName.textContent = state.me.display_name || state.me.handle;
	els.meId.textContent = '@' + state.me.handle;
	initSecret();
	initChatSocket();
	api.fileConfig().then((config) => {
		if (config && config.maxBytes > 0) state.maxFileBytes = config.maxBytes;
	}).catch(() => {});
}

function formatTime(ts) {
	if (!ts) return '';
	const date = new Date(ts);
	return date.getHours().toString().padStart(2, '0') + ':' + date.getMinutes().toString().padStart(2, '0');
}

function renderChatList() {
	els.chatList.innerHTML = '';
	const secrets = getSecretSessions();
	for (const session of secrets) {
		const item = document.createElement('button');
		item.type = 'button';
		item.className = 'chat-item secret-item' + (state.activeSecret && state.activeSecret.peerId === session.peerId ? ' active' : '');
		const title = document.createElement('div');
		title.className = 'chat-item-title';
		const name = document.createElement('span');
		name.textContent = '🔒 ' + session.peerName;
		const time = document.createElement('span');
		const last = session.messages.length ? session.messages[session.messages.length - 1] : null;
		time.textContent = formatTime(last && last.ts);
		title.appendChild(name);
		title.appendChild(time);
		const preview = document.createElement('div');
		preview.className = 'chat-item-last';
		preview.textContent = last ? last.text : (session.status === 'ready' ? '加密会话已建立' : '等待对方上线…');
		item.appendChild(title);
		item.appendChild(preview);
		item.addEventListener('click', () => openSecret(session));
		els.chatList.appendChild(item);
	}
	if (!secrets.length && !state.chats.length) {
		const empty = document.createElement('div');
		empty.className = 'empty';
		empty.textContent = '还没有会话，点右上角 + 新建。';
		els.chatList.appendChild(empty);
		return;
	}
	for (const chat of state.chats) {
		const item = document.createElement('button');
		item.type = 'button';
		item.className = 'chat-item' + (state.active && state.active.id === chat.id ? ' active' : '');
		const title = document.createElement('div');
		title.className = 'chat-item-title';
		const name = document.createElement('span');
		name.textContent = (chat.type === 'group' ? '# ' : '') + chat.title;
		const time = document.createElement('span');
		time.textContent = formatTime(chat.lastMessage && chat.lastMessage.createdAt);
		title.appendChild(name);
		title.appendChild(time);
		const last = document.createElement('div');
		last.className = 'chat-item-last';
		last.textContent = chat.lastMessage ? chat.lastMessage.body : '暂无消息';
		item.appendChild(title);
		item.appendChild(last);
		item.addEventListener('click', () => openChat(chat));
		els.chatList.appendChild(item);
	}
}

async function loadChats() {
	try {
		const data = await api.listChats();
		state.chats = data.chats || [];
		renderChatList();
	} catch (error) {
		console.warn('[account] load chats failed', error);
	}
}

function formatSize(bytes) {
	const size = Number(bytes) || 0;
	if (size < 1024) return size + ' B';
	if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
	return (size / 1024 / 1024).toFixed(1) + ' MB';
}

function fileContent(message) {
	let data = null;
	try { data = JSON.parse(message.body); } catch (error) { data = null; }
	const wrap = document.createElement('div');
	wrap.className = 'file-msg';
	if (!data || !data.fileId) {
		wrap.textContent = message.body;
		return wrap;
	}
	const url = '/api/files/' + encodeURIComponent(data.fileId);
	const mime = String(data.mime || '');
	if (/^image\//i.test(mime)) {
		const img = document.createElement('img');
		img.src = url;
		img.alt = data.name || 'image';
		wrap.appendChild(img);
	} else if (/^video\//i.test(mime)) {
		const video = document.createElement('video');
		video.src = url;
		video.controls = true;
		wrap.appendChild(video);
	} else if (/^audio\//i.test(mime)) {
		const audio = document.createElement('audio');
		audio.src = url;
		audio.controls = true;
		wrap.appendChild(audio);
	}
	const link = document.createElement('a');
	link.href = url;
	link.target = '_blank';
	link.rel = 'noopener noreferrer';
	link.textContent = data.name || '文件';
	const meta = document.createElement('span');
	meta.className = 'file-meta';
	meta.textContent = formatSize(data.size) + (data.mime ? ' · ' + data.mime : '');
	wrap.appendChild(link);
	wrap.appendChild(meta);
	return wrap;
}

function messageElement(message) {
	const mine = message.senderId === state.me.id;
	const row = document.createElement('div');
	row.className = 'msg ' + (mine ? 'me' : 'other');
	if (!mine) {
		const name = document.createElement('div');
		name.className = 'msg-name';
		name.textContent = message.senderName || '';
		row.appendChild(name);
	}
	const body = document.createElement('div');
	body.className = 'msg-body';
	if (message.kind === 'file') body.appendChild(fileContent(message));
	else body.textContent = message.body;
	const time = document.createElement('div');
	time.className = 'msg-time';
	time.textContent = formatTime(message.createdAt);
	row.appendChild(body);
	row.appendChild(time);
	return row;
}

function appendMessage(message, scroll = true) {
	els.messages.appendChild(messageElement(message));
	if (scroll) els.messages.scrollTop = els.messages.scrollHeight;
}

function pushMessage(message, scroll = true) {
	if (!message || state.messages.some((item) => item.id === message.id)) return false;
	state.messages.push(message);
	state.lastAt = Math.max(state.lastAt, message.createdAt || 0);
	appendMessage(message, scroll);
	return true;
}

function renderMessages() {
	els.messages.innerHTML = '';
	for (const message of state.messages) appendMessage(message, false);
	els.messages.scrollTop = els.messages.scrollHeight;
}

function stopPolling() {
	if (state.chatTimer) clearInterval(state.chatTimer);
	if (state.messageTimer) clearInterval(state.messageTimer);
	state.chatTimer = null;
	state.messageTimer = null;
}

function startPolling() {
	stopPolling();
	// 实时推送为主，HTTP 轮询只做兜底
	state.chatTimer = setInterval(loadChats, 15000);
	state.messageTimer = setInterval(pollMessages, 15000);
}

async function pollMessages() {
	if (!state.active || state.activeSecret || state.polling) return;
	state.polling = true;
	try {
		const data = await api.messages(state.active.id, { after: state.lastAt, limit: 100 });
		const list = data.messages || [];
		for (const message of list) pushMessage(message);
	} catch (error) {
		console.warn('[account] poll failed', error);
	} finally {
		state.polling = false;
	}
}

function secretMessageElement(message, session) {
	const row = document.createElement('div');
	row.className = 'msg ' + (message.mine ? 'me' : 'other');
	if (!message.mine) {
		const name = document.createElement('div');
		name.className = 'msg-name';
		name.textContent = session.peerName;
		row.appendChild(name);
	}
	const body = document.createElement('div');
	body.className = 'msg-body';
	body.textContent = message.text;
	const time = document.createElement('div');
	time.className = 'msg-time';
	time.textContent = formatTime(message.ts);
	row.appendChild(body);
	row.appendChild(time);
	return row;
}

function renderSecretMessages() {
	const session = state.activeSecret;
	els.messages.innerHTML = '';
	if (!session) return;
	for (const message of session.messages) els.messages.appendChild(secretMessageElement(message, session));
	els.messages.scrollTop = els.messages.scrollHeight;
}

function openSecret(session) {
	state.active = null;
	state.activeSecret = session;
	stopPolling();
	els.chatTitle.textContent = '🔒 ' + session.peerName;
	els.chatSub.textContent = session.status === 'ready'
		? 'Secret · 端到端加密 · 指纹 ' + (session.fingerprint || '—')
		: 'Secret · 等待对方上线…';
	els.composer.classList.remove('hidden');
	els.attachFile.classList.add('hidden');
	renderSecretMessages();
	els.appView.classList.add('chat-open');
	renderChatList();
	els.input.focus();
}

async function openChat(chat) {
	state.activeSecret = null;
	state.active = chat;
	els.chatTitle.textContent = (chat.type === 'group' ? '# ' : '') + chat.title;
	els.chatSub.textContent = chat.type === 'group' ? '群聊' : '1:1';
	els.messages.innerHTML = '';
	els.composer.classList.remove('hidden');
	els.attachFile.classList.remove('hidden');
	state.messages = [];
	state.lastAt = 0;
	renderChatList();

	try {
		const detail = await api.chatDetail(chat.id);
		state.active = detail.chat;
		els.chatTitle.textContent = (detail.chat.type === 'group' ? '# ' : '') + detail.chat.title;
		els.chatSub.textContent = detail.chat.type === 'group'
			? (detail.chat.members || []).length + ' 人'
			: '1:1';
	} catch (error) {
		console.warn('[account] chat detail failed', error);
	}

	try {
		const data = await api.messages(chat.id, { limit: 50 });
		state.messages = data.messages || [];
		// 空会话用当前时间做轮询起点，避免 after=0 被当成“再拉一次最新”
		state.lastAt = state.messages.length ? state.messages[state.messages.length - 1].createdAt : Date.now();
		renderMessages();
	} catch (error) {
		console.warn('[account] messages failed', error);
	}

	els.appView.classList.add('chat-open');
	startPolling();
	els.input.focus();
}

function closeChat() {
	els.appView.classList.remove('chat-open');
	state.activeSecret = null;
	stopPolling();
}

async function uploadFiles(files) {
	if (!files || !files.length) return;
	if (state.activeSecret) { toast('Secret Chat 暂不支持文件'); return; }
	if (!state.active) { toast('先选择一个会话'); return; }
	for (const file of files) {
		if (file.size > state.maxFileBytes) {
			toast(file.name + ' 超过 ' + Math.round(state.maxFileBytes / (1024 * 1024)) + 'MB');
			continue;
		}
		try {
			toast('正在上传 ' + file.name + '…');
			const data = await api.uploadFile(file);
			const body = JSON.stringify({
				fileId: data.file.id,
				name: data.file.name,
				size: data.file.size,
				mime: data.file.mime
			});
			const sent = await api.sendMessage(state.active.id, body, 'file');
			pushMessage(sent.message);
			loadChats();
		} catch (error) {
			toast('上传失败：' + error.message);
		}
	}
}

async function sendCurrent() {
	const body = els.input.value.trim();
	if (!body) return;
	if (state.activeSecret) {
		els.input.value = '';
		els.input.style.height = '';
		try {
			await sendSecretMessage(state.activeSecret.peerId, body);
			renderSecretMessages();
		} catch (error) {
			els.input.value = body;
			toast(error.message);
		}
		return;
	}
	if (!state.active) return;
	els.input.value = '';
	els.input.style.height = '';
	try {
		const data = await api.sendMessage(state.active.id, body);
		pushMessage(data.message);
		loadChats();
	} catch (error) {
		console.warn('[account] send failed', error);
		els.input.value = body;
	}
}

function openModal() {
	els.modal.classList.remove('hidden');
	els.modalError.textContent = '';
	els.userSearch.value = '';
	els.userResults.innerHTML = '';
	els.groupTitle.value = '';
	els.groupSearch.value = '';
	els.groupResults.innerHTML = '';
	els.secretSearch.value = '';
	els.secretResults.innerHTML = '';
	state.selected.clear();
	renderSelected();
	switchTab('direct');
	els.userSearch.focus();
}

function closeModal() {
	els.modal.classList.add('hidden');
}

function switchTab(tab) {
	document.querySelectorAll('.tabs button').forEach((button) => {
		button.classList.toggle('active', button.dataset.tab === tab);
	});
	$('#tab-direct').classList.toggle('hidden', tab !== 'direct');
	$('#tab-group').classList.toggle('hidden', tab !== 'group');
	$('#tab-secret').classList.toggle('hidden', tab !== 'secret');
}

function resultButton(user, onClick) {
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'result';
	const name = document.createElement('span');
	name.textContent = user.display_name || user.handle;
	const id = document.createElement('small');
	id.textContent = '@' + user.handle;
	button.appendChild(name);
	button.appendChild(id);
	button.addEventListener('click', onClick);
	return button;
}

async function searchUsers(query, target) {
	target.innerHTML = '';
	if (!query.trim()) return;
	try {
		const data = await api.searchUsers(query.trim());
		const users = data.users || [];
		if (!users.length) {
			target.innerHTML = '<div class="empty">没有找到用户</div>';
			return;
		}
		for (const user of users) {
			target.appendChild(resultButton(user, async () => {
				try {
					const data = await api.createDirect(user.handle);
					closeModal();
					await loadChats();
					await openChat(data.chat);
				} catch (error) {
					els.modalError.textContent = error.message;
				}
			}));
		}
	} catch (error) {
		target.innerHTML = '<div class="empty">搜索失败：' + error.message + '</div>';
	}
}

async function groupSearchUsers(query) {
	els.groupResults.innerHTML = '';
	if (!query.trim()) return;
	try {
		const data = await api.searchUsers(query.trim());
		for (const user of data.users || []) {
			if (state.selected.has(user.handle)) continue;
			els.groupResults.appendChild(resultButton(user, () => {
				state.selected.set(user.handle, user);
				renderSelected();
				groupSearchUsers(query);
			}));
		}
	} catch (error) {
		els.groupResults.innerHTML = '<div class="empty">搜索失败：' + error.message + '</div>';
	}
}

function renderSelected() {
	els.groupSelected.innerHTML = '';
	for (const [handle, user] of state.selected) {
		const chip = document.createElement('span');
		chip.className = 'chip';
		chip.textContent = '@' + handle;
		const remove = document.createElement('button');
		remove.type = 'button';
		remove.textContent = '×';
		remove.addEventListener('click', () => {
			state.selected.delete(handle);
			renderSelected();
		});
		chip.appendChild(remove);
		els.groupSelected.appendChild(chip);
	}
}

async function searchSecretUsers(query) {
	els.secretResults.innerHTML = '';
	if (!query.trim()) return;
	try {
		const data = await api.searchUsers(query.trim());
		for (const user of data.users || []) {
			els.secretResults.appendChild(resultButton(user, async () => {
				try {
					const session = await startSecret(user);
					closeModal();
					renderChatList();
					openSecret(session);
				} catch (error) {
					els.modalError.textContent = error.message;
				}
			}));
		}
	} catch (error) {
		els.secretResults.innerHTML = '<div class="empty">搜索失败：' + error.message + '</div>';
	}
}

async function createGroup() {
	const title = els.groupTitle.value.trim();
	if (!title) {
		els.modalError.textContent = '请输入群名称';
		return;
	}
	try {
		const data = await api.createGroup(title, Array.from(state.selected.keys()));
		closeModal();
		await loadChats();
		await openChat(data.chat);
	} catch (error) {
		els.modalError.textContent = error.message;
	}
}

function bindEvents() {
	els.authSwitch.addEventListener('click', () => showAuth(state.authMode === 'login' ? 'register' : 'login'));

	els.authForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		setAuthError('');
		els.authSubmit.disabled = true;
		try {
			const handle = els.handle.value;
			const password = els.password.value;
			const data = state.authMode === 'login'
				? await api.login(handle, password)
				: await api.register(handle, els.display.value, password);
			state.me = data.user;
			showApp();
			await loadChats();
		} catch (error) {
			setAuthError(error.message);
		} finally {
			els.authSubmit.disabled = false;
		}
	});

	$('#logout').addEventListener('click', async () => {
		try { closeSecret(); closeChatSocket(); await api.logout(); } catch (error) { /* ignore */ }
		location.href = '/';
	});

	$('#new-chat').addEventListener('click', openModal);
	$('#modal-close').addEventListener('click', closeModal);
	els.modal.addEventListener('click', (event) => {
		if (event.target === els.modal) closeModal();
	});
	document.querySelectorAll('.tabs button').forEach((button) => {
		button.addEventListener('click', () => switchTab(button.dataset.tab));
	});

	els.userSearch.addEventListener('input', () => {
		clearTimeout(state.searchTimer);
		state.searchTimer = setTimeout(() => searchUsers(els.userSearch.value, els.userResults), 250);
	});
	els.groupSearch.addEventListener('input', () => {
		clearTimeout(state.searchTimer);
		state.searchTimer = setTimeout(() => groupSearchUsers(els.groupSearch.value), 250);
	});
	els.attachFile.addEventListener('click', () => els.fileInput.click());
	els.fileInput.addEventListener('change', async () => {
		const files = Array.from(els.fileInput.files || []);
		els.fileInput.value = '';
		await uploadFiles(files);
	});
	els.secretSearch.addEventListener('input', () => {
		clearTimeout(state.searchTimer);
		state.searchTimer = setTimeout(() => searchSecretUsers(els.secretSearch.value), 250);
	});
	els.createGroup.addEventListener('click', createGroup);

	els.composer.addEventListener('submit', (event) => {
		event.preventDefault();
		sendCurrent();
	});
	els.input.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			sendCurrent();
		}
	});
	els.input.addEventListener('input', () => {
		els.input.style.height = 'auto';
		els.input.style.height = Math.min(els.input.scrollHeight, 140) + 'px';
	});
	els.back.addEventListener('click', closeChat);
}

window.addEventListener('chat:event', (event) => {
	const data = event.detail;
	if (!data) return;
	if (data.type === 'message' && data.message) {
		if (state.active && !state.activeSecret && state.active.id === data.message.chatId) {
			pushMessage(data.message);
		}
		loadChats();
		return;
	}
	if (data.type === 'update') loadChats();
});

window.addEventListener('chat:status', (event) => {
	if (!event.detail || !event.detail.connected) return;
	loadChats();
	if (state.active && !state.activeSecret) pollMessages();
});

window.addEventListener('secret:session', (event) => {
	const session = event.detail && event.detail.session;
	renderChatList();
	if (!session) return;
	if (state.activeSecret && state.activeSecret.peerId === session.peerId) {
		state.activeSecret = session;
		openSecret(session);
	} else if (event.detail.incoming) {
		toast(`🔒 ${session.peerName} 发起了加密聊天`);
	}
});

window.addEventListener('secret:message', (event) => {
	const session = event.detail && event.detail.session;
	renderChatList();
	if (!session) return;
	if (state.activeSecret && state.activeSecret.peerId === session.peerId) {
		state.activeSecret = session;
		renderSecretMessages();
		return;
	}
	const last = session.messages.length ? session.messages[session.messages.length - 1] : null;
	if (last) toast(`🔒 ${session.peerName}：${String(last.text).slice(0, 60)}`);
});

window.addEventListener('secret:error', (event) => {
	const code = event.detail && event.detail.code;
	toast(code === 'offline' ? '对方不在线，加密聊天需要双方同时在线' : '加密通道错误，请重试');
});

async function init() {
	bindEvents();
	try {
		const status = await api.authStatus();
		if (!status.enabled) {
			showAuth('login');
			setAuthError('服务端未配置账号数据库（D1），请先在 worker 绑定 DB。');
			els.authSubmit.disabled = true;
			return;
		}
	} catch (error) {
		/* status 失败时继续尝试 /me */
	}
	try {
		const user = await api.me();
		if (user) {
			state.me = user;
			showApp();
			await loadChats();
			return;
		}
	} catch (error) {
		setAuthError(error.message);
	}
	showAuth('login');
}

init();
