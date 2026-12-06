// 好友 / Friends
//
// 关系存在 friendships 表：
//   pending  —— 只有申请方向的一行（user_id 发起，peer_id 接收）
//   accepted —— 双方各一行，查询任意方向都成立
// 加好友后可以发任意消息、文件和语音/视频通话；非好友 1:1 每天只能发一条文字。

import { normalizeHandle } from './auth.js';
import { pushToUsers } from './push.js';

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

const USER_COLUMNS =
	'u.id AS id, u.handle AS handle, u.display_name AS display_name, COALESCE(p.avatar_file_id, \'\') AS avatar';

export async function areFriends(env, userId, peerId) {
	if (!userId || !peerId || userId === peerId) return false;
	const row = await env.DB.prepare(
		"SELECT 1 AS ok FROM friendships WHERE user_id = ? AND peer_id = ? AND status = 'accepted'"
	).bind(userId, peerId).first();
	return Boolean(row);
}

// 批量查好友，聊天列表用，避免每个会话一次查询
export async function friendIdSet(env, userId) {
	const rows = await env.DB.prepare(
		"SELECT peer_id FROM friendships WHERE user_id = ? AND status = 'accepted'"
	).bind(userId).all();
	return new Set((rows.results || []).map((row) => row.peer_id));
}

async function listFriends(env, user) {
	const rows = await env.DB.prepare(
		'SELECT ' + USER_COLUMNS + ' FROM friendships f ' +
		'JOIN users u ON u.id = f.peer_id ' +
		'LEFT JOIN profiles p ON p.user_id = u.id ' +
		"WHERE f.user_id = ? AND f.status = 'accepted' " +
		'ORDER BY u.display_name COLLATE NOCASE, u.handle'
	).bind(user.id).all();
	return rows.results || [];
}

async function listRequests(env, user) {
	const incoming = await env.DB.prepare(
		'SELECT ' + USER_COLUMNS + ', f.created_at AS createdAt FROM friendships f ' +
		'JOIN users u ON u.id = f.user_id ' +
		'LEFT JOIN profiles p ON p.user_id = u.id ' +
		"WHERE f.peer_id = ? AND f.status = 'pending' ORDER BY f.created_at DESC"
	).bind(user.id).all();
	const outgoing = await env.DB.prepare(
		'SELECT ' + USER_COLUMNS + ', f.created_at AS createdAt FROM friendships f ' +
		'JOIN users u ON u.id = f.peer_id ' +
		'LEFT JOIN profiles p ON p.user_id = u.id ' +
		"WHERE f.user_id = ? AND f.status = 'pending' ORDER BY f.created_at DESC"
	).bind(user.id).all();
	return { incoming: incoming.results || [], outgoing: outgoing.results || [] };
}

async function requestFriend(env, user, body) {
	const handle = normalizeHandle(body && body.handle);
	if (!handle) return { error: 'invalid ID', status: 400 };
	const peer = await env.DB.prepare('SELECT id, handle, display_name FROM users WHERE handle_lower = ?')
		.bind(handle.toLowerCase()).first();
	if (!peer) return { error: 'user not found', status: 404 };
	if (peer.id === user.id) return { error: 'cannot add yourself', status: 400 };

	const outgoing = await env.DB.prepare(
		'SELECT status FROM friendships WHERE user_id = ? AND peer_id = ?'
	).bind(user.id, peer.id).first();
	if (outgoing && outgoing.status === 'accepted') return { ok: true, already: true, status: 200 };

	const incoming = await env.DB.prepare(
		'SELECT status FROM friendships WHERE user_id = ? AND peer_id = ?'
	).bind(peer.id, user.id).first();
	const now = Date.now();

	// 对方已经申请过我：直接互加
	if (incoming && incoming.status === 'pending') {
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO friendships (user_id, peer_id, status, created_at, updated_at) VALUES (?, ?, 'accepted', ?, ?) " +
				"ON CONFLICT(user_id, peer_id) DO UPDATE SET status = 'accepted', updated_at = excluded.updated_at"
			).bind(peer.id, user.id, now, now),
			env.DB.prepare(
				"INSERT INTO friendships (user_id, peer_id, status, created_at, updated_at) VALUES (?, ?, 'accepted', ?, ?) " +
				"ON CONFLICT(user_id, peer_id) DO UPDATE SET status = 'accepted', updated_at = excluded.updated_at"
			).bind(user.id, peer.id, now, now)
		]);
		await pushToUsers(env, [peer.id, user.id], { type: 'friend', event: 'accepted' });
		return { ok: true, autoAccepted: true, status: 200 };
	}

	if (outgoing && outgoing.status === 'pending') return { ok: true, pending: true, status: 200 };

	await env.DB.prepare(
		"INSERT INTO friendships (user_id, peer_id, status, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?) " +
		"ON CONFLICT(user_id, peer_id) DO UPDATE SET status = 'pending', updated_at = excluded.updated_at"
	).bind(user.id, peer.id, now, now).run();
	await pushToUsers(env, [peer.id], { type: 'friend', event: 'request', from: user.id });
	return { ok: true, status: 201 };
}

async function acceptFriend(env, user, body) {
	const peerId = String(body && body.user_id || '').trim();
	if (!peerId) return { error: 'missing user_id', status: 400 };
	const pending = await env.DB.prepare(
		"SELECT 1 AS ok FROM friendships WHERE user_id = ? AND peer_id = ? AND status = 'pending'"
	).bind(peerId, user.id).first();
	if (!pending) return { error: 'no pending request', status: 404 };
	const now = Date.now();
	await env.DB.batch([
		env.DB.prepare(
			"INSERT INTO friendships (user_id, peer_id, status, created_at, updated_at) VALUES (?, ?, 'accepted', ?, ?) " +
			"ON CONFLICT(user_id, peer_id) DO UPDATE SET status = 'accepted', updated_at = excluded.updated_at"
		).bind(peerId, user.id, now, now),
		env.DB.prepare(
			"INSERT INTO friendships (user_id, peer_id, status, created_at, updated_at) VALUES (?, ?, 'accepted', ?, ?) " +
			"ON CONFLICT(user_id, peer_id) DO UPDATE SET status = 'accepted', updated_at = excluded.updated_at"
		).bind(user.id, peerId, now, now)
	]);
	await pushToUsers(env, [peerId], { type: 'friend', event: 'accepted' });
	return { ok: true, status: 200 };
}

async function removeFriend(env, user, body) {
	const peerId = String(body && body.user_id || '').trim();
	if (!peerId) return { error: 'missing user_id', status: 400 };
	await env.DB.batch([
		env.DB.prepare('DELETE FROM friendships WHERE user_id = ? AND peer_id = ?').bind(user.id, peerId),
		env.DB.prepare('DELETE FROM friendships WHERE user_id = ? AND peer_id = ?').bind(peerId, user.id)
	]);
	await pushToUsers(env, [peerId], { type: 'friend', event: 'removed' });
	return { ok: true, status: 200 };
}

export async function handleFriends(request, env, url, user) {
	if (!env.DB) return json({ error: 'accounts are not configured' }, 503);
	if (url.pathname !== '/api/friends' && url.pathname !== '/api/friends/requests' &&
		url.pathname !== '/api/friends/request' && url.pathname !== '/api/friends/accept' &&
		url.pathname !== '/api/friends/remove') {
		return json({ error: 'not found' }, 404);
	}
	try {
		if (url.pathname === '/api/friends' && request.method === 'GET') {
			return json({ friends: await listFriends(env, user) });
		}
		if (url.pathname === '/api/friends/requests' && request.method === 'GET') {
			return json(await listRequests(env, user));
		}
		if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
		const body = await request.json().catch(() => null);
		let result;
		if (url.pathname === '/api/friends/request') result = await requestFriend(env, user, body);
		else if (url.pathname === '/api/friends/accept') result = await acceptFriend(env, user, body);
		else result = await removeFriend(env, user, body);
		if (result.error) return json({ error: result.error }, result.status);
		return json(result, result.status);
	} catch (error) {
		console.error('[friends]', error && (error.stack || error.message));
		return json({ error: 'server error' }, 500);
	}
}
