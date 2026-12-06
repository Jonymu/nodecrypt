// 普通消息实时推送 / Realtime chat events
//
// 登录后建立 /api/chat/ws；服务端在消息/会话变化时推送，客户端只负责更新 UI。
// 断线自动重连，并让调用方用 HTTP 拉一次补齐。

let socket = null;
let reconnectTimer = null;
let started = false;

function dispatch(name, detail) {
	window.dispatchEvent(new CustomEvent(name, { detail }));
}

function connect() {
	if (!started) return;
	if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
	const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
	socket = new WebSocket(protocol + '//' + location.host + '/api/chat/ws');
	socket.addEventListener('open', () => dispatch('chat:status', { connected: true }));
	socket.addEventListener('message', (event) => {
		let data = null;
		try { data = JSON.parse(event.data); } catch (error) { return; }
		if (data && typeof data.type === 'string') dispatch('chat:event', data);
	});
	socket.addEventListener('close', () => {
		socket = null;
		dispatch('chat:status', { connected: false });
		if (started) {
			clearTimeout(reconnectTimer);
			reconnectTimer = setTimeout(connect, 3000);
		}
	});
}

export function initChatSocket() {
	if (started) return;
	started = true;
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
