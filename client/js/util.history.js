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

// 密码不同就是不同的房间（密钥不同），记录也必须分开存
// Different passwords mean different keys, so the records must not collide
export function passwordTag(password) {
	const str = String(password || '');
	if (!str) return 'nopw';
	let hash = 5381;
	for (let i = 0; i < str.length; i++) hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0;
	return hash.toString(36);
}

// 同一个房间 + 同一个昵称 + 同一个密码才共用一份记录：
// 同一浏览器里两个账号（或两个标签页）不会互相覆盖聊天记录
export function recordKey(roomName, userName, password) {
	return `${roomKey(roomName)}::${String(userName || '').trim().toLowerCase()}::${passwordTag(password)}`;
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
	// K-Vault 云文件：链接很小，原样存下来
	if (type.indexOf('cloud_file') === 0 && text && typeof text === 'object') {
		return {
			text: {
				url: text.url,
				download: text.download,
				name: text.name,
				size: text.size,
				mime: text.mime
			},
			msgType: type
		};
	}
	// 语音 / 音频：只留时长或文件名，音频数据本身太大
	if (text && typeof text === 'object' && Array.isArray(text.audios) && text.audios.length) {
		if (text.voice) {
			const secs = Math.round(Number(text.duration) || 0);
			const label = Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
			return { text: '[语音 ' + label + ']', msgType: 'text' };
		}
		return { text: '[音频] ' + (text.name || ''), msgType: 'text' };
	}
	// 图片消息：有缩略图就存缩略图，历史里还是能看见内容
	if (Array.isArray(msg.thumbs) && msg.thumbs.length) {
		const caption = text && typeof text === 'object' && typeof text.text === 'string' ? text.text : '';
		return {
			text: { text: caption, images: msg.thumbs.slice(0, 3) },
			msgType: 'image_thumb'
		};
	}
	if (text && typeof text === 'object') {
		if (Array.isArray(text.videos) && text.videos.length) {
			const caption = typeof text.text === 'string' ? text.text : '';
			return { text: caption ? caption + ' [视频]' : '[视频]', msgType: 'text' };
		}
		if (Array.isArray(text.images) && text.images.length) {
			const caption = typeof text.text === 'string' ? text.text : '';
			return { text: caption ? caption + ' [图片]' : '[图片]', msgType: 'text' };
		}
		if (text.fileName) return { text: '[文件] ' + text.fileName, msgType: 'text' };
		return { text: '', msgType: 'text' };
	}
	return { text: '', msgType: 'text' };
}

// 引用/撤回/提及都只是小字段，直接跟着消息存下来
// Quote / recall / mention flags are small, keep them next to the message
function compactQuote(quote) {
	if (!quote || typeof quote !== 'object') return null;
	const text = typeof quote.text === 'string' ? quote.text.slice(0, 160) : '';
	return {
		mid: quote.mid || '',
		name: String(quote.name || ''),
		text
	};
}

// 链接预览卡片：存字段不存整个响应，长度也掐一下
// Link preview: store the fields, not the whole response, with length caps
function compactPreview(preview) {
	if (!preview || typeof preview !== 'object') return null;
	const url = typeof preview.url === 'string' ? preview.url.slice(0, 500) : '';
	if (!/^https?:\/\//i.test(url)) return null;
	return {
		url,
		site: String(preview.site || '').slice(0, 60),
		title: String(preview.title || '').slice(0, 140),
		description: String(preview.description || '').slice(0, 220),
		image: /^https?:\/\//i.test(preview.image || '') ? String(preview.image).slice(0, 500) : ''
	};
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
	if (msg.mid) out.mid = msg.mid;
	if (msg.recalled) out.recalled = true;
	if (msg.mention) out.mention = true;
	const quote = compactQuote(msg.quote);
	if (quote) out.quote = quote;
	const preview = compactPreview(msg.preview);
	if (preview) out.preview = preview;
	if (msg.userName !== undefined) out.userName = msg.userName;
	if (msg.avatar !== undefined) out.avatar = msg.avatar;
	return out;
}

// 私聊线程单独压缩保存，名字做 key，房间重进后还能对上
// Private threads are stored separately, keyed by peer name
function buildPrivates(rd) {
	const out = {};
	const src = rd && rd.privates && typeof rd.privates === 'object' ? rd.privates : {};
	Object.keys(src).forEach((key) => {
		const thread = src[key];
		if (!thread || !Array.isArray(thread.messages) || !thread.messages.length) return;
		const messages = [];
		let chars = 0;
		for (let i = thread.messages.length - 1; i >= 0 && messages.length < MAX_MESSAGES; i--) {
			const compacted = compactMessage(thread.messages[i]);
			if (!compacted) continue;
			const size = JSON.stringify(compacted).length + 1;
			if (chars + size > MAX_ROOM_CHARS / 2) break;
			messages.unshift(compacted);
			chars += size;
		}
		if (messages.length) out[key] = { name: thread.name || key, messages };
	});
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
		pwTag: passwordTag(rd.password),
		updatedAt: Date.now(),
		messages,
		privates: buildPrivates(rd)
	};
}

export function saveRoomNow(rd) {
	if (!rd || !rd.roomName) return false;
	const all = readAll();
	const key = recordKey(rd.roomName, rd.myUserName, rd.password);
	all.rooms[key] = buildRecord(rd);
	const ok = persist(all.rooms);
	if (ok && typeof window !== 'undefined' && typeof window.__cloudHistorySave === 'function') {
		try { window.__cloudHistorySave(rd); } catch (error) { /* ignore */ }
	}
	return ok;
}

// 云端备份用：导出/导入一条房间记录
// Cloud backup: export/import one room record
export function exportRecord(rd) {
	return buildRecord(rd);
}

export function importRecord(record) {
	if (!record || !record.name || !Array.isArray(record.messages)) return false;
	const all = readAll();
	const key = recordKey(record.name, record.userName, record.password);
	all.rooms[key] = { ...record, updatedAt: record.updatedAt || Date.now() };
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

export function loadRoom(name, userName, password) {
	const all = readAll();
	const rec = all.rooms[recordKey(name, userName, password)];
	if (rec && Array.isArray(rec.messages)) return rec;
	// 兼容旧版存法（key 里没有密码）
	const legacy = all.rooms[`${roomKey(name)}::${String(userName || '').trim().toLowerCase()}`];
	if (legacy && Array.isArray(legacy.messages)) return legacy;
	return null;
}

// 同一个房间可能因为换过昵称而存了多份：找不到完全匹配的那份时，
// 退回这个房间里最近更新的一份，避免「明明存过却什么都不显示」
// The same room may be stored under an older nickname; fall back to the
// newest record for that room so saved messages never silently disappear
export function loadLatestRoom(name, password) {
	const all = readAll();
	const target = roomKey(name);
	const tag = passwordTag(password);
	let best = null;
	Object.keys(all.rooms).forEach((key) => {
		const rec = all.rooms[key];
		if (!rec || roomKey(rec.name) !== target) return;
		// 只认同一个密码的记录
		if (rec.pwTag && rec.pwTag !== tag) return;
		if (!Array.isArray(rec.messages) || !rec.messages.length) return;
		if (!best || (rec.updatedAt || 0) > (best.updatedAt || 0)) {
			best = { key, ...rec };
		}
	});
	return best;
}

// 只看房间名找记录（不管密码），用来判断“这个房间在本机是什么密码”
// Look a record up by room name only, to check which password it was opened with
export function findRecordByName(name) {
	const all = readAll();
	const target = roomKey(name);
	let best = null;
	Object.keys(all.rooms).forEach((key) => {
		const rec = all.rooms[key];
		if (!rec || roomKey(rec.name) !== target) return;
		if (!best || (rec.updatedAt || 0) > (best.updatedAt || 0)) best = rec;
	});
	return best;
}

// 按存储 key 直接取一条记录（本地只读查看器用）
// Load one record by its storage key (used by the local-only viewer)
export function loadRecord(key) {
	const all = readAll();
	const rec = all.rooms[String(key || '')];
	if (!rec || !Array.isArray(rec.messages)) return null;
	return { key, ...rec };
}

export function listRooms() {
	const all = readAll();
	return Object.keys(all.rooms)
		.map((key) => ({ key, ...all.rooms[key] }))
		.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function removeRoom(name, userName, password) {
	const all = readAll();
	const key = recordKey(name, userName, password);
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
