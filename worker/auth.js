// 账号与会话 / Accounts and sessions
//
// 注册需要：唯一 ID（handle，登录/搜索/加好友都用它）+ 随意名称 + 密码。
// 密码 PBKDF2-SHA256 加盐哈希；会话 token 只存 SHA-256，客户端拿 httpOnly cookie。
// 绑定 DB（D1）才启用。

import { consumeRateLimit } from './rate-limit.js';

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100000; // Workers WebCrypto 上限 100000
const COOKIE = 'nc_session';
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 10;

function json(data, status = 200, headers = {}) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'no-store',
			...headers
		}
	});
}

function randomBytes(length) {
	return crypto.getRandomValues(new Uint8Array(length));
}

function b64(bytes) {
	return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function fromB64(value) {
	const binary = atob(value);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

function b64url(bytes) {
	return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(value) {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value))));
	return Array.from(digest).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 唯一 ID：3-32 位字母数字下划线，大小写不敏感
export function normalizeHandle(value) {
	const handle = String(value || '').trim();
	if (!/^[A-Za-z0-9_]{3,32}$/.test(handle)) return null;
	return handle;
}

// 显示名称：随意，1-32 字符，不参与唯一性
export function normalizeDisplayName(value) {
	const name = String(value || '').replace(/\s+/g, ' ').trim();
	if (name.length < 1 || name.length > 32) return null;
	if (/[\u0000-\u001f\u007f]/.test(name)) return null;
	return name;
}

export function validPassword(value) {
	return typeof value === 'string' && value.length >= 6 && value.length <= 128;
}

export async function hashPassword(password, salt) {
	const key = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(password),
		'PBKDF2',
		false,
		['deriveBits']
	);
	const bits = new Uint8Array(await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
		key,
		256
	));
	return b64(bits);
}

export async function verifyPassword(password, saltB64, hashB64) {
	const expected = fromB64(hashB64);
	const actual = fromB64(await hashPassword(password, fromB64(saltB64)));
	if (actual.length !== expected.length) return false;
	let diff = 0;
	for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
	return diff === 0;
}

function readCookie(request, name) {
	const header = request.headers.get('cookie') || '';
	for (const part of header.split(';')) {
		const index = part.indexOf('=');
		if (index < 0) continue;
		if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
	}
	return '';
}

function cookieHeader(token, maxAge, secure) {
	return `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}` + (secure ? '; Secure' : '');
}

async function createSession(env, userId, request) {
	const token = b64url(randomBytes(32));
	const now = Date.now();
	await env.DB.prepare(
		'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
	).bind(await sha256Hex(token), userId, now, now + SESSION_MS).run();
	const secure = new URL(request.url).protocol === 'https:';
	return { token, cookie: cookieHeader(token, Math.floor(SESSION_MS / 1000), secure) };
}

export async function requireUser(request, env) {
	if (!env || !env.DB) return null;
	const token = readCookie(request, COOKIE);
	if (!token) return null;
	const user = await env.DB.prepare(
		'SELECT u.id AS id, u.handle AS handle, u.display_name AS display_name, ' +
		"COALESCE(p.avatar_file_id, '') AS avatar " +
		'FROM sessions s JOIN users u ON u.id = s.user_id ' +
		'LEFT JOIN profiles p ON p.user_id = u.id ' +
		'WHERE s.token_hash = ? AND s.expires_at > ?'
	).bind(await sha256Hex(token), Date.now()).first();
	return user || null;
}

async function allowAuth(env, ip) {
	const result = await consumeRateLimit(env, 'auth:' + ip, RATE_LIMIT, RATE_WINDOW_MS);
	return result.allowed;
}

async function readJson(request) {
	try {
		return await request.json();
	} catch (error) {
		return null;
	}
}

async function register(request, env) {
	const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
	if (!(await allowAuth(env, ip))) return json({ error: 'too many attempts, try again later' }, 429);
	const body = await readJson(request);
	const handle = normalizeHandle(body && body.handle);
	if (!handle) return json({ error: 'ID must be 3-32 letters, numbers or underscores' }, 400);
	const displayName = normalizeDisplayName(body && body.display_name) || handle;
	if (!validPassword(body && body.password)) return json({ error: 'password must be 6-128 characters' }, 400);

	const lower = handle.toLowerCase();
	const existing = await env.DB.prepare('SELECT id FROM users WHERE handle_lower = ?').bind(lower).first();
	if (existing) return json({ error: 'this ID is already taken' }, 409);

	const salt = randomBytes(16);
	const hash = await hashPassword(body.password, salt);
	const id = crypto.randomUUID();
	const now = Date.now();
	try {
		await env.DB.prepare(
			'INSERT INTO users (id, handle, handle_lower, display_name, password_hash, password_salt, created_at) ' +
			'VALUES (?, ?, ?, ?, ?, ?, ?)'
		).bind(id, handle, lower, displayName, hash, b64(salt), now).run();
	} catch (error) {
		return json({ error: 'this ID is already taken' }, 409);
	}

	const session = await createSession(env, id, request);
	return json({ user: { id, handle, display_name: displayName, avatar: '' } }, 201, { 'set-cookie': session.cookie });
}

async function login(request, env) {
	const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
	if (!(await allowAuth(env, ip))) return json({ error: 'too many attempts, try again later' }, 429);
	const body = await readJson(request);
	const handle = normalizeHandle(body && body.handle);
	if (!body || !handle || typeof body.password !== 'string') return json({ error: 'bad credentials' }, 400);

	const user = await env.DB.prepare(
		'SELECT u.id, u.handle, u.display_name, u.password_hash, u.password_salt, ' +
		"COALESCE(p.avatar_file_id, '') AS avatar " +
		'FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.handle_lower = ?'
	).bind(handle.toLowerCase()).first();
	if (!user || !(await verifyPassword(body.password, user.password_salt, user.password_hash))) {
		return json({ error: 'wrong ID or password' }, 401);
	}

	// 登录时顺手清掉过期会话与老限流桶，避免两张表只增不减。
	const now = Date.now();
	await env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now).run();
	try {
		await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - 24 * 60 * 60 * 1000).run();
	} catch (error) {
		// 旧部署可能还没跑 rate-limits 迁移；登录不能被清理语句打挂。
	}
	const session = await createSession(env, user.id, request);
	return json({
		user: { id: user.id, handle: user.handle, display_name: user.display_name, avatar: user.avatar || '' }
	}, 200, { 'set-cookie': session.cookie });
}

async function changePassword(request, env, user) {
	const limited = await consumeRateLimit(env, 'password:' + user.id, 5, 60 * 1000);
	if (!limited.allowed) return json({ error: 'too many password attempts, try again later' }, 429);
	const body = await readJson(request);
	const current = body && typeof body.current_password === 'string' ? body.current_password : '';
	const next = body && typeof body.new_password === 'string' ? body.new_password : '';
	if (!validPassword(next)) return json({ error: 'new password must be 6-128 characters' }, 400);
	if (next === current) return json({ error: 'new password must be different' }, 400);

	const row = await env.DB.prepare(
		'SELECT password_hash, password_salt FROM users WHERE id = ?'
	).bind(user.id).first();
	if (!row || !(await verifyPassword(current, row.password_salt, row.password_hash))) {
		return json({ error: 'wrong password' }, 403);
	}

	const salt = randomBytes(16);
	const hash = await hashPassword(next, salt);
	const token = readCookie(request, COOKIE);
	const tokenHash = token ? await sha256Hex(token) : '';
	const other = await env.DB.prepare(
		'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND token_hash <> ?'
	).bind(user.id, tokenHash).first();
	await env.DB.batch([
		env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
			.bind(hash, b64(salt), user.id),
		env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?')
			.bind(user.id, tokenHash)
	]);
	return json({ ok: true, revoked: Number(other && other.n) || 0 });
}

async function logout(request, env) {
	const token = readCookie(request, COOKIE);
	if (token) {
		await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
	}
	return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', 0, new URL(request.url).protocol === 'https:') });
}

export async function handleAuth(request, env, url) {
	if (url.pathname === '/api/auth/status') {
		return json({ enabled: !!env.DB, registration: !!env.DB });
	}
	if (!env.DB) return json({ error: 'accounts are not configured' }, 503);

	try {
		if (url.pathname === '/api/auth/register' && request.method === 'POST') return await register(request, env);
		if (url.pathname === '/api/auth/login' && request.method === 'POST') return await login(request, env);
		if (url.pathname === '/api/auth/logout' && request.method === 'POST') return await logout(request, env);
		if (url.pathname === '/api/auth/password' && request.method === 'POST') {
			const user = await requireUser(request, env);
			if (!user) return json({ error: 'unauthorized' }, 401);
			return await changePassword(request, env, user);
		}
		if (url.pathname === '/api/auth/me' && request.method === 'GET') {
			const user = await requireUser(request, env);
			return user ? json({ user }) : json({ error: 'unauthorized' }, 401);
		}
		return json({ error: 'not found' }, 404);
	} catch (error) {
		console.error('[auth]', error && (error.stack || error.message));
		return json({ error: 'auth failed' }, 500);
	}
}
