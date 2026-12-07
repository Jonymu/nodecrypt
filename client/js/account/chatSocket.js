// 普通消息实时推送 / Realtime chat events
//
// 登录后建立 /api/chat/ws；服务端在消息/会话变化时推送，客户端只负责更新 UI。
// 断线自动重连（指数退避 + 抖动），并让调用方用 HTTP 拉一次补齐。

let socket = null;
let reconnectTimer = null;
let attempts = 0;
let started = false;

function dispatch(name, detail) {
	window.dispatchEvent(new CustomEvent(name, { detail }));
}

function scheduleReconnect() {
	if (!started) return;
	const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts, 5)) + Math.floor(Math.random() * 500);
	attempts += 1;
	clearTimeout(reconnectTimer);
	reconnectTimer = setTimeout(connect, delay);
}

function connect() {
	if (!started) return;
	if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
	const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
	socket = new WebSocket(protocol + '//' + location.host + '/api/chat/ws');
	socket.addEventListener('open', () => {
		attempts = 0;
		dispatch('chat:status', { connected: true });
	});
	socket.addEventListener('message', (event) => {
		let data = null;
		try { data = JSON.parse(event.data); } catch (error) { return; }
		if (data && typeof data.type === 'string') dispatch('chat:event', data);
	});
	socket.addEventListener('close', () => {
		socket = null;
		dispatch('chat:status', { connected: false });
		scheduleReconnect();
	});
}

export function sendChatSignal(payload) {
	if (!socket || socket.readyState !== WebSocket.OPEN) {
		throw new Error('实时通道未连接');
	}
	socket.send(JSON.stringify(payload));
}

export function initChatSocket() {
	if (started) return;
	started = true;
	window.addEventListener('online', () => {
		if (!started) return;
		clearTimeout(reconnectTimer);
		attempts = 0;
		connect();
	});
	connect();
}

export function closeChatSocket() {
	started = false;
	clearTimeout(reconnectTimer);
	if (socket) {
		try { socket.close(); } catch (error) { /* ignore */ }
		socket = null;
	}
}
