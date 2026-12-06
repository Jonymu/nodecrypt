// 用户搜索与资料 / User search and profile
//
// 搜索按唯一 ID 模糊匹配；返回好友关系状态，前端据此显示“加好友/已申请/接受”。

import { normalizeDisplayName } from './auth.js';

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

const USER_COLUMNS =
	'u.id AS id, u.handle AS handle, u.display_name AS display_name, COALESCE(p.avatar_file_id, \'\') AS avatar';

export function friendState(outgoing, incoming) {
	if (outgoing === 'accepted') return 'friend';
	if (outgoing === 'pending') return 'outgoing';
	if (incoming === 'pending') return 'incoming';
	return 'none';
}

export async function searchUsers(env, user, query) {
	const escaped = query.replace(/[\\%_]/g, '\\$&');
	const rows = await env.DB.prepare(
		'SELECT ' + USER_COLUMNS + ', ' +
		"(SELECT status FROM friendships f WHERE f.user_id = ? AND f.peer_id = u.id) AS outgoing, " +
		"(SELECT status FROM friendships f WHERE f.user_id = u.id AND f.peer_id = ?) AS incoming " +
		'FROM users u LEFT JOIN profiles p ON p.user_id = u.id ' +
		"WHERE u.handle_lower LIKE ? ESCAPE '\\' AND u.id <> ? " +
		'ORDER BY u.handle_lower LIMIT 20'
	).bind(user.id, user.id, `%${escaped}%`, user.id).all();
	const seen = new Set();
	const users = [];
	for (const row of rows.results || []) {
		if (seen.has(row.id)) continue;
		seen.add(row.id);
		users.push({
			id: row.id,
			handle: row.handle,
			display_name: row.display_name,
			avatar: row.avatar || '',
			state: friendState(row.outgoing, row.incoming)
		});
	}
	return users;
}

async function search(request, env, url, user) {
	const query = String(url.searchParams.get('q') || '').trim().toLowerCase();
	if (query.length < 1) return json({ users: [] });
	return json({ users: await searchUsers(env, user, query) });
}

async function updateMe(request, env, user) {
	const body = await request.json().catch(() => null);
	if (!body) return json({ error: 'bad body' }, 400);
	const updates = [];
	const values = [];

	if ('display_name' in body) {
		const name = normalizeDisplayName(body.display_name);
		if (!name) return json({ error: 'name must be 1-32 characters' }, 400);
		updates.push('display_name = ?');
		values.push(name);
	}

	if ('avatar_file_id' in body) {
		const fileId = String(body.avatar_file_id || '').trim();
		if (fileId) {
			if (!/^[0-9a-f-]{36}$/i.test(fileId)) return json({ error: 'bad avatar' }, 400);
			const file = await env.DB.prepare('SELECT owner_id, mime FROM files WHERE id = ?').bind(fileId).first();
			if (!file) return json({ error: 'avatar file not found' }, 404);
			if (file.owner_id !== user.id) return json({ error: 'not your file' }, 403);
			if (file.mime && !/^image\//i.test(file.mime)) return json({ error: 'avatar must be an image' }, 400);
		}
		await env.DB.prepare(
			'INSERT INTO profiles (user_id, avatar_file_id, updated_at) VALUES (?, ?, ?) ' +
			'ON CONFLICT(user_id) DO UPDATE SET avatar_file_id = excluded.avatar_file_id, updated_at = excluded.updated_at'
		).bind(user.id, fileId, Date.now()).run();
	}

	if (updates.length) {
		values.push(user.id);
		await env.DB.prepare('UPDATE users SET ' + updates.join(', ') + ' WHERE id = ?').bind(...values).run();
	}

	const fresh = await env.DB.prepare(
		'SELECT ' + USER_COLUMNS + ' FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?'
	).bind(user.id).first();
	return json({ user: fresh });
}

export async function handleUsers(request, env, url, user) {
	if (!env.DB) return json({ error: 'accounts are not configured' }, 503);
	try {
		if (url.pathname === '/api/users/search' && request.method === 'GET') {
			return await search(request, env, url, user);
		}
		if (url.pathname === '/api/users/me' && request.method === 'PATCH') {
			return await updateMe(request, env, user);
		}
		return json({ error: 'not found' }, 404);
	} catch (error) {
		console.error('[users]', error && (error.stack || error.message));
		return json({ error: 'server error' }, 500);
	}
}
