// Room management logic for NodeCrypt web client
// NodeCrypt 网页客户端的房间管理逻辑

import {
	createAvatarSVG,
	applyAvatar,
	getCustomAvatar,
	setCustomAvatar
} from './util.avatar.js';
import {
	renderChatArea,
	addSystemMsg,
	applyRemoteRecall,
	updateChatInputStyle
} from './chat.js';
import {
	renderMainHeader,
	renderUserList
} from './ui.js';
import {
	escapeHTML
} from './util.string.js';
import {
	$id,
	createElement
} from './util.dom.js';
import { t } from './util.i18n.js';
import {
	loadRoom,
	loadLatestRoom,
	scheduleSave,
	flush as flushHistory
} from './util.history.js';
import { showToast } from './util.toast.js';
let roomsData = [];
let activeRoomIndex = -1;

// Get a new room data object
// 获取一个新的房间数据对象
export function getNewRoomData() {
	return {
		roomName: '',
		userList: [],
		userMap: {},
		myId: null,
		myUserName: '',
		chat: null,
		messages: [],
		// 私聊单独存：{ 对方昵称小写: { name, messages } }，不跟房间消息混在一起
		// Private threads kept apart from the room timeline, keyed by peer name
		privates: {},
		privateUnread: {},
		// 真正进了房间的成员（发过 ready），进出提示只针对他们
		// Peers that actually settled in the room; join/leave notices follow this set
		announced: new Set(),
		prevUserList: [],
		knownUserIds: new Set(),
		unreadCount: 0,
		mentionedCount: 0,
		privateChatTargetId: null,
		privateChatTargetName: null
	}
}

// 取/建一个私聊会话（按对方昵称归档，重连换了 clientId 也能接上）
// Get or create a private thread, keyed by name so it survives reconnects
export function privateThread(rd, peerName) {
	if (!rd || !peerName) return null;
	const key = String(peerName).trim().toLowerCase();
	if (!key) return null;
	if (!rd.privates) rd.privates = {};
	if (!rd.privates[key]) rd.privates[key] = { name: String(peerName).trim(), messages: [] };
	return rd.privates[key];
}

// 当前正在看的消息列表：私聊模式看私聊，否则看房间
// The list currently on screen: the private thread when open, else the room
export function currentThread(rd) {
	if (rd && rd.privateChatTargetId && rd.privateChatTargetName) {
		const thread = privateThread(rd, rd.privateChatTargetName);
		if (thread) return thread;
	}
	return { messages: rd ? rd.messages : [] };
}

// Switch to another room by index
// 切换到指定索引的房间
export function switchRoom(index) {
	if (index < 0 || index >= roomsData.length) return;
	window.dispatchEvent(new CustomEvent('nodecrypt:webrtc-room-switch'));
	activeRoomIndex = index;
	const rd = roomsData[index];
	if (typeof rd.unreadCount === 'number') rd.unreadCount = 0;
	if (typeof rd.mentionedCount === 'number') rd.mentionedCount = 0;
	if (rd.privateUnread) rd.privateUnread = {};
	const sidebarUsername = document.getElementById('sidebar-username');
	if (sidebarUsername) sidebarUsername.textContent = rd.myUserName;
	setSidebarAvatar(rd.myUserName);
	renderRooms(index);
	renderMainHeader();
	renderUserList(false);
	renderChatArea();
	updateChatInputStyle()
}

// Set the sidebar avatar
// 设置侧边栏头像
export function setSidebarAvatar(userName) {
	if (!userName) return;
	applyAvatar($id('sidebar-user-avatar'), userName);
}

// Render the room list
// 渲染房间列表
export function renderRooms(activeId = 0) {
	const roomList = $id('room-list');
	roomList.innerHTML = '';
	roomsData.forEach((rd, i) => {
		const div = createElement('div', {
			class: 'room' + (i === activeId ? ' active' : ''),
			onclick: () => switchRoom(i)
		});
		const safeRoomName = escapeHTML(rd.roomName);
		// 同名不同密码的房间要能区分：带锁图标 + 序号
		// Same name with a different password: show a lock and an ordinal
		const sameName = roomsData.filter((other) => String(other.roomName || '').trim().toLowerCase() === String(rd.roomName || '').trim().toLowerCase());
		let tag = '';
		if (sameName.length > 1) tag += `<span class="room-dup">${sameName.indexOf(rd) + 1}</span>`;
		if (rd.password) tag += '<span class="room-lock" aria-hidden="true">🔒</span>';
		let unreadHtml = '';
		if (rd.mentionedCount && i !== activeId) {
			// 被 @ 时优先显示提醒样式，数字仍是未读数
			const n = rd.unreadCount || rd.mentionedCount;
			unreadHtml = `<span class="room-unread-badge room-mention-badge">@${n>99?'99':n}</span>`
		} else if (rd.unreadCount && i !== activeId) {
			unreadHtml = `<span class="room-unread-badge">${rd.unreadCount>99?'99+':rd.unreadCount}</span>`
		}
		div.innerHTML = `<div class="info"><div class="title">#${safeRoomName}${tag}</div></div>${unreadHtml}`;
		div.title = rd.password ? `${rd.roomName} · ${t('ui.has_password', '带密码')}` : rd.roomName;
		roomList.appendChild(div)
	})
}

// Join a room
// 加入一个房间
export function joinRoom(userName, roomName, password, modal = null, onResult) {
	const newRd = getNewRoomData();
	newRd.roomName = roomName;
	newRd.myUserName = userName;
	newRd.password = password;
	// 记住最近一次用的昵称：设置/头像/通知都用它
	try {
		localStorage.setItem('nodecrypt_last_user', userName);
	} catch (error) { /* ignore */ }
	// 恢复上次的聊天记录（只在本机），进入房间后立刻能看到之前的对话
	const saved = loadRoom(roomName, userName, password) || loadLatestRoom(roomName, password);
	if (saved && Array.isArray(saved.messages) && saved.messages.length) {
		newRd.messages = saved.messages.slice();
	}
	if (saved && saved.privates && typeof saved.privates === 'object') {
		// 只恢复结构合法的私聊线程
		Object.keys(saved.privates).forEach((key) => {
			const thread = saved.privates[key];
			if (!thread || !Array.isArray(thread.messages) || !thread.messages.length) return;
			newRd.privates[key] = { name: thread.name || key, messages: thread.messages.slice() };
		});
	}
	roomsData.push(newRd);
	const idx = roomsData.length - 1;
	// 先把状态挂上，但界面仍然停在登录页：验证通过后才切到聊天
	// Keep the UI on the login screen until the room is verified
	newRd.verifying = true;
	newRd.joinSettled = false;
	newRd.joinModal = modal || null;
	newRd.onResult = typeof onResult === 'function' ? onResult : null;
	switchRoom(idx);
	const sidebarUsername = $id('sidebar-username');
	if (sidebarUsername) sidebarUsername.textContent = userName;
	setSidebarAvatar(userName);
	let closed = false;
	const callbacks = {
		onServerClosed: () => {
			setStatus('Node connection closed');
			const rd = roomsData[idx];
			// 还没验证通过就断了：留在登录页并提示
			if (rd && !rd.joinSettled) {
				finishJoin(idx, false, t('ui.connect_failed', '连接失败，检查一下房间名或网络'));
			}
		},
		onServerSecured: () => {
			// 连上了：只标记进入验证阶段，等握手/重名/密码都确认后再进房间
			// Connected: verify before showing the chat
			const rd = roomsData[idx];
			if (rd) rd.serverSecured = true;
			setJoinStatus(t('ui.verifying', '正在验证房间…'));
			validateJoin(idx);
		},
		onClientSecured: (user) => handleClientSecured(idx, user),
		onClientList: (list, selfId, pendingIds) => handleClientList(idx, list, selfId, pendingIds),
		onClientMessage: (msg) => handleClientMessage(idx, msg)
	};
	startPasswordGuard(idx);
	const chatInst = new window.NodeCrypt(window.config, callbacks);
	chatInst.setCredentials(userName, roomName, password, getCustomAvatar(userName));
	chatInst.connect();
	roomsData[idx].chat = chatInst
}

// 登录按钮/弹窗上的状态文字
// Status text shown on the login button while verifying
function setJoinStatus(text) {
	document.querySelectorAll('#login-form .login-btn, #login-form-modal .login-btn').forEach((btn) => {
		if (btn) btn.innerText = text;
	});
}

// 验证通过 → 进房间；验证失败 → 断开并留在登录页
// Verified -> enter; failed -> disconnect and stay on the login screen
function finishJoin(idx, ok, errorText) {
	const rd = roomsData[idx];
	if (!rd || rd.joinSettled) return;
	rd.joinSettled = true;
	rd.verifying = false;
	if (rd.guardTimer) {
		clearTimeout(rd.guardTimer);
		rd.guardTimer = null;
	}
	const loginContainer = $id('login-container');
	const chatContainer = $id('chat-container');
	const btn = document.querySelector('#login-form .login-btn, #login-form-modal .login-btn');

	if (ok) {
		if (rd.joinModal) rd.joinModal.remove();
		rd.joinModal = null;
		if (loginContainer) loginContainer.style.display = 'none';
		if (chatContainer) chatContainer.style.display = '';
		document.body.classList.remove('login-page');
		if (btn) btn.innerText = t('ui.enter', '确定');
		addSystemMsg(t('system.secured', 'connection secured'), false, null, true);
		// 本机没有记录时，从云端恢复一份
		if (typeof window.__cloudHistoryRestore === 'function') {
			window.__cloudHistoryRestore(rd).then((restored) => {
				if (restored && activeRoomIndex === idx) {
					renderChatArea();
					updateChatInputStyle();
				}
			}).catch(() => {});
		}
		// 告诉房间里的人：我真的进来了（他们据此显示“进入房间”）
		try {
			// 载荷不能是空字符串（加密层会当成无效消息丢掉）
			// The payload must not be an empty string, the crypto layer drops it
			if (rd.chat) rd.chat.sendChannelMessage('ready', '1');
		} catch (error) { /* ignore */ }
		if (rd.onResult) rd.onResult(true);
		return;
	}

	// 失败：断开这个连接，把房间从列表里去掉
	try {
		if (rd.chat && typeof rd.chat.destruct === 'function') rd.chat.destruct();
		else if (rd.chat && typeof rd.chat.disconnect === 'function') rd.chat.disconnect();
	} catch (error) { /* ignore */ }
	rd.chat = null;
	roomsData.splice(idx, 1);
	if (rd.joinModal) rd.joinModal.remove();
	showToast(errorText || t('ui.wrong_password', '密码错误'));
	if (btn) btn.innerText = t('ui.enter', '确定');
	if (roomsData.length) {
		// 还有别的房间开着：回到那个房间
		switchRoom(0);
		return;
	}
	if (chatContainer) chatContainer.style.display = 'none';
	if (loginContainer) loginContainer.style.display = '';
	document.body.classList.add('login-page');
	activeRoomIndex = -1;
	const userNameInput = $id('userName');
	if (userNameInput) userNameInput.focus();
	if (rd.onResult) rd.onResult(false, errorText);
}

// 进入条件：密码握手成功（或有成员已是同密码）且昵称不重复
// Enter only when the password handshake succeeded and the name is free
function validateJoin(idx) {
	const rd = roomsData[idx];
	if (!rd || rd.joinSettled || !rd.serverSecured) return;
	const pending = (rd.pendingIds || []).length;
	const secured = (rd.userList || []).length;
	if (secured > 0) {
		const clash = findNameClash(rd);
		if (clash) {
			finishJoin(idx, false, t('ui.name_taken', '这个昵称已经被占用了，换一个吧'));
			return;
		}
		finishJoin(idx, true);
		return;
	}
	// 列表拿到了、房间里确实没人：直接进
	if (!pending && rd.gotList) finishJoin(idx, true);
}

// 同一个房间里昵称必须唯一：后进来的人让位，免得两个人互相叫错
// Nicknames must be unique inside a room; the newcomer steps aside
function nameOf(user) {
	return String((user && (user.userName || user.username || user.name)) || '').trim().toLowerCase();
}

function findNameClash(rd) {
	const mine = String(rd.myUserName || '').trim().toLowerCase();
	if (!mine) return null;
	return (rd.userList || []).find((user) => nameOf(user) === mine) || null;
}

function leaveWithError(idx, message) {
	const rd = roomsData[idx];
	if (!rd || rd.leavingClash) return;
	rd.leavingClash = true;
	showToast(message);
	try {
		if (rd.chat && typeof rd.chat.destruct === 'function') rd.chat.destruct();
		else if (rd.chat && typeof rd.chat.disconnect === 'function') rd.chat.disconnect();
	} catch (error) { /* ignore */ }
	rd.chat = null;
	scheduleSave(rd);
	flushHistory();
	if (rd.guardTimer) {
		clearTimeout(rd.guardTimer);
		rd.guardTimer = null;
	}
	roomsData.splice(idx, 1);
	if (roomsData.length) {
		switchRoom(0);
		return;
	}
	// 没有别的房间了：回到登录页，并把登录按钮恢复成可点
	const chatContainer = $id('chat-container');
	const loginContainer = $id('login-container');
	if (chatContainer) chatContainer.style.display = 'none';
	if (loginContainer) loginContainer.style.display = '';
	document.body.classList.add('login-page');
	const loginBtn = document.querySelector('#login-form .login-btn');
	if (loginBtn) {
		loginBtn.disabled = false;
		loginBtn.innerText = t('ui.enter', '确定');
	}
	const userInput = $id('userName');
	if (userInput) {
		userInput.value = '';
		userInput.focus();
	}
}

// 重名时两边各发一个随机数，谁的大谁走：双方算出来的结果一定一致
// On a clash both sides exchange a nonce; the larger one leaves, and both agree
function clashNonceOf(rd) {
	if (!rd.clashNonce) rd.clashNonce = Math.random().toString(36).slice(2, 10);
	return rd.clashNonce;
}

function leaveForNameClash(idx) {
	leaveWithError(idx, t('ui.name_taken', '这个昵称已经被占用了，换一个吧'));
}

// 房间里有人，却一个都完成不了密钥交换 —— 说明房间密码和对方不一致
// Someone is in the room but no handshake completes: the room password differs
function startPasswordGuard(idx) {
	const rd = roomsData[idx];
	if (!rd) return;
	if (rd.guardTimer) clearTimeout(rd.guardTimer);
	rd.guardTimer = setTimeout(() => {
		rd.guardTimer = null;
		const current = roomsData[idx];
		if (!current || current.leavingClash) return;
		const pending = current.pendingIds || [];
		const paired = (current.userList || []).length;
		if (!pending.length || paired > 0) return;
		// 房间里有人，一个都握不上手 = 密码不对：还没进房间，直接挡在登录页
		// Peers in the room but no handshake: wrong password, stay on login
		if (current.verifying && !current.joinSettled) {
			finishJoin(idx, false, t('ui.wrong_password', '密码错误'));
		}
	}, 5000);
}

function checkNameClash(idx) {
	const rd = roomsData[idx];
	if (!rd || rd.leavingClash) return;
	const clash = findNameClash(rd);
	if (!clash) {
		if (rd.clashTimer) {
			clearTimeout(rd.clashTimer);
			rd.clashTimer = null;
		}
		rd.clashNonce = null;
		rd.peerClashNonce = null;
		rd.clashSent = false;
		return;
	}
	// 第一份成员列表里就有同名：那自己是后进来的那个，直接让位
	// A clash inside the very first member list means we are the newcomer
	if (!rd.firstListDone) {
		leaveForNameClash(idx);
		return;
	}
	const nonce = clashNonceOf(rd);
	if (!rd.clashSent) {
		rd.clashSent = true;
		try {
			if (rd.chat) rd.chat.sendDirectMessage(clash.clientId, 'name-clash', { nonce });
		} catch (error) { /* ignore */ }
	}
	if (rd.peerClashNonce) {
		if (String(nonce) > String(rd.peerClashNonce)) leaveForNameClash(idx);
		return;
	}
	if (rd.clashTimer) return;
	// 对方没回应（旧版本客户端）：等一会儿再用 clientId 兜底
	rd.clashTimer = setTimeout(() => {
		rd.clashTimer = null;
		const current = roomsData[idx];
		const still = current && findNameClash(current);
		if (!still || current.peerClashNonce) return;
		if (current.myId && still.clientId && String(current.myId) > String(still.clientId)) {
			leaveForNameClash(idx);
		}
	}, 2500);
}

// Handle the client list update
// 处理客户端列表更新
export function handleClientList(idx, list, selfId, pendingIds) {
	const rd = roomsData[idx];
	if (!rd) return;
	if (Array.isArray(pendingIds)) {
		rd.gotList = true;
		rd.pendingPeers = pendingIds.length;
		rd.pendingIds = pendingIds.slice();
		// 第一份列表里的人 = 我们来之前就在房间里的人
		// Whoever is in the very first list was already in the room before us
		if (!rd.firstListPeers) rd.firstListPeers = new Set(pendingIds);
	}
	const oldUserIds = new Set((rd.userList || []).map(u => u.clientId));
	const newUserIds = new Set(list.map(u => u.clientId));
	for (const oldId of oldUserIds) {
		if (!newUserIds.has(oldId)) {
			handleClientLeft(idx, oldId)
		}
	}
	rd.userList = list;
	rd.userMap = {};
	list.forEach(u => {
		rd.userMap[u.clientId] = u
	});
	// 服务器会在成员名单里带上自己的 clientId；老版本服务器没有，就保留已知值
	// The server includes our own clientId with the member list; keep the known value on older servers
	rd.myId = selfId || rd.myId || null;
	rd.firstListDone = true;
	validateJoin(idx);
	if (rd.joinSettled && roomsData[idx] !== rd) return;
	if (activeRoomIndex === idx) {
		renderUserList(false);
		renderMainHeader()
	}
	rd.initCount = (rd.initCount || 0) + 1;
	if (rd.initCount === 2) {
		rd.isInitialized = true;
		rd.knownUserIds = new Set(list.map(u => u.clientId))
	}
}

// Handle client secured event
// 处理客户端安全连接事件
export function handleClientSecured(idx, user) {
	const rd = roomsData[idx];
	if (!rd) return;
	// 对方发了头像就记在本机，之后聊天/成员列表都能用上
	if (user.avatar) setCustomAvatar(user.userName, user.avatar);
	rd.userMap[user.clientId] = user;
	const existingUserIndex = rd.userList.findIndex(u => u.clientId === user.clientId);
	if (existingUserIndex === -1) {
		rd.userList.push(user)
	} else {
		rd.userList[existingUserIndex] = user
	}
	if (activeRoomIndex === idx) {
		renderUserList(false);
		renderMainHeader()
	}
	// 至少有一个成员握手成功：密码是对的，接着验证昵称
	if (rd.guardTimer) {
		clearTimeout(rd.guardTimer);
		rd.guardTimer = null;
	}
	validateJoin(idx);
	if (rd.joinSettled && roomsData[idx] !== rd) return;
	if (!rd.isInitialized) {
		return
	}
	const isNew = !rd.knownUserIds.has(user.clientId);
	if (!isNew) return;
	rd.knownUserIds.add(user.clientId);
	// 先不宣布，等对方发来 ready（说明它真的通过校验进房间了）。
	// 老版本客户端不会发 ready，4 秒后兜底宣布。
	// Do not announce yet: wait for the peer's "ready". Older clients get a fallback.
	setTimeout(() => {
		const current = roomsData[idx];
		if (!current || !current.userMap[user.clientId]) return;
		announceJoin(idx, user.clientId);
	}, 4000);
}

// 成员真正落座后的“进入房间”提示
// The join notice, posted once the peer actually settled in
function announceJoin(idx, clientId) {
	const rd = roomsData[idx];
	if (!rd || !clientId || rd.announced.has(clientId)) return;
	const user = rd.userMap[clientId];
	if (!user) return;
	rd.announced.add(clientId);
	const selfId = rd.myId;
	if (selfId && clientId === selfId) return;
	const name = user.userName || user.username || user.name || t('ui.anonymous', 'Anonymous');
	const msg = `${name} ${t('system.joined', 'joined the conversation')}`;
	rd.messages.push({
		type: 'system',
		text: msg,
		timestamp: Date.now()
	});
	scheduleSave(rd);
	if (activeRoomIndex === idx) addSystemMsg(msg, true);
	if (window.notifyMessage) {
		window.notifyMessage(rd.roomName, 'system', msg)
	}
}

// Handle client left event
// 处理客户端离开事件
export function handleClientLeft(idx, clientId) {
	const rd = roomsData[idx];
	if (!rd) return;
	if (rd.privateChatTargetId === clientId) {
		// 对方离开了：退回房间视图，私聊记录仍留在本机
		// Peer left: go back to the room view, the thread stays on this device
		rd.privateChatTargetId = null;
		rd.privateChatTargetName = null;
		if (activeRoomIndex === idx) {
			renderChatArea();
			updateChatInputStyle();
		}
	}
	window.dispatchEvent(new CustomEvent('nodecrypt:webrtc-peer-left', {
		detail: { idx, clientId }
	}));
	const user = rd.userMap[clientId];
	const name = user ? (user.userName || user.username || user.name || 'Anonymous') : 'Anonymous';
	// 只有真正进来过的人才需要提示“离开”
	// Only a peer that was announced can "leave"
	if (rd.announced && rd.announced.has(clientId)) {
		rd.announced.delete(clientId);
		const msg = `${name} ${t('system.left', 'left the conversation')}`;
		rd.messages.push({
			type: 'system',
			text: msg,
			timestamp: Date.now()
		});
		scheduleSave(rd);
		if (activeRoomIndex === idx) addSystemMsg(msg, true);
	}
	rd.userList = rd.userList.filter(u => u.clientId !== clientId);
	delete rd.userMap[clientId];
	if (activeRoomIndex === idx) {
		renderUserList(false);
		renderMainHeader()
	}
}

// Handle client message event
// 处理客户端消息事件
export function handleClientMessage(idx, msg) {
	const newRd = roomsData[idx];
	if (!newRd) return;

	// WebRTC 通话信令不进入聊天记录，直接转交通话模块
	// Call signaling is relayed to the WebRTC module instead of the chat history
	if (msg.type === 'webrtc-signal') {
		window.dispatchEvent(new CustomEvent('nodecrypt:webrtc-signal', {
			detail: {
				idx,
				clientId: msg.clientId,
				userName: msg.userName,
				data: msg.data
			}
		}));
		return;
	}

	// Prevent processing own messages unless it's a private message sent to oneself
	if (msg.clientId === newRd.myId && msg.userName === newRd.myUserName && !msg.type.includes('_private')) {
		return;
	}

	// 头像更新：对方换了头像，记在本机并刷新成员列表
	if (msg.type === 'avatar') {
		// 成员表里存的是 username 字段，三种写法都兜一下
		// The member list uses the `username` field; accept all three spellings
		const info = newRd.userMap[msg.clientId] || {};
		const sender = msg.userName || msg.username || info.userName || info.username || info.name;
		if (newRd.userMap[msg.clientId]) {
			newRd.userMap[msg.clientId].avatar = msg.data;
		}
		if (sender) setCustomAvatar(sender, msg.data);
		if (activeRoomIndex === idx) {
			renderUserList(false);
			renderChatArea();
		}
		return;
	}

	// 对方验证通过、正式进房了
	if (msg.type === 'ready') {
		announceJoin(idx, msg.clientId);
		return;
	}

	// 重名协商：对方发来的随机数
	if (msg.type === 'name-clash') {
		if (msg.data && typeof msg.data.nonce === 'string') {
			newRd.peerClashNonce = msg.data.nonce;
			checkNameClash(idx);
		}
		return;
	}

	// 撤回：把对应那条消息标成「已撤回」，不新增一条消息
	// Recall: mark the original message instead of appending a new one
	if (msg.type === 'recall') {
		const targetMid = msg.data && msg.data.mid;
		if (targetMid) applyRemoteRecall(targetMid, idx);
		return;
	}

	let msgType = msg.type || 'text';

	// Handle file messages
	if (msgType.startsWith('file_')) {
		// Part 1: Update message history and send notifications (for 'file_start' type)
		if (msgType === 'file_start' || msgType === 'file_start_private') {
			let realUserName = msg.userName;
			if (!realUserName && msg.clientId && newRd.userMap[msg.clientId]) {
				realUserName = newRd.userMap[msg.clientId].userName || newRd.userMap[msg.clientId].username || newRd.userMap[msg.clientId].name;
			}
			const historyMsgType = msgType === 'file_start_private' ? 'file_private' : 'file';
			
			const fileId = msg.data && msg.data.fileId;
			if (fileId) { // Only proceed if we have a fileId
				const messageAlreadyInHistory = newRd.messages.some(
					m => m.msgType === historyMsgType && m.text && m.text.fileId === fileId && m.userName === realUserName
				);

				if (!messageAlreadyInHistory) {
					newRd.messages.push({
						type: 'other',
						text: msg.data, // This is the file metadata object
						userName: realUserName,
						avatar: realUserName,
						msgType: historyMsgType,
						timestamp: (msg.data && msg.data.timestamp) || Date.now() 
					});
				}
			}

			const notificationMsgType = msgType.includes('_private') ? 'private file' : 'file';
			if (window.notifyMessage && msg.data && msg.data.fileName) {
				window.notifyMessage(newRd.roomName, notificationMsgType, `${msg.data.fileName}`, realUserName);
			}
		}

		// Part 2: Handle UI interaction (rendering in active room, or unread count in inactive room)
		if (activeRoomIndex === idx) {
			// If it's the active room, delegate to util.file.js to handle UI and file transfer state.
			// This applies to all file-related messages (file_start, file_volume, file_end, etc.)
			if (window.handleFileMessage) {
				window.handleFileMessage(msg.data, msgType.includes('_private'));
			}
		} else {
			// If it's not the active room, only increment unread count for 'file_start' messages.
			if (msgType === 'file_start' || msgType === 'file_start_private') {
				newRd.unreadCount = (newRd.unreadCount || 0) + 1;
				renderRooms(activeRoomIndex);
			}
		}
		return; // File messages are fully handled.
	}

	// Handle image messages (both new and legacy formats)
	if (msgType === 'image' || msgType === 'image_private') {
		// Already has correct type
	} else if (!msgType.includes('_private')) {
		// Handle legacy image detection
		if (msg.data && typeof msg.data === 'string' && msg.data.startsWith('data:image/')) {
			msgType = 'image';
		} else if (msg.data && typeof msg.data === 'object' && msg.data.image) {
			msgType = 'image';
		}
	}
	let realUserName = msg.userName;
	if (!realUserName && msg.clientId && newRd.userMap[msg.clientId]) {
		realUserName = newRd.userMap[msg.clientId].userName || newRd.userMap[msg.clientId].username || newRd.userMap[msg.clientId].name;
	}

	// @ 提醒：消息里点了我的名字就高亮并单独提醒
	// Mentions: highlight and notify when my own name was mentioned
	const mentions = Array.isArray(msg.mentions) ? msg.mentions : [];
	const mentionedMe = !!newRd.myUserName && mentions.some(
		(name) => String(name).toLowerCase() === String(newRd.myUserName).toLowerCase()
	);

	// 私聊消息写进独立的私聊线程，绝不混到房间时间线里
	// Private messages go into their own thread, never the room timeline
	const isPrivate = msgType.includes('_private');
	const entry = {
		type: 'other',
		text: msg.data,
		userName: realUserName,
		avatar: realUserName,
		msgType: msgType,
		timestamp: Date.now(),
		mid: msg.mid || null,
		quote: msg.quote || null,
		mention: mentionedMe
	};
	if (isPrivate) {
		const thread = privateThread(newRd, realUserName || t('ui.anonymous', '匿名用户'));
		if (thread) thread.messages.push(entry);
	} else {
		roomsData[idx].messages.push(entry);
	}
	scheduleSave(newRd);

	const viewingThis = activeRoomIndex === idx && (!isPrivate || (
		newRd.privateChatTargetName && String(newRd.privateChatTargetName).toLowerCase() === String(realUserName || '').toLowerCase()
	));

	// Only add message to chat display if it's the one on screen
	if (activeRoomIndex === idx && viewingThis) {
		if (window.addOtherMsg) {
			window.addOtherMsg(msg.data, realUserName, realUserName, false, msgType, null, {
				mid: msg.mid || null,
				quote: msg.quote || null,
				mention: mentionedMe
			});
		}
	} else if (activeRoomIndex !== idx) {
		roomsData[idx].unreadCount = (roomsData[idx].unreadCount || 0) + 1;
		if (mentionedMe) roomsData[idx].mentionedCount = (roomsData[idx].mentionedCount || 0) + 1;
		renderRooms(activeRoomIndex);
	} else if (isPrivate) {
		// 在房间里收到了私聊：给这个成员挂个未读点
		const key = String(realUserName || '').toLowerCase();
		if (!newRd.privateUnread) newRd.privateUnread = {};
		newRd.privateUnread[key] = (newRd.privateUnread[key] || 0) + 1;
		renderUserList(false);
	}
	if (mentionedMe && activeRoomIndex !== idx) {
		renderRooms(activeRoomIndex);
	}

	const notificationMsgType = msgType.includes('_private') ? `private ${msgType.split('_')[0]}` : msgType;
	if (window.notifyMessage) {
		window.notifyMessage(newRd.roomName, mentionedMe ? 'mention' : notificationMsgType, msg.data, realUserName);
	}
}

// Toggle private chat with a user
// 切换与某用户的私聊
export function togglePrivateChat(targetId, targetName) {
	const rd = roomsData[activeRoomIndex];
	if (!rd) return;
	if (rd.privateChatTargetId === targetId) {
		rd.privateChatTargetId = null;
		rd.privateChatTargetName = null;
		renderChatArea();
	} else {
		rd.privateChatTargetId = targetId;
		rd.privateChatTargetName = targetName;
		// 打开私聊时建好线程，并清掉未读
		privateThread(rd, targetName);
		const key = String(targetName || '').trim().toLowerCase();
		if (rd.privateUnread) delete rd.privateUnread[key];
		renderChatArea();
	}
	renderUserList();
	updateChatInputStyle()
}


// Exit the current room
// 退出当前房间
export function exitRoom() {
	window.dispatchEvent(new CustomEvent('nodecrypt:webrtc-room-switch'));
	if (activeRoomIndex >= 0 && roomsData[activeRoomIndex]) {
		scheduleSave(roomsData[activeRoomIndex]);
		flushHistory();
		const chatInst = roomsData[activeRoomIndex].chat;
		if (chatInst && typeof chatInst.destruct === 'function') {
			chatInst.destruct()
		} else if (chatInst && typeof chatInst.disconnect === 'function') {
			chatInst.disconnect()
		}
		roomsData[activeRoomIndex].chat = null;
		roomsData.splice(activeRoomIndex, 1);
		if (roomsData.length > 0) {
			switchRoom(0);
			return true
		} else {
			return false
		}
	}
	return false
}

export { roomsData, activeRoomIndex };

// 供设置面板等模块拿到当前所有房间连接（头像广播用）
window.__nodecryptRooms = roomsData;

// 当前房间用的昵称：头像按名字存在本机，多开房间时不能改错人
// The nickname of the active room, so multi-room sessions edit the right avatar
window.__nodecryptMyName = () => {
	const rd = roomsData[activeRoomIndex];
	return (rd && rd.myUserName) || '';
};

// 换头像后刷新能看到头像的地方（侧边栏 / 成员列表 / 聊天气泡）
window.__nodecryptRefreshAvatars = (name) => {
	const who = name || window.__nodecryptMyName();
	if (who) setSidebarAvatar(who);
	renderUserList(false);
	renderChatArea();
};

// Listen for sidebar username update event
// 监听侧边栏用户名更新事件
window.addEventListener('updateSidebarUsername', () => {
	if (activeRoomIndex >= 0 && roomsData[activeRoomIndex]) {
		const rd = roomsData[activeRoomIndex];
		const sidebarUsername = document.getElementById('sidebar-username');
		if (sidebarUsername && rd.myUserName) {
			sidebarUsername.textContent = rd.myUserName;
		}
		// Also update the avatar to ensure consistency
		if (rd.myUserName) {
			setSidebarAvatar(rd.myUserName);
		}
	}
});