// Skylark 账号模式前端 / Account-mode client
//
// 登录 -> 会话列表 -> 消息；好友/群聊/通话/链接预览。实时推送走 DO，断线时
// 15 秒 HTTP 轮询兜底。

import * as api from './api.js';
import {
	initSecret, closeSecret, getSecretSessions, startSecret, sendSecretMessage, sendSecretSignal
} from './secret.js';
import { initChatSocket, closeChatSocket } from './chatSocket.js';
import { initCall, startCall, isCallBusy } from './call.js';
import { initGroupCall, startGroupCall, isGroupCallBusy, handleGroupCallEvent } from './groupCall.js';

const $ = (selector, root = document) => root.querySelector(selector);
const DAY_MS = 24 * 60 * 60 * 1000;

const state = {
	me: null,
	authMode: 'login',
	chats: [],
	active: null,
	activeSecret: null,
	messages: [],
	lastAt: 0,
	lastId: '',
	chatTimer: null,
	messageTimer: null,
	polling: false,
	socketConnected: false,
	hasOlder: false,
	loadingOlder: false,
	selected: new Map(),
	friends: [],
	requests: { incoming: [], outgoing: [] },
	maxFileBytes: 20 * 1024 * 1024,
	canCall: false,
	chatFilter: '',
	lastReadSent: 0,
	unread: {},
	seq: { direct: 0, friend: 0, group: 0, secret: 0 }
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
	meAvatar: $('#me-avatar'),
	meName: $('#me-name'),
	meId: $('#me-id'),
	chatFilter: $('#chat-filter'),
	chatList: $('#chat-list'),
	chatAvatar: $('#chat-avatar'),
	chatTitle: $('#chat-title'),
	chatSub: $('#chat-sub'),
	addFriend: $('#add-friend'),
	callAudio: $('#call-audio'),
	callVideo: $('#call-video'),
	messages: $('#messages'),
	loadOlder: $('#load-older'),
	composer: $('#composer'),
	input: $('#message-input'),
	back: $('#back'),
	modal: $('#modal'),
	modalError: $('#modal-error'),
	userSearch: $('#user-search'),
	userResults: $('#user-results'),
	friendSearch: $('#friend-search'),
	friendResults: $('#friend-results'),
	friendList: $('#friend-list'),
	friendRequests: $('#friend-requests'),
	requestCount: $('#request-count'),
	groupTitle: $('#group-title'),
	groupCustomId: $('#group-custom-id'),
	groupJoinResults: $('#group-join-results'),
	groupSearch: $('#group-search'),
	groupResults: $('#group-results'),
	groupSelected: $('#group-selected'),
	createGroup: $('#create-group'),
	groupId: $('#group-id'),
	joinGroup: $('#join-group'),
	groupSettings: $('#group-settings'),
	groupSettingsModal: $('#group-settings-modal'),
	groupSettingsTitle: $('#group-settings-title'),
	groupSettingsId: $('#group-settings-id'),
	groupSettingsSave: $('#group-settings-save'),
	groupSettingsClose: $('#group-settings-close'),
	groupSettingsError: $('#group-settings-error'),
	attachFile: $('#attach-file'),
	fileInput: $('#file-input'),
	secretSearch: $('#secret-search'),
	secretResults: $('#secret-results'),
	settingsModal: $('#settings-modal'),
	settingsAvatar: $('#settings-avatar'),
	settingsName: $('#settings-name'),
	settingsId: $('#settings-id'),
	settingsSave: $('#settings-save'),
	settingsError: $('#settings-error'),
	settingsCurrentPassword: $('#settings-current-password'),
	settingsNewPassword: $('#settings-new-password'),
	settingsConfirmPassword: $('#settings-confirm-password'),
	settingsPassword: $('#settings-password'),
	settingsNotify: $('#settings-notify'),
	settingsNotifyHint: $('#settings-notify-hint'),
	avatarPicker: $('#avatar-picker'),
	avatarInput: $('#avatar-input'),
	mediaViewer: $('#media-viewer'),
	mediaViewerStage: $('#media-viewer-stage'),
	mediaViewerDownload: $('#media-viewer-download'),
	mediaViewerClose: $('#media-viewer-close')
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

// 上传进度条：挂在 toast 上方，不阻塞输入框
function uploadProgress(name, ratio) {
	let el = document.getElementById('upload-progress');
	if (!el) {
		el = document.createElement('div');
		el.id = 'upload-progress';
		el.className = 'upload-progress';
		const label = document.createElement('div');
		label.className = 'upload-progress-label';
		const bar = document.createElement('div');
		bar.className = 'upload-progress-bar';
		const fill = document.createElement('div');
		fill.className = 'upload-progress-fill';
		bar.appendChild(fill);
		el.appendChild(label);
		el.appendChild(bar);
		document.body.appendChild(el);
	}
	const label = el.querySelector('.upload-progress-label');
	const fill = el.querySelector('.upload-progress-fill');
	const percent = Math.max(0, Math.min(100, Math.round((Number(ratio) || 0) * 100)));
	label.textContent = '上传 ' + name + ' · ' + percent + '%';
	fill.style.width = percent + '%';
}

function clearUploadProgress() {
	const el = document.getElementById('upload-progress');
	if (el) el.remove();
}

function friendlyError(error) {
	const code = error && error.message;
	if (code === 'friend_required') return '加好友后才能发文件和通话；非好友每天只能发一条文字';
	if (code === 'daily_limit') return '你们还不是好友，每天只能发一条消息，先加好友吧';
	if (code === 'unauthorized') return '登录已过期，请重新登录';
	if (code === 'wrong password') return '当前密码不正确';
	if (code === 'only the owner can rename the group id') return '只有群主可以修改群 ID';
	if (code === 'new password must be 6-128 characters') return '新密码需要 6–128 位';
	if (code === 'new password must be different') return '新密码不能和当前密码相同';
	if (code === 'too many password attempts, try again later') return '尝试太频繁，请稍后再试';
	if (code === 'group id already taken') return '这个群 ID 已被占用，换一个';
	if (code === 'group not found') return '群不存在，检查群 ID';
	if (code === 'group id must be room + 3-28 chars' || code === 'group id must start with room') return '群 ID 必须以 room 开头，长度 4–32 位';
	if (code === 'failed to allocate group id') return '群 ID 生成失败，请重试';
	return code || '操作失败';
}

function setEmpty(target, text) {
	target.innerHTML = '';
	const div = document.createElement('div');
	div.className = 'empty';
	div.textContent = text;
	target.appendChild(div);
}

function initial(name) {
	const text = String(name || '?').trim();
	return text ? text.slice(0, 1).toUpperCase() : '?';
}

function paintAvatar(el, avatarId, name) {
	if (!el) return;
	el.textContent = '';
	if (avatarId) {
		const img = document.createElement('img');
		img.src = '/api/files/' + encodeURIComponent(avatarId);
		img.alt = '';
		el.appendChild(img);
	} else {
		el.textContent = initial(name);
	}
}

function showAuth(mode) {
	state.authMode = mode;
	els.appView.classList.add('hidden');
	els.authView.classList.remove('hidden');
	els.authSub.textContent = mode === 'login' ? '登录你的云雀账号' : '创建账号：ID 唯一，名称随意';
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
	paintAvatar(els.meAvatar, state.me.avatar, state.me.display_name || state.me.handle);
	loadUnread();
	initSecret();
	initChatSocket();
	initCall({
		sendSignal: sendSecretSignal,
		getPeer: (id) => state.friends.find((friend) => friend.id === id) || null,
		toast
	});
	initGroupCall({ toast });
	registerNotificationWorker();
	api.fileConfig().then((config) => {
		if (config && config.maxBytes > 0) state.maxFileBytes = config.maxBytes;
	}).catch(() => {});
	loadFriends();
	loadRequests();
}

function unreadStorageKey() {
	return state.me ? 'skylark_unread:' + state.me.id : '';
}

function loadUnread() {
	state.unread = {};
	const key = unreadStorageKey();
	if (!key) return;
	try {
		const raw = localStorage.getItem(key);
		const data = raw ? JSON.parse(raw) : null;
		if (data && typeof data === 'object') state.unread = data;
	} catch (error) {
		state.unread = {};
	}
	updateUnreadTitle();
}

function saveUnread() {
	const key = unreadStorageKey();
	if (!key) return;
	try { localStorage.setItem(key, JSON.stringify(state.unread)); } catch (error) { /* ignore */ }
}

function totalUnread() {
	return Object.values(state.unread).reduce((sum, value) => sum + (Number(value) || 0), 0);
}

function updateUnreadTitle() {
	const total = totalUnread();
	document.title = (total > 0 ? '(' + total + ') ' : '') + 'Skylark · 云雀聊天';
}

function bumpUnread(chatId) {
	if (!chatId) return;
	state.unread[chatId] = (Number(state.unread[chatId]) || 0) + 1;
	saveUnread();
	updateUnreadTitle();
}

function clearUnread(chatId) {
	if (!chatId || !state.unread[chatId]) return;
	delete state.unread[chatId];
	saveUnread();
	updateUnreadTitle();
}

function formatTime(ts) {
	if (!ts) return '';
	const date = new Date(ts);
	return date.getHours().toString().padStart(2, '0') + ':' + date.getMinutes().toString().padStart(2, '0');
}

function chatAvatarData(chat) {
	if (!chat) return { avatar: '', name: '' };
	if (chat.type === 'group') return { avatar: '', name: chat.title || '#' };
	const peer = chat.peer || {};
	return { avatar: peer.avatar || '', name: peer.display_name || peer.handle || chat.title };
}

function chatSubtitle(chat) {
	if (!chat) return '';
	if (chat.type === 'group') return '群聊 · ' + (chat.members ? chat.members.length + ' 人 · ' : '') + 'ID ' + (chat.groupId || chat.id);
	if (chat.friend) return '好友 · @' + ((chat.peer && chat.peer.handle) || '');
	return '非好友 · 每天 1 条消息';
}

function markChatRowActive(chatId) {
	let found = false;
	for (const item of els.chatList.querySelectorAll('.chat-item[data-chat-id]')) {
		const active = item.dataset.chatId === chatId;
		item.classList.toggle('active', active);
		if (active) {
			found = true;
			const badge = item.querySelector('.unread-badge');
			if (badge) badge.remove();
		}
	}
	if (!found) renderChatList();
}

function renderChatList() {
	els.chatList.innerHTML = '';
	const filter = state.chatFilter.trim().toLowerCase();
	const secrets = getSecretSessions();
	const secretItems = [];
	for (const session of secrets) {
		if (filter && !session.peerName.toLowerCase().includes(filter)) continue;
		const peer = state.friends.find((friend) => friend.id === session.peerId);
		const item = document.createElement('button');
		item.type = 'button';
		item.className = 'chat-item secret-item' + (state.activeSecret && state.activeSecret.peerId === session.peerId ? ' active' : '');
		const avatar = document.createElement('span');
		avatar.className = 'avatar';
		paintAvatar(avatar, peer && peer.avatar, session.peerName);
		const main = document.createElement('div');
		main.className = 'chat-item-main';
		const title = document.createElement('div');
		title.className = 'chat-item-title';
		const name = document.createElement('span');
		name.className = 'name';
		name.textContent = '🔒 ' + session.peerName;
		const time = document.createElement('span');
		time.className = 'time';
		const last = session.messages.length ? session.messages[session.messages.length - 1] : null;
		time.textContent = formatTime(last && last.ts);
		title.appendChild(name);
		title.appendChild(time);
		const preview = document.createElement('div');
		preview.className = 'chat-item-last';
		preview.textContent = last ? last.text : (session.status === 'ready' ? '加密会话已建立' : '等待对方上线…');
		main.appendChild(title);
		main.appendChild(preview);
		item.appendChild(avatar);
		item.appendChild(main);
		item.addEventListener('click', () => openSecret(session));
		secretItems.push(item);
	}

	const chatItems = [];
	for (const chat of state.chats) {
		const titleText = chat.type === 'group' ? '# ' + chat.title : chat.title;
		if (filter && !titleText.toLowerCase().includes(filter)) continue;
		const item = document.createElement('button');
		item.type = 'button';
		item.className = 'chat-item' + (state.active && state.active.id === chat.id ? ' active' : '');
		item.dataset.chatId = chat.id;
		const avatarData = chatAvatarData(chat);
		const avatar = document.createElement('span');
		avatar.className = 'avatar';
		paintAvatar(avatar, avatarData.avatar, avatarData.name);
		const main = document.createElement('div');
		main.className = 'chat-item-main';
		const title = document.createElement('div');
		title.className = 'chat-item-title';
		const name = document.createElement('span');
		name.className = 'name';
		name.textContent = titleText;
		const time = document.createElement('span');
		time.className = 'time';
		time.textContent = formatTime(chat.lastMessage && chat.lastMessage.createdAt);
		title.appendChild(name);
		title.appendChild(time);
		const unread = Number(state.unread[chat.id]) || 0;
		if (unread > 0) {
			const badge = document.createElement('span');
			badge.className = 'badge unread-badge';
			badge.textContent = unread > 99 ? '99+' : String(unread);
			title.appendChild(badge);
		}
		const last = document.createElement('div');
		last.className = 'chat-item-last';
		last.textContent = chat.lastMessage ? chat.lastMessage.body : '暂无消息';
		main.appendChild(title);
		main.appendChild(last);
		item.appendChild(avatar);
		item.appendChild(main);
		item.addEventListener('click', () => openChat(chat));
		chatItems.push(item);
	}

	for (const item of secretItems) els.chatList.appendChild(item);
	for (const item of chatItems) els.chatList.appendChild(item);
	if (!secretItems.length && !chatItems.length) {
		const empty = document.createElement('div');
		empty.className = 'empty';
		empty.textContent = filter ? '没有匹配的会话' : '还没有会话，点右上角 ＋ 新建或加好友。';
		els.chatList.appendChild(empty);
	}
}

function applyServerUnread(chats) {
	let changed = false;
	for (const chat of chats || []) {
		const server = Number(chat.unread) || 0;
		if ((Number(state.unread[chat.id]) || 0) !== server) {
			if (server > 0) state.unread[chat.id] = server;
			else delete state.unread[chat.id];
			changed = true;
		}
	}
	if (changed) {
		saveUnread();
		updateUnreadTitle();
	}
}

async function loadChats() {
	try {
		const data = await api.listChats();
		state.chats = data.chats || [];
		applyServerUnread(state.chats);
		if (state.active) {
			const fresh = state.chats.find((chat) => chat.id === state.active.id);
			if (fresh) {
				state.active = Object.assign({}, state.active, fresh);
				updateChatHeader(state.active);
				refreshReadReceipts();
			}
		}
		renderChatList();
	} catch (error) {
		console.warn('[account] load chats failed', error);
	}
}

function updateChatHeader(chat) {
	if (!chat) return;
	const avatarData = chatAvatarData(chat);
	paintAvatar(els.chatAvatar, avatarData.avatar, avatarData.name);
	els.chatTitle.textContent = chat.type === 'group' ? '# ' + chat.title : chat.title;
	els.chatSub.textContent = chatSubtitle(chat);
	const direct = chat.type === 'direct' && chat.peer;
	const group = chat.type === 'group';
	els.addFriend.classList.toggle('hidden', !(direct && chat.friend === false));
	els.callAudio.classList.toggle('hidden', !(direct || group));
	els.callVideo.classList.toggle('hidden', !(direct || group));
	const meMember = group && Array.isArray(chat.members)
		? chat.members.find((member) => member.id === state.me.id)
		: null;
	const canManage = Boolean(meMember && (meMember.role === 'owner' || meMember.role === 'admin'));
	els.groupSettings.classList.toggle('hidden', !canManage);
	state.canCall = Boolean(group || (direct && chat.friend));
}

function formatSize(bytes) {
	const size = Number(bytes) || 0;
	if (size < 1024) return size + ' B';
	if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
	return (size / 1024 / 1024).toFixed(1) + ' MB';
}

function fileKind(mime, name) {
	const type = String(mime || '').toLowerCase();
	if (/^image\//.test(type)) return 'image';
	if (/^video\//.test(type)) return 'video';
	if (/^audio\//.test(type)) return 'audio';
	if (type === 'application/pdf' || /\.pdf$/i.test(name || '')) return 'pdf';
	if (/^text\//.test(type)) return 'text';
	return 'file';
}

function mimeLabel(mime) {
	const type = String(mime || '').toLowerCase();
	if (!type) return '文件';
	if (type === 'application/pdf') return 'PDF';
	if (/^image\//.test(type)) return '图片';
	if (/^video\//.test(type)) return '视频';
	if (/^audio\//.test(type)) return '音频';
	if (/^text\//.test(type)) return '文本';
	if (/zip|compressed|tar|rar|7z/.test(type)) return '压缩包';
	return type;
}

function formatDuration(seconds) {
	const total = Math.round(Number(seconds) || 0);
	if (!total) return '';
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const secs = total % 60;
	if (hours) return hours + ':' + String(minutes).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
	return minutes + ':' + String(secs).padStart(2, '0');
}

function fileMetaText(data) {
	const parts = [formatSize(data.size), mimeLabel(data.mime)];
	if (data.width && data.height) parts.push(data.width + '×' + data.height);
	const duration = formatDuration(data.duration);
	if (duration) parts.push(duration);
	return parts.join(' · ');
}

function downloadUrl(fileId) {
	return '/api/files/' + encodeURIComponent(fileId) + '?download=1';
}

function openMediaViewer(url, name, kind, fileId) {
	if (!els.mediaViewer) return;
	const stage = els.mediaViewerStage;
	stage.innerHTML = '';
	if (kind === 'video') {
		const video = document.createElement('video');
		video.src = url;
		video.controls = true;
		video.autoplay = true;
		video.playsInline = true;
		stage.appendChild(video);
	} else {
		const img = document.createElement('img');
		img.src = url;
		img.alt = name || '';
		stage.appendChild(img);
	}
	els.mediaViewerDownload.href = downloadUrl(fileId);
	els.mediaViewerDownload.setAttribute('download', name || 'file');
	els.mediaViewer.classList.remove('hidden');
}

function closeMediaViewer() {
	if (!els.mediaViewer) return;
	els.mediaViewer.classList.add('hidden');
	els.mediaViewerStage.innerHTML = '';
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
	const kind = fileKind(data.mime, data.name);
	const name = data.name || '文件';

	if (kind === 'image') {
		const thumb = document.createElement('button');
		thumb.type = 'button';
		thumb.className = 'file-thumb';
		thumb.title = '点击预览';
		const img = document.createElement('img');
		img.src = url;
		img.alt = name;
		img.loading = 'lazy';
		if (data.width && data.height) thumb.style.aspectRatio = data.width + ' / ' + data.height;
		thumb.appendChild(img);
		thumb.addEventListener('click', () => openMediaViewer(url, name, 'image', data.fileId));
		wrap.appendChild(thumb);
	} else if (kind === 'video') {
		const video = document.createElement('video');
		video.src = url;
		video.controls = true;
		video.playsInline = true;
		video.preload = 'metadata';
		video.className = 'file-video';
		if (data.width && data.height) video.style.aspectRatio = data.width + ' / ' + data.height;
		wrap.appendChild(video);
	} else if (kind === 'audio') {
		const audio = document.createElement('audio');
		audio.src = url;
		audio.controls = true;
		audio.preload = 'metadata';
		wrap.appendChild(audio);
	}

	const card = document.createElement('div');
	card.className = 'file-card';

	if (kind !== 'image' && kind !== 'video' && kind !== 'audio') {
		const icon = document.createElement('span');
		icon.className = 'file-icon';
		icon.textContent = kind === 'pdf' ? '📕' : kind === 'text' ? '📃' : '📎';
		card.appendChild(icon);
	}

	const info = document.createElement('div');
	info.className = 'file-info';
	const title = document.createElement('div');
	title.className = 'file-name';
	title.textContent = name;
	const meta = document.createElement('div');
	meta.className = 'file-meta';
	meta.textContent = fileMetaText(data);
	info.appendChild(title);
	info.appendChild(meta);
	card.appendChild(info);

	const actions = document.createElement('div');
	actions.className = 'file-actions';
	if (kind === 'image') {
		const preview = document.createElement('button');
		preview.type = 'button';
		preview.className = 'file-btn';
		preview.textContent = '预览';
		preview.addEventListener('click', () => openMediaViewer(url, name, 'image', data.fileId));
		actions.appendChild(preview);
	} else if (kind === 'pdf') {
		const open = document.createElement('a');
		open.className = 'file-btn';
		open.href = url;
		open.target = '_blank';
		open.rel = 'noopener noreferrer';
		open.textContent = '打开';
		actions.appendChild(open);
	}
	const download = document.createElement('a');
	download.className = 'file-btn primary';
	download.href = downloadUrl(data.fileId);
	download.setAttribute('download', name);
	download.rel = 'noopener noreferrer';
	download.textContent = '下载';
	actions.appendChild(download);
	card.appendChild(actions);
	wrap.appendChild(card);
	return wrap;
}

const URL_RE = /(https?:\/\/[^\s<>"']+)/i;

function maybePreview(body, text) {
	const match = URL_RE.exec(text || '');
	if (!match) return;
	const url = match[1].replace(/[),.;!?]+$/, '');
	if (!url) return;
	api.unfurl(url).then((data) => {
		if (!data || !body.isConnected) return;
		const card = document.createElement('a');
		card.className = 'preview-card';
		card.href = data.url || url;
		card.target = '_blank';
		card.rel = 'noopener noreferrer';
		if (data.image) {
			const img = document.createElement('img');
			img.src = data.image;
			img.alt = '';
			img.loading = 'lazy';
			img.addEventListener('error', () => img.remove());
			card.appendChild(img);
		}
		const bodyWrap = document.createElement('div');
		bodyWrap.className = 'preview-body';
		const site = document.createElement('div');
		site.className = 'preview-site';
		site.textContent = data.site || '';
		const title = document.createElement('div');
		title.className = 'preview-title';
		title.textContent = data.title || url;
		bodyWrap.appendChild(site);
		bodyWrap.appendChild(title);
		if (data.description) {
			const desc = document.createElement('div');
			desc.className = 'preview-desc';
			desc.textContent = data.description;
			bodyWrap.appendChild(desc);
		}
		card.appendChild(bodyWrap);
		body.appendChild(card);
	}).catch(() => {});
}

function groupReadCount(message) {
	if (!state.active || state.active.type !== 'group' || !Array.isArray(state.active.members)) return 0;
	const at = Number(message.createdAt) || 0;
	return state.active.members.filter((member) => (
		member.id !== state.me.id && (Number(member.readAt) || 0) >= at
	)).length;
}

function readLabel(message) {
	if (!state.active || state.activeSecret) return '';
	if (state.active.type === 'direct') {
		return (Number(state.active.peerReadAt) || 0) >= message.createdAt ? '已读' : '';
	}
	const count = groupReadCount(message);
	return count > 0 ? count + ' 人已读' : '';
}

function messageElement(message) {
	const mine = message.senderId === state.me.id;
	const direct = state.active && state.active.type === 'direct' && !state.activeSecret;
	const group = state.active && state.active.type === 'group' && !state.activeSecret;
	const row = document.createElement('div');
	row.className = 'msg ' + (mine ? 'me' : 'other');
	if (!mine) {
		const avatar = document.createElement('span');
		avatar.className = 'avatar avatar-msg';
		paintAvatar(avatar, message.senderAvatar, message.senderName || message.senderHandle);
		row.appendChild(avatar);
	}
	const content = document.createElement('div');
	content.className = 'msg-content';
	if (!mine && state.active && state.active.type === 'group') {
		const name = document.createElement('div');
		name.className = 'msg-name';
		name.textContent = message.senderName || message.senderHandle || '';
		content.appendChild(name);
	}
	const body = document.createElement('div');
	body.className = 'msg-body';
	if (message.kind === 'file') body.appendChild(fileContent(message));
	else {
		body.textContent = message.body;
		if (message.body) maybePreview(body, message.body);
	}
	const time = document.createElement('div');
	time.className = 'msg-time';
	time.textContent = formatTime(message.createdAt);
	if (mine && (direct || group)) {
		const read = document.createElement('span');
		read.className = 'msg-read';
		read.textContent = readLabel(message);
		time.appendChild(read);
	}
	if (mine && state.active && !state.activeSecret) {
		const remove = document.createElement('button');
		remove.type = 'button';
		remove.className = 'msg-delete';
		remove.textContent = '删除';
		remove.addEventListener('click', () => removeMessage(message));
		time.appendChild(remove);
	}
	content.appendChild(body);
	content.appendChild(time);
	row.appendChild(content);
	row.dataset.messageId = message.id;
	return row;
}

function removeMessageById(messageId) {
	state.messages = state.messages.filter((message) => message.id !== messageId);
	const row = Array.from(els.messages.children).find((item) => item.dataset.messageId === messageId);
	if (row) row.remove();
	if (state.active && !state.activeSecret) rememberActiveChat();
}

async function removeMessage(message) {
	if (!state.active || !message) return;
	if (!window.confirm('删除这条消息？')) return;
	try {
		await api.deleteMessage(state.active.id, message.id);
		removeMessageById(message.id);
		loadChats();
		toast('消息已删除');
	} catch (error) {
		toast('删除失败：' + friendlyError(error));
	}
}

function appendMessage(message, scroll = true) {
	els.messages.appendChild(messageElement(message));
	if (scroll) els.messages.scrollTop = els.messages.scrollHeight;
}

function pushMessage(message, scroll = true) {
	if (!message || state.messages.some((item) => item.id === message.id)) return false;
	state.messages.push(message);
	const createdAt = message.createdAt || 0;
	if (createdAt > state.lastAt || (createdAt === state.lastAt && String(message.id) > String(state.lastId))) {
		state.lastAt = createdAt;
		state.lastId = message.id;
	}
	appendMessage(message, scroll);
	refreshReadReceipts();
	if (state.active && !state.activeSecret) {
		rememberActiveChat();
		scheduleMarkRead();
	}
	return true;
}

function renderMessages() {
	els.messages.innerHTML = '';
	for (const message of state.messages) appendMessage(message, false);
	els.messages.scrollTop = els.messages.scrollHeight;
	updateLoadOlder();
	refreshReadReceipts();
}

function refreshReadReceipts() {
	if (!state.active || state.activeSecret) return;
	if (state.active.type !== 'direct' && state.active.type !== 'group') return;
	for (const message of state.messages) {
		if (message.senderId !== state.me.id) continue;
		const row = Array.from(els.messages.children).find((item) => item.dataset.messageId === message.id);
		if (!row) continue;
		let read = row.querySelector('.msg-read');
		if (!read) {
			const time = row.querySelector('.msg-time');
			if (!time) continue;
			read = document.createElement('span');
			read.className = 'msg-read';
			time.appendChild(read);
		}
		read.textContent = readLabel(message);
	}
}

let readTimer = null;
function scheduleMarkRead() {
	if (!state.active || state.activeSecret || document.hidden) return;
	clearTimeout(readTimer);
	readTimer = setTimeout(async () => {
		if (!state.active || state.activeSecret) return;
		const last = state.messages[state.messages.length - 1];
		const at = last ? last.createdAt : Date.now();
		if (at <= state.lastReadSent) return;
		try {
			await api.markRead(state.active.id, at);
			state.lastReadSent = at;
		} catch (error) {
			console.warn('[account] mark read failed', error);
		}
	}, 350);
}

function updateLoadOlder() {
	if (!els.loadOlder) return;
	els.loadOlder.classList.toggle('hidden', !state.hasOlder || !state.active || Boolean(state.activeSecret));
}

async function loadOlderMessages() {
	if (!state.active || state.activeSecret || state.loadingOlder || !state.hasOlder) return;
	const oldest = state.messages[0];
	if (!oldest) return;
	state.loadingOlder = true;
	els.loadOlder.textContent = '加载中…';
	try {
		const data = await api.messages(state.active.id, { before: oldest.createdAt, beforeId: oldest.id, limit: 50 });
		const seen = new Set(state.messages.map((message) => message.id));
		const older = (data.messages || []).filter((message) => !seen.has(message.id));
		state.hasOlder = Boolean(data.hasMore) && older.length > 0;
		if (older.length) {
			const previousHeight = els.messages.scrollHeight;
			const previousTop = els.messages.scrollTop;
			state.messages = older.concat(state.messages);
			const fragment = document.createDocumentFragment();
			for (const message of older) fragment.appendChild(messageElement(message));
			els.messages.insertBefore(fragment, els.messages.firstChild);
			els.messages.scrollTop = els.messages.scrollHeight - previousHeight + previousTop;
		}
		rememberActiveChat();
	} catch (error) {
		toast('加载历史失败：' + friendlyError(error));
	} finally {
		state.loadingOlder = false;
		els.loadOlder.textContent = '加载更早消息';
		updateLoadOlder();
	}
}

function stopPolling() {
	if (state.chatTimer) clearInterval(state.chatTimer);
	if (state.messageTimer) clearInterval(state.messageTimer);
	state.chatTimer = null;
	state.messageTimer = null;
}

// WebSocket 在线时只保留慢速兜底；页面隐藏时完全停掉 HTTP 轮询。
function startPolling() {
	stopPolling();
	if (document.hidden) return;
	const connected = state.socketConnected;
	state.chatTimer = setInterval(loadChats, connected ? 120000 : 15000);
	state.messageTimer = setInterval(pollMessages, connected ? 60000 : 15000);
}

let chatsRefreshTimer = null;
function scheduleChatsRefresh() {
	if (chatsRefreshTimer) clearTimeout(chatsRefreshTimer);
	chatsRefreshTimer = setTimeout(() => {
		chatsRefreshTimer = null;
		loadChats();
	}, 250);
}

async function pollMessages() {
	if (!state.active || state.activeSecret || state.polling) return;
	state.polling = true;
	try {
		const data = await api.messages(state.active.id, { after: state.lastAt, afterId: state.lastId, limit: 100 });
		for (const message of data.messages || []) pushMessage(message);
	} catch (error) {
		console.warn('[account] poll failed', error);
	} finally {
		state.polling = false;
	}
}

function secretMessageElement(message, session) {
	const row = document.createElement('div');
	row.className = 'msg ' + (message.mine ? 'me' : 'other');
	const content = document.createElement('div');
	content.className = 'msg-content';
	if (!message.mine) {
		const peer = state.friends.find((friend) => friend.id === session.peerId);
		const avatar = document.createElement('span');
		avatar.className = 'avatar avatar-msg';
		paintAvatar(avatar, peer && peer.avatar, session.peerName);
		row.appendChild(avatar);
		const name = document.createElement('div');
		name.className = 'msg-name';
		name.textContent = session.peerName;
		content.appendChild(name);
	}
	const body = document.createElement('div');
	body.className = 'msg-body';
	body.textContent = message.text;
	const time = document.createElement('div');
	time.className = 'msg-time';
	time.textContent = formatTime(message.ts);
	content.appendChild(body);
	content.appendChild(time);
	row.appendChild(content);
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
	state.openSeq += 1;
	state.active = null;
	state.activeSecret = session;
	stopPolling();
	const peer = state.friends.find((friend) => friend.id === session.peerId);
	paintAvatar(els.chatAvatar, peer && peer.avatar, session.peerName);
	els.chatTitle.textContent = '🔒 ' + session.peerName;
	els.chatSub.textContent = session.status === 'ready'
		? 'Secret · 端到端加密 · 指纹 ' + (session.fingerprint || '—')
		: 'Secret · 等待对方上线…';
	els.addFriend.classList.add('hidden');
	els.callAudio.classList.add('hidden');
	els.callVideo.classList.add('hidden');
	els.composer.classList.remove('hidden');
	els.attachFile.classList.add('hidden');
	renderSecretMessages();
	els.appView.classList.add('chat-open');
	renderChatList();
	els.input.focus();
}

function rememberActiveChat() {
	if (!state.active || state.activeSecret) return;
	const id = state.active.id;
	state.chatCache.set(id, {
		messages: state.messages.slice(),
		hasOlder: state.hasOlder,
		lastAt: state.lastAt,
		lastId: state.lastId
	});
	while (state.chatCache.size > 20) {
		const first = state.chatCache.keys().next().value;
		state.chatCache.delete(first);
	}
}

function renderMessagesLoading() {
	els.messages.innerHTML = '';
	const loading = document.createElement('div');
	loading.className = 'messages-loading';
	loading.textContent = '加载消息…';
	els.messages.appendChild(loading);
}

async function openChat(chat) {
	const seq = ++state.openSeq;
	state.activeSecret = null;
	state.active = chat;
	clearUnread(chat.id);
	updateChatHeader(chat);
	els.composer.classList.remove('hidden');
	els.attachFile.classList.remove('hidden');
	state.messages = [];
	state.lastAt = 0;
	state.lastId = '';
	state.hasOlder = false;
	state.loadingOlder = false;
	const cached = state.chatCache.get(chat.id);
	if (cached) {
		state.messages = cached.messages.slice();
		state.hasOlder = cached.hasOlder;
		state.lastAt = cached.lastAt;
		state.lastId = cached.lastId;
		renderMessages();
	} else {
		renderMessagesLoading();
	}
	updateLoadOlder();
	markChatRowActive(chat.id);
	els.appView.classList.add('chat-open');
	startPolling();
	els.input.focus();

	// 详情和消息互不依赖，并行请求；已有缓存时先秒开，再后台刷新。
	// 1:1 的 peer/friend/peerReadAt 已在会话列表里，不必再请求详情。
	const detailPromise = chat.type === 'group'
		? api.chatDetail(chat.id).then((detail) => {
			if (seq !== state.openSeq) return;
			state.active = detail.chat;
			updateChatHeader(detail.chat);
		}).catch((error) => {
			console.warn('[account] chat detail failed', error);
		})
		: Promise.resolve();

	const messagesPromise = api.messages(chat.id, { limit: 50 }).then((data) => {
		if (seq !== state.openSeq) return;
		state.messages = data.messages || [];
		state.hasOlder = Boolean(data.hasMore);
		const last = state.messages[state.messages.length - 1];
		state.lastAt = last ? last.createdAt : Date.now();
		state.lastId = last ? last.id : '';
		state.lastReadSent = 0;
		renderMessages();
		rememberActiveChat();
		scheduleMarkRead();
	}).catch((error) => {
		console.warn('[account] messages failed', error);
		if (seq === state.openSeq && !cached) {
			els.messages.innerHTML = '';
			const failed = document.createElement('div');
			failed.className = 'messages-loading';
			failed.textContent = '消息加载失败，稍后重试';
			els.messages.appendChild(failed);
		}
	});

	// 不阻塞调用方：UI 已切过去，消息在后台填充。
}

function closeChat() {
	rememberActiveChat();
	state.openSeq += 1;
	els.appView.classList.remove('chat-open');
	state.activeSecret = null;
	stopPolling();
}

function probeMedia(file) {
	const type = String(file.type || '');
	if (!/^(image|video)\//.test(type)) return Promise.resolve({});
	return new Promise((resolve) => {
		const url = URL.createObjectURL(file);
		let settled = false;
		const finish = (meta) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			URL.revokeObjectURL(url);
			resolve(meta || {});
		};
		const timer = setTimeout(() => finish({}), 4000);
		if (/^image\//.test(type)) {
			const img = new Image();
			img.onload = () => finish({ width: img.naturalWidth, height: img.naturalHeight });
			img.onerror = () => finish({});
			img.src = url;
		} else {
			const video = document.createElement('video');
			video.preload = 'metadata';
			video.onloadedmetadata = () => finish({
				width: video.videoWidth,
				height: video.videoHeight,
				duration: Number.isFinite(video.duration) ? video.duration : undefined
			});
			video.onerror = () => finish({});
			video.src = url;
		}
	});
}

async function uploadFiles(files) {
	if (!files || !files.length) return;
	if (state.activeSecret) { toast('Secret Chat 暂不支持文件'); return; }
	if (!state.active) { toast('先选择一个会话'); return; }
	if (state.active.type === 'direct' && state.active.friend === false) {
		toast('加好友后才能发文件');
		return;
	}
	for (const file of files) {
		if (file.size > state.maxFileBytes) {
			toast(file.name + ' 超过 ' + Math.round(state.maxFileBytes / (1024 * 1024)) + 'MB');
			continue;
		}
		try {
			uploadProgress(file.name, 0);
			const meta = await probeMedia(file);
			const data = await api.uploadFile(file, (ratio) => uploadProgress(file.name, ratio));
			clearUploadProgress();
			const body = JSON.stringify({
				fileId: data.file.id,
				name: data.file.name,
				size: data.file.size,
				mime: data.file.mime,
				...meta
			});
			const sent = await api.sendMessage(state.active.id, body, 'file');
			pushMessage(sent.message);
			loadChats();
		} catch (error) {
			clearUploadProgress();
			toast('上传失败：' + friendlyError(error));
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
		els.input.value = body;
		toast(friendlyError(error));
	}
}

function openModal() {
	els.modal.classList.remove('hidden');
	els.modalError.textContent = '';
	els.userSearch.value = '';
	els.userResults.innerHTML = '';
	els.friendSearch.value = '';
	els.friendResults.innerHTML = '';
	els.groupTitle.value = '';
	els.groupCustomId.value = '';
	els.groupSearch.value = '';
	els.groupJoinResults.innerHTML = '';
	els.groupResults.innerHTML = '';
	els.groupId.value = '';
	els.secretSearch.value = '';
	els.secretResults.innerHTML = '';
	state.selected.clear();
	renderSelected();
	renderFriendPanels();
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
	for (const name of ['direct', 'friends', 'group', 'secret']) {
		const panel = document.getElementById('tab-' + name);
		if (panel) panel.classList.toggle('hidden', name !== tab);
	}
}

function resultButton(user, opts = {}) {
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'result';
	const avatar = document.createElement('span');
	avatar.className = 'avatar avatar-sm';
	paintAvatar(avatar, user.avatar, user.display_name || user.handle);
	const main = document.createElement('div');
	main.className = 'result-main';
	const name = document.createElement('div');
	name.className = 'result-name';
	name.textContent = user.display_name || user.handle;
	const id = document.createElement('small');
	id.textContent = '@' + user.handle;
	main.appendChild(name);
	main.appendChild(id);
	button.appendChild(avatar);
	button.appendChild(main);
	if (opts.action) {
		const action = document.createElement('span');
		action.className = 'mini ' + (opts.actionClass || '');
		action.textContent = opts.action;
		button.appendChild(action);
	}
	if (opts.onClick) {
		button.addEventListener('click', (event) => {
			if (event.target.classList.contains('mini')) return;
			opts.onClick();
		});
	}
	if (opts.onAction) {
		const action = button.querySelector('.mini');
		if (action) {
			action.addEventListener('click', (event) => {
				event.stopPropagation();
				opts.onAction();
			});
		}
	}
	return button;
}

async function openDirect(handle) {
	const data = await api.createDirect(handle);
	closeModal();
	await loadChats();
	await openChat(data.chat);
}

function dedupeUsers(users) {
	const seen = new Set();
	const list = [];
	for (const user of users || []) {
		if (seen.has(user.id)) continue;
		seen.add(user.id);
		list.push(user);
	}
	return list;
}

async function searchUsers(query, target) {
	const seq = ++state.seq.direct;
	target.innerHTML = '';
	if (!query.trim()) return;
	try {
		const data = await api.searchUsers(query.trim());
		if (seq !== state.seq.direct) return;
		const users = dedupeUsers(data.users);
		if (!users.length) {
			target.innerHTML = '<div class="empty">没有找到用户</div>';
			return;
		}
		for (const user of users) {
			const action = user.state === 'friend' ? '发消息'
				: user.state === 'incoming' ? '接受'
				: user.state === 'outgoing' ? '已申请' : '加好友';
			const button = resultButton(user, {
				action,
				onClick: () => openDirect(user.handle).catch((error) => { els.modalError.textContent = friendlyError(error); }),
				onAction: () => {
					if (user.state === 'incoming') return handleAccept(user);
					if (user.state === 'friend') return openDirect(user.handle).catch((error) => { els.modalError.textContent = friendlyError(error); });
					if (user.state === 'outgoing') return toast('已发送好友申请，等对方通过');
					return handleRequest(user);
				}
			});
			target.appendChild(button);
		}
	} catch (error) {
		if (seq !== state.seq.direct) return;
		setEmpty(target, '搜索失败：' + friendlyError(error));
	}
}

async function handleRequest(user) {
	try {
		await api.requestFriend(user.handle);
		toast('好友申请已发送');
		await Promise.all([loadRequests(), loadFriends()]);
		searchUsers(els.userSearch.value, els.userResults);
		searchFriends(els.friendSearch.value);
	} catch (error) {
		toast(friendlyError(error));
	}
}

async function handleAccept(user) {
	try {
		await api.acceptFriend(user.id);
		toast('已添加好友');
		await Promise.all([loadRequests(), loadFriends(), loadChats()]);
		searchUsers(els.userSearch.value, els.userResults);
		searchFriends(els.friendSearch.value);
	} catch (error) {
		toast(friendlyError(error));
	}
}

async function handleRemove(user) {
	try {
		await api.removeFriend(user.id);
		toast('已删除好友');
		await Promise.all([loadRequests(), loadFriends(), loadChats()]);
		renderFriendPanels();
	} catch (error) {
		toast(friendlyError(error));
	}
}

async function loadFriends() {
	try {
		const data = await api.listFriends();
		state.friends = data.friends || [];
		renderFriendPanels();
		renderChatList();
		if (state.active) updateChatHeader(state.active);
	} catch (error) {
		console.warn('[account] friends failed', error);
	}
}

async function loadRequests() {
	try {
		const data = await api.friendRequests();
		state.requests = {
			incoming: data.incoming || [],
			outgoing: data.outgoing || []
		};
		renderFriendPanels();
	} catch (error) {
		console.warn('[account] requests failed', error);
	}
}

function renderFriendPanels() {
	if (els.friendList) {
		els.friendList.innerHTML = '';
		if (!state.friends.length) {
			els.friendList.innerHTML = '<div class="empty">还没有好友，搜索 ID 添加。</div>';
		}
		for (const friend of state.friends) {
			els.friendList.appendChild(resultButton(friend, {
				action: '聊天',
				onClick: () => {
					openDirect(friend.handle).then(closeModal).catch((error) => { els.modalError.textContent = friendlyError(error); });
				},
				onAction: () => {
					openDirect(friend.handle).then(closeModal).catch((error) => { els.modalError.textContent = friendlyError(error); });
				}
			}));
		}
	}
	if (els.friendRequests) {
		els.friendRequests.innerHTML = '';
		const incoming = state.requests.incoming || [];
		if (!incoming.length) {
			els.friendRequests.innerHTML = '<div class="empty">没有待处理的好友申请。</div>';
		}
		for (const person of incoming) {
			els.friendRequests.appendChild(resultButton(person, {
				action: '接受',
				onAction: () => handleAccept(person),
				onClick: () => handleAccept(person)
			}));
		}
	}
	const count = (state.requests.incoming || []).length;
	if (els.requestCount) {
		els.requestCount.textContent = String(count);
		els.requestCount.classList.toggle('hidden', count === 0);
	}
	const newChat = document.getElementById('new-chat');
	if (newChat) {
		let badge = newChat.querySelector('.badge');
		if (count > 0) {
			if (!badge) {
				badge = document.createElement('span');
				badge.className = 'badge';
				newChat.appendChild(badge);
			}
			badge.textContent = String(count);
		} else if (badge) {
			badge.remove();
		}
	}
}

async function searchFriends(query) {
	const seq = ++state.seq.friend;
	els.friendResults.innerHTML = '';
	if (!query.trim()) return;
	try {
		const data = await api.searchUsers(query.trim());
		if (seq !== state.seq.friend) return;
		const users = dedupeUsers(data.users);
		if (!users.length) {
			els.friendResults.innerHTML = '<div class="empty">没有找到用户</div>';
			return;
		}
		for (const user of users) {
			const action = user.state === 'friend' ? '已是好友'
				: user.state === 'incoming' ? '接受'
				: user.state === 'outgoing' ? '已申请' : '加好友';
			els.friendResults.appendChild(resultButton(user, {
				action,
				onClick: () => {
					if (user.state === 'incoming') return handleAccept(user);
					if (user.state === 'friend') return toast('你们已经是好友');
					handleRequest(user);
				},
				onAction: () => {
					if (user.state === 'incoming') return handleAccept(user);
					if (user.state === 'friend') return toast('你们已经是好友');
					if (user.state === 'outgoing') return toast('已发送好友申请');
					handleRequest(user);
				}
			}));
		}
	} catch (error) {
		if (seq !== state.seq.friend) return;
		setEmpty(els.friendResults, '搜索失败：' + friendlyError(error));
	}
}

async function groupSearchUsers(query) {
	const seq = ++state.seq.group;
	els.groupResults.innerHTML = '';
	if (!query.trim()) return;
	try {
		const data = await api.searchUsers(query.trim());
		if (seq !== state.seq.group) return;
		for (const user of dedupeUsers(data.users)) {
			if (state.selected.has(user.handle)) continue;
			els.groupResults.appendChild(resultButton(user, {
				action: '添加',
				onAction: () => {
					state.selected.set(user.handle, user);
					renderSelected();
					groupSearchUsers(query);
				}
			}));
		}
	} catch (error) {
		if (seq !== state.seq.group) return;
		setEmpty(els.groupResults, '搜索失败：' + friendlyError(error));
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
		const groupId = els.groupCustomId.value.trim();
		const data = await api.createGroup(title, Array.from(state.selected.keys()), groupId);
		closeModal();
		await loadChats();
		await openChat(data.chat);
		if (data.chat.groupId) toast('群 ID：' + data.chat.groupId);
	} catch (error) {
		els.modalError.textContent = friendlyError(error);
	}
}

async function joinGroup() {
	const id = els.groupId.value.trim();
	if (!id) {
		els.modalError.textContent = '请输入群 ID';
		return;
	}
	try {
		const data = await api.joinGroup(id);
		closeModal();
		await loadChats();
		await openChat(data.chat);
		toast(data.joined ? '已加入群聊' : '你已在这个群里');
	} catch (error) {
		els.modalError.textContent = friendlyError(error);
	}
}

async function searchGroups(query) {
	els.groupJoinResults.innerHTML = '';
	if (!query.trim()) return;
	try {
		const data = await api.searchGroups(query.trim());
		const groups = data.groups || [];
		if (!groups.length) {
			els.groupJoinResults.innerHTML = '<div class="empty">没有找到群聊</div>';
			return;
		}
		for (const group of groups) {
			const row = document.createElement('div');
			row.className = 'result';
			const main = document.createElement('div');
			main.className = 'result-main';
			const name = document.createElement('div');
			name.className = 'result-name';
			name.textContent = group.title;
			const id = document.createElement('small');
			id.textContent = (group.groupId || group.id) + ' · ' + group.members + ' 人';
			main.appendChild(name);
			main.appendChild(id);
			const action = document.createElement('button');
			action.type = 'button';
			action.className = 'mini';
			action.textContent = group.joined ? '进入' : '加入';
			action.addEventListener('click', async (event) => {
				event.stopPropagation();
				try {
					const joined = await api.joinGroup(group.groupId || group.id);
					closeModal();
					await loadChats();
					await openChat(joined.chat);
					toast(joined.joined ? '已加入群聊' : '你已在这个群里');
				} catch (error) {
					els.modalError.textContent = friendlyError(error);
				}
			});
			row.appendChild(main);
			row.appendChild(action);
			els.groupJoinResults.appendChild(row);
		}
	} catch (error) {
		setEmpty(els.groupJoinResults, '搜索失败：' + friendlyError(error));
	}
}

async function searchSecretUsers(query) {
	const seq = ++state.seq.secret;
	els.secretResults.innerHTML = '';
	if (!query.trim()) return;
	try {
		const data = await api.searchUsers(query.trim());
		if (seq !== state.seq.secret) return;
		for (const user of dedupeUsers(data.users)) {
			els.secretResults.appendChild(resultButton(user, {
				action: '发起加密',
				onAction: async () => {
					try {
						const session = await startSecret(user);
						closeModal();
						renderChatList();
						openSecret(session);
					} catch (error) {
						els.modalError.textContent = friendlyError(error);
					}
				}
			}));
		}
	} catch (error) {
		if (seq !== state.seq.secret) return;
		setEmpty(els.secretResults, '搜索失败：' + friendlyError(error));
	}
}

function notificationSupported() {
	return typeof window !== 'undefined' && 'Notification' in window;
}

function updateNotificationButton() {
	if (!els.settingsNotify) return;
	if (!notificationSupported()) {
		els.settingsNotify.classList.add('hidden');
		if (els.settingsNotifyHint) els.settingsNotifyHint.textContent = '当前浏览器不支持系统通知。';
		return;
	}
	const permission = Notification.permission;
	els.settingsNotify.classList.remove('hidden');
	els.settingsNotify.disabled = permission === 'denied';
	els.settingsNotify.textContent = permission === 'granted' ? '桌面通知已开启'
		: permission === 'denied' ? '通知已被浏览器拒绝' : '开启桌面通知';
	if (els.settingsNotifyHint) {
		els.settingsNotifyHint.textContent = permission === 'granted'
			? '页面在后台时，新消息会弹出系统通知。'
			: permission === 'denied' ? '在浏览器站点设置里允许通知后再试。'
			: '页面在后台时，新消息会弹出系统通知。';
	}
}

async function enableNotifications() {
	if (!notificationSupported()) return;
	try {
		const permission = await Notification.requestPermission();
		updateNotificationButton();
		if (permission === 'granted') toast('桌面通知已开启');
	} catch (error) {
		toast('无法开启通知：' + (error && error.message || '浏览器拒绝'));
	}
}

function registerNotificationWorker() {
	updateNotificationButton();
	if (!('serviceWorker' in navigator)) return;
	navigator.serviceWorker.register('./sw.js').catch((error) => {
		console.warn('[notifications] service worker failed', error);
	});
	navigator.serviceWorker.addEventListener('message', (event) => {
		const data = event.data || {};
		if (data.type !== 'notification-click' || !data.chatId) return;
		const chat = state.chats.find((item) => item.id === data.chatId);
		if (chat) openChat(chat);
	});
}

async function showSystemNotification(chat, message) {
	if (!notificationSupported() || Notification.permission !== 'granted') return;
	if (!document.hidden || message.senderId === state.me.id) return;
	const title = chat ? (chat.type === 'group' ? '# ' + chat.title : chat.title) : 'Skylark';
	const body = message.kind === 'file'
		? '📎 ' + (() => { try { return JSON.parse(message.body).name || '文件'; } catch (error) { return '文件'; } })()
		: String(message.body || '').slice(0, 120);
	const options = {
		body,
		tag: 'chat-' + message.chatId,
		data: { chatId: message.chatId },
		icon: './assets/favicon.svg'
	};
	try {
		if ('serviceWorker' in navigator) {
			const registration = await Promise.race([
				navigator.serviceWorker.ready,
				new Promise((resolve) => setTimeout(() => resolve(null), 500))
			]);
			if (registration && typeof registration.showNotification === 'function') {
				await registration.showNotification(title, options);
				return;
			}
		}
		new Notification(title, options);
	} catch (error) {
		console.warn('[notifications] show failed', error);
	}
}

function openSettings() {
	els.settingsModal.classList.remove('hidden');
	els.settingsError.textContent = '';
	els.settingsName.value = state.me.display_name || '';
	els.settingsId.value = '@' + state.me.handle;
	els.settingsCurrentPassword.value = '';
	els.settingsNewPassword.value = '';
	els.settingsConfirmPassword.value = '';
	paintAvatar(els.settingsAvatar, state.me.avatar, state.me.display_name || state.me.handle);
}

function closeSettings() {
	els.settingsModal.classList.add('hidden');
	els.settingsCurrentPassword.value = '';
	els.settingsNewPassword.value = '';
	els.settingsConfirmPassword.value = '';
}

function openGroupSettings() {
	if (!state.active || state.active.type !== 'group') return;
	els.groupSettingsTitle.value = state.active.title || '';
	els.groupSettingsId.value = state.active.groupId || '';
	const me = (state.active.members || []).find((member) => member.id === state.me.id);
	els.groupSettingsId.disabled = !(me && me.role === 'owner');
	els.groupSettingsError.textContent = '';
	els.groupSettingsModal.classList.remove('hidden');
	els.groupSettingsTitle.focus();
}

function closeGroupSettings() {
	els.groupSettingsModal.classList.add('hidden');
}

async function saveGroupSettings() {
	if (!state.active || state.active.type !== 'group') return;
	els.groupSettingsError.textContent = '';
	els.groupSettingsSave.disabled = true;
	try {
		const title = els.groupSettingsTitle.value.trim();
		const groupId = els.groupSettingsId.value.trim().toLowerCase();
		if (!title) throw new Error('title must be 1-64 characters');
		if (groupId && groupId !== (state.active.groupId || '')) {
			await api.updateGroup(state.active.id, { title, group_id: groupId });
			toast('群设置已保存，新 ID 已生效');
		} else {
			await api.updateGroup(state.active.id, { title });
			toast('群名称已保存');
		}
		state.active = Object.assign({}, state.active, { title });
		if (groupId) state.active.groupId = groupId;
		updateChatHeader(state.active);
		closeGroupSettings();
		loadChats();
	} catch (error) {
		els.groupSettingsError.textContent = friendlyError(error);
	} finally {
		els.groupSettingsSave.disabled = false;
	}
}

async function saveSettings() {
	els.settingsSave.disabled = true;
	els.settingsError.textContent = '';
	try {
		const name = els.settingsName.value.trim();
		const data = await api.updateProfile({ display_name: name });
		state.me = data.user;
		els.meName.textContent = state.me.display_name || state.me.handle;
		paintAvatar(els.meAvatar, state.me.avatar, state.me.display_name || state.me.handle);
		closeSettings();
		toast('资料已保存');
	} catch (error) {
		els.settingsError.textContent = friendlyError(error);
	} finally {
		els.settingsSave.disabled = false;
	}
}

async function changePassword() {
	els.settingsError.textContent = '';
	const current = els.settingsCurrentPassword.value;
	const next = els.settingsNewPassword.value;
	const confirm = els.settingsConfirmPassword.value;
	if (!current) {
		els.settingsError.textContent = '请输入当前密码';
		return;
	}
	if (next.length < 6 || next.length > 128) {
		els.settingsError.textContent = '新密码需要 6–128 位';
		return;
	}
	if (next !== confirm) {
		els.settingsError.textContent = '两次输入的新密码不一致';
		return;
	}
	els.settingsPassword.disabled = true;
	try {
		const data = await api.changePassword(current, next);
		els.settingsCurrentPassword.value = '';
		els.settingsNewPassword.value = '';
		els.settingsConfirmPassword.value = '';
		const revoked = Number(data && data.revoked) || 0;
		toast(revoked > 0 ? '密码已修改，已退出 ' + revoked + ' 个其他会话' : '密码已修改');
	} catch (error) {
		els.settingsError.textContent = friendlyError(error);
	} finally {
		els.settingsPassword.disabled = false;
	}
}

async function onAvatarPicked(file) {
	if (!file) return;
	if (file.size > Math.min(state.maxFileBytes, 4 * 1024 * 1024)) {
		toast('头像不能超过 4MB');
		return;
	}
	if (file.type && !/^image\//i.test(file.type)) {
		toast('请选择图片文件');
		return;
	}
	try {
		uploadProgress(file.name || '头像', 0);
		const uploaded = await api.uploadFile(file, (ratio) => uploadProgress(file.name || '头像', ratio));
		clearUploadProgress();
		const data = await api.updateProfile({ avatar_file_id: uploaded.file.id });
		state.me = data.user;
		paintAvatar(els.settingsAvatar, state.me.avatar, state.me.display_name || state.me.handle);
		paintAvatar(els.meAvatar, state.me.avatar, state.me.display_name || state.me.handle);
		loadChats();
		toast('头像已更新');
	} catch (error) {
		clearUploadProgress();
		toast('头像更新失败：' + friendlyError(error));
	}
}

function callPeer(video) {
	if (!state.active) return;
	if (state.active.type === 'group') {
		if (isCallBusy() || isGroupCallBusy()) {
			toast('已有通话进行中');
			return;
		}
		startGroupCall(state.active, video);
		return;
	}
	if (state.active.type !== 'direct') return;
	if (!state.canCall) {
		toast('先加好友才能通话');
		return;
	}
	if (isGroupCallBusy()) {
		toast('已有通话进行中');
		return;
	}
	startCall(state.active.peer, video);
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
			await Promise.all([loadFriends(), loadRequests()]);
		} catch (error) {
			setAuthError(friendlyError(error));
		} finally {
			els.authSubmit.disabled = false;
		}
	});

	$('#logout').addEventListener('click', async () => {
		try { closeSecret(); closeChatSocket(); await api.logout(); } catch (error) { /* ignore */ }
		location.href = '/';
	});

	$('#open-settings').addEventListener('click', openSettings);
	$('#settings-close').addEventListener('click', closeSettings);
	els.groupSettings.addEventListener('click', openGroupSettings);
	els.groupSettingsClose.addEventListener('click', closeGroupSettings);
	els.groupSettingsSave.addEventListener('click', saveGroupSettings);
	els.groupSettingsModal.addEventListener('click', (event) => {
		if (event.target === els.groupSettingsModal) closeGroupSettings();
	});
	els.settingsSave.addEventListener('click', saveSettings);
	els.settingsPassword.addEventListener('click', changePassword);
	els.settingsNotify.addEventListener('click', enableNotifications);
	els.avatarPicker.addEventListener('click', () => els.avatarInput.click());
	els.avatarInput.addEventListener('change', () => {
		const file = (els.avatarInput.files || [])[0];
		els.avatarInput.value = '';
		onAvatarPicked(file);
	});
	els.settingsModal.addEventListener('click', (event) => {
		if (event.target === els.settingsModal) closeSettings();
	});

	$('#new-chat').addEventListener('click', openModal);
	$('#modal-close').addEventListener('click', closeModal);
	els.modal.addEventListener('click', (event) => {
		if (event.target === els.modal) closeModal();
	});
	document.querySelectorAll('.tabs button').forEach((button) => {
		button.addEventListener('click', () => switchTab(button.dataset.tab));
	});

	els.chatFilter.addEventListener('input', () => {
		state.chatFilter = els.chatFilter.value;
		renderChatList();
	});
	els.userSearch.addEventListener('input', () => {
		clearTimeout(state.searchTimer);
		state.searchTimer = setTimeout(() => searchUsers(els.userSearch.value, els.userResults), 240);
	});
	els.friendSearch.addEventListener('input', () => {
		clearTimeout(state.friendTimer);
		state.friendTimer = setTimeout(() => searchFriends(els.friendSearch.value), 240);
	});
	els.groupSearch.addEventListener('input', () => {
		clearTimeout(state.groupTimer);
		state.groupTimer = setTimeout(() => groupSearchUsers(els.groupSearch.value), 240);
	});
	els.secretSearch.addEventListener('input', () => {
		clearTimeout(state.secretTimer);
		state.secretTimer = setTimeout(() => searchSecretUsers(els.secretSearch.value), 240);
	});
	els.loadOlder.addEventListener('click', loadOlderMessages);
	els.mediaViewerClose.addEventListener('click', closeMediaViewer);
	els.mediaViewer.addEventListener('click', (event) => {
		if (event.target === els.mediaViewer) closeMediaViewer();
	});
	els.attachFile.addEventListener('click', () => els.fileInput.click());
	els.fileInput.addEventListener('change', async () => {
		const files = Array.from(els.fileInput.files || []);
		els.fileInput.value = '';
		await uploadFiles(files);
	});
	els.groupId.addEventListener('input', () => {
		clearTimeout(state.groupIdTimer);
		state.groupIdTimer = setTimeout(() => searchGroups(els.groupId.value), 260);
	});
	els.createGroup.addEventListener('click', createGroup);
	els.joinGroup.addEventListener('click', joinGroup);

	els.addFriend.addEventListener('click', async () => {
		const peer = state.active && state.active.peer;
		if (!peer) return;
		try {
			await api.requestFriend(peer.handle);
			toast('好友申请已发送，通过后即可发文件/通话');
		} catch (error) {
			toast(friendlyError(error));
		}
	});
	els.callAudio.addEventListener('click', () => callPeer(false));
	els.callVideo.addEventListener('click', () => callPeer(true));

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
	els.chatSub.addEventListener('click', async () => {
		if (!state.active || state.active.type !== 'group') return;
		const groupId = state.active.groupId || state.active.id;
		try {
			await navigator.clipboard.writeText(groupId);
			toast('群 ID 已复制：' + groupId);
		} catch (error) {
			toast(groupId);
		}
	});
	document.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape') return;
		if (!els.mediaViewer.classList.contains('hidden')) return closeMediaViewer();
		if (!els.groupSettingsModal.classList.contains('hidden')) return closeGroupSettings();
		if (!els.settingsModal.classList.contains('hidden')) return closeSettings();
		if (!els.modal.classList.contains('hidden')) return closeModal();
	});
}

window.addEventListener('chat:event', (event) => {
	const data = event.detail;
	if (!data) return;
	if (data.type.startsWith('group-call-')) {
		handleGroupCallEvent(data);
		return;
	}
	if (data.type === 'read') {
		if (state.active && !state.activeSecret) {
			if (state.active.type === 'direct' && state.active.peer &&
				String(state.active.peer.id) === String(data.userId)) {
				state.active.peerReadAt = Math.max(Number(state.active.peerReadAt) || 0, Number(data.at) || 0);
			} else if (state.active.type === 'group' && Array.isArray(state.active.members)) {
				const member = state.active.members.find((item) => String(item.id) === String(data.userId));
				if (member) member.readAt = Math.max(Number(member.readAt) || 0, Number(data.at) || 0);
			}
			refreshReadReceipts();
		}
		return;
	}
	if (data.type === 'message-delete' && data.messageId) {
		if (state.active && !state.activeSecret && state.active.id === data.chatId) {
			removeMessageById(data.messageId);
		}
		scheduleChatsRefresh();
		return;
	}
	if (data.type === 'message' && data.message) {
		const active = state.active && !state.activeSecret && state.active.id === data.message.chatId;
		if (active) {
			pushMessage(data.message);
		} else if (data.message.senderId !== state.me.id) {
			bumpUnread(data.message.chatId);
		}
		const sourceChat = state.chats.find((chat) => chat.id === data.message.chatId);
		showSystemNotification(sourceChat, data.message);
		scheduleChatsRefresh();
		return;
	}
	if (data.type === 'friend') {
		loadFriends();
		loadRequests();
		if (data.event === 'request') toast('收到新的好友申请');
		if (data.event === 'accepted') toast('好友申请已通过');
		return;
	}
	if (data.type === 'update') scheduleChatsRefresh();
});

window.addEventListener('chat:status', (event) => {
	state.socketConnected = Boolean(event.detail && event.detail.connected);
	startPolling();
	if (!state.socketConnected) return;
	loadChats();
	if (state.active && !state.activeSecret) pollMessages();
});

document.addEventListener('visibilitychange', () => {
	startPolling();
	if (document.hidden) return;
	loadChats();
	if (state.active && !state.activeSecret) {
		pollMessages();
		scheduleMarkRead();
	}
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
			await Promise.all([loadFriends(), loadRequests()]);
			return;
		}
	} catch (error) {
		setAuthError(friendlyError(error));
	}
	showAuth('login');
}

init();
