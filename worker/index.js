// Skylark Worker 入口 / Worker entry
//
// 只保留账号模式：认证、会话/群/消息、好友、文件、链接预览、实时推送、
// Secret Chat 与通话信令。旧房间模式（rooms/SFU/K-Vault/history）已删除，
// 本地参考见仓库外的 skylark-legacy-reference/。

import { handleUnfurl } from './unfurl.js';
import { handleAuth, requireUser } from './auth.js';
import { handleChats } from './chats.js';
import { handleFiles } from './files.js';
import { handleUsers } from './users.js';
import { areFriends, handleFriends } from './friends.js';

function jsonResponse(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'no-store'
		}
	});
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);

		// WebSocket 只允许 Secret Chat / 通话信令与普通消息推送
		if (request.headers.get('Upgrade') === 'websocket') {
			if (url.pathname === '/api/secret/ws' || url.pathname === '/api/chat/ws') {
				const id = env.CHAT_ROOM.idFromName('skylark-room');
				return env.CHAT_ROOM.get(id).fetch(request);
			}
			return new Response('not found', { status: 404 });
		}

		// 链接预览：抓取目标网页的 OpenGraph 信息
		if (url.pathname === '/api/unfurl') {
			return handleUnfurl(request);
		}

		// 账号：注册 / 登录 / 会话
		if (url.pathname.startsWith('/api/auth/')) {
			return handleAuth(request, env, url);
		}

		// 文件上传/下载（需要登录）
		if (url.pathname === '/api/files' || url.pathname.startsWith('/api/files/')) {
			const user = await requireUser(request, env);
			if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
			return handleFiles(request, env, url, user);
		}

		// 用户搜索 / 资料（需要登录）
		if (url.pathname === '/api/users/search' || url.pathname === '/api/users/me') {
			const user = await requireUser(request, env);
			if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
			return handleUsers(request, env, url, user);
		}

		// 好友关系（需要登录）
		if (url.pathname === '/api/friends' || url.pathname.startsWith('/api/friends/')) {
			const user = await requireUser(request, env);
			if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
			return handleFriends(request, env, url, user);
		}

		// 会话 / 群 / 消息（需要登录）
		if (url.pathname === '/api/chats' || url.pathname.startsWith('/api/chats/')) {
			const user = await requireUser(request, env);
			if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
			return handleChats(request, env, url, user);
		}

		if (url.pathname.startsWith('/api/')) {
			return jsonResponse({ error: 'not found' }, 404);
		}

		// 其余交给静态资源（SPA fallback）
		return env.ASSETS.fetch(request);
	}
};

export class ChatRoom {
	constructor(state, env) {
		this.env = env;
		this.secretSockets = {};
		this.chatSockets = {};
	}

	// 普通消息实时推送：每个用户可以有多个在线 socket
	handleChatSession(connection, uid) {
		connection.accept();
		if (!this.chatSockets[uid]) this.chatSockets[uid] = new Set();
		this.chatSockets[uid].add(connection);
		connection.addEventListener('message', (event) => {
			if (event.data === 'ping') {
				try { connection.send('pong'); } catch (error) { /* ignore */ }
			}
		});
		connection.addEventListener('close', () => {
			const set = this.chatSockets[uid];
			if (set) {
				set.delete(connection);
				if (!set.size) delete this.chatSockets[uid];
			}
		});
	}

	async handlePush(request) {
		const body = await request.json().catch(() => null);
		if (!body || !Array.isArray(body.userIds) || typeof body.payload !== 'object' || body.payload === null) {
			return jsonResponse({ error: 'bad body' }, 400);
		}
		const payload = JSON.stringify(body.payload);
		let sent = 0;
		for (const uid of body.userIds) {
			const set = this.chatSockets[String(uid)];
			if (!set) continue;
			for (const connection of set) {
				try { connection.send(payload); sent += 1; } catch (error) { /* ignore */ }
			}
		}
		return jsonResponse({ ok: true, sent });
	}

	// Secret Chat / 通话信令转发：只做在线转发，不落库、不持久化
	handleSecretSession(connection, uid, handle, name) {
		connection.accept();
		if (!this.secretSockets[uid]) this.secretSockets[uid] = new Set();
		this.secretSockets[uid].add(connection);

		const send = (payload) => {
			try { connection.send(JSON.stringify(payload)); } catch (error) { /* ignore */ }
		};

		connection.addEventListener('message', async (event) => {
			if (typeof event.data !== 'string' || event.data.length > 128 * 1024) return;
			let data = null;
			try { data = JSON.parse(event.data); } catch (error) { return; }
			if (!data || typeof data.type !== 'string') return;
			if (data.type === 'ping') { send({ type: 'pong' }); return; }

			const to = String(data.to || '');
			if (!to || to === uid) return;

			// 语音/视频通话要求双方已是好友
			if (data.type.startsWith('call-')) {
				let allowed = false;
				try { allowed = await areFriends(this.env, uid, to); } catch (error) { allowed = false; }
				if (!allowed) {
					send({ type: 'call-error', code: 'friend_required' });
					return;
				}
			}

			const envelope = { ...data, from: uid, fromHandle: handle, fromName: name };
			const targets = this.secretSockets[to];
			if (targets && targets.size > 0) {
				for (const socket of targets) {
					try { socket.send(JSON.stringify(envelope)); } catch (error) { /* ignore */ }
				}
			} else if (data.type === 'offer' || data.type === 'message') {
				send({ type: 'error', code: 'offline', sessionId: data.sessionId || null });
			} else if (data.type.startsWith('call-')) {
				send({ type: 'call-error', code: 'offline' });
			}
		});

		connection.addEventListener('close', () => {
			const set = this.secretSockets[uid];
			if (set) {
				set.delete(connection);
				if (!set.size) delete this.secretSockets[uid];
			}
		});
	}

	async fetch(request) {
		const url = new URL(request.url);
		if (url.pathname === '/api/secret/ws') {
			const user = await requireUser(request, this.env);
			if (!user) return new Response('unauthorized', { status: 401 });
			const webSocketPair = new WebSocketPair();
			const [client, server] = Object.values(webSocketPair);
			this.handleSecretSession(server, user.id, user.handle, user.display_name);
			return new Response(null, { status: 101, webSocket: client });
		}

		if (url.pathname === '/api/chat/ws') {
			const user = await requireUser(request, this.env);
			if (!user) return new Response('unauthorized', { status: 401 });
			const webSocketPair = new WebSocketPair();
			const [client, server] = Object.values(webSocketPair);
			this.handleChatSession(server, user.id);
			return new Response(null, { status: 101, webSocket: client });
		}

		if (url.pathname === '/internal/push') {
			return this.handlePush(request);
		}

		return new Response('not found', { status: 404 });
	}
}
