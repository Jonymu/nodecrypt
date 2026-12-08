// Skylark Worker 入口 / Worker entry
//
// 只保留账号模式：认证、会话/群/消息、好友、文件、链接预览、实时推送、
// Secret Chat 与通话信令。旧房间模式（rooms/SFU/K-Vault/history）已删除，
// 本地参考见仓库外的 skylark-legacy-reference/。

import { handleUnfurl } from './unfurl.js';
import { handleAuth, requireUser } from './auth.js';
import { handleChats } from './chats.js';
import { handleFiles } from './files.js';
import { handleSfu } from './sfu.js';
import { handleCalls } from './calls.js';
import { handleHealth } from './health.js';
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
	async fetch(request, env, ctx) {
		const url = new URL(request.url);

		// WebSocket 只允许 Secret Chat / 通话信令与普通消息推送
		if (request.headers.get('Upgrade') === 'websocket') {
			if (url.pathname === '/api/secret/ws' || url.pathname === '/api/chat/ws') {
				const id = env.CHAT_ROOM.idFromName('skylark-room');
				return env.CHAT_ROOM.get(id).fetch(request);
			}
			return new Response('not found', { status: 404 });
		}

		// 健康检查：部署后确认 D1 迁移是否已跑（不返回用户数据）
		if (url.pathname === '/api/health') return handleHealth(env);

		// 链接预览：抓取目标网页的 OpenGraph 信息
		if (url.pathname === '/api/unfurl') {
			return handleUnfurl(request, env, ctx);
		}

		// 账号：注册 / 登录 / 会话
		if (url.pathname.startsWith('/api/auth/')) {
			return handleAuth(request, env, url);
		}

		// 1:1 通话 ICE 配置（STUN / 可选 TURN，凭证只在 Worker）
		if (url.pathname === '/api/calls/config') {
			const user = await requireUser(request, env);
			if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
			return handleCalls(request, env, url, user);
		}

		// Cloudflare Realtime SFU 代理（需要登录；密钥只在 Worker）
		if (url.pathname === '/api/sfu' || url.pathname.startsWith('/api/sfu/')) {
			const user = await requireUser(request, env);
			if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
			return handleSfu(request, env, url, user);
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
		this.groupCalls = {};
	}

	// 普通消息实时推送：每个用户可以有多个在线 socket
	handleChatSession(connection, user) {
		const uid = String(user.id);
		connection.accept();
		if (!this.chatSockets[uid]) this.chatSockets[uid] = new Set();
		this.chatSockets[uid].add(connection);
		const send = (payload) => {
			try { connection.send(JSON.stringify(payload)); } catch (error) { /* ignore */ }
		};
		connection.addEventListener('message', (event) => {
			if (event.data === 'ping') {
				try { connection.send('pong'); } catch (error) { /* ignore */ }
				return;
			}
			if (typeof event.data !== 'string' || event.data.length > 64 * 1024) return;
			let data = null;
			try { data = JSON.parse(event.data); } catch (error) { return; }
			if (!data || typeof data.type !== 'string') return;
			if (data.type.startsWith('group-call-')) {
				this.handleGroupCallSignal(connection, user, data, send).catch((error) => {
					console.warn('[group-call] signal failed', error && (error.message || error));
				});
			}
		});
		connection.addEventListener('close', () => {
			const set = this.chatSockets[uid];
			if (set) {
				set.delete(connection);
				if (!set.size) delete this.chatSockets[uid];
			}
			this.removeGroupCallSocket(connection, uid);
		});
	}

	peerPayload(peer) {
		return {
			uid: peer.uid,
			handle: peer.handle,
			name: peer.name,
			avatar: peer.avatar || '',
			video: Boolean(peer.video),
			sfuSessionId: peer.sfuSessionId || '',
			tracks: peer.tracks || []
		};
	}

	sendToUser(uid, payload) {
		const sockets = this.chatSockets[String(uid)];
		if (!sockets) return 0;
		let sent = 0;
		for (const socket of sockets) {
			try { socket.send(JSON.stringify(payload)); sent += 1; } catch (error) { /* ignore */ }
		}
		return sent;
	}

	broadcastGroupCall(call, payload, exceptUid = '') {
		for (const peer of call.participants.values()) {
			if (String(peer.uid) === String(exceptUid)) continue;
			try { peer.connection.send(JSON.stringify(payload)); } catch (error) { /* ignore */ }
		}
	}

	async notifyGroupCallStarted(call, chatId, from) {
		try {
			const rows = await this.env.DB.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').bind(chatId).all();
			const payload = { type: 'group-call-started', chatId, callId: call.callId, from };
			for (const row of rows.results || []) {
				if (call.participants.has(String(row.user_id))) continue;
				this.sendToUser(row.user_id, payload);
			}
		} catch (error) {
			console.warn('[group-call] notify failed', error && (error.message || error));
		}
	}

	async handleGroupCallSignal(connection, user, data, send) {
		const uid = String(user.id);
		const chatId = String(data.chatId || '');
		if (!chatId || chatId.length > 64) return send({ type: 'group-call-error', code: 'bad_chat' });
		let member = null;
		try {
			member = await this.env.DB.prepare('SELECT 1 AS ok FROM chat_members WHERE chat_id = ? AND user_id = ?')
				.bind(chatId, uid).first();
		} catch (error) {
			member = null;
		}
		if (!member) return send({ type: 'group-call-error', code: 'forbidden', chatId });

		if (data.type === 'group-call-join') {
			let call = this.groupCalls[chatId];
			const isFirst = !call || !call.participants.size;
			if (!call) {
				call = { callId: String(data.callId || crypto.randomUUID()), participants: new Map(), createdAt: Date.now() };
				this.groupCalls[chatId] = call;
			}
			const existing = call.participants.get(uid);
			const peer = {
				uid,
				handle: user.handle,
				name: user.display_name,
				avatar: user.avatar || '',
				video: Boolean(data.video),
				connection,
				sfuSessionId: existing ? existing.sfuSessionId : '',
				tracks: existing ? existing.tracks : []
			};
			call.participants.set(uid, peer);
			const peers = Array.from(call.participants.values())
				.filter((item) => item.uid !== uid)
				.map((item) => this.peerPayload(item));
			send({
				type: 'group-call-joined',
				chatId,
				callId: call.callId,
				self: this.peerPayload(peer),
				peers
			});
			this.broadcastGroupCall(call, {
				type: 'group-call-peer-joined',
				chatId,
				callId: call.callId,
				peer: this.peerPayload(peer)
			}, uid);
			if (isFirst) await this.notifyGroupCallStarted(call, chatId, this.peerPayload(peer));
			return;
		}

		const call = this.groupCalls[chatId];
		if (!call) return send({ type: 'group-call-error', code: 'not_in_call', chatId });
		if (data.callId && String(data.callId) !== call.callId) {
			return send({ type: 'group-call-error', code: 'call_changed', chatId });
		}
		const peer = call.participants.get(uid);
		if (!peer) return send({ type: 'group-call-error', code: 'not_in_call', chatId });

		if (data.type === 'group-call-tracks') {
			const sessionId = String(data.sfuSessionId || '');
			if (!/^[A-Za-z0-9_-]{8,128}$/.test(sessionId)) {
				return send({ type: 'group-call-error', code: 'bad_session', chatId });
			}
			const tracks = Array.isArray(data.tracks) ? data.tracks.slice(0, 8).filter((track) => (
				track && typeof track.trackName === 'string' && track.trackName.length <= 120
			)).map((track) => ({
				mid: track.mid ? String(track.mid).slice(0, 40) : '',
				trackName: String(track.trackName).slice(0, 120),
				kind: track.kind === 'video' ? 'video' : 'audio'
			})) : [];
			peer.sfuSessionId = sessionId;
			peer.tracks = tracks;
			this.broadcastGroupCall(call, {
				type: 'group-call-tracks',
				chatId,
				callId: call.callId,
				peer: this.peerPayload(peer),
				sfuSessionId: sessionId,
				tracks
			}, uid);
			return;
		}

		if (data.type === 'group-call-leave') {
			call.participants.delete(uid);
			this.broadcastGroupCall(call, {
				type: 'group-call-peer-left',
				chatId,
				callId: call.callId,
				uid
			});
			if (!call.participants.size) delete this.groupCalls[chatId];
		}
	}

	removeGroupCallSocket(connection, uid) {
		for (const [chatId, call] of Object.entries(this.groupCalls)) {
			const peer = call.participants.get(uid);
			if (!peer || peer.connection !== connection) continue;
			call.participants.delete(uid);
			this.broadcastGroupCall(call, {
				type: 'group-call-peer-left',
				chatId,
				callId: call.callId,
				uid
			});
			if (!call.participants.size) delete this.groupCalls[chatId];
		}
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
			this.handleChatSession(server, user);
			return new Response(null, { status: 101, webSocket: client });
		}

		if (url.pathname === '/internal/push') {
			return this.handlePush(request);
		}

		return new Response('not found', { status: 404 });
	}
}
