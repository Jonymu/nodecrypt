// 1:1 Secret Chat 客户端 / 1:1 Secret Chat client
//
// 公钥经 /api/secret/ws 转发；消息只在内存里，刷新/退出即消失。
// 服务端不落库，本机也不写 localStorage。双方需要同时在线。

import {
	generateKeyPair, exportPublicKey, deriveSessionKey, importRawKey,
	encryptText, decryptText, fingerprint
} from './secretCrypto.mjs';

const LEGACY_KEY = 'nodecrypt_secret_v1';
const MAX_MESSAGES = 500;

let sessions = {};
const pending = new Map();
let socket = null;
let reconnectTimer = null;
let started = false;

// 只存内存：刷新、退出、关闭标签页后全部消失
function persist() { /* intentionally empty */ }

function trim(session) {
	if (session.messages.length > MAX_MESSAGES) {
		session.messages = session.messages.slice(-MAX_MESSAGES);
	}
}

function sendRaw(payload) {
	if (!socket || socket.readyState !== WebSocket.OPEN) {
		throw new Error('加密通道未连接，请稍后重试');
	}
	socket.send(JSON.stringify(payload));
}

function connect() {
	if (!started || (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING))) {
		return;
	}
	const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
	socket = new WebSocket(protocol + '//' + location.host + '/api/secret/ws');
	socket.addEventListener('open', () => {
		notify('secret:status', { connected: true });
	});
	socket.addEventListener('message', (event) => {
		handleMessage(event.data).catch((error) => console.warn('[secret] handle failed', error));
	});
	socket.addEventListener('close', () => {
		socket = null;
		notify('secret:status', { connected: false });
		if (started) {
			clearTimeout(reconnectTimer);
			reconnectTimer = setTimeout(connect, 3000);
		}
	});
}

async function handleMessage(raw) {
	let data = null;
	try {
		data = JSON.parse(raw);
	} catch (error) {
		return;
	}
	if (!data || typeof data.type !== 'string') return;
	if (data.type.startsWith('call-')) return notify('secret:signal', data);
	if (data.type === 'offer') return acceptOffer(data);
	if (data.type === 'answer') return acceptAnswer(data);
	if (data.type === 'message') return acceptMessage(data);
	if (data.type === 'error') {
		notify('secret:error', { code: data.code || 'error', sessionId: data.sessionId || null });
	}
}

async function acceptOffer(data) {
	if (!data.from || !data.sessionId || !data.publicKey) return;
	const pair = await generateKeyPair();
	const myPublic = await exportPublicKey(pair);
	const { rawKey } = await deriveSessionKey(pair.privateKey, data.publicKey, data.sessionId);
	const session = {
		peerId: data.from,
		peerHandle: data.fromHandle || '',
		peerName: data.fromName || data.fromHandle || '未知用户',
		sessionId: data.sessionId,
		key: rawKey,
		myPublic,
		peerPublic: data.publicKey,
		fingerprint: await fingerprint(myPublic, data.publicKey),
		status: 'ready',
		createdAt: Date.now(),
		messages: []
	};
	sessions[data.from] = session;
	persist();
	try {
		sendRaw({ type: 'answer', to: data.from, sessionId: data.sessionId, publicKey: myPublic });
	} catch (error) {
		/* 对方可能刚离线，会话仍保存在本机 */
	}
	notify('secret:session', { session, incoming: true });
}

async function acceptAnswer(data) {
	const entry = pending.get(data.sessionId);
	if (!entry || !data.publicKey) return;
	const session = sessions[entry.peer.id];
	if (!session) return;
	const { rawKey } = await deriveSessionKey(entry.privateKey, data.publicKey, data.sessionId);
	session.key = rawKey;
	session.peerPublic = data.publicKey;
	session.fingerprint = await fingerprint(session.myPublic, data.publicKey);
	session.status = 'ready';
	pending.delete(data.sessionId);
	persist();
	notify('secret:session', { session });
}

async function acceptMessage(data) {
	const session = sessions[data.from];
	if (!session || session.sessionId !== data.sessionId || !session.key) return;
	let text = '';
	try {
		text = await decryptText(await importRawKey(session.key), data.iv, data.ciphertext);
	} catch (error) {
		return;
	}
	session.messages.push({ id: crypto.randomUUID(), mine: false, text, ts: Date.now() });
	trim(session);
	persist();
	notify('secret:message', { session });
}

// 语音/视频通话复用同一条加密通道做信令；媒体走 WebRTC P2P
export function sendSecretSignal(payload) {
	sendRaw(payload);
}

export function initSecret() {
	if (started) return;
	started = true;
	sessions = {};
	pending.clear();
	try { localStorage.removeItem(LEGACY_KEY); } catch (error) { /* ignore */ }
	connect();
}

export function closeSecret() {
	started = false;
	sessions = {};
	pending.clear();
	clearTimeout(reconnectTimer);
	if (socket) {
		try { socket.close(); } catch (error) { /* ignore */ }
		socket = null;
	}
}

export function getSecretSessions() {
	return Object.values(sessions).sort((a, b) => {
		const aLast = a.messages.length ? a.messages[a.messages.length - 1].ts : a.createdAt;
		const bLast = b.messages.length ? b.messages[b.messages.length - 1].ts : b.createdAt;
		return bLast - aLast;
	});
}

export function getSecretSession(peerId) {
	return sessions[peerId] || null;
}

export async function startSecret(peer) {
	if (!peer || !peer.id) throw new Error('缺少用户');
	const existing = sessions[peer.id];
	if (existing && existing.status === 'ready') return existing;
	const pair = await generateKeyPair();
	const myPublic = await exportPublicKey(pair);
	const sessionId = crypto.randomUUID();
	pending.set(sessionId, { privateKey: pair.privateKey, peer });
	const session = {
		peerId: peer.id,
		peerHandle: peer.handle || '',
		peerName: peer.display_name || peer.handle || '未知用户',
		sessionId,
		key: null,
		myPublic,
		peerPublic: null,
		fingerprint: '',
		status: 'pending',
		createdAt: Date.now(),
		messages: []
	};
	sessions[peer.id] = session;
	persist();
	sendRaw({ type: 'offer', to: peer.id, sessionId, publicKey: myPublic });
	notify('secret:session', { session, outgoing: true });
	return session;
}

export async function sendSecretMessage(peerId, text) {
	const session = sessions[peerId];
	if (!session || !session.key || session.status !== 'ready') {
		throw new Error('加密会话还没建立');
	}
	const payload = await encryptText(await importRawKey(session.key), text);
	sendRaw({
		type: 'message',
		to: peerId,
		sessionId: session.sessionId,
		iv: payload.iv,
		ciphertext: payload.ciphertext
	});
	session.messages.push({ id: crypto.randomUUID(), mine: true, text, ts: Date.now() });
	trim(session);
	persist();
	notify('secret:message', { session });
}
