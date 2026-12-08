// 会话、群与消息 / Chats, groups and messages

import { pushToChatMembers } from './push.js';
import { areFriends } from './friends.js';
import { consumeRateLimit } from './rate-limit.js';
//
// 默认云消息：明文存 D1，成员按 chat_members 鉴权。1:1 Secret Chat 不经过
// 这里——它不存服务端记录，由客户端单独实现（P3）。

const MESSAGE_MAX = 4000;
const TITLE_MAX = 64;
const GROUP_ID_RE = /^room[a-z0-9_]{3,28}$/;
const GROUP_ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 120;

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

export function normalizeTitle(value) {
	const title = String(value || '').trim();
	if (title.length < 1 || title.length > TITLE_MAX) return null;
	return title;
}

export function normalizeBody(value) {
	if (typeof value !== 'string') return null;
	const body = value.trim();
	if (!body || body.length > MESSAGE_MAX) return null;
	return body;
}

// 群 ID：显示/搜索/加入都用它，必须以 room 开头；用户只输后缀时自动补 room。
export function normalizeGroupId(value) {
	let raw = String(value || '').trim().toLowerCase();
	if (!raw) return null;
	if (!raw.startsWith('room')) raw = 'room' + raw;
	return GROUP_ID_RE.test(raw) ? raw : null;
}

export function randomGroupId(random = Math.random) {
	let id = 'room';
	for (let i = 0; i < 8; i += 1) {
		id += GROUP_ID_CHARS[Math.floor(random() * GROUP_ID_CHARS.length)];
	}
	return id;
}

export function normalizeFileBody(value) {
	if (typeof value !== 'string' || value.length > 4000) return null;
	let data = null;
	try { data = JSON.parse(value); } catch (error) { return null; }
	if (!data || !/^[0-9a-f-]{36}$/i.test(String(data.fileId || ''))) return null;
	const name = String(data.name || '').slice(0, 180);
	const size = Number(data.size);
	const mime = String(data.mime || '').slice(0, 100);
	if (!name || !Number.isFinite(size) || size <= 0) return null;
	const out = { fileId: String(data.fileId), name, size, mime };
	// 可选媒体元信息，用来在加载前占位、显示时长/尺寸；客户端提交，仅做范围校验。
	const width = Number(data.width);
	const height = Number(data.height);
	const duration = Number(data.duration);
	if (Number.isFinite(width) && width > 0 && width <= 10000) out.width = Math.round(width);
	if (Number.isFinite(height) && height > 0 && height <= 10000) out.height = Math.round(height);
	if (Number.isFinite(duration) && duration > 0 && duration <= 24 * 60 * 60) out.duration = Math.round(duration * 100) / 100;
	return out;
}

export function clampLimit(value, fallback = 50, max = 100) {
	const limit = Number(value);
	if (!Number.isFinite(limit) || limit <= 0) return fallback;
	return Math.min(Math.floor(limit), max);
}

async function allowSend(env, ip) {
	const result = await consumeRateLimit(env, 'send:' + ip, RATE_LIMIT, RATE_WINDOW_MS);
	return result.allowed;
}

async function membership(env, chatId, userId) {
	return env.DB.prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
		.bind(chatId, userId).first();
}

async function peerOf(env, chatId, userId) {
	return env.DB.prepare(
		"SELECT u.id AS id, u.handle AS handle, u.display_name AS display_name, COALESCE(p.avatar_file_id, '') AS avatar " +
		'FROM chat_members cm JOIN users u ON u.id = cm.user_id ' +
		'LEFT JOIN profiles p ON p.user_id = u.id ' +
		'WHERE cm.chat_id = ? AND cm.user_id <> ? LIMIT 1'
	).bind(chatId, userId).first();
}

// 非好友 1:1 限制：只能每天一条文字，不能发文件；返回错误码或 null。
export function messageGate({ chatType, isFriend, kind, sentToday, limit = 1 }) {
	if (chatType !== 'direct' || isFriend) return null;
	if (kind === 'file') return 'friend_required';
	if (Number(sentToday || 0) >= limit) return 'daily_limit';
	return null;
}

function messagePreview(kind, body) {
	let preview = String(body || '');
	if (kind === 'file') {
		try {
			const file = JSON.parse(body);
			preview = '📎 ' + (file.name || '文件');
		} catch (error) {
			preview = '📎 文件';
		}
	}
	return preview.slice(0, 120);
}

async function chatSummary(env, chatId, userId) {
	const chat = await env.DB.prepare(
		'SELECT id, type, title, created_at, group_handle FROM chats WHERE id = ?'
	).bind(chatId).first();
	if (!chat) return null;
	const last = await env.DB.prepare(
		'SELECT kind, body, created_at FROM messages WHERE chat_id = ? AND deleted = 0 ' +
		'ORDER BY created_at DESC LIMIT 1'
	).bind(chatId).first();
	const peer = chat.type === 'direct' ? await peerOf(env, chatId, userId) : null;
	const friend = chat.type === 'direct'
		? (peer ? await areFriends(env, userId, peer.id) : false)
		: true;
	let peerReadAt = 0;
	if (chat.type === 'direct' && peer) {
		const read = await env.DB.prepare('SELECT last_read_at FROM chat_reads WHERE chat_id = ? AND user_id = ?')
			.bind(chat.id, peer.id).first();
		peerReadAt = Number(read && read.last_read_at) || 0;
	}
	return {
		id: chat.id,
		type: chat.type,
		title: chat.type === 'direct' ? (peer && (peer.display_name || peer.handle)) || 'Direct chat' : chat.title,
		peer,
		friend,
		groupId: chat.type === 'group' ? (chat.group_handle || '') : '',
		peerReadAt,
		createdAt: chat.created_at,
		lastMessage: last ? { body: messagePreview(last.kind, last.body), createdAt: last.created_at } : null
	};
}

async function createDirect(env, user, body) {
	const handle = String(body && body.handle || '').trim().toLowerCase();
	const userId = String(body && body.user_id || '');
	let peer = null;
	if (handle) {
		peer = await env.DB.prepare('SELECT id, handle, display_name FROM users WHERE handle_lower = ?').bind(handle).first();
	} else if (userId) {
		peer = await env.DB.prepare('SELECT id, handle, display_name FROM users WHERE id = ?').bind(userId).first();
	}
	if (!peer || peer.id === user.id) return { error: 'user not found', status: 404 };
	const existing = await env.DB.prepare(
		'SELECT c.id FROM chats c ' +
		'JOIN chat_members a ON a.chat_id = c.id AND a.user_id = ? ' +
		'JOIN chat_members b ON b.chat_id = c.id AND b.user_id = ? ' +
		"WHERE c.type = 'direct' LIMIT 1"
	).bind(user.id, peer.id).first();
	if (existing) {
		return { chat: await chatSummary(env, existing.id, user.id), status: 200 };
	}
	const id = crypto.randomUUID();
	const now = Date.now();
	await env.DB.batch([
		env.DB.prepare('INSERT INTO chats (id, type, title, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
			.bind(id, 'direct', '', user.id, now),
		env.DB.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
			.bind(id, user.id, 'member', now),
		env.DB.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
			.bind(id, peer.id, 'member', now)
	]);
	await pushToChatMembers(env, id, { type: 'update', chatId: id });
	return { chat: await chatSummary(env, id, user.id), status: 201 };
}

async function createGroup(env, user, body) {
	const title = normalizeTitle(body && body.title);
	if (!title) return { error: 'title must be 1-64 characters', status: 400 };

	const requestedGroup = String((body && body.group_id) || '').trim();
	let groupHandle = '';
	if (requestedGroup) {
		groupHandle = normalizeGroupId(requestedGroup);
		if (!groupHandle) return { error: 'group id must be room + 3-28 chars', status: 400 };
		const taken = await env.DB.prepare('SELECT 1 AS ok FROM chats WHERE group_handle = ?').bind(groupHandle).first();
		if (taken) return { error: 'group id already taken', status: 409 };
	} else {
		for (let attempt = 0; attempt < 6 && !groupHandle; attempt += 1) {
			const candidate = randomGroupId();
			const taken = await env.DB.prepare('SELECT 1 AS ok FROM chats WHERE group_handle = ?').bind(candidate).first();
			if (!taken) groupHandle = candidate;
		}
		if (!groupHandle) return { error: 'failed to allocate group id', status: 500 };
	}

	const requested = Array.isArray(body.member_ids) ? body.member_ids.map(String) : [];
	const names = Array.isArray(body.member_handles)
		? body.member_handles.map((name) => String(name || '').trim().toLowerCase()).filter(Boolean)
		: [];
	const ids = new Set(requested.filter((id) => id && id !== user.id));
	for (const name of names) {
		const row = await env.DB.prepare('SELECT id FROM users WHERE handle_lower = ?').bind(name).first();
		if (!row) return { error: 'member not found: ' + name, status: 404 };
		if (row.id !== user.id) ids.add(row.id);
	}
	const memberIds = Array.from(ids).slice(0, 50);
	for (const id of memberIds) {
		const exists = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
		if (!exists) return { error: 'member not found', status: 404 };
	}
	const chatId = crypto.randomUUID();
	const now = Date.now();
	const statements = [
		env.DB.prepare('INSERT INTO chats (id, type, title, created_by, created_at, group_handle) VALUES (?, ?, ?, ?, ?, ?)')
			.bind(chatId, 'group', title, user.id, now, groupHandle),
		env.DB.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
			.bind(chatId, user.id, 'owner', now)
	];
	for (const id of memberIds) {
		statements.push(
			env.DB.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
				.bind(chatId, id, 'member', now)
		);
	}
	await env.DB.batch(statements);
	await pushToChatMembers(env, chatId, { type: 'update', chatId });
	return { chat: await chatSummary(env, chatId, user.id), status: 201 };
}

// 一次查询取回会话、对方资料、好友状态和最后一条消息，避免每个会话
// 再发 3-4 条 SQL（100 个会话会放大成几百次 D1 查询）。
async function listChats(env, user) {
	const rows = await env.DB.prepare(
		'SELECT c.id, c.type, c.title, c.created_at, c.group_handle, ' +
		'peer.id AS peer_id, peer.handle AS peer_handle, peer.display_name AS peer_name, ' +
		"COALESCE(pp.avatar_file_id, '') AS peer_avatar, " +
		"CASE WHEN c.type <> 'direct' THEN 1 " +
		'WHEN EXISTS (SELECT 1 FROM friendships f WHERE f.user_id = ? AND f.peer_id = peer.id AND f.status = \'accepted\') THEN 1 ' +
		'ELSE 0 END AS is_friend, ' +
		'lm.kind AS last_kind, lm.body AS last_body, lm.created_at AS last_at, ' +
		'pr.last_read_at AS peer_read_at, ' +
		'(SELECT COUNT(*) FROM messages mu WHERE mu.chat_id = c.id AND mu.deleted = 0 ' +
		'  AND mu.sender_id <> ? AND mu.created_at > COALESCE(mr.last_read_at, 0)) AS unread ' +
		'FROM chats c ' +
		'JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ? ' +
		"LEFT JOIN chat_members pm ON pm.chat_id = c.id AND pm.user_id <> ? AND c.type = 'direct' " +
		'LEFT JOIN users peer ON peer.id = pm.user_id ' +
		'LEFT JOIN profiles pp ON pp.user_id = peer.id ' +
		'LEFT JOIN chat_reads pr ON pr.chat_id = c.id AND pr.user_id = peer.id ' +
		'LEFT JOIN chat_reads mr ON mr.chat_id = c.id AND mr.user_id = ? ' +
		'LEFT JOIN messages lm ON lm.id = (' +
		'  SELECT m.id FROM messages m WHERE m.chat_id = c.id AND m.deleted = 0 ' +
		'  ORDER BY m.created_at DESC LIMIT 1' +
		') ' +
		'ORDER BY COALESCE(lm.created_at, c.created_at) DESC LIMIT 100'
	).bind(user.id, user.id, user.id, user.id, user.id).all();
	return (rows.results || []).map((row) => {
		const peer = row.peer_id ? {
			id: row.peer_id,
			handle: row.peer_handle,
			display_name: row.peer_name,
			avatar: row.peer_avatar || ''
		} : null;
		return {
			id: row.id,
			type: row.type,
			title: row.type === 'direct' ? (peer && (peer.display_name || peer.handle)) || 'Direct chat' : row.title,
			peer,
			friend: Boolean(row.is_friend),
			groupId: row.type === 'group' ? (row.group_handle || '') : '',
			peerReadAt: Number(row.peer_read_at) || 0,
			unread: Number(row.unread) || 0,
			createdAt: row.created_at,
			lastMessage: row.last_at ? { body: messagePreview(row.last_kind, row.last_body), createdAt: row.last_at } : null
		};
	});
}

async function listMessages(env, chatId, before, after, limit, beforeId = '', afterId = '') {
	const rows = after > 0
		? await env.DB.prepare(
			"SELECT m.id, m.chat_id, m.sender_id, m.kind, m.body, m.created_at, u.display_name AS sender_name, u.handle AS sender_handle, COALESCE(p.avatar_file_id, '') AS sender_avatar " +
			'FROM messages m JOIN users u ON u.id = m.sender_id LEFT JOIN profiles p ON p.user_id = u.id ' +
			'WHERE m.chat_id = ? AND m.deleted = 0 AND (m.created_at > ? OR (m.created_at = ? AND m.id > ?)) ' +
			'ORDER BY m.created_at ASC, m.id ASC LIMIT ?'
		).bind(chatId, after, after, afterId, limit + 1).all()
		: await env.DB.prepare(
			"SELECT m.id, m.chat_id, m.sender_id, m.kind, m.body, m.created_at, u.display_name AS sender_name, u.handle AS sender_handle, COALESCE(p.avatar_file_id, '') AS sender_avatar " +
			'FROM messages m JOIN users u ON u.id = m.sender_id LEFT JOIN profiles p ON p.user_id = u.id ' +
			'WHERE m.chat_id = ? AND m.deleted = 0 AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?)) ' +
			'ORDER BY m.created_at DESC, m.id DESC LIMIT ?'
		).bind(chatId, before, before, beforeId, limit + 1).all();
	const messages = (rows.results || []).slice();
	if (!(after > 0)) messages.reverse();
	const hasMore = messages.length > limit;
	if (hasMore) {
		if (after > 0) messages.length = limit;
		else messages.splice(0, messages.length - limit);
	}
	const mapped = messages.map((row) => ({
		id: row.id,
		chatId: row.chat_id,
		senderId: row.sender_id,
		senderName: row.sender_name,
		senderHandle: row.sender_handle,
		senderAvatar: row.sender_avatar || '',
		kind: row.kind,
		body: row.body,
		createdAt: row.created_at
	}));
	return { messages: mapped, hasMore };
}

async function sendMessage(env, chatId, user, body, request) {
	const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
	if (!(await allowSend(env, ip))) return { error: 'too many messages, slow down', status: 429 };
	const kind = body && body.kind === 'file' ? 'file' : 'text';

	const chat = await env.DB.prepare('SELECT type FROM chats WHERE id = ?').bind(chatId).first();
	if (!chat) return { error: 'not found', status: 404 };
	let restricted = false;
	if (chat.type === 'direct') {
		const peer = await peerOf(env, chatId, user.id);
		const friend = peer ? await areFriends(env, user.id, peer.id) : false;
		const gate = messageGate({ chatType: chat.type, isFriend: friend, kind, sentToday: 0 });
		if (gate === 'friend_required') return { error: 'friend_required', status: 403 };
		restricted = !friend;
	}

	let text = '';
	if (kind === 'file') {
		const file = normalizeFileBody(body && body.body);
		if (!file) return { error: 'bad file message', status: 400 };
		const row = await env.DB.prepare('SELECT owner_id FROM files WHERE id = ?').bind(file.fileId).first();
		if (!row) return { error: 'file not found', status: 404 };
		if (row.owner_id !== user.id) return { error: 'not your file', status: 403 };
		text = JSON.stringify(file);
	} else {
		text = normalizeBody(body && body.body);
		if (!text) return { error: 'body must be 1-' + MESSAGE_MAX + ' characters', status: 400 };
	}
	const id = crypto.randomUUID();
	const now = Date.now();
	if (restricted) {
		// 非好友 1:1：把“今天是否已发过”并进 INSERT 的 WHERE，单条语句原子执行，
		// 避免 COUNT 与 INSERT 之间的并发窗口让人一次发出多条。
		const result = await env.DB.prepare(
			'INSERT INTO messages (id, chat_id, sender_id, kind, body, created_at) ' +
			'SELECT ?, ?, ?, ?, ?, ? ' +
			'WHERE (SELECT COUNT(*) FROM messages WHERE chat_id = ? AND sender_id = ? AND created_at > ? AND deleted = 0) < 1'
		).bind(id, chatId, user.id, kind, text, now, chatId, user.id, now - 24 * 60 * 60 * 1000).run();
		if (!result.meta || !result.meta.changes) {
			return { error: 'daily_limit', status: 403 };
		}
	} else {
		await env.DB.prepare(
			'INSERT INTO messages (id, chat_id, sender_id, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?)'
		).bind(id, chatId, user.id, kind, text, now).run();
	}
	const message = {
		id, chatId, senderId: user.id, senderName: user.display_name,
		senderHandle: user.handle, kind, body: text, createdAt: now
	};
	await pushToChatMembers(env, chatId, { type: 'message', chatId, message });
	return { message, status: 201 };
}

async function chatDetail(env, chatId, user) {
	// chat 与成员互不依赖，先并行；随后好友/已读也只再等一轮。
	const [chat, rows] = await Promise.all([
		env.DB.prepare('SELECT id, type, title, created_by, created_at, group_handle FROM chats WHERE id = ?')
			.bind(chatId).first(),
		env.DB.prepare(
			"SELECT u.id AS id, u.handle AS handle, u.display_name AS display_name, COALESCE(p.avatar_file_id, '') AS avatar, " +
			'cm.role AS role, cm.joined_at AS joinedAt, COALESCE(cr.last_read_at, 0) AS readAt ' +
			'FROM chat_members cm JOIN users u ON u.id = cm.user_id ' +
			'LEFT JOIN profiles p ON p.user_id = u.id ' +
			'LEFT JOIN chat_reads cr ON cr.chat_id = cm.chat_id AND cr.user_id = cm.user_id ' +
			'WHERE cm.chat_id = ? ORDER BY cm.joined_at'
		).bind(chatId).all()
	]);
	if (!chat) return null;
	const members = rows.results || [];
	const peer = chat.type === 'direct' ? members.find((member) => member.id !== user.id) || null : null;
	let friend = true;
	let peerReadAt = 0;
	if (chat.type === 'direct' && peer) {
		const [isFriend, read] = await Promise.all([
			areFriends(env, user.id, peer.id),
			env.DB.prepare('SELECT last_read_at FROM chat_reads WHERE chat_id = ? AND user_id = ?')
				.bind(chat.id, peer.id).first()
		]);
		friend = Boolean(isFriend);
		peerReadAt = Number(read && read.last_read_at) || 0;
	}
	return {
		id: chat.id,
		type: chat.type,
		title: chat.type === 'direct' ? (peer && (peer.display_name || peer.handle)) || 'Direct chat' : chat.title,
		createdBy: chat.created_by,
		createdAt: chat.created_at,
		peer,
		friend,
		peerReadAt,
		joinable: chat.type === 'group',
		groupId: chat.type === 'group' ? (chat.group_handle || '') : '',
		members
	};
}

async function searchGroups(env, user, query) {
	const q = String(query || '').trim().toLowerCase();
	if (!q) return [];
	const escaped = q.replace(/[\\%_]/g, '\\$&');
	const rows = await env.DB.prepare(
		'SELECT c.id, c.title, c.group_handle, c.created_at, ' +
		'(SELECT COUNT(*) FROM chat_members m WHERE m.chat_id = c.id) AS members, ' +
		'EXISTS(SELECT 1 FROM chat_members m WHERE m.chat_id = c.id AND m.user_id = ?) AS joined ' +
		"FROM chats c WHERE c.type = 'group' AND (c.group_handle LIKE ? ESCAPE '\\' OR c.title LIKE ? ESCAPE '\\') " +
		'ORDER BY c.created_at DESC LIMIT 20'
	).bind(user.id, `%${escaped}%`, `%${escaped}%`).all();
	return (rows.results || []).map((row) => ({
		id: row.id,
		groupId: row.group_handle || '',
		title: row.title,
		members: Number(row.members) || 0,
		joined: Boolean(row.joined)
	}));
}

async function joinGroup(env, user, body) {
	const raw = String((body && body.id) || '').trim().toLowerCase();
	let chat = null;
	if (/^[0-9a-f-]{36}$/.test(raw)) {
		// 兼容旧链接：内部 UUID 仍可加入
		chat = await env.DB.prepare("SELECT id FROM chats WHERE id = ? AND type = 'group'").bind(raw).first();
	} else {
		const groupHandle = normalizeGroupId(raw);
		if (!groupHandle) return { error: 'group id must start with room', status: 400 };
		chat = await env.DB.prepare("SELECT id FROM chats WHERE group_handle = ? AND type = 'group'").bind(groupHandle).first();
	}
	if (!chat) return { error: 'group not found', status: 404 };
	const id = chat.id;
	const existing = await membership(env, id, user.id);
	if (!existing) {
		await env.DB.prepare(
			'INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
		).bind(id, user.id, 'member', Date.now()).run();
		await pushToChatMembers(env, id, { type: 'update', chatId: id });
	}
	return { chat: await chatSummary(env, id, user.id), status: 200, joined: !existing };
}

export async function handleChats(request, env, url, user) {
	if (!env.DB) return json({ error: 'accounts are not configured' }, 503);
	try {
		if (url.pathname === '/api/chats/discover' && request.method === 'GET') {
			return json({ groups: await searchGroups(env, user, url.searchParams.get('q')) });
		}

		if (url.pathname === '/api/chats/join' && request.method === 'POST') {
			const body = await request.json().catch(() => null);
			const result = await joinGroup(env, user, body);
			if (result.error) return json({ error: result.error }, result.status);
			return json({ chat: result.chat, joined: result.joined }, result.status);
		}

		const parts = url.pathname.split('/').filter(Boolean); // api/chats/...
		const chatId = parts[2] || '';

		if (parts.length === 2) {
			if (request.method === 'GET') return json({ chats: await listChats(env, user) });
			if (request.method === 'POST') {
				const body = await request.json().catch(() => null);
				if (!body) return json({ error: 'bad body' }, 400);
				const result = body.type === 'group'
					? await createGroup(env, user, body)
					: await createDirect(env, user, body);
				if (result.error) return json({ error: result.error }, result.status);
				return json({ chat: result.chat }, result.status);
			}
			return json({ error: 'method not allowed' }, 405);
		}

		if (parts.length === 3) {
			const member = await membership(env, chatId, user.id);
			if (!member) return json({ error: 'not a member' }, 403);
			if (request.method === 'GET') {
				const chat = await chatDetail(env, chatId, user);
				return chat ? json({ chat }) : json({ error: 'not found' }, 404);
			}
			if (request.method === 'PATCH') {
				const body = await request.json().catch(() => null);
				if (!body || typeof body !== 'object') return json({ error: 'bad body' }, 400);
				const hasTitle = Object.prototype.hasOwnProperty.call(body, 'title');
				const hasGroupId = Object.prototype.hasOwnProperty.call(body, 'group_id');
				if (!hasTitle && !hasGroupId) return json({ error: 'nothing to update' }, 400);
				if (member.role !== 'owner' && member.role !== 'admin') return json({ error: 'forbidden' }, 403);
				if (hasGroupId && member.role !== 'owner') return json({ error: 'only the owner can rename the group id' }, 403);

				const current = await env.DB.prepare('SELECT type, title, group_handle FROM chats WHERE id = ?')
					.bind(chatId).first();
				if (!current || current.type !== 'group') return json({ error: 'not found' }, 404);

				let title = null;
				if (hasTitle) {
					title = normalizeTitle(body.title);
					if (!title) return json({ error: 'title must be 1-64 characters' }, 400);
				}
				let groupHandle = null;
				if (hasGroupId) {
					groupHandle = normalizeGroupId(body.group_id);
					if (!groupHandle) return json({ error: 'group id must be room + 3-28 chars' }, 400);
					if (groupHandle !== (current.group_handle || '')) {
						const taken = await env.DB.prepare('SELECT id FROM chats WHERE group_handle = ? AND id <> ?')
							.bind(groupHandle, chatId).first();
						if (taken) return json({ error: 'group id already taken' }, 409);
					}
				}

				try {
					if (title !== null) {
						await env.DB.prepare("UPDATE chats SET title = ? WHERE id = ? AND type = 'group'")
							.bind(title, chatId).run();
					}
					if (groupHandle !== null) {
						await env.DB.prepare("UPDATE chats SET group_handle = ? WHERE id = ? AND type = 'group'")
							.bind(groupHandle, chatId).run();
					}
				} catch (error) {
					if (/UNIQUE/i.test(String(error && error.message))) return json({ error: 'group id already taken' }, 409);
					throw error;
				}
				await pushToChatMembers(env, chatId, { type: 'update', chatId });
				return json({ ok: true });
			}
			return json({ error: 'method not allowed' }, 405);
		}

		if (parts.length === 4 && parts[3] === 'read') {
			if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
			const member = await membership(env, chatId, user.id);
			if (!member) return json({ error: 'not a member' }, 403);
			const body = await request.json().catch(() => null);
			const at = Number(body && body.at);
			if (!Number.isFinite(at) || at <= 0) return json({ error: 'bad read position' }, 400);
			const position = Math.min(Math.floor(at), Date.now() + 60 * 1000);
			await env.DB.prepare(
				'INSERT INTO chat_reads (chat_id, user_id, last_read_at) VALUES (?, ?, ?) ' +
				'ON CONFLICT(chat_id, user_id) DO UPDATE SET last_read_at = MAX(chat_reads.last_read_at, excluded.last_read_at)'
			).bind(chatId, user.id, position).run();
			await pushToChatMembers(env, chatId, { type: 'read', chatId, userId: user.id, at: position });
			return json({ ok: true, at: position });
		}

		if (parts.length === 4 && parts[3] === 'messages') {
			const member = await membership(env, chatId, user.id);
			if (!member) return json({ error: 'not a member' }, 403);
			if (request.method === 'GET') {
				const before = Number(url.searchParams.get('before')) || Date.now() + 1;
				const after = Number(url.searchParams.get('after')) || 0;
				const beforeId = String(url.searchParams.get('beforeId') || '').slice(0, 64);
				const afterId = String(url.searchParams.get('afterId') || '').slice(0, 64);
				const limit = clampLimit(url.searchParams.get('limit'));
				const result = await listMessages(env, chatId, before, after, limit, beforeId, afterId);
				return json(result);
			}
			if (request.method === 'POST') {
				const body = await request.json().catch(() => null);
				const result = await sendMessage(env, chatId, user, body, request);
				if (result.error) return json({ error: result.error }, result.status);
				return json({ message: result.message }, result.status);
			}
			return json({ error: 'method not allowed' }, 405);
		}

		if (parts.length === 5 && parts[3] === 'messages') {
			if (request.method !== 'DELETE') return json({ error: 'method not allowed' }, 405);
			const member = await membership(env, chatId, user.id);
			if (!member) return json({ error: 'not a member' }, 403);
			const messageId = parts[4];
			if (!/^[0-9a-f-]{36}$/i.test(messageId)) return json({ error: 'not found' }, 404);
			const message = await env.DB.prepare(
				'SELECT sender_id FROM messages WHERE id = ? AND chat_id = ? AND deleted = 0'
			).bind(messageId, chatId).first();
			if (!message) return json({ error: 'not found' }, 404);
			const canModerate = member.role === 'owner' || member.role === 'admin';
			if (message.sender_id !== user.id && !canModerate) return json({ error: 'forbidden' }, 403);
			await env.DB.prepare('UPDATE messages SET deleted = 1 WHERE id = ? AND chat_id = ?')
				.bind(messageId, chatId).run();
			await pushToChatMembers(env, chatId, { type: 'message-delete', chatId, messageId });
			return json({ ok: true });
		}

		if (parts.length === 4 && parts[3] === 'members') {
			if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
			const member = await membership(env, chatId, user.id);
			if (!member || (member.role !== 'owner' && member.role !== 'admin')) {
				return json({ error: 'forbidden' }, 403);
			}
			const body = await request.json().catch(() => null);
			const target = String(body && body.user_id || '');
			if (!target) return json({ error: 'missing user_id' }, 400);
			const exists = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(target).first();
			if (!exists) return json({ error: 'user not found' }, 404);
			await env.DB.prepare(
				'INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
			).bind(chatId, target, 'member', Date.now()).run();
			await pushToChatMembers(env, chatId, { type: 'update', chatId });
			return json({ ok: true });
		}

		if (parts.length === 5 && parts[3] === 'members') {
			if (request.method !== 'DELETE') return json({ error: 'method not allowed' }, 405);
			const member = await membership(env, chatId, user.id);
			if (!member) return json({ error: 'not a member' }, 403);
			const target = parts[4];
			if (target === user.id && member.role === 'owner') {
				return json({ error: 'owner cannot leave the group' }, 400);
			}
			if (target !== user.id && member.role !== 'owner' && member.role !== 'admin') {
				return json({ error: 'forbidden' }, 403);
			}
			const targetMember = await membership(env, chatId, target);
			if (targetMember && targetMember.role === 'owner' && target !== user.id) {
				return json({ error: 'cannot remove the owner' }, 403);
			}
			await env.DB.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').bind(chatId, target).run();
			await pushToChatMembers(env, chatId, { type: 'update', chatId });
			return json({ ok: true });
		}

		return json({ error: 'not found' }, 404);
	} catch (error) {
		console.error('[chats]', error && (error.stack || error.message));
		return json({ error: 'server error' }, 500);
	}
}
