// 账号模式前端 / Account-mode client
//
// 单页：登录 -> 会话列表 -> 消息；轮询同步（实时推送后续接入 DO）。

import * as api from './api.js';

const $ = (selector, root = document) => root.querySelector(selector);

const state = {
	me: null,
	authMode: 'login',
	chats: [],
	active: null,
	messages: [],
	lastAt: 0,
	chatTimer: null,
	messageTimer: null,
	polling: false,
	selected: new Map(),
	searchTimer: null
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
	createGroup: $('#create-group')
};

function setAuthError(message) {
	els.authError.textContent = message || '';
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
}

function formatTime(ts) {
	if (!ts) return '';
	const date = new Date(ts);
	return date.getHours().toString().padStart(2, '0') + ':' + date.getMinutes().toString().padStart(2, '0');
}

function renderChatList() {
	els.chatList.innerHTML = '';
	if (!state.chats.length) {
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
	body.textContent = message.body;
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
	state.chatTimer = setInterval(loadChats, 10000);
	state.messageTimer = setInterval(pollMessages, 3000);
}

async function pollMessages() {
	if (!state.active || state.polling) return;
	state.polling = true;
	try {
		const data = await api.messages(state.active.id, { after: state.lastAt, limit: 100 });
		const list = data.messages || [];
		if (list.length) {
			for (const message of list) {
				state.messages.push(message);
				appendMessage(message);
				state.lastAt = Math.max(state.lastAt, message.createdAt);
			}
		}
	} catch (error) {
		console.warn('[account] poll failed', error);
	} finally {
		state.polling = false;
	}
}

async function openChat(chat) {
	state.active = chat;
	els.chatTitle.textContent = (chat.type === 'group' ? '# ' : '') + chat.title;
	els.chatSub.textContent = chat.type === 'group' ? '群聊' : '1:1';
	els.messages.innerHTML = '';
	els.composer.classList.remove('hidden');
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
	stopPolling();
}

async function sendCurrent() {
	const body = els.input.value.trim();
	if (!body || !state.active) return;
	els.input.value = '';
	els.input.style.height = '';
	try {
		const data = await api.sendMessage(state.active.id, body);
		state.messages.push(data.message);
		state.lastAt = Math.max(state.lastAt, data.message.createdAt);
		appendMessage(data.message);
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
		try { await api.logout(); } catch (error) { /* ignore */ }
		location.href = '/account.html';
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
