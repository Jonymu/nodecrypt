// 浏览器本地保存：最近进入过的房间 + 各房间的聊天记录
// Browser-local persistence: recently visited rooms + their chat history
//
// 说明 / Notes:
// - 只存在本机 localStorage，不上传服务器；数据仍然只是本地明文，换设备/清缓存即消失
// - 为了不撑爆 5MB 配额：每个房间最多 120 条、总字符数受限，图片/文件只保留占位文字
// - Local only (localStorage), never uploaded. Images/files are replaced by a
//   placeholder so the quota stays sane.

const STORAGE_KEY = 'nodecrypt_history_v1';
const MAX_ROOMS = 20;          // 最多记住多少个房间
const MAX_MESSAGES = 120;      // 每个房间最多保存多少条消息
const MAX_ROOM_CHARS = 120000; // 每个房间最多保存多少字符（JSON）
const MAX_TEXT_CHARS = 2000;   // 单条文本上限
const SAVE_DELAY_MS = 500;

export function roomKey(name) {
	return String(name || '').trim().toLowerCase();
}

// 同一个房间 + 同一个昵称才共用一份记录：
// 同一浏览器里两个账号（或两个标签页）不会互相覆盖聊天记录
export function recordKey(roomName, userName) {
	return `${roomKey(roomName)}::${String(userName || '').trim().toLowerCase()}`;
}

function readAll() {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return { rooms: {} };
		const data = JSON.parse(raw);
		if (!data || typeof data !== 'object' || !data.rooms || typeof data.rooms !== 'object') return { rooms: {} };
		return data;
	} catch (error) {
		console.warn('[history] read failed', error);
		return { rooms: {} };
	}
}

function persist(rooms) {
	const keys = Object.keys(rooms);
	keys.sort((a, b) => (rooms[b].updatedAt || 0) - (rooms[a].updatedAt || 0));
	keys.slice(MAX_ROOMS).forEach((k) => { delete rooms[k]; });

	for (let attempt = 0; attempt < 8; attempt++) {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, rooms }));
			return true;
		} catch (error) {
			// 配额不够：先丢最老的房间，只剩一个时再砍它的消息
			const order = Object.keys(rooms).sort((a, b) => (rooms[a].updatedAt || 0) - (rooms[b].updatedAt || 0));
			if (order.length > 1) {
				delete rooms[order[0]];
				continue;
			}
			const only = rooms[order[0]];
			const msgs = only && Array.isArray(only.messages) ? only.messages : null;
			if (msgs && msgs.length > 10) {
				only.messages = msgs.slice(-Math.floor(msgs.length / 2));
				continue;
			}
			if (msgs && msgs.length) {
				only.messages = msgs.slice(-10);
				continue;
			}
			console.warn('[history] storage full', error);
			return false;
		}
	}
	return false;
}

// 图片/文件等大内容只留占位，避免几 MB 的 base64 撑爆配额
function compactText(msg) {
	const text = msg.text;
	const type = msg.msgType || 'text';
	const isImage = type.indexOf('image') === 0;
	const isFile = type.indexOf('file') === 0;
	if (typeof text === 'string') {
		if (/^data:/.test(text)) return { text: isImage ? '[图片]' : '[文件]', msgType: 'text' };
		if (text.length > MAX_TEXT_CHARS) return { text: text.slice(0, MAX_TEXT_CHARS) + '…', msgType: type };
		return { text, msgType: type };
	}
	if (text && typeof text === 'object') {
		if (Array.isArray(text.images) && text.images.length) {
			const caption = typeof text.text === 'string' ? text.text : '';
			return { text: caption ? caption + ' [图片]' : '[图片]', msgType: 'text' };
		}
		if (text.fileName) return { text: '[文件] ' + text.fileName, msgType: 'text' };
		return { text: '', msgType: 'text' };
	}
	return { text: '', msgType: 'text' };
}

function compactMessage(msg) {
	if (msg && msg.sessionOnly) return null;
	const compacted = compactText(msg);
	const out = {
		type: msg.type || 'other',
		text: compacted.text,
		msgType: compacted.msgType,
		timestamp: msg.timestamp || 0
	};
	if (msg.userName !== undefined) out.userName = msg.userName;
	if (msg.avatar !== undefined) out.avatar = msg.avatar;
	return out;
}

function buildRecord(rd) {
	const messages = [];
	let chars = 0;
	const src = Array.isArray(rd.messages) ? rd.messages : [];
	for (let i = src.length - 1; i >= 0 && messages.length < MAX_MESSAGES; i--) {
		const compacted = compactMessage(src[i]);
		if (!compacted) continue;
		const size = JSON.stringify(compacted).length + 1;
		if (chars + size > MAX_ROOM_CHARS) break;
		messages.unshift(compacted);
		chars += size;
	}
	return {
		name: rd.roomName || '',
		password: rd.password || '',
		userName: rd.myUserName || '',
		updatedAt: Date.now(),
		messages
	};
}

export function saveRoomNow(rd) {
	if (!rd || !rd.roomName) return false;
	const all = readAll();
	const key = recordKey(rd.roomName, rd.myUserName);
	all.rooms[key] = buildRecord(rd);
	return persist(all.rooms);
}

let pending = null;
let timer = null;

export function scheduleSave(rd) {
	if (!rd || !rd.roomName) return;
	pending = rd;
	if (timer) return;
	timer = setTimeout(flush, SAVE_DELAY_MS);
}

export function flush() {
	if (timer) {
		clearTimeout(timer);
		timer = null;
	}
	const rd = pending;
	pending = null;
	if (rd) saveRoomNow(rd);
}

export function loadRoom(name, userName) {
	const all = readAll();
	const rec = all.rooms[recordKey(name, userName)];
	if (!rec || !Array.isArray(rec.messages)) return null;
	return rec;
}

export function listRooms() {
	const all = readAll();
	return Object.keys(all.rooms)
		.map((key) => ({ key, ...all.rooms[key] }))
		.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function removeRoom(name, userName) {
	const all = readAll();
	const key = recordKey(name, userName);
	if (!all.rooms[key]) return;
	delete all.rooms[key];
	persist(all.rooms);
}

export function clearHistory() {
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch (error) {
		console.warn('[history] clear failed', error);
	}
}

// 关页面/切到后台前把尚未落盘的内容写完
if (typeof window !== 'undefined') {
	window.addEventListener('pagehide', flush);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') flush();
	});
}
