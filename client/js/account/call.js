// 1:1 语音/视频通话 / 1:1 voice & video calls
//
// 信令复用 /api/secret/ws（服务端只转发，要求双方好友）；媒体走 WebRTC P2P。
// 不支持 TURN，双方都在对称 NAT 后时可能连不上。

const ICE_TIMEOUT_MS = 2500;
const RING_TIMEOUT_MS = 45000;

const DEFAULT_ICE = [
	{ urls: 'stun:stun.cloudflare.com:3478' },
	{ urls: 'stun:stun.l.google.com:19302' }
];
let iceServersPromise = null;

function loadIceServers() {
	if (!iceServersPromise) {
		iceServersPromise = fetch('/api/calls/config', { credentials: 'same-origin' })
			.then((res) => (res.ok ? res.json() : null))
			.then((data) => (data && Array.isArray(data.iceServers) && data.iceServers.length ? data.iceServers : DEFAULT_ICE))
			.catch(() => DEFAULT_ICE);
	}
	return iceServersPromise;
}

let sendSignal = () => { throw new Error('信令通道未连接'); };
let getPeer = () => null;
let toast = () => {};
let ui = null;
let call = null;

function $(id) {
	return document.getElementById(id);
}

function mediaStream(video) {
	const constraints = {
		audio: true,
		video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false
	};
	return navigator.mediaDevices.getUserMedia(constraints);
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

function setButtons(mode) {
	if (!ui) return;
	const incoming = mode === 'incoming';
	const outgoing = mode === 'outgoing';
	const active = mode === 'active' || mode === 'connecting';
	ui.accept.classList.toggle('hidden', !incoming);
	ui.reject.classList.toggle('hidden', !(incoming || outgoing));
	ui.hangup.classList.toggle('hidden', !active);
	ui.mute.classList.toggle('hidden', !active);
	ui.camera.classList.toggle('hidden', !active || !call || !call.video);
	ui.reject.textContent = '取消';
	ui.hangup.textContent = '挂断';
}

function showOverlay(peer, video) {
	if (!ui) return;
	ui.overlay.classList.remove('hidden');
	ui.overlay.dataset.state = 'active';
	ui.name.textContent = (peer && (peer.display_name || peer.name || peer.handle)) || '未知用户';
	renderAvatar(peer && peer.avatar);
	ui.videos.classList.toggle('hidden', !video);
}

function renderAvatar(avatarId) {
	if (!ui) return;
	ui.avatar.textContent = '';
	if (avatarId) {
		const img = document.createElement('img');
		img.src = '/api/files/' + encodeURIComponent(avatarId);
		img.alt = '';
		ui.avatar.appendChild(img);
	} else {
		ui.avatar.textContent = '☁';
	}
}

function resetMedia() {
	if (!call) return;
	if (call.timer) clearInterval(call.timer);
	if (call.ringTimer) clearTimeout(call.ringTimer);
	try {
		if (call.pc) {
			call.pc.ontrack = null;
			call.pc.onconnectionstatechange = null;
			call.pc.close();
		}
	} catch (error) { /* ignore */ }
	if (call.local) {
		for (const track of call.local.getTracks()) track.stop();
	}
	if (ui) {
		ui.remote.srcObject = null;
		ui.local.srcObject = null;
		ui.overlay.classList.add('hidden');
		ui.overlay.dataset.state = 'idle';
		ui.videos.classList.add('hidden');
	}
	call = null;
}

function cleanup(message) {
	resetMedia();
	if (message) toast(message);
}

function attachPc(pc) {
	pc.oniceconnectionstatechange = () => {
		if (!call || call.pc !== pc) return;
		const state = pc.iceConnectionState;
		if (state === 'connected' || state === 'completed') {
			if (call.state !== 'active') {
				call.state = 'active';
				setButtons('active');
				setStatus('通话中 00:00');
				if (call.ringTimer) clearTimeout(call.ringTimer);
				const started = Date.now();
				call.timer = setInterval(() => {
					if (!call) return;
					const seconds = Math.floor((Date.now() - started) / 1000);
					const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
					const ss = String(seconds % 60).padStart(2, '0');
					setStatus('通话中 ' + mm + ':' + ss);
				}, 1000);
			}
		} else if (state === 'failed') {
			cleanup('通话连接失败，可能需要 TURN 服务器');
		}
	};
	pc.onconnectionstatechange = () => {
		if (!call || call.pc !== pc) return;
		if (pc.connectionState === 'failed') cleanup('通话连接失败');
	};
	pc.ontrack = (event) => {
		if (ui && event.streams && event.streams[0]) ui.remote.srcObject = event.streams[0];
	};
}

async function buildPc(video) {
	const iceServers = await loadIceServers();
	const pc = new RTCPeerConnection({ iceServers });
	attachPc(pc);
	const stream = await mediaStream(video);
	if (!call) {
		for (const track of stream.getTracks()) track.stop();
		return null;
	}
	call.local = stream;
	if (ui) ui.local.srcObject = stream;
	for (const track of stream.getTracks()) pc.addTrack(track, stream);
	call.pc = pc;
	return pc;
}

export function initCall(options) {
	sendSignal = options.sendSignal;
	getPeer = options.getPeer || (() => null);
	toast = options.toast || (() => {});
	ui = {
		overlay: $('call-overlay'),
		avatar: $('call-avatar'),
		name: $('call-name'),
		status: $('call-status'),
		videos: $('call-videos'),
		remote: $('remote-video'),
		local: $('local-video'),
		accept: $('call-accept'),
		reject: $('call-reject'),
		mute: $('call-mute'),
		camera: $('call-camera'),
		hangup: $('call-hangup')
	};
	loadIceServers().catch(() => {});
	ui.accept.addEventListener('click', acceptCall);
	ui.reject.addEventListener('click', () => {
		if (!call) return;
		if (call.role === 'caller') {
			try { sendSignal({ type: 'call-hangup', to: call.peerId, callId: call.id }); } catch (error) { /* ignore */ }
			cleanup('已取消');
		} else {
			try { sendSignal({ type: 'call-reject', to: call.peerId, callId: call.id }); } catch (error) { /* ignore */ }
			cleanup('已拒绝');
		}
	});
	ui.hangup.addEventListener('click', () => {
		if (!call) return;
		try { sendSignal({ type: 'call-hangup', to: call.peerId, callId: call.id }); } catch (error) { /* ignore */ }
		cleanup('通话结束');
	});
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
		if (!tracks.length) return;
		const enabled = !tracks[0].enabled;
		for (const track of tracks) track.enabled = enabled;
		ui.camera.textContent = enabled ? '关摄像头' : '开摄像头';
		ui.camera.classList.toggle('active', !enabled);
	});
	window.addEventListener('secret:signal', (event) => {
		handleSignal(event.detail).catch((error) => console.warn('[call] signal failed', error));
	});
	window.addEventListener('beforeunload', () => {
		if (call) {
			try { sendSignal({ type: 'call-hangup', to: call.peerId, callId: call.id }); } catch (error) { /* ignore */ }
		}
	});
}

async function handleSignal(data) {
	if (!data || !data.from) return;
	if (data.type === 'call-error') {
		if (data.code === 'friend_required') cleanup('需要先加好友才能通话');
		else if (data.code === 'offline') cleanup('对方不在线');
		else cleanup('通话失败');
		return;
	}
	if (data.type === 'call-hangup' || data.type === 'call-reject') {
		if (!call) return;
		if (data.callId && call.id !== data.callId) return;
		if (String(data.from) !== String(call.peerId)) return;
		cleanup(data.type === 'call-reject' ? '对方拒绝接听' : '对方已挂断');
		return;
	}
	if (data.type === 'call-offer') {
		if (call) {
			try { sendSignal({ type: 'call-reject', to: data.from, callId: data.callId }); } catch (error) { /* ignore */ }
			return;
		}
		if (!data.description || !data.callId) return;
		const peer = getPeer(data.from) || { id: data.from, handle: data.fromHandle, display_name: data.fromName };
		call = {
			id: data.callId,
			peerId: data.from,
			peer,
			video: Boolean(data.video),
			role: 'callee',
			state: 'ringing',
			offer: data.description,
			pc: null,
			local: null,
			timer: null,
			ringTimer: null
		};
		showOverlay(peer, false);
		ui.videos.classList.add('hidden');
		setButtons('incoming');
		ui.reject.textContent = '拒绝';
		setStatus((call.video ? '视频' : '语音') + '来电');
		try { navigator.vibrate && navigator.vibrate([300, 120, 300]); } catch (error) { /* ignore */ }
		call.ringTimer = setTimeout(() => {
			if (!call || call.state !== 'ringing') return;
			try { sendSignal({ type: 'call-reject', to: call.peerId, callId: call.id }); } catch (error) { /* ignore */ }
			cleanup('未接来电');
		}, RING_TIMEOUT_MS);
		return;
	}
	if (data.type === 'call-answer') {
		if (!call || call.role !== 'caller' || call.id !== data.callId) return;
		if (!call.pc || !data.description) return;
		await call.pc.setRemoteDescription(new RTCSessionDescription(data.description));
		setStatus('正在接通…');
	}
}

export async function startCall(peer, video) {
	if (!peer || !peer.id) return;
	if (call) {
		toast('已有通话进行中');
		return;
	}
	call = {
		id: crypto.randomUUID(),
		peerId: peer.id,
		peer,
		video: Boolean(video),
		role: 'caller',
		state: 'outgoing',
		pc: null,
		local: null,
		timer: null,
		ringTimer: null
	};
	showOverlay(peer, video);
	setButtons('outgoing');
	setStatus('正在呼叫…');
	try {
		const pc = await buildPc(call.video);
		if (!pc || !call) return;
		const offer = await pc.createOffer();
		await pc.setLocalDescription(offer);
		await waitIce(pc);
		if (!call) return;
		sendSignal({
			type: 'call-offer',
			to: call.peerId,
			callId: call.id,
			video: call.video,
			description: pc.localDescription
		});
	} catch (error) {
		cleanup(error && error.name === 'NotAllowedError' ? '没有麦克风/摄像头权限' : '无法发起通话');
		return;
	}
	call.ringTimer = setTimeout(() => {
		if (!call || call.state !== 'outgoing') return;
		try { sendSignal({ type: 'call-hangup', to: call.peerId, callId: call.id }); } catch (error) { /* ignore */ }
		cleanup('对方无应答');
	}, RING_TIMEOUT_MS);
}

async function acceptCall() {
	if (!call || call.role !== 'callee') return;
	call.state = 'connecting';
	if (call.ringTimer) clearTimeout(call.ringTimer);
	if (call.video) ui.videos.classList.remove('hidden');
	setButtons('connecting');
	setStatus('正在接通…');
	try {
		const pc = await buildPc(call.video);
		if (!pc || !call) return;
		await pc.setRemoteDescription(new RTCSessionDescription(call.offer));
		const answer = await pc.createAnswer();
		await pc.setLocalDescription(answer);
		await waitIce(pc);
		if (!call) return;
		sendSignal({
			type: 'call-answer',
			to: call.peerId,
			callId: call.id,
			description: pc.localDescription
		});
	} catch (error) {
		try { sendSignal({ type: 'call-reject', to: call.peerId, callId: call.id }); } catch (err) { /* ignore */ }
		cleanup(error && error.name === 'NotAllowedError' ? '没有麦克风/摄像头权限' : '无法接听');
	}
}

export function isCallBusy() {
	return Boolean(call);
}
