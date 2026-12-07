// 群聊 SFU 通话 / Group calls over Cloudflare Realtime SFU
//
// 每个参与者只和 SFU 建立一条 PeerConnection：本地音视频 publish 到 SFU，
// 远端轨道从 SFU subscribe。信令走已有的 /api/chat/ws，由 DO 按群成员转发。
// App Secret 只在 Worker，浏览器只看到 /api/sfu/*。

import * as api from './api.js';
import { sendChatSignal } from './chatSocket.js';

const RING_TIMEOUT_MS = 20000;
const ICE_TIMEOUT_MS = 2500;
const rtcConfig = {
	iceServers: [
		{ urls: 'stun:stun.cloudflare.com:3478' },
		{ urls: 'stun:stun.l.google.com:19302' }
	]
};

let call = null;
let ui = null;
let toast = () => {};
let subscribeChain = Promise.resolve();

function $(id) {
	return document.getElementById(id);
}

function waitIce(pc) {
	if (pc.iceGatheringState === 'complete') return Promise.resolve();
	return new Promise((resolve) => {
		let timer = null;
		const done = () => {
			clearTimeout(timer);
			pc.removeEventListener('icegatheringstatechange', check);
			resolve();
		};
		const check = () => {
			if (pc.iceGatheringState === 'complete') done();
		};
		pc.addEventListener('icegatheringstatechange', check);
		timer = setTimeout(done, ICE_TIMEOUT_MS);
	});
}

function setStatus(text) {
	if (ui) ui.status.textContent = text;
}

function showOverlay(chat) {
	if (!ui) return;
	ui.overlay.classList.remove('hidden');
	ui.title.textContent = '# ' + (chat.title || '群聊');
	ui.grid.innerHTML = '';
	setStatus('正在加入群通话…');
	ui.mute.textContent = '静音';
	ui.camera.textContent = '关摄像头';
	ui.mute.classList.remove('active');
	ui.camera.classList.remove('active');
}

function hideOverlay() {
	if (!ui) return;
	ui.overlay.classList.add('hidden');
	ui.grid.innerHTML = '';
}

function ensureTile(uid, name, mine = false) {
	let tile = call && call.tiles.get(String(uid));
	if (tile) return tile;
	const el = document.createElement('div');
	el.className = 'group-call-tile' + (mine ? ' mine' : '');
	const video = document.createElement('video');
	video.autoplay = true;
	video.playsInline = true;
	if (mine) video.muted = true;
	const label = document.createElement('span');
	label.className = 'group-call-tile-name';
	label.textContent = (mine ? '我 · ' : '') + (name || '成员');
	const state = document.createElement('span');
	state.className = 'group-call-tile-state';
	state.textContent = '音视频';
	el.appendChild(video);
	el.appendChild(label);
	el.appendChild(state);
	if (ui) ui.grid.appendChild(el);
	tile = { el, video, state, stream: new MediaStream() };
	if (call) call.tiles.set(String(uid), tile);
	return tile;
}

function attachStream(uid, name, track, kind) {
	const tile = ensureTile(uid, name);
	if (tile.stream.getTracks().some((item) => item.id === track.id)) return;
	tile.stream.addTrack(track);
	if (tile.video.srcObject !== tile.stream) {
		tile.video.srcObject = tile.stream;
		tile.video.play().catch(() => {});
	}
	if (kind === 'video') {
		tile.el.classList.remove('audio-only');
		tile.state.textContent = '视频';
	} else if (!tile.stream.getVideoTracks().length) {
		tile.el.classList.add('audio-only');
		tile.state.textContent = '语音';
	}
}

function closeMidsFor(uid) {
	if (!call || !call.sessionId) return;
	const mids = [];
	for (const [mid, info] of call.info.entries()) {
		if (String(info.uid) === String(uid)) mids.push(mid);
	}
	if (!mids.length) return;
	api.sfuClose(call.sessionId, mids).catch(() => {});
}

function removeTile(uid) {
	if (!call) return;
	const key = String(uid);
	for (const subscribed of Array.from(call.subscribed)) {
		if (subscribed.startsWith(key + ':')) call.subscribed.delete(subscribed);
	}
	const tile = call.tiles.get(key);
	if (tile) {
		try { tile.stream.getTracks().forEach((track) => track.stop()); } catch (error) { /* ignore */ }
		tile.el.remove();
		call.tiles.delete(key);
	}
	for (const [mid, info] of Array.from(call.info.entries())) {
		if (String(info.uid) === key) call.info.delete(mid);
	}
}

function handleTrack(event) {
	if (!call || call.leaving) return;
	const mid = event.transceiver && event.transceiver.mid;
	const info = mid ? call.info.get(String(mid)) : null;
	if (!info) {
		if (mid) call.orphan.set(String(mid), event);
		return;
	}
	attachStream(info.uid, info.name, event.track, info.kind);
}

async function publishLocal() {
	const stream = await navigator.mediaDevices.getUserMedia({
		audio: true,
		video: call.video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false
	});
	if (!call || call.leaving) {
		stream.getTracks().forEach((track) => track.stop());
		return;
	}
	call.local = stream;
	call.pc = new RTCPeerConnection(rtcConfig);
	call.pc.ontrack = handleTrack;
	for (const track of stream.getTracks()) call.pc.addTrack(track, stream);

	const localTile = ensureTile(call.self.uid, call.self.name, true);
	localTile.stream = stream;
	localTile.video.srcObject = stream;
	localTile.state.textContent = call.video ? '视频' : '语音';
	localTile.video.play().catch(() => {});

	const offer = await call.pc.createOffer();
	await call.pc.setLocalDescription(offer);
	await waitIce(call.pc);
	if (!call || call.leaving) return;

	const tracks = [];
	for (const transceiver of call.pc.getTransceivers()) {
		const track = transceiver.sender && transceiver.sender.track;
		if (!track || !transceiver.mid) continue;
		tracks.push({
			mid: String(transceiver.mid),
			trackName: track.kind + '-' + call.self.uid,
			kind: track.kind
		});
	}
	if (!tracks.length) throw new Error('没有可发布的音视频轨道');

	const published = await api.sfuPublish(call.sessionId, call.pc.localDescription, tracks);
	if (published.answer) await call.pc.setRemoteDescription(published.answer);
	call.publishMids = tracks.map((track) => track.mid);
	sendChatSignal({
		type: 'group-call-tracks',
		chatId: call.chat.id,
		callId: call.callId,
		sfuSessionId: call.sessionId,
		tracks
	});
}

async function subscribeOne(peer, track) {
	if (!call || call.leaving || !call.pc) return;
	const result = await api.sfuSubscribe(call.sessionId, [{
		sessionId: peer.sfuSessionId,
		trackName: track.trackName
	}]);
	for (const item of result.results || []) {
		if (!item || !item.mid) continue;
		const mid = String(item.mid);
		const info = { uid: peer.uid, name: peer.name, kind: track.kind };
		call.info.set(mid, info);
		const orphan = call.orphan.get(mid);
		if (orphan) {
			call.orphan.delete(mid);
			attachStream(info.uid, info.name, orphan.track, info.kind);
		}
	}
	if (!result.offer) return;
	await call.pc.setRemoteDescription(result.offer);
	const answer = await call.pc.createAnswer();
	await call.pc.setLocalDescription(answer);
	if (result.requiresImmediateRenegotiation) {
		await api.sfuRenegotiate(call.sessionId, call.pc.localDescription);
	}
}

function subscribePeer(peer, tracks) {
	if (!call || !peer || !peer.sfuSessionId || !Array.isArray(tracks)) return Promise.resolve();
	ensureTile(peer.uid, peer.name);
	for (const track of tracks) {
		if (!track || !track.trackName) continue;
		const key = peer.uid + ':' + track.trackName;
		if (call.subscribed.has(key)) continue;
		call.subscribed.add(key);
		subscribeChain = subscribeChain
			.then(() => subscribeOne(peer, track))
			.catch((error) => {
				console.warn('[group-call] subscribe failed', error);
				call && call.subscribed.delete(key);
			});
	}
	return subscribeChain;
}

async function joinSfu(peers) {
	setStatus('正在建立 SFU…');
	const session = await api.sfuSession();
	if (!call || call.leaving) return;
	call.sessionId = session.sessionId;
	await publishLocal();
	if (!call || call.leaving) return;
	setStatus(call.video ? '群视频通话中' : '群语音通话中');
	for (const peer of peers || []) {
		if (peer && peer.tracks && peer.tracks.length) await subscribePeer(peer, peer.tracks);
	}
}

function cleanup(message) {
	if (!call) return;
	const current = call;
	call = null;
	clearTimeout(current.joinTimer);
	try { sendChatSignal({ type: 'group-call-leave', chatId: current.chat.id, callId: current.callId }); } catch (error) { /* ignore */ }
	if (current.sessionId) {
		const mids = Array.from(new Set([...(current.publishMids || []), ...current.info.keys()]));
		api.sfuClose(current.sessionId, mids).catch(() => {});
	}
	try { if (current.pc) current.pc.close(); } catch (error) { /* ignore */ }
	if (current.local) current.local.getTracks().forEach((track) => track.stop());
	for (const tile of current.tiles.values()) {
		try { tile.stream.getTracks().forEach((track) => track.stop()); } catch (error) { /* ignore */ }
	}
	hideOverlay();
	if (message) toast(message);
}

function errorText(code) {
	if (code === 'forbidden') return '你不是这个群的成员';
	if (code === 'not_in_call') return '群通话已结束';
	if (code === 'call_changed') return '群通话已切换';
	if (code === 'bad_session' || code === 'bad_chat') return '群通话参数错误';
	if (code === 'offline') return '实时通道未连接';
	return '群通话失败';
}

export function initGroupCall(options) {
	toast = (options && options.toast) || (() => {});
	ui = {
		overlay: $('group-call-overlay'),
		title: $('group-call-title'),
		status: $('group-call-status'),
		grid: $('group-call-grid'),
		mute: $('group-call-mute'),
		camera: $('group-call-camera'),
		hangup: $('group-call-hangup')
	};
	if (!ui.overlay) return;
	ui.mute.addEventListener('click', () => {
		if (!call || !call.local) return;
		const tracks = call.local.getAudioTracks();
		if (!tracks.length) return;
		const enabled = !tracks[0].enabled;
		for (const track of tracks) track.enabled = enabled;
		ui.mute.textContent = enabled ? '静音' : '取消静音';
		ui.mute.classList.toggle('active', !enabled);
	});
	ui.camera.addEventListener('click', () => {
		if (!call || !call.local) return;
		const tracks = call.local.getVideoTracks();
		if (!tracks.length) {
			toast('当前是语音通话');
			return;
		}
		const enabled = !tracks[0].enabled;
		for (const track of tracks) track.enabled = enabled;
		ui.camera.textContent = enabled ? '关摄像头' : '开摄像头';
		ui.camera.classList.toggle('active', !enabled);
	});
	ui.hangup.addEventListener('click', () => cleanup('已离开群通话'));
	window.addEventListener('beforeunload', () => {
		if (call) {
			try { sendChatSignal({ type: 'group-call-leave', chatId: call.chat.id, callId: call.callId }); } catch (error) { /* ignore */ }
		}
	});
}

export async function startGroupCall(chat, video) {
	if (!chat || chat.type !== 'group') return;
	if (call) {
		toast('已有通话进行中');
		return;
	}
	subscribeChain = Promise.resolve();
	call = {
		chat,
		callId: crypto.randomUUID(),
		video: Boolean(video),
		joined: false,
		leaving: false,
		pc: null,
		sessionId: '',
		local: null,
		self: null,
		publishMids: [],
		tiles: new Map(),
		info: new Map(),
		orphan: new Map(),
		subscribed: new Set(),
		joinTimer: null
	};
	showOverlay(chat);
	try {
		sendChatSignal({ type: 'group-call-join', chatId: chat.id, callId: call.callId, video: call.video });
	} catch (error) {
		cleanup('实时通道未连接');
		return;
	}
	call.joinTimer = setTimeout(() => {
		if (call && !call.joined) cleanup('加入群通话超时');
	}, RING_TIMEOUT_MS);
}

export function handleGroupCallEvent(data) {
	if (!data || typeof data.type !== 'string') return;
	if (!call) {
		if (data.type === 'group-call-started') {
			const from = data.from && (data.from.name || data.from.handle);
			toast((from || '有人') + ' 发起了群通话，点群聊里的通话按钮加入');
		}
		return;
	}
	if (data.chatId && call.chat.id !== data.chatId) return;
	if (data.type === 'group-call-joined') {
		if (call.leaving) return;
		call.joined = true;
		clearTimeout(call.joinTimer);
		call.callId = data.callId || call.callId;
		call.self = data.self || { uid: 'me', name: '我' };
		joinSfu(data.peers || []).catch((error) => {
			console.warn('[group-call] join failed', error);
			cleanup(error && error.name === 'NotAllowedError' ? '没有麦克风/摄像头权限' : '群通话连接失败');
		});
		return;
	}
	if (data.type === 'group-call-peer-joined') {
		if (data.peer) ensureTile(data.peer.uid, data.peer.name);
		return;
	}
	if (data.type === 'group-call-tracks') {
		if (data.peer) subscribePeer(data.peer, data.tracks).catch((error) => console.warn('[group-call] tracks failed', error));
		return;
	}
	if (data.type === 'group-call-peer-left') {
		closeMidsFor(data.uid);
		removeTile(data.uid);
		return;
	}
	if (data.type === 'group-call-error') {
		cleanup(errorText(data.code));
	}
}

export function isGroupCallBusy() {
	return Boolean(call);
}
