// WebRTC 语音 / 视频通话
// WebRTC voice & video calls for NodeCrypt
//
// 设计要点 / Design notes:
// - 信令走 NodeCrypt 已有的端到端加密通道（点对点直发，不经过其他成员）
// - 只在“已进入私聊对象”或“房间里只有两个人”时直接呼叫，多人房间弹出成员选择器
// - 不自动接听、不自动开麦开摄像头：先显示来电条，用户确认后才 getUserMedia
// - 默认只配 STUN；如需跨对称 NAT 自行配置 TURN（localStorage: nodecrypt_ice_servers）

import { roomsData, activeRoomIndex } from './room.js';
import { addSystemMsg } from './chat.js';
import { createAvatarSVG } from './util.avatar.js';
import { escapeHTML } from './util.string.js';
import { $, $id } from './util.dom.js';
import { t } from './util.i18n.js';

const SIGNAL_TYPE = 'webrtc-signal';
const RING_TIMEOUT_MS = 45000;      // 呼叫方等待应答
const INCOMING_TIMEOUT_MS = 60000;  // 被叫方等待接听

const DEFAULT_ICE_SERVERS = [
	{ urls: 'stun:stun.cloudflare.com:3478' },
	{ urls: 'stun:stun.l.google.com:19302' }
];

const state = {
	status: 'idle',        // idle | outgoing | incoming | connecting | active
	callType: null,        // audio | video
	callId: null,
	peerId: null,
	peerName: '',
	pc: null,
	localStream: null,
	remoteStream: null,
	pendingCandidates: [],
	remoteOffer: null,
	startedAt: 0,
	timerId: null,
	ringTimer: null,
	muted: false,
	camOff: false,
	initialized: false,
	picking: false,
	pickerResolver: null
};

/* ------------------------------------------------------------------ */
/* 基础工具 / Helpers                                                   */
/* ------------------------------------------------------------------ */

function getRoom() {
	return activeRoomIndex >= 0 ? roomsData[activeRoomIndex] : null;
}

function myId() {
	const rd = getRoom();
	return rd ? rd.myId : null;
}

function systemMsg(text) {
	try {
		addSystemMsg(text);
	} catch (error) {
		console.warn('[webrtc] addSystemMsg failed', error);
	}
}

function getIceServers() {
	try {
		const raw = localStorage.getItem('nodecrypt_ice_servers');
		if (raw) {
			const parsed = JSON.parse(raw);
			if (Array.isArray(parsed) && parsed.length > 0) return parsed;
		}
	} catch (error) {
		console.warn('[webrtc] invalid nodecrypt_ice_servers config', error);
	}
	return DEFAULT_ICE_SERVERS;
}

function formatDuration(ms) {
	const total = Math.max(0, Math.floor(ms / 1000));
	const mm = String(Math.floor(total / 60)).padStart(2, '0');
	const ss = String(total % 60).padStart(2, '0');
	return `${mm}:${ss}`;
}

function peerNameOf(user, fallback = '') {
	if (!user) return fallback;
	return user.userName || user.username || user.name || fallback;
}

function safeAvatar(name) {
	try {
		return createAvatarSVG(name || 'Anonymous').replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
	} catch (error) {
		return '';
	}
}

/* ------------------------------------------------------------------ */
/* 信令 / Signaling                                                     */
/* ------------------------------------------------------------------ */

// 通过 NodeCrypt 的加密通道点对点发送信令
// Send a signaling packet directly to one peer over the existing E2EE channel
function sendSignal(kind, payload = {}, toId = state.peerId, callId = state.callId) {
	const rd = getRoom();
	if (!rd || !rd.chat || typeof rd.chat.sendDirectMessage !== 'function' || !toId) return false;
	return rd.chat.sendDirectMessage(toId, SIGNAL_TYPE, {
		kind,
		callId,
		callType: state.callType,
		from: rd.myId,
		name: rd.myUserName || '',
		payload
	});
}

// 检查对方是否具备收信令的条件（对方密钥交换已完成）
function canReach(clientId) {
	const rd = getRoom();
	if (!rd || !rd.chat || !rd.chat.channel) return false;
	const ch = rd.chat.channel[clientId];
	return !!(ch && ch.shared && ch.username);
}

export function handleIncomingSignal(idx, clientId, userName, data) {
	if (idx !== activeRoomIndex) return; // 只在当前房间处理
	if (!data || typeof data !== 'object' || !data.kind) return;
	if (data.from && data.from === myId()) return;

	const name = data.name || userName || clientId;

	switch (data.kind) {
		case 'offer':
			return onOffer(clientId, name, data);
		case 'answer':
			return onAnswer(clientId, data);
		case 'ice':
			return onIce(clientId, data);
		case 'end':
			return onRemoteEnd(clientId, data);
		case 'busy':
			return onRemoteEnd(clientId, { ...data, payload: { reason: 'busy' } });
		default:
			return;
	}
}

async function onOffer(clientId, name, data) {
	// 双向同时呼叫：用 callId 做确定性裁决，避免两边都变成被叫而卡死
	// Glare resolution: the lexicographically smaller callId keeps calling
	if (state.status === 'outgoing' && state.peerId === clientId) {
		const mine = String(state.callId || '');
		const theirs = String(data.callId || '');
		if (mine <= theirs) {
			sendSignal('end', { reason: 'collision' }, clientId, theirs);
			return;
		}
		cancelLocalCall();
	}

	if (state.status !== 'idle') {
		sendSignal('end', { reason: 'busy' }, clientId, data.callId);
		return;
	}

	if (!data.payload || !data.payload.sdp) return;

	state.status = 'incoming';
	state.callType = data.callType === 'video' ? 'video' : 'audio';
	state.callId = data.callId || `${clientId}-${Date.now()}`;
	state.peerId = clientId;
	state.peerName = name;
	state.remoteOffer = data.payload.sdp;
	state.pendingCandidates = [];
	state.muted = false;
	state.camOff = false;

	showOverlay('incoming');
	updateStatusLine(t('call.incoming_hint', 'Incoming call'));
	renderPeerInfo();
	try {
		if (navigator.vibrate) navigator.vibrate([300, 200, 300]);
	} catch (error) { /* ignore */ }

	state.ringTimer = setTimeout(() => {
		declineCall('timeout');
	}, INCOMING_TIMEOUT_MS);
}

async function onAnswer(clientId, data) {
	if (state.peerId !== clientId || !state.pc) return;
	if (data.callId && state.callId && String(data.callId) !== String(state.callId)) return;
	if (!data.payload || !data.payload.sdp) return;
	try {
		await state.pc.setRemoteDescription(new RTCSessionDescription(data.payload.sdp));
		flushPendingCandidates();
		setStatus('connecting');
		updateStatusLine(t('call.connecting', 'Connecting…'));
	} catch (error) {
		console.error('[webrtc] setRemoteDescription(answer) failed', error);
		failCall('connection_failed');
	}
}

async function onIce(clientId, data) {
	if (state.peerId !== clientId) return;
	if (data.callId && state.callId && String(data.callId) !== String(state.callId)) return;
	const candidate = data.payload && data.payload.candidate;
	if (!candidate) return;
	if (!state.pc || !state.pc.remoteDescription) {
		state.pendingCandidates.push(candidate);
		return;
	}
	try {
		await state.pc.addIceCandidate(new RTCIceCandidate(candidate));
	} catch (error) {
		console.warn('[webrtc] addIceCandidate failed', error);
	}
}

function flushPendingCandidates() {
	if (!state.pc) return;
	const queue = state.pendingCandidates;
	state.pendingCandidates = [];
	queue.forEach(async (candidate) => {
		try {
			await state.pc.addIceCandidate(new RTCIceCandidate(candidate));
		} catch (error) {
			console.warn('[webrtc] queued addIceCandidate failed', error);
		}
	});
}

function onRemoteEnd(clientId, data) {
	if (state.peerId !== clientId) return;
	if (data.callId && state.callId && String(data.callId) !== String(state.callId)) return;
	const reason = (data.payload && data.payload.reason) || 'ended';
	const duration = state.startedAt ? Date.now() - state.startedAt : 0;
	const prevStatus = state.status;

	if (reason === 'collision') {
		// 对方在裁决中胜出：只有还在呼叫中才静默取消；
		// 如果已经收到对方的 offer 进入来电状态，就继续等用户接听
		if (state.status === 'outgoing') cancelLocalCall();
		return;
	}

	cleanupCall();
	showEndedMessage(reason, duration, prevStatus);
}

function showEndedMessage(reason, duration, prevStatus) {
	// 还在响铃阶段就结束 → 对来电方来说是“未接/已取消”
	if (prevStatus === 'incoming' && (reason === 'hangup' || reason === 'ended' || reason === 'cancel' || reason === 'timeout')) {
		systemMsg(t('call.missed', '未接来电'));
		return;
	}
	switch (reason) {
		case 'busy':
			systemMsg(t('call.peer_busy', '对方正在通话中'));
			break;
		case 'declined':
			systemMsg(t('call.declined_by_peer', '对方拒绝了通话'));
			break;
		case 'cancel':
			systemMsg(t('call.canceled', '通话已取消'));
			break;
		case 'timeout':
			systemMsg(t('call.missed', '未接来电'));
			break;
		default:
			if (duration > 0) {
				systemMsg(`${t('call.ended', '通话结束')} · ${formatDuration(duration)}`);
			} else {
				systemMsg(t('call.ended', '通话结束'));
			}
	}
}

/* ------------------------------------------------------------------ */
/* 呼叫流程 / Call flow                                                 */
/* ------------------------------------------------------------------ */

function resolvePeer(type) {
	const rd = getRoom();
	if (!rd || !rd.chat) {
		systemMsg(t('call.not_in_room', '请先进入房间再发起通话'));
		return Promise.resolve(null);
	}
	const others = (rd.userList || []).filter(u => u.clientId !== rd.myId);

	if (others.length === 0) {
		systemMsg(t('call.no_peer', '房间里没有其他成员'));
		return Promise.resolve(null);
	}

	// 已在私聊某人 → 直接呼叫该对象
	if (rd.privateChatTargetId) {
		const target = others.find(u => u.clientId === rd.privateChatTargetId);
		if (target) return Promise.resolve(target);
	}

	// 房间里只有两个人 → 直接呼叫
	if (others.length === 1) return Promise.resolve(others[0]);

	// 多人房间 → 先选人
	return showPeerPicker(others, type);
}

function showPeerPicker(users, type) {
	return new Promise((resolve) => {
		const picker = $id('nc-call-picker');
		const list = $id('nc-call-picker-list');
		if (!picker || !list) return resolve(null);

		state.pickerResolver = resolve;

		list.innerHTML = '';
		users.forEach((user) => {
			const name = peerNameOf(user, 'Anonymous');
			const row = document.createElement('button');
			row.type = 'button';
			row.className = 'nc-call-picker-item';
			row.innerHTML = `<span class="nc-call-picker-avatar">${safeAvatar(name)}</span><span class="nc-call-picker-name">${escapeHTML(name)}</span>`;
			row.addEventListener('click', () => {
				const finish = state.pickerResolver;
				state.pickerResolver = null;
				closePicker();
				if (finish) finish(user);
			});
			list.appendChild(row);
		});

		const title = $id('nc-call-picker-title');
		if (title) {
			title.textContent = type === 'video'
				? t('call.choose_peer_video', '选择视频通话对象')
				: t('call.choose_peer_audio', '选择语音通话对象');
		}

		const backdrop = $id('nc-call-picker-backdrop');
		const cancel = $id('nc-call-picker-cancel');
		if (backdrop) backdrop.onclick = closePicker;
		if (cancel) cancel.onclick = closePicker;

		picker.classList.remove('nc-call-hidden');
	});
}

function closePicker() {
	const picker = $id('nc-call-picker');
	if (picker) picker.classList.add('nc-call-hidden');
	if (state.pickerResolver) {
		const finish = state.pickerResolver;
		state.pickerResolver = null;
		finish(null);
	}
}

export async function startCall(type, peerArg) {
	if (state.picking) return; // 选人面板已打开，忽略重复点击
	if (state.status !== 'idle') {
		systemMsg(t('call.already_in_call', '当前已在通话中'));
		return;
	}
	if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof RTCPeerConnection === 'undefined') {
		systemMsg(t('call.unsupported', '当前浏览器不支持 WebRTC 通话'));
		return;
	}

	state.picking = true;
	let peer = peerArg;
	try {
		peer = peerArg || await resolvePeer(type);
	} finally {
		state.picking = false;
	}
	if (!peer) return;

	if (!canReach(peer.clientId)) {
		systemMsg(t('call.security_not_ready', '对方的安全通道尚未建立，请稍后再试'));
		return;
	}

	const rd = getRoom();
	state.status = 'outgoing';
	state.callType = type === 'video' ? 'video' : 'audio';
	state.peerId = peer.clientId;
	state.peerName = peerNameOf(peer, 'Anonymous');
	state.callId = `${rd.myId}-${Date.now()}`;
	state.muted = false;
	state.camOff = false;
	state.pendingCandidates = [];

	showOverlay('outgoing');
	renderPeerInfo();
	updateStatusLine(t('call.requesting_media', '正在获取麦克风/摄像头…'));

	try {
		await acquireMedia(state.callType);
	} catch (error) {
		handleMediaError(error);
		cancelLocalCall();
		return;
	}

	if (state.status !== 'outgoing') {
		// 用户在获取设备期间取消了
		if (state.localStream) {
			state.localStream.getTracks().forEach(track => track.stop());
			state.localStream = null;
		}
		return;
	}

	attachLocalStream();

	try {
		state.pc = createPeerConnection();
		state.localStream.getTracks().forEach(track => state.pc.addTrack(track, state.localStream));
		const offer = await state.pc.createOffer();
		await state.pc.setLocalDescription(offer);
		if (!sendSignal('offer', { sdp: { type: offer.type, sdp: offer.sdp } })) {
			throw new Error('signaling failed');
		}
	} catch (error) {
		console.error('[webrtc] createOffer failed', error);
		if (error && error.message === 'signaling failed') {
			systemMsg(t('call.signal_failed', '通话信令发送失败，请重试'));
			cancelLocalCall();
			return;
		}
		failCall('connection_failed');
		return;
	}

	updateStatusLine(t('call.calling_peer', '正在呼叫…'));
	updateOverlayMode('outgoing');

	state.ringTimer = setTimeout(() => {
		if (state.status === 'outgoing') {
			endCall('timeout');
		}
	}, RING_TIMEOUT_MS);
}

async function acceptCall() {
	if (state.status !== 'incoming' || !state.remoteOffer) return;
	clearRingTimer();

	state.status = 'connecting';
	updateOverlayMode('connecting');
	updateStatusLine(t('call.connecting', 'Connecting…'));

	try {
		await acquireMedia(state.callType);
	} catch (error) {
		handleMediaError(error);
		sendSignal('end', { reason: 'media_error' });
		cleanupCall();
		return;
	}

	attachLocalStream();

	try {
		state.pc = createPeerConnection();
		state.localStream.getTracks().forEach(track => state.pc.addTrack(track, state.localStream));
		await state.pc.setRemoteDescription(new RTCSessionDescription(state.remoteOffer));
		flushPendingCandidates();
		const answer = await state.pc.createAnswer();
		await state.pc.setLocalDescription(answer);
		if (!sendSignal('answer', { sdp: { type: answer.type, sdp: answer.sdp } })) {
			throw new Error('signaling failed');
		}
	} catch (error) {
		console.error('[webrtc] answer failed', error);
		if (error && error.message === 'signaling failed') {
			systemMsg(t('call.signal_failed', '通话信令发送失败，请重试'));
			sendSignal('end', { reason: 'connection_failed' });
			cleanupCall();
			return;
		}
		sendSignal('end', { reason: 'connection_failed' });
		failCall('connection_failed');
	}
}

function declineCall(reason = 'declined') {
	if (state.status !== 'incoming') return;
	sendSignal('end', { reason });
	cleanupCall();
	if (reason === 'declined') {
		systemMsg(t('call.you_declined', '已拒绝来电'));
	}
}

export function endCall(reason = 'ended') {
	if (state.status === 'idle') return;
	sendSignal('end', { reason });
	cleanupCall();
	if (reason === 'timeout') {
		systemMsg(t('call.no_answer', '对方无应答'));
	}
}

/* ------------------------------------------------------------------ */
/* PeerConnection / 媒体                                               */
/* ------------------------------------------------------------------ */

function createPeerConnection() {
	const pc = new RTCPeerConnection({ iceServers: getIceServers() });

	pc.onicecandidate = (event) => {
		if (event.candidate) {
			sendSignal('ice', { candidate: event.candidate });
		}
	};

	pc.ontrack = (event) => {
		const [stream] = event.streams;
		if (stream) attachRemoteStream(stream);
	};

	pc.onconnectionstatechange = () => {
		switch (pc.connectionState) {
			case 'connected':
				onConnected();
				break;
			case 'failed':
				failCall('connection_failed');
				break;
			case 'disconnected':
				updateStatusLine(t('call.network_unstable', '网络不稳定…'));
				break;
			default:
				break;
		}
	};

	pc.oniceconnectionstatechange = () => {
		if (pc.iceConnectionState === 'failed') failCall('connection_failed');
	};

	return pc;
}

async function acquireMedia(type) {
	const wantVideo = type === 'video';
	const constraints = {
		audio: {
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true
		},
		video: wantVideo ? {
			width: { ideal: 1280 },
			height: { ideal: 720 },
			facingMode: 'user'
		} : false
	};

	try {
		state.localStream = await navigator.mediaDevices.getUserMedia(constraints);
		return state.localStream;
	} catch (error) {
		// 没有摄像头/麦克风时给出可读提示
		if (wantVideo && (error.name === 'NotFoundError' || error.name === 'OverconstrainedError')) {
			// 视频设备缺失 → 降级为语音
			state.callType = 'audio';
			state.localStream = await navigator.mediaDevices.getUserMedia({ audio: constraints.audio, video: false });
			systemMsg(t('call.video_unavailable_fallback', '未找到摄像头，已切换为语音通话'));
			return state.localStream;
		}
		throw error;
	}
}

function handleMediaError(error) {
	console.warn('[webrtc] getUserMedia failed', error);
	switch (error && error.name) {
		case 'NotAllowedError':
		case 'SecurityError':
			systemMsg(t('call.media_denied', '麦克风/摄像头权限被拒绝'));
			break;
		case 'NotFoundError':
			systemMsg(t('call.media_not_found', '未找到麦克风/摄像头设备'));
			break;
		case 'NotReadableError':
			systemMsg(t('call.media_busy', '麦克风/摄像头被其他程序占用'));
			break;
		default:
			systemMsg(t('call.media_failed', '无法获取麦克风/摄像头'));
	}
}

function onConnected() {
	if (state.status === 'active') return;
	state.status = 'active';
	state.startedAt = Date.now();
	updateOverlayMode('active');
	updateStatusLine(t('call.connected', '通话中'));
	startTimer();
}

function startTimer() {
	clearInterval(state.timerId);
	state.timerId = setInterval(() => {
		const timerEl = $id('nc-call-timer');
		if (timerEl && state.startedAt) {
			timerEl.textContent = formatDuration(Date.now() - state.startedAt);
		}
	}, 1000);
}

function failCall(reason) {
	const wasActive = state.status === 'active';
	sendSignal('end', { reason });
	cleanupCall();
	if (!wasActive) {
		systemMsg(t('call.connection_failed', '通话连接失败'));
	} else {
		systemMsg(t('call.connection_lost', '通话中断'));
	}
}

function cleanupCall() {
	clearRingTimer();
	clearInterval(state.timerId);
	state.timerId = null;

	if (state.pc) {
		try {
			state.pc.ontrack = null;
			state.pc.onicecandidate = null;
			state.pc.onconnectionstatechange = null;
			state.pc.oniceconnectionstatechange = null;
			state.pc.close();
		} catch (error) { /* ignore */ }
		state.pc = null;
	}

	if (state.localStream) {
		state.localStream.getTracks().forEach(track => {
			try { track.stop(); } catch (error) { /* ignore */ }
		});
		state.localStream = null;
	}
	state.remoteStream = null;

	state.status = 'idle';
	state.callType = null;
	state.callId = null;
	state.peerId = null;
	state.peerName = '';
	state.remoteOffer = null;
	state.pendingCandidates = [];
	state.startedAt = 0;
	state.muted = false;
	state.camOff = false;

	hideOverlay();
}

// 静默取消（不发 call-end）：用于静默复位/裁决失败
function cancelLocalCall() {
	cleanupCall();
}

function clearRingTimer() {
	if (state.ringTimer) {
		clearTimeout(state.ringTimer);
		state.ringTimer = null;
	}
}

/* ------------------------------------------------------------------ */
/* 对外事件 / Public hooks                                             */
/* ------------------------------------------------------------------ */

export function handlePeerLeft(idx, clientId) {
	if (idx !== activeRoomIndex) return;
	if (state.peerId && state.peerId === clientId) {
		const name = state.peerName;
		cleanupCall();
		systemMsg(`${name} ${t('call.peer_left_call', '已离开，通话结束')}`);
	}
}

export function resetWebRTC() {
	if (state.status === 'idle') return;
	if (state.peerId) sendSignal('end', { reason: 'room_switch' });
	cleanupCall();
}

/* ------------------------------------------------------------------ */
/* 界面 / UI                                                           */
/* ------------------------------------------------------------------ */

function showOverlay(mode) {
	const overlay = $id('nc-call-overlay');
	if (!overlay) return;
	overlay.classList.remove('nc-call-hidden');
	updateOverlayMode(mode);
	renderStage();
	renderLocalVideoVisibility();
}

function hideOverlay() {
	const overlay = $id('nc-call-overlay');
	if (overlay) overlay.classList.add('nc-call-hidden');

	const remote = $id('nc-call-remote');
	const local = $id('nc-call-local');
	if (remote) remote.srcObject = null;
	if (local) local.srcObject = null;

	const timerEl = $id('nc-call-timer');
	if (timerEl) timerEl.textContent = '00:00';

	const statusEl = $id('nc-call-status-line');
	if (statusEl) statusEl.textContent = '';

	const nameEl = $id('nc-call-peer-name');
	if (nameEl) nameEl.textContent = '';
	const avatarEl = $id('nc-call-peer-avatar');
	if (avatarEl) avatarEl.innerHTML = '';

	const placeholderName = $id('nc-call-placeholder-name');
	if (placeholderName) placeholderName.textContent = '';
	const placeholderAvatar = $id('nc-call-placeholder-avatar');
	if (placeholderAvatar) placeholderAvatar.innerHTML = '';
}

function updateOverlayMode(mode) {
	const controls = $id('nc-call-controls');
	const incomingActions = $id('nc-call-incoming-actions');

	if (controls) controls.classList.toggle('nc-call-hidden', mode === 'incoming');
	if (incomingActions) incomingActions.classList.toggle('nc-call-hidden', mode !== 'incoming');

	const camBtn = $id('nc-call-cam');
	if (camBtn) camBtn.classList.toggle('nc-call-hidden', state.callType === 'audio');

	const stage = $id('nc-call-stage');
	if (stage) {
		stage.classList.toggle('nc-call-audio-mode', state.callType === 'audio');
	}

	const title = $id('nc-call-title');
	if (title) {
		title.textContent = state.callType === 'video'
			? t('call.video_call', '视频通话')
			: t('call.audio_call', '语音通话');
	}
	updateMuteButton();
	updateCamButton();
	renderStage();
	renderLocalVideoVisibility();
}

function updateStatusLine(text) {
	const el = $id('nc-call-status-line');
	if (el) el.textContent = text;
}

function setStatus(status) {
	state.status = status;
	updateOverlayMode(status);
}

function renderPeerInfo() {
	const nameEl = $id('nc-call-peer-name');
	const avatarEl = $id('nc-call-peer-avatar');
	if (nameEl) nameEl.textContent = state.peerName;
	if (avatarEl) avatarEl.innerHTML = safeAvatar(state.peerName);
	const placeholderName = $id('nc-call-placeholder-name');
	if (placeholderName) placeholderName.textContent = state.peerName;
	const placeholderAvatar = $id('nc-call-placeholder-avatar');
	if (placeholderAvatar) placeholderAvatar.innerHTML = safeAvatar(state.peerName);
}

function attachLocalStream() {
	const local = $id('nc-call-local');
	if (local && state.localStream) {
		local.srcObject = state.localStream;
		local.muted = true;
		const played = local.play();
		if (played && typeof played.catch === 'function') played.catch(() => {});
	}
	renderLocalVideoVisibility();
}

function attachRemoteStream(stream) {
	state.remoteStream = stream;
	const remote = $id('nc-call-remote');
	const placeholder = $id('nc-call-placeholder');
	if (remote) {
		remote.srcObject = stream;
		const played = remote.play();
		if (played && typeof played.catch === 'function') played.catch(() => {});
	}
	const hasVideo = stream.getVideoTracks().length > 0;
	if (remote) remote.classList.toggle('nc-call-hidden', !hasVideo);
	if (placeholder) placeholder.classList.toggle('nc-call-hidden', hasVideo);
}

function renderStage() {
	const remote = $id('nc-call-remote');
	const placeholder = $id('nc-call-placeholder');
	if (!remote || !placeholder) return;
	const hasRemoteVideo = !!(state.remoteStream && state.remoteStream.getVideoTracks().length > 0);
	remote.classList.toggle('nc-call-hidden', !hasRemoteVideo);
	placeholder.classList.toggle('nc-call-hidden', hasRemoteVideo);
}

function renderLocalVideoVisibility() {
	const local = $id('nc-call-local');
	if (!local) return;
	const show = state.callType === 'video' && !state.camOff && !!state.localStream;
	local.classList.toggle('nc-call-hidden', !show);
	const placeholder = $id('nc-call-placeholder');
	if (placeholder && state.callType === 'audio') {
		placeholder.classList.remove('nc-call-hidden');
	}
}

function updateMuteButton() {
	const btn = $id('nc-call-mute');
	if (!btn) return;
	btn.classList.toggle('nc-call-muted', state.muted);
	btn.title = state.muted ? t('call.unmute', '取消静音') : t('call.mute', '静音');
	btn.setAttribute('aria-label', btn.title);
}

function updateCamButton() {
	const btn = $id('nc-call-cam');
	if (!btn) return;
	btn.classList.toggle('nc-call-cam-off', state.camOff);
	btn.title = state.camOff ? t('call.cam_on', '打开摄像头') : t('call.cam_off', '关闭摄像头');
	btn.setAttribute('aria-label', btn.title);
}

function toggleMute() {
	if (!state.localStream) return;
	const tracks = state.localStream.getAudioTracks();
	state.muted = !state.muted;
	tracks.forEach(track => { track.enabled = !state.muted; });
	updateMuteButton();
}

function toggleCam() {
	if (!state.localStream || state.callType !== 'video') return;
	const tracks = state.localStream.getVideoTracks();
	state.camOff = !state.camOff;
	tracks.forEach(track => { track.enabled = !state.camOff; });
	updateCamButton();
	renderLocalVideoVisibility();
}

/* ------------------------------------------------------------------ */
/* 初始化 / Bootstrap                                                  */
/* ------------------------------------------------------------------ */

const OVERLAY_HTML = `
<div id="nc-call-overlay" class="nc-call-overlay nc-call-hidden" role="dialog" aria-modal="true">
	<div class="nc-call-card">
		<div class="nc-call-header">
			<div class="nc-call-peer">
				<span class="nc-call-peer-avatar" id="nc-call-peer-avatar"></span>
				<div class="nc-call-peer-meta">
					<div class="nc-call-peer-name" id="nc-call-peer-name"></div>
					<div class="nc-call-title" id="nc-call-title"></div>
					<div class="nc-call-status-line" id="nc-call-status-line"></div>
				</div>
			</div>
			<div class="nc-call-timer" id="nc-call-timer">00:00</div>
		</div>

		<div class="nc-call-stage" id="nc-call-stage">
			<video class="nc-call-remote-video" id="nc-call-remote" autoplay playsinline></video>
			<div class="nc-call-placeholder" id="nc-call-placeholder">
				<div class="nc-call-placeholder-avatar" id="nc-call-placeholder-avatar"></div>
				<div class="nc-call-placeholder-name" id="nc-call-placeholder-name"></div>
			</div>
			<video class="nc-call-local-video" id="nc-call-local" autoplay playsinline muted></video>
		</div>

		<div class="nc-call-incoming-actions nc-call-hidden" id="nc-call-incoming-actions">
			<button type="button" class="nc-call-action nc-call-action-decline" id="nc-call-decline">
				<span class="nc-call-action-icon">✕</span>
				<span></span>
			</button>
			<button type="button" class="nc-call-action nc-call-action-accept" id="nc-call-accept">
				<span class="nc-call-action-icon">✓</span>
				<span></span>
			</button>
		</div>

		<div class="nc-call-controls" id="nc-call-controls">
			<button type="button" class="nc-call-ctrl" id="nc-call-mute" title="">
				<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path>
					<path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
					<line x1="12" y1="19" x2="12" y2="23"></line>
					<line x1="8" y1="23" x2="16" y2="23"></line>
					<line class="nc-call-slash" x1="3" y1="3" x2="21" y2="21"></line>
				</svg>
			</button>
			<button type="button" class="nc-call-ctrl" id="nc-call-cam" title="">
				<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<polygon points="23 7 16 12 23 17 23 7"></polygon>
					<rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>
					<line class="nc-call-slash" x1="3" y1="3" x2="21" y2="21"></line>
				</svg>
			</button>
			<button type="button" class="nc-call-ctrl nc-call-ctrl-danger" id="nc-call-hangup" title="">
				<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"></path>
					<line x1="23" y1="1" x2="1" y2="23"></line>
				</svg>
			</button>
		</div>
	</div>
</div>

<div id="nc-call-picker" class="nc-call-picker nc-call-hidden">
	<div class="nc-call-picker-backdrop" id="nc-call-picker-backdrop"></div>
	<div class="nc-call-picker-card" role="dialog" aria-modal="true">
		<div class="nc-call-picker-header">
			<span id="nc-call-picker-title"></span>
			<button type="button" class="nc-call-picker-cancel" id="nc-call-picker-cancel" aria-label="cancel">✕</button>
		</div>
		<div class="nc-call-picker-list" id="nc-call-picker-list"></div>
	</div>
</div>
`;

const BUTTONS_HTML = `
<div class="nc-call-buttons" id="nc-call-buttons">
	<button type="button" class="nc-call-start-btn" data-call-type="audio" title="">
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path>
		</svg>
	</button>
	<button type="button" class="nc-call-start-btn" data-call-type="video" title="">
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<polygon points="23 7 16 12 23 17 23 7"></polygon>
			<rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>
		</svg>
	</button>
</div>
`;

function mountUI() {
	if ($id('nc-call-overlay')) return;
	document.body.insertAdjacentHTML('beforeend', OVERLAY_HTML);

	// 呼叫按钮插到发送按钮左边
	const sendBtn = $('.chat-input-area .send-message-btn') || $('.send-message-btn');
	if (sendBtn && sendBtn.parentNode) {
		sendBtn.insertAdjacentHTML('beforebegin', BUTTONS_HTML);
	} else {
		const inputArea = $('.chat-input-area');
		if (inputArea) inputArea.insertAdjacentHTML('beforeend', BUTTONS_HTML);
	}

	bindUIEvents();
	localizeStaticUI();
}

function localizeStaticUI() {
	const audioBtn = document.querySelector('#nc-call-buttons [data-call-type="audio"]');
	const videoBtn = document.querySelector('#nc-call-buttons [data-call-type="video"]');
	if (audioBtn) {
		audioBtn.title = t('call.start_voice_call', '发起语音通话');
		audioBtn.setAttribute('aria-label', audioBtn.title);
	}
	if (videoBtn) {
		videoBtn.title = t('call.start_video_call', '发起视频通话');
		videoBtn.setAttribute('aria-label', videoBtn.title);
	}

	const acceptBtn = $id('nc-call-accept');
	if (acceptBtn) acceptBtn.lastElementChild.textContent = t('call.accept', '接听');

	const declineBtn = $id('nc-call-decline');
	if (declineBtn) declineBtn.lastElementChild.textContent = t('call.decline', '拒绝');

	const hangup = $id('nc-call-hangup');
	if (hangup) {
		hangup.title = t('call.hang_up', '挂断');
		hangup.setAttribute('aria-label', hangup.title);
	}

	updateMuteButton();
	updateCamButton();
}

function bindUIEvents() {
	const bind = (id, handler) => {
		const el = $id(id);
		if (el) el.addEventListener('click', handler);
	};

	bind('nc-call-accept', () => acceptCall());
	bind('nc-call-decline', () => declineCall('declined'));
	bind('nc-call-hangup', () => {
		if (state.status === 'incoming') {
			declineCall('declined');
		} else {
			endCall('hangup');
		}
	});
	bind('nc-call-mute', () => toggleMute());
	bind('nc-call-cam', () => toggleCam());

	const buttons = $id('nc-call-buttons');
	if (buttons) {
		buttons.querySelectorAll('.nc-call-start-btn').forEach((btn) => {
			btn.addEventListener('click', () => {
				startCall(btn.getAttribute('data-call-type') === 'video' ? 'video' : 'audio')
					.catch((error) => {
						console.error('[webrtc] startCall failed', error);
						systemMsg(t('call.start_failed', '发起通话失败，请重试'));
					});
			});
		});
	}
}

export function initWebRTC() {
	if (state.initialized) return;
	state.initialized = true;

	mountUI();

	window.addEventListener('nodecrypt:webrtc-signal', (event) => {
		const detail = event.detail || {};
		handleIncomingSignal(detail.idx, detail.clientId, detail.userName, detail.data);
	});

	window.addEventListener('nodecrypt:webrtc-peer-left', (event) => {
		const detail = event.detail || {};
		handlePeerLeft(detail.idx, detail.clientId);
	});

	window.addEventListener('nodecrypt:webrtc-room-switch', () => {
		closePicker();
		resetWebRTC();
	});

	window.addEventListener('languageChange', () => {
		// 语言切换后重新填充静态文案
		if ($id('nc-call-overlay')) localizeStaticUI();
	});

	window.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape') return;
		const picker = $id('nc-call-picker');
		if (picker && !picker.classList.contains('nc-call-hidden')) {
			closePicker();
			return;
		}
		if (state.status === 'incoming') {
			declineCall('declined');
		} else if (state.status !== 'idle') {
			endCall('hangup');
		}
	});

	window.addEventListener('beforeunload', () => {
		if (state.status !== 'idle') {
			sendSignal('end', { reason: 'unload' });
			cleanupCall();
		}
	});
}
