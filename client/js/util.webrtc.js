// WebRTC 语音 / 视频通话（1 对 1 + 多人 mesh 群聊）
// WebRTC voice & video calls (1:1 and small-group mesh) for NodeCrypt
//
// 设计要点 / Design notes:
// - 信令全程走 NodeCrypt 已有的端到端加密通道：邀请/加入用点对点直发，公开通话用房间广播
// - 2 人通话是浏览器之间的 P2P mesh（DTLS-SRTP 本身端到端）
// - 3 人以上自动切到 SFU 中转：每人只上行 1 路，由 SFU 分发给其他人
// - 注意：走 SFU 时媒体在服务器侧终止，服务器能看到音视频（聊天与信令仍端到端加密）；
//   SFU 不可用时自动回退 mesh，2 人直连则是浏览器之间全程端到端
// - 服务端只中继加密信令
// - 群通话：发起者多选成员定向邀请，或勾选“公开”让房间内任何人从横幅加入
// - 新加入者向名单中每个已在线成员发 offer，已在线成员只应答——避免多人同时呼叫的 offer 冲突
// - 接听/加入前不申请麦克风摄像头，用户确认后才 getUserMedia

import { roomsData, activeRoomIndex } from './room.js';
import { addSystemMsg } from './chat.js';
import { avatarHTML } from './util.avatar.js';
import { escapeHTML } from './util.string.js';
import { $, $id } from './util.dom.js';
import { t } from './util.i18n.js';
import { SfuConnection } from './sfu.js';

const SIGNAL_TYPE = 'webrtc-signal';
const MAX_PARTICIPANTS = 6;
const RING_TIMEOUT_MS = 60000;   // 被邀请方等待接听
const JOIN_TIMEOUT_MS = 15000;   // 加入者等待房主名单
const PUBLIC_BANNER_ID = 'nc-call-banner';
const SFU_MIN_PARTICIPANTS = 3;   // 3 人起才值得切换到 SFU（2 人直连最省）
const MESH_SOFT_LIMIT = 4;        // 点对点兜底时超过这个人数提示上行压力
const SFU_RETRY_COOLDOWN_MS = 30000;
const SFU_MAX_ATTEMPTS = 3;
const VIDEO_BITRATE_LADDER = { 2: 1200000, 3: 900000, 4: 700000, 5: 550000, 6: 450000 };

const DEFAULT_ICE_SERVERS = [
	{ urls: 'stun:stun.cloudflare.com:3478' },
	{ urls: 'stun:stun.l.google.com:19302' }
];

const state = {
	status: 'idle',          // idle | incoming | connecting | active
	callType: null,          // audio | video
	sessionId: null,
	hostId: null,
	selfRealId: null,        // 服务器未告知时的真实 clientId（由加入者回传）
	hostName: '',
	isHost: false,
	mode: 'direct',          // direct | public
	participants: new Map(), // clientId -> { clientId, name, pc, stream, connected }
	tiles: new Map(),        // clientId -> tile elements
	localStream: null,
	startedAt: 0,
	timerId: null,
	ringTimer: null,
	joinTimer: null,
	muted: false,
	camOff: false,
	incoming: null,          // { sessionId, callType, hostId, hostName, mode }
	publicInvite: null,      // { sessionId, callType, hostId, hostName, count }
	dismissedSession: null,
	picking: false,
	pickerResolver: null,
	iceQueues: new Map(),
	initialized: false,

	// 传输层 / transport
	transport: 'mesh',       // mesh | sfu
	sfu: null,               // SfuConnection
	sfuSessionId: null,
	sfuFailed: false,        // 当前是否处于回退状态
	sfuFailedAt: 0,          // 上次回退时间（冷却后允许再试）
	sfuAttempts: 0,         // 本次通话已尝试切换 SFU 的次数
	sfuSwitchAt: 0,          // 本次切换开始的时刻（宽限期内不接受迟到的 mesh offer）
	sfuRetryTimer: null,     // 冷却后重试切换
	sfuDecoded: new Set(),   // 已经解出画面的 mid（看门狗不再重复检查）
	meshWarned: false,       // 是否提示过点对点人数偏多
	floating: false,         // 通话是否收进了悬浮窗
	lastCall: null,          // 上一通通话信息（挂断/拒绝后可重新加入）
	rejoin: false,           // 当前横幅是否是“重新加入”
	sessionPeers: new Set(), // 本次通话邀请过/参与过的 clientId（结束时逐个通知，含未接与已离开的）
	switchCameraBusy: false, // 切换摄像头进行中
	facing: 'user',          // 当前摄像头朝向（user 前置 / environment 后置）
	sfuStallRetries: new Map(), // clientId -> 已为重试重建过几次
	sfuRestarts: 0,          // 本次通话重建 SFU 的次数
	publications: new Map(), // clientId -> { clientId, name, sfuSessionId, tracks:[] }
	subscribedTo: new Set(), // 已订阅的 clientId
	subscribing: false,      // 订阅进行中（防重复订阅）
	subscribeTimer: null,    // 订阅重试定时器
	subscribeFailures: 0,    // 连续订阅失败次数（成功即清零）
	subscribeAt: new Map(),  // clientId -> 最近一次订阅成功时间
	sfuWatchTimer: null,     // 卡流检测定时器
	sfuStalling: false,      // 卡流检测进行中
	remoteStreams: new Map(),// clientId -> MediaStream（SFU 下音视频分开到达，需要合并）
	peerMedia: new Map(),    // clientId -> { muted, camOff }（对方麦克风/摄像头状态）
};

/* ------------------------------------------------------------------ */
/* 基础工具 / Helpers                                                   */
/* ------------------------------------------------------------------ */

function getRoom() {
	return activeRoomIndex >= 0 ? roomsData[activeRoomIndex] : null;
}

function myId() {
	const rd = getRoom();
	if (!rd) return null;
	if (rd.myId) return rd.myId;
	// 老版本服务器不告诉客户端自己的 clientId，这里用一个本地稳定标识兜底，
	// 只用于本地区分自己（真正的对端 id 始终来自收到的信令）
	// Older servers do not report the client's own id, so use a local stable marker.
	if (!rd.callSelfId) {
		rd.callSelfId = `self-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
	}
	return rd.callSelfId;
}

function myName() {
	const rd = getRoom();
	return rd ? (rd.myUserName || '') : '';
}

function inCall() {
	return state.status === 'connecting' || state.status === 'active';
}

// 把自己也登记进参与者名单（统计人数、生成名单时都要用到）
function addSelfParticipant() {
	const id = myId();
	if (!id) return;
	if (!state.participants.has(id)) {
		state.participants.set(id, {
			clientId: id,
			name: myName() || t('call.me', '我'),
			pc: null,
			stream: null,
			connected: true,
			self: true
		});
	}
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

function isMobileDevice() {
	return typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

// 目标码率：人数越多单路越小；页面在后台时进一步压低，省电省流量
function targetVideoBitrate() {
	if (typeof document !== 'undefined' && document.hidden) return 200000;
	const count = state.participants.size || 2;
	const counts = Object.keys(VIDEO_BITRATE_LADDER).map(Number).sort((a, b) => a - b);
	let bitrate = VIDEO_BITRATE_LADDER[counts[counts.length - 1]];
	for (const limit of counts) {
		if (count <= limit) { bitrate = VIDEO_BITRATE_LADDER[limit]; break; }
	}
	return bitrate;
}

// 给视频发送端套上码率上限（语音不动，让 Opus 自己按网络调整）
function applySenderLimits(sender, track) {
	if (!track || track.kind !== 'video') return;
	try { if ('contentHint' in track) track.contentHint = 'motion'; } catch (error) { /* 老浏览器不支持 */ }
	if (!sender || typeof sender.getParameters !== 'function') return;
	let params = null;
	try { params = sender.getParameters(); } catch (error) { return; }
	if (!params || !Array.isArray(params.encodings) || params.encodings.length === 0) return;
	const maxBitrate = targetVideoBitrate();
	if (params.encodings.every((encoding) => encoding.maxBitrate === maxBitrate)) return;
	params.encodings.forEach((encoding) => { encoding.maxBitrate = maxBitrate; });
	try { sender.setParameters(params).catch(() => {}); } catch (error) { /* 有些浏览器只读 */ }
}

// 人数变化 / 前后台切换后刷新所有发送端
function refreshSenderLimits() {
	const pcs = [];
	if (state.sfu && state.sfu.pc) pcs.push(state.sfu.pc);
	state.participants.forEach((p) => { if (p && p.pc) pcs.push(p.pc); });
	pcs.forEach((pc) => {
		if (!pc || typeof pc.getSenders !== 'function') return;
		pc.getSenders().forEach((sender) => {
			if (sender && sender.track) applySenderLimits(sender, sender.track);
		});
	});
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
		return avatarHTML(name || 'Anonymous').replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
	} catch (error) {
		return '';
	}
}

function peopleLabel(count) {
	return `${count}${t('call.people_unit', ' 人')}`;
}

/* ------------------------------------------------------------------ */
/* 信令 / Signaling                                                     */
/* ------------------------------------------------------------------ */

function signal(kind, payload = {}, toId = null, sessionId = null) {
	const rd = getRoom();
	if (!rd || !rd.chat || typeof rd.chat.sendDirectMessage !== 'function' || !toId) return false;
	return rd.chat.sendDirectMessage(toId, SIGNAL_TYPE, {
		kind,
		sessionId: sessionId || state.sessionId,
		callType: state.callType,
		mode: state.mode,
		hostId: state.hostId,
		hostName: state.hostName || myName(),
		from: myId(),
		name: rd.myUserName || '',
		payload
	});
}

// 房间广播（公开通话邀请/结束、人数更新）
function broadcast(kind, extra = {}, sessionId = null) {
	const rd = getRoom();
	if (!rd || !rd.chat || typeof rd.chat.sendChannelMessage !== 'function') return false;
	return rd.chat.sendChannelMessage(SIGNAL_TYPE, {
		kind,
		sessionId: sessionId || state.sessionId,
		callType: state.callType,
		mode: 'public',
		hostId: state.hostId,
		hostName: state.hostName || myName(),
		from: myId(),
		name: rd.myUserName || '',
		count: state.participants.size,
		...extra
	});
}

// 老版本服务器不告诉客户端自己的 clientId，这时 myId() 返回本地标记
// Older servers do not report our own clientId, in which case myId() returns a local marker
function isLocalMarker(id) {
	return typeof id === 'string' && id.indexOf('self-') === 0;
}

function canReach(clientId) {
	const rd = getRoom();
	if (!rd || !rd.chat || !rd.chat.channel) return false;
	const ch = rd.chat.channel[clientId];
	return !!(ch && ch.shared && ch.username);
}

// 自己的麦克风/摄像头状态：静音和关摄像头都要让房间里的人看到
// Our mic/camera state, so everyone in the call sees the same badges
function mediaState() {
	return { muted: !!state.muted, camOff: !!state.camOff };
}

function sendMediaState(toId) {
	if (!toId) return;
	signal('media', mediaState(), toId);
}

function broadcastMediaState() {
	state.participants.forEach((participant, clientId) => {
		if (clientId === myId()) return;
		if (!canReach(clientId)) return;
		sendMediaState(clientId);
	});
}

function onMediaState(clientId, payload) {
	state.peerMedia.set(clientId, { muted: !!(payload && payload.muted), camOff: !!(payload && payload.camOff) });
	const tile = state.tiles.get(clientId);
	if (tile) {
		updateTileVideo(tile);
		updateTileFlags(tile);
	}
}

export function handleIncomingSignal(idx, clientId, userName, data) {
	if (idx !== activeRoomIndex) return;
	if (!data || typeof data !== 'object' || !data.kind) return;
	if (data.from && data.from === myId()) return;

	const name = data.name || userName || clientId;
	const payload = data.payload || {};

	switch (data.kind) {
		case 'invite':
			return onInvite(clientId, name, data);
		case 'public-invite':
			return onPublicInvite(clientId, name, data);
		case 'public-end':
			return onPublicEnd(data);
		case 'join':
			return onJoinRequest(clientId, name, data);
		case 'roster':
			return onRoster(clientId, data);
		case 'peer-joined':
			return onPeerJoined(clientId, name, payload);
		case 'offer':
			return onOffer(clientId, name, data);
		case 'answer':
			return onAnswer(clientId, data);
		case 'ice':
			return onIce(clientId, data);
		case 'leave':
			return onLeaveNotice(clientId, data);
		case 'peer-left':
			return onPeerLeftNotice(payload);
		case 'decline':
			return onDecline(clientId, payload);
		case 'full':
			return onFull(clientId);
		case 'end':
			return onEndNotice(clientId, payload);
		case 'rejoin-request':
			return onRejoinRequest(clientId, name, data);
		case 'sfu-start':
			return onSfuStart(clientId, data);
		case 'sfu-pub':
			return onSfuPublication(clientId, name, data);
		case 'media':
			return onMediaState(clientId, payload);
		default:
			return;
	}
}

async function onOffer(clientId, name, data) {
	if (state.transport === 'sfu') {
		const conn = state.sfu;
		const pc = conn && conn.pc;
		const healthy = pc && ['new', 'connecting', 'connected'].includes(pc.connectionState);
		// 刚切过去的一段时间里，SFU 的连接可能还在建（pc 还没创建），或者还有
		// mesh 时代的 offer 在路上。这时候绝不能因为一条迟到的 offer 就放弃 SFU，
		// 否则切换会被自己的旧连接打断（表现为刚切就退回点对点）。
		const grace = Date.now() - (state.sfuSwitchAt || 0) < 15000;
		const opening = !!(conn && (conn.opening || !conn.pc));
		if (healthy || grace || opening) {
			// 提醒对方也切到 SFU，并把我们的发布信息补给他
			signal('sfu-start', {}, clientId);
			if (state.sfuSessionId) announcePublication(clientId);
			return;
		}
		// 已经过了宽限期、SFU 也确实挂了：退回点对点再处理这个 offer
		fallbackToMesh('peer_fallback');
	}
	if (!inCall() || (data.sessionId && data.sessionId !== state.sessionId)) {
		signal('decline', { reason: 'busy' }, clientId, data.sessionId);
		return;
	}
	const sdp = data.payload && data.payload.sdp;
	if (!sdp) return;

	if (!state.participants.has(clientId)) addParticipant(clientId, name);
	const p = ensurePeer(clientId, name);

	try {
		if (p.pc.signalingState !== 'stable') {
			closePeer(clientId);
			ensurePeer(clientId, name);
		}
		const pc = state.participants.get(clientId).pc;
		await pc.setRemoteDescription(new RTCSessionDescription(sdp));
		flushIce(clientId);
		const answer = await pc.createAnswer();
		await pc.setLocalDescription(answer);
		signal('answer', { sdp: { type: answer.type, sdp: answer.sdp } }, clientId);
		setStatusText(t('call.connecting', '连接中…'));
	} catch (error) {
		console.error('[webrtc] answer offer failed', error);
	}
}

async function onAnswer(clientId, data) {
	const p = state.participants.get(clientId);
	if (!p || !p.pc) return;
	if (data.sessionId && data.sessionId !== state.sessionId) return;
	const sdp = data.payload && data.payload.sdp;
	if (!sdp) return;
	try {
		await p.pc.setRemoteDescription(new RTCSessionDescription(sdp));
		flushIce(clientId);
		setStatusText(t('call.connecting', '连接中…'));
	} catch (error) {
		console.error('[webrtc] setRemoteDescription(answer) failed', error);
	}
}

async function onIce(clientId, data) {
	const p = state.participants.get(clientId);
	if (!p) return;
	if (data.sessionId && data.sessionId !== state.sessionId) return;
	const candidate = data.payload && data.payload.candidate;
	if (!candidate) return;
	if (!p.pc || !p.pc.remoteDescription) {
		queueIce(clientId, candidate);
		return;
	}
	try {
		await p.pc.addIceCandidate(new RTCIceCandidate(candidate));
	} catch (error) {
		console.warn('[webrtc] addIceCandidate failed', error);
	}
}

function queueIce(clientId, candidate) {
	const q = state.iceQueues.get(clientId) || [];
	q.push(candidate);
	state.iceQueues.set(clientId, q);
}

function flushIce(clientId) {
	const p = state.participants.get(clientId);
	const q = state.iceQueues.get(clientId) || [];
	state.iceQueues.delete(clientId);
	if (!p || !p.pc) return;
	q.forEach(async (candidate) => {
		try {
			await p.pc.addIceCandidate(new RTCIceCandidate(candidate));
		} catch (error) {
			console.warn('[webrtc] queued addIceCandidate failed', error);
		}
	});
}

/* ------------------------------------------------------------------ */
/* 发起 / 邀请 / 加入                                                  */
/* ------------------------------------------------------------------ */

export async function startCall(type, planArg) {
	if (state.picking) return;
	if (inCall() || state.status === 'incoming') {
		systemMsg(t('call.already_in_call', '当前已在通话中'));
		return;
	}
	if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof RTCPeerConnection === 'undefined') {
		systemMsg(t('call.unsupported', '当前浏览器不支持 WebRTC 通话'));
		return;
	}

	state.picking = true;
	let plan = planArg;
	try {
		plan = planArg || quickPlan() || await pickPlan(type);
	} finally {
		state.picking = false;
	}
	if (!plan) return;

	const rd = getRoom();
	if (!rd || !rd.chat) {
		systemMsg(t('call.not_in_room', '请先进入房间再发起通话'));
		return;
	}

	const mode = plan.mode === 'public' ? 'public' : 'direct';
	const targets = (plan.targets || []).filter(user => user && user.clientId && canReach(user.clientId));
	if (mode !== 'public' && targets.length === 0) {
		systemMsg(t('call.no_peer', '房间里没有可邀请的成员'));
		return;
	}

	state.status = 'connecting';
	state.callType = type === 'video' ? 'video' : 'audio';
	state.sessionId = `${myId()}-${Date.now()}`;
	state.hostId = myId();
	state.hostName = myName() || 'Host';
	state.isHost = true;
	state.mode = mode;
	state.participants.clear();
	state.iceQueues.clear();
	state.muted = false;
	state.camOff = false;

	showOverlay('call');
	addSelfParticipant();
	updateHeader();
	renderSelfTile();
	setStatusText(t('call.requesting_media', '正在获取麦克风/摄像头…'));

	try {
		await acquireMedia(state.callType);
	} catch (error) {
		handleMediaError(error);
		cleanupAll();
		return;
	}

	if (!inCall()) {
		stopLocalStream();
		return;
	}
	attachSelfStream();

	if (mode === 'public') {
		broadcast('public-invite');
		setStatusText(t('call.waiting_members', '等待成员加入…'));
	} else {
		let invited = 0;
		targets.forEach((user) => {
			state.sessionPeers.add(user.clientId);
			if (signal('invite', { callType: state.callType, mode }, user.clientId)) invited++;
		});
		setStatusText(invited > 0
			? t('call.calling_peers', '正在邀请成员…')
			: t('call.signal_failed', '通话信令发送失败，请重试'));
	}
	updateHeader();
}

function onInvite(clientId, name, data) {
	if (inCall() || state.status === 'incoming') {
		signal('decline', { reason: 'busy' }, clientId, data.sessionId);
		return;
	}
	if (!data.sessionId) return;

	state.status = 'incoming';
	state.callType = data.callType === 'video' ? 'video' : 'audio';
	state.sessionId = data.sessionId;
	state.hostId = clientId || data.hostId;
	state.hostName = data.hostName || name;
	state.mode = data.mode || 'direct';
	state.incoming = { sessionId: data.sessionId, callType: state.callType, hostId: state.hostId, hostName: state.hostName, mode: state.mode };
	rememberCall({
		sessionId: data.sessionId,
		mode: state.mode,
		hostId: state.hostId,
		hostName: state.hostName,
		callType: state.callType
	});

	showOverlay('incoming');
	renderIncomingHero(name);
	updateHeader();
	setStatusText(t('call.invite_hint', '邀请你加入通话'));
	try {
		if (navigator.vibrate) navigator.vibrate([300, 200, 300]);
	} catch (error) { /* ignore */ }

	clearRingTimer();
	state.ringTimer = setTimeout(() => {
		if (state.status === 'incoming') declineInvite('timeout');
	}, RING_TIMEOUT_MS);
}

async function acceptInvite() {
	const inv = state.incoming;
	if (!inv || state.status !== 'incoming') return;
	clearRingTimer();
	state.incoming = null;

	state.status = 'connecting';
	state.callType = inv.callType;
	state.sessionId = inv.sessionId;
	state.hostId = inv.hostId;
	state.hostName = inv.hostName;
	state.mode = inv.mode || 'direct';
	state.isHost = false;
	state.participants.clear();
	state.iceQueues.clear();
	state.muted = false;
	state.camOff = false;

	hideBanner();
	showOverlay('call');
	addSelfParticipant();
	updateHeader();
	renderSelfTile();
	setStatusText(t('call.requesting_media', '正在获取麦克风/摄像头…'));

	try {
		await acquireMedia(state.callType);
	} catch (error) {
		handleMediaError(error);
		signal('decline', { reason: 'media_error' }, inv.hostId, inv.sessionId);
		cleanupAll();
		return;
	}

	if (!inCall()) { stopLocalStream(); return; }
	attachSelfStream();
	setStatusText(t('call.joining', '正在加入…'));

	if (!signal('join', { hostIdHint: inv.hostId }, inv.hostId, inv.sessionId)) {
		systemMsg(t('call.join_failed', '加入通话失败，请重试'));
		cleanupAll();
		return;
	}

	clearJoinTimer();
	state.joinTimer = setTimeout(() => {
		if (state.status === 'connecting' && state.participants.size <= 1) {
			systemMsg(t('call.join_failed', '加入通话失败，请重试'));
			cleanupAll();
		}
	}, JOIN_TIMEOUT_MS);
}

function declineInvite(reason = 'declined') {
	const inv = state.incoming;
	if (!inv) return;
	signal('decline', { reason }, inv.hostId, inv.sessionId);
	clearRingTimer();
	state.incoming = null;
	cleanupAll();
	if (reason === 'declined') systemMsg(t('call.you_declined', '已拒绝来电'));
	showRejoinBanner();
}

// 公开通话：非参与者点“加入”
async function joinPublic() {
	const info = state.publicInvite;
	if (!info || inCall() || state.status === 'incoming') return;

	state.status = 'connecting';
	state.callType = info.callType === 'video' ? 'video' : 'audio';
	state.sessionId = info.sessionId;
	state.hostId = info.hostId;
	state.hostName = info.hostName;
	state.mode = 'public';
	state.isHost = false;
	state.participants.clear();
	state.iceQueues.clear();

	hideBanner();
	showOverlay('call');
	addSelfParticipant();
	updateHeader();
	renderSelfTile();
	setStatusText(t('call.requesting_media', '正在获取麦克风/摄像头…'));

	try {
		await acquireMedia(state.callType);
	} catch (error) {
		handleMediaError(error);
		cleanupAll();
		return;
	}

	if (!inCall()) { stopLocalStream(); return; }
	attachSelfStream();
	setStatusText(t('call.joining', '正在加入…'));

	if (!signal('join', { hostIdHint: info.hostId }, info.hostId, info.sessionId)) {
		systemMsg(t('call.join_failed', '加入通话失败，请重试'));
		cleanupAll();
		return;
	}

	clearJoinTimer();
	state.joinTimer = setTimeout(() => {
		if (state.status === 'connecting' && state.participants.size <= 1) {
			systemMsg(t('call.join_failed', '加入通话失败，请重试'));
			cleanupAll();
		}
	}, JOIN_TIMEOUT_MS);
}

/* ------------------------------------------------------------------ */
/* 主持人处理加入 / 名单                                               */
/* ------------------------------------------------------------------ */

function onJoinRequest(clientId, name, data) {
	if (!data || !data.sessionId) return;
	if (!inCall()) {
		// 通话早就结束了（横幅或邀请迟到），直接回复结束，别让对方干等 15 秒
		signal('end', { reason: 'ended' }, clientId, data.sessionId);
		return;
	}
	if (!state.isHost) return;
	if (data.sessionId !== state.sessionId) {
		signal('end', { reason: 'ended' }, clientId, data.sessionId);
		return;
	}
	if (state.participants.has(clientId)) return;

	if (state.participants.size >= MAX_PARTICIPANTS) {
		signal('full', {}, clientId);
		return;
	}

	addParticipant(clientId, name);
	state.sessionPeers.add(clientId);

	// 老版本服务器上我们不知道自己的 clientId，加入者会把真实的 id 传过来
	// On older servers we do not know our own clientId; the joiner reports the real one
	const hint = data.payload && data.payload.hostIdHint;
	if (isLocalMarker(state.hostId) && typeof hint === 'string' && /^[a-f0-9]{8,64}$/i.test(hint)) {
		state.hostId = hint;
		state.selfRealId = hint;
	}

	const others = [];
	state.participants.forEach((p) => {
		if (p.clientId === clientId) return;
		others.push({
			clientId: p.self ? (state.selfRealId || p.clientId) : p.clientId,
			name: p.name
		});
	});

	// 名单里排除加入者自己，包含主持人与已有成员
	signal('roster', {
		callType: state.callType,
		mode: state.mode,
		hostId: state.hostId,
		hostName: state.hostName,
		peers: others
	}, clientId);

	others.forEach((peer) => {
		if (peer.clientId === myId()) return;
		signal('peer-joined', { clientId, name, count: state.participants.size }, peer.clientId);
	});

	updateHeader();
	setStatusText(t('call.connected', '通话中'));
	if (state.mode === 'public') broadcast('public-invite');

	// 已经在 SFU 模式下：让新加入者一起切过来，并把我们的发布告诉他
	if (state.transport === 'sfu') {
		signal('sfu-start', {}, clientId);
		if (state.sfuSessionId) {
			signal('sfu-pub', { sfuSessionId: state.sfuSessionId, tracks: publishedTrackNames() }, clientId);
		}
	} else {
		maybeUpgradeToSfu();
	}
}

function onRoster(clientId, data) {
	// 会话 id 才是唯一标识；hostId 在旧服务器上可能只是发起方的本地标记
	// The session id identifies the call; hostId may be a local marker on older servers
	if (data.sessionId && data.sessionId !== state.sessionId) return;
	if (!data.sessionId && data.hostId !== clientId) return;
	clearJoinTimer();

	const payload = data.payload || {};
	const peers = Array.isArray(payload.peers) ? payload.peers : [];
	peers.forEach((peer) => {
		if (!peer || !peer.clientId || peer.clientId === myId()) return;
		if (!state.participants.has(peer.clientId)) addParticipant(peer.clientId, peer.name);
		if (state.transport !== 'sfu') connectTo(peer.clientId, peer.name);
	});
	maybeUpgradeToSfu();

	setStatusText(peers.length > 0 ? t('call.connecting', '连接中…') : t('call.connected', '通话中'));
}

function onPeerJoined(clientId, name, payload) {
	sendMediaState(clientId);
	if (!inCall()) return;
	if (payload && payload.sessionId && payload.sessionId !== state.sessionId) return;
	const joinedId = (payload && payload.clientId) || clientId;
	if (!joinedId || joinedId === myId()) return;
	if (!state.participants.has(joinedId)) addParticipant(joinedId, (payload && payload.name) || name);
	updateHeader();
	maybeUpgradeToSfu();
}

async function connectTo(clientId, name) {
	const existing = state.participants.get(clientId);
	if (existing && existing.pc && existing.pc.signalingState !== 'stable') return;
	const p = ensurePeer(clientId, name);
	try {
		const offer = await p.pc.createOffer();
		await p.pc.setLocalDescription(offer);
		signal('offer', { sdp: { type: offer.type, sdp: offer.sdp } }, clientId);
	} catch (error) {
		console.error('[webrtc] createOffer failed', error);
	}
}

/* ------------------------------------------------------------------ */
/* SFU 传输层（3 人以上，上行只有 1 路）                                */
/*                                                                     */
/* 媒体由 SFU 中转，服务器侧能看到音视频（聊天/信令仍然端到端加密）。   */
/* ------------------------------------------------------------------ */

function publishedTrackNames() {
	const names = [];
	if (state.localStream) {
		state.localStream.getTracks().forEach((track) => {
			names.push(track.kind === 'video' ? 'camera' : 'microphone');
		});
	}
	return names;
}

// 是否满足整体切换条件：3 人以上、本次通话还没失败过
function sfuWorthSwitching() {
	if (state.transport === 'sfu') return false;
	if (!state.isHost) return false;
	if (state.participants.size < SFU_MIN_PARTICIPANTS) return false;
	if (state.sfuFailed) {
		// 上一次失败会进入冷却；冷却过了再试一次，避免一次抖动整通都退不回来
		if (state.sfuAttempts >= SFU_MAX_ATTEMPTS) return false;
		if (Date.now() - (state.sfuFailedAt || 0) < SFU_RETRY_COOLDOWN_MS) return false;
	}
	return true;
}

function maybeUpgradeToSfu() {
	if (!inCall() || !sfuWorthSwitching()) return;
	const others = Array.from(state.participants.keys()).filter((id) => id !== myId());
	if (others.length < SFU_MIN_PARTICIPANTS - 1) return;
	others.forEach((cid) => signal('sfu-start', {}, cid));
	beginSfu();
}

async function beginSfu() {
	if (state.transport === 'sfu' || !inCall()) return;
	state.transport = 'sfu';
	state.sfuFailed = false;
	state.sfuSwitchAt = Date.now();
	state.sfuAttempts = (state.sfuAttempts || 0) + 1;
	state.subscribedTo.clear();
	state.publications.clear();
	state.remoteStreams.clear();
	state.sfuDecoded.clear();
	state.subscribeFailures = 0;
	state.subscribeAt.clear();
	if (state.subscribeTimer) { clearTimeout(state.subscribeTimer); state.subscribeTimer = null; }
	stopSfuWatch();
	setStatusText(t('call.sfu_switching', '切换到服务器中转…'));

	try {
		const conn = new SfuConnection({
			iceServers: getIceServers(),
			onTrack: handleSfuTrack,
			onStateChange: (connState) => {
				if (connState === 'failed' && state.transport === 'sfu') fallbackToMesh('connection_failed');
			},
			onError: (error) => console.warn('[sfu]', error)
		});
		state.sfu = conn;
		if (state.localStream && state.localStream.getTracks().length > 0) {
			if (!inCall() || state.transport !== 'sfu' || state.sfu !== conn) return;
			await conn.publish(state.localStream);
		} else {
			await conn.open();
		}
		state.sfuSessionId = conn.sessionId;
		// 先建后拆：SFU 上行就绪后再断点对点直连，切换期间画面不黑
		Array.from(state.participants.keys()).forEach((cid) => {
			if (cid === myId()) return;
			const p = state.participants.get(cid);
			if (p && p.pc) closePeer(cid);
		});
		refreshSenderLimits();
		announcePublication();
		subscribePending();
		startSfuWatch();
		setStatusText(t('call.sfu_active', '服务器中转（服务器可见音视频）'));
	} catch (error) {
		console.warn('[sfu] begin failed', error);
		fallbackToMesh(error && error.code);
	}
}

function announcePublication(targetId = null) {
	if (!state.sfuSessionId) return;
	const payload = {
		sfuSessionId: state.sfuSessionId,
		tracks: publishedTrackNames()
	};
	if (targetId) {
		signal('sfu-pub', payload, targetId);
		return;
	}
	Array.from(state.participants.keys()).forEach((cid) => {
		if (cid === myId()) return;
		signal('sfu-pub', payload, cid);
	});
}

function onSfuStart(clientId, data) {
	if (!inCall()) return;
	if (state.transport === 'sfu') {
		// 已经在 SFU 里：把我们的发布信息补给对方
		announcePublication(clientId);
		return;
	}
	beginSfu();
}

function onSfuPublication(clientId, name, data) {
	if (!inCall() || state.transport !== 'sfu') return;
	const payload = data.payload || {};
	if (!payload.sfuSessionId) return;
	const tracks = Array.isArray(payload.tracks) ? payload.tracks.filter(Boolean) : [];
	if (tracks.length === 0) return;
	state.publications.set(clientId, {
		clientId,
		name: name || 'Anonymous',
		sfuSessionId: payload.sfuSessionId,
		tracks
	});
	if (!state.participants.has(clientId)) addParticipant(clientId, name);
	subscribePending();
	updateHeader();
}

// 订阅失败重试：SFU 偶尔对刚协商过的 session 回一个没有 offer 的 200，
// 隔一会儿再试就能拿到。这里做有上限的退避重试，避免一个人订阅失败就永久黑屏。
const SUBSCRIBE_MAX_RETRIES = 5;

function scheduleSubscribeRetry() {
	if (state.subscribeTimer) return;
	if (!inCall() || state.transport !== 'sfu') return;
	state.subscribeFailures = (state.subscribeFailures || 0) + 1;
	if (state.subscribeFailures > SUBSCRIBE_MAX_RETRIES) return;
	const waitMs = Math.min(300 * state.subscribeFailures, 2000);
	state.subscribeTimer = setTimeout(() => {
		state.subscribeTimer = null;
		subscribePending();
	}, waitMs);
}

// 下一批要订阅的轨道：一次只取一个人的，保证一批里只有一个发布者
function nextSubscription(attempted) {
	for (const [clientId, pub] of state.publications) {
		if (state.subscribedTo.has(clientId) || attempted.has(clientId)) continue;
		if (!pub.sfuSessionId) continue;
		const entries = (Array.isArray(pub.tracks) ? pub.tracks : [])
			.filter(Boolean)
			.map((trackName) => ({ clientId, sessionId: pub.sfuSessionId, trackName }));
		if (entries.length > 0) return { clientId, entries };
	}
	return null;
}

async function subscribePending() {
	if (!state.sfu || !state.sfu.sessionId || state.transport !== 'sfu' || !inCall()) return;
	if (state.subscribing) return;          // 同一时刻只跑一轮，避免重复订阅
	state.subscribing = true;
	const attempted = new Set();
	try {
		// 一次只订一个发布者。跨发布者合并成一批时，SFU 返回的 SDP m-line 顺序和我们的
		// 请求顺序对不上，按下标认人会把画面认成别人 -> 取错密钥 -> 远端永远解不出帧。
		// 串行订阅每人多一次协商往返（几百毫秒），换来轨道归属确定。
		for (;;) {
			if (state.transport !== 'sfu' || !state.sfu || !inCall()) break;
			const next = nextSubscription(attempted);
			if (!next) break;
			attempted.add(next.clientId);
			// 先占位防重复订阅；失败了要撤销，否则这个人的画面永远不再重试
			next.entries.forEach((entry) => state.subscribedTo.add(entry.clientId));
			try {
				await state.sfu.subscribe(next.entries);
				state.subscribeFailures = 0;
				state.subscribeAt.set(next.clientId, Date.now());
			} catch (error) {
				next.entries.forEach((entry) => state.subscribedTo.delete(entry.clientId));
				// 一个人失败不影响其他人，继续订下一个
				console.warn('[sfu] subscribe failed', next.clientId, error && error.message, error && error.detail);
				scheduleSubscribeRetry();
			}
		}
		maybeStartTimer();
	} finally {
		state.subscribing = false;
	}
}

// 远端画面卡住时自救：SFU 订阅成功、密文也在来，但解码器一帧都没出（framesDecoded 一直是 0），
// 说明这一路转发出问题了。重订一次就能恢复，所以这里盯着那些“有字节没画面”的轨道，
// 超过 SFU_STALL_MS 还不出画面就整通退回点对点，保证每个人都能看到。
const SFU_STALL_MS = 6000;

function clientIdForTrackId(trackId) {
	let found = null;
	state.remoteStreams.forEach((stream, clientId) => {
		if (found) return;
		if (stream.getTracks().some((track) => track.id === trackId)) found = clientId;
	});
	return found;
}

async function watchSfuTracks() {
	if (state.transport !== 'sfu' || !state.sfu || !state.sfu.pc || !inCall()) return;
	if (state.sfuStalling) return;
	state.sfuStalling = true;
	try {
		const stats = await state.sfu.pc.getStats();
		const now = Date.now();
		const stuck = [];
		stats.forEach((item) => {
			if (item.type !== 'inbound-rtp' || item.kind !== 'video') return;
			if (!item.trackIdentifier || item.mid === undefined || item.mid === null) return;
			if ((item.framesDecoded || 0) > 0) { state.sfuDecoded.add(item.mid); return; } // 已经在出画面
			if (state.sfuDecoded.has(item.mid)) return;             // 之前出过画面，不再重复检查
			if ((item.bytesReceived || 0) < 4000) return;           // 还没开始收，正常
			stuck.push({ mid: item.mid, trackId: item.trackIdentifier });
		});
		for (const entry of stuck) {
			const clientId = clientIdForTrackId(entry.trackId);
			if (!clientId) continue;
			const since = state.subscribeAt.get(clientId) || 0;
			if (now - since < SFU_STALL_MS) continue;               // 刚订上，再等等
			// 重订同一对 track 时 Cloudflare 会回 offer:null，救不回来；
			// 但整条 SFU 连接重建一次通常有效（重新发布 + 重新订阅），所以先重建一次。
			const retried = state.sfuStallRetries.get(clientId) || 0;
			if (retried < 1 && state.sfuRestarts < 2) {
				state.sfuStallRetries.set(clientId, retried + 1);
				state.sfuRestarts += 1;
				console.warn('[sfu] 某路画面卡住，重建 SFU 连接重试', clientId);
				restartSfu();
				return;
			}
			console.warn('[sfu] 远端画面仍然卡住，退回点对点', clientId);
			fallbackToMesh('remote_video_stalled');
			return;
		}
	} catch (error) {
		console.warn('[sfu] watchdog failed', error);
	} finally {
		state.sfuStalling = false;
	}
}

// 重建整条 SFU 连接（重新发布、重新订阅），用于救单路卡死的画面
function restartSfu() {
	if (state.transport !== 'sfu' || !inCall()) return;
	stopSfuWatch();
	teardownSfu();
	state.transport = 'mesh';
	state.sfuSwitchAt = 0;
	beginSfu();
}

function startSfuWatch() {
	if (state.sfuWatchTimer) return;
	state.sfuWatchTimer = setInterval(() => { watchSfuTracks(); }, 1500);
}

function stopSfuWatch() {
	if (state.sfuWatchTimer) {
		clearInterval(state.sfuWatchTimer);
		state.sfuWatchTimer = null;
	}
}

function attachSfuTrack(clientId, track) {
	let stream = state.remoteStreams.get(clientId);
	if (!stream) {
		stream = new MediaStream();
		state.remoteStreams.set(clientId, stream);
	}
	if (!stream.getTracks().some((item) => item.id === track.id)) stream.addTrack(track);
	attachRemoteStream(clientId, stream);
}

function handleSfuTrack(event) {
	if (state.transport !== 'sfu' || !inCall()) return;
	const clientId = event.clientId;
	if (!clientId || clientId === myId()) return;
	const pub = state.publications.get(clientId);
	attachSfuTrack(clientId, event.track);
	if (pub && pub.name && state.participants.has(clientId)) {
		setTileState(clientId, '');
	}
}

function forgetPublication(clientId) {
	state.publications.delete(clientId);
	state.subscribedTo.delete(clientId);
	const stream = state.remoteStreams.get(clientId);
	if (stream) {
		stream.getTracks().forEach((track) => { try { track.stop(); } catch (error) { /* ignore */ } });
		state.remoteStreams.delete(clientId);
	}
}

function teardownSfu() {
	const conn = state.sfu;
	state.sfu = null;
	state.sfuSessionId = null;
	state.publications.clear();
	state.subscribedTo.clear();
	state.remoteStreams.clear();
	state.subscribeFailures = 0;
	state.subscribeAt.clear();
	if (state.subscribeTimer) { clearTimeout(state.subscribeTimer); state.subscribeTimer = null; }
	stopSfuWatch();
	if (conn) conn.close().catch(() => {});
}

// 回退：SFU 不可用时退回点对点，功能不停，只是上行变大
function noteSfuFallback(reason) {
	// 只统计原因计数，方便排查是哪类失败占多数（不涉及通话内容）
	try {
		const key = 'nodecrypt_sfu_fallbacks';
		const counts = JSON.parse(localStorage.getItem(key) || '{}');
		const label = reason || 'unknown';
		counts[label] = (counts[label] || 0) + 1;
		localStorage.setItem(key, JSON.stringify(counts));
	} catch (error) { /* 隐私模式写不了，忽略 */ }
}

function fallbackToMesh(reason) {
	if (state.transport !== 'sfu') return;
	teardownSfu();
	state.transport = 'mesh';
	state.sfuFailed = true;
	state.sfuFailedAt = Date.now();
	noteSfuFallback(reason);
	setStatusText(t('call.connected_p2p', '点对点直连（端到端加密）'));
	systemMsg(t('call.sfu_fallback', '服务器中转不可用，已切换为点对点直连（上行会变大）'));
	if (reason) console.warn('[sfu] fallback:', reason);
	// 只让主持人重建，避免双方同时 offer
	if (state.isHost) {
		state.participants.forEach((p, cid) => {
			if (cid === myId()) return;
			connectTo(cid, p.name);
		});
	}
	// 冷却后如果人还在，允许再试一次 SFU（避免一次抖动整通都退不回来）
	if (state.sfuRetryTimer) clearTimeout(state.sfuRetryTimer);
	state.sfuRetryTimer = setTimeout(() => {
		state.sfuRetryTimer = null;
		if (!inCall() || state.transport !== 'mesh') return;
		maybeUpgradeToSfu();
	}, SFU_RETRY_COOLDOWN_MS + 500);
}

/* ------------------------------------------------------------------ */
/* 离开 / 结束                                                         */
/* ------------------------------------------------------------------ */

export function endCall(reason = 'ended') {
	if (state.status === 'incoming') {
		declineInvite('declined');
		return;
	}
	if (!inCall()) return;

	if (state.isHost) {
		// 通知所有“摸过这通电话”的人：在线的、还在响铃没接的、已经挂断/拒绝但横幅还挂着的
		// Notify everyone who touched this call: joined, still ringing, or already left.
		const notify = new Set(state.sessionPeers);
		state.participants.forEach((p) => notify.add(p.clientId));
		notify.delete(myId());
		notify.forEach((cid) => signal('end', { reason: 'host_ended' }, cid));
		if (state.mode === 'public') broadcast('public-end', {});
		forgetCall();
		cleanupAll();
		systemMsg(t('call.ended', '通话结束'));
	} else {
		if (state.hostId) signal('leave', {}, state.hostId);
		cleanupAll();
		systemMsg(t('call.you_left', '已离开通话'));
		showRejoinBanner();
	}
}

function onLeaveNotice(clientId, data) {
	if (!state.isHost) return;
	if (data.sessionId && data.sessionId !== state.sessionId) return;
	if (state.transport === 'sfu') forgetPublication(clientId);
	removeParticipant(clientId, false);
	state.participants.forEach((p) => {
		if (p.clientId !== myId() && p.clientId !== clientId) {
			signal('peer-left', { clientId }, p.clientId);
		}
	});
	if (state.mode === 'public') broadcast('public-invite');
	updateHeader();
}

function onPeerLeftNotice(payload) {
	const leftId = payload && payload.clientId;
	if (!leftId) return;
	if (state.transport === 'sfu') forgetPublication(leftId);
	removeParticipant(leftId, false);
	updateHeader();
}

function onDecline(clientId, payload) {
	const reason = (payload && payload.reason) || 'declined';
	if (reason === 'ended') {
		// 想重新加入时被主持人告知“这个通话已经结束了”
		forgetCall();
		systemMsg(t('call.ended', '通话结束'));
		return;
	}
	if (reason === 'busy') systemMsg(t('call.peer_busy', '对方正在通话中'));
	else if (reason === 'full') systemMsg(t('call.room_full', '通话人数已满'));
	else if (reason !== 'media_error') systemMsg(t('call.declined_by_peer', '对方拒绝了通话'));
}

function onFull(clientId) {
	systemMsg(t('call.room_full', '通话人数已满'));
}

function onEndNotice(clientId, payload) {
	const reason = (payload && payload.reason) || 'ended';
	forgetCall();
	if (state.status === 'incoming') {
		// 还在响铃时对方就结束了：直接收起来电卡片，不能留着“待接听”
		cleanupAll();
		systemMsg(t('call.host_cancelled', '对方已取消通话'));
		return;
	}
	if (inCall()) {
		cleanupAll();
		systemMsg(reason === 'host_ended'
			? t('call.host_left', '主持人已结束通话')
			: t('call.ended', '通话结束'));
		return;
	}
	// 不在通话里（比如刚点了“重新加入”）：提示一下，横幅已经由 forgetCall 收掉
	systemMsg(t('call.ended', '通话结束'));
}

function onPublicEnd(data) {
	const mySession = (state.publicInvite && state.publicInvite.sessionId) || (state.lastCall && state.lastCall.sessionId);
	if (data.sessionId && mySession && data.sessionId !== mySession) return;
	if (state.lastCall && (!data.sessionId || data.sessionId === state.lastCall.sessionId)) forgetCall();
	clearPublicInvite();
}

/* ------------------------------------------------------------------ */
/* PeerConnection / 媒体                                               */
/* ------------------------------------------------------------------ */

function ensurePeer(clientId, name) {
	let p = state.participants.get(clientId);
	if (p && p.pc) return p;
	if (!p) {
		p = { clientId, name: name || 'Anonymous', pc: null, stream: null, connected: false };
		state.participants.set(clientId, p);
	}
	p.name = name || p.name;

	const pc = new RTCPeerConnection({ iceServers: getIceServers() });
	p.pc = pc;

	pc.onicecandidate = (event) => {
		if (event.candidate) signal('ice', { candidate: event.candidate }, clientId);
	};
	pc.ontrack = (event) => {
		if (event.streams && event.streams[0]) attachRemoteStream(clientId, event.streams[0]);
	};
	pc.onconnectionstatechange = () => {
		switch (pc.connectionState) {
			case 'connected':
				p.connected = true;
				setTileState(clientId, '');
				maybeStartTimer();
				setStatusText(state.transport === 'mesh' && state.participants.size > 0
					? t('call.connected_p2p', '点对点直连（端到端加密）')
					: t('call.connected', '通话中'));
				break;
			case 'failed':
				p.connected = false;
				setTileState(clientId, t('call.tile_failed', '连接中断'));
				attemptIceRestart(clientId);
				break;
			case 'disconnected':
				p.connected = false;
				setTileState(clientId, t('call.tile_reconnecting', '重连中…'));
				break;
			default:
				break;
		}
	};

	if (state.localStream) {
		state.localStream.getTracks().forEach(track => pc.addTrack(track, state.localStream));
		if (typeof pc.getSenders === 'function') {
			pc.getSenders().forEach((sender) => { if (sender && sender.track) applySenderLimits(sender, sender.track); });
		}
	}

	ensureTile(clientId, p.name, false);
	updateHeader();
	return p;
}

// 点对点连接断了先尝试 ICE 重启，比让用户重新进通话便宜得多
function attemptIceRestart(clientId) {
	if (state.transport !== 'mesh' || !inCall()) return;
	const p = state.participants.get(clientId);
	if (!p || !p.pc) return;
	const pc = p.pc;
	if (pc.signalingState !== 'stable') return;
	if (p.restartTimer) return;
	// 固定由 id 较小的一方发起，避免两边同时 offer 打架
	if (!(String(myId()) < String(clientId))) return;
	p.restartTimer = setTimeout(async () => {
		p.restartTimer = null;
		if (!inCall() || state.transport !== 'mesh' || p.pc !== pc) return;
		try {
			if (typeof pc.restartIce === 'function') pc.restartIce();
			const offer = await pc.createOffer({ iceRestart: true });
			await pc.setLocalDescription(offer);
			signal('offer', { sdp: { type: offer.type, sdp: offer.sdp } }, clientId);
			setTileState(clientId, t('call.tile_reconnecting', '重连中…'));
		} catch (error) {
			console.warn('[webrtc] ice restart failed', error);
		}
	}, 2000);
}

function closePeer(clientId) {
	const p = state.participants.get(clientId);
	if (p && p.pc) {
		try {
			p.pc.ontrack = null;
			p.pc.onicecandidate = null;
			p.pc.onconnectionstatechange = null;
			p.pc.close();
		} catch (error) { /* ignore */ }
		p.pc = null;
	}
	state.iceQueues.delete(clientId);
}

function addParticipant(clientId, name) {
	if (!clientId) return;
	if (clientId === myId()) return;
	if (!state.participants.has(clientId)) {
		state.participants.set(clientId, { clientId, name: name || 'Anonymous', pc: null, stream: null, connected: false });
	}
	ensureTile(clientId, name || (state.participants.get(clientId) || {}).name, false);
}

function removeParticipant(clientId, notify = false) {
	if (!clientId) return;
	closePeer(clientId);
	state.participants.delete(clientId);
	removeTile(clientId);
	updateHeader();
	if (notify && state.isHost) {
		signal('peer-left', { clientId }, clientId);
	}
}

async function acquireMedia(type) {
	const wantVideo = type === 'video';
	const constraints = {
		audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
		video: wantVideo ? {
			width: { ideal: isMobileDevice() ? 640 : 1280 },
			height: { ideal: isMobileDevice() ? 480 : 720 },
			frameRate: { ideal: 30, max: 30 },
			facingMode: 'user'
		} : false
	};

	try {
		state.localStream = await navigator.mediaDevices.getUserMedia(constraints);
		state.facing = 'user';
		return state.localStream;
	} catch (error) {
		if (wantVideo && (error.name === 'NotFoundError' || error.name === 'OverconstrainedError')) {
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

function stopLocalStream() {
	if (state.localStream) {
		state.localStream.getTracks().forEach(track => {
			try { track.stop(); } catch (error) { /* ignore */ }
		});
		state.localStream = null;
	}
}

function maybeStartTimer() {
	if (state.startedAt) return;
	state.startedAt = Date.now();
	clearInterval(state.timerId);
	state.timerId = setInterval(updateTimer, 1000);
	updateTimer();
}

function updateTimer() {
	const text = state.startedAt ? formatDuration(Date.now() - state.startedAt) : '00:00';
	const el = $id('nc-call-timer');
	if (el) el.textContent = text;
	const floating = $id('nc-call-float-timer');
	if (floating) floating.textContent = text;
}

/* ------------------------------------------------------------------ */
/* 清理                                                                */
/* ------------------------------------------------------------------ */

function cleanupAll() {
	clearRingTimer();
	clearJoinTimer();
	clearInterval(state.timerId);
	state.timerId = null;

	state.participants.forEach((p) => {
		if (p.pc) {
			try {
				p.pc.ontrack = null;
				p.pc.onicecandidate = null;
				p.pc.onconnectionstatechange = null;
				p.pc.close();
			} catch (error) { /* ignore */ }
		}
	});
	state.participants.clear();
	state.iceQueues.clear();
	teardownSfu();
	state.transport = 'mesh';
	state.sfuFailed = false;
	state.sfuFailedAt = 0;
	state.sfuAttempts = 0;
	state.sfuSwitchAt = 0;
	state.sfuDecoded.clear();
	state.meshWarned = false;
	if (state.sfuRetryTimer) { clearTimeout(state.sfuRetryTimer); state.sfuRetryTimer = null; }
	stopLocalStream();

	state.tiles.forEach((tile) => tile.el && tile.el.remove());
	state.tiles.clear();

	state.status = 'idle';
	state.callType = null;
	state.sessionId = null;
	state.hostId = null;
	state.selfRealId = null;
	state.hostName = '';
	state.isHost = false;
	state.mode = 'direct';
	state.startedAt = 0;
	state.muted = false;
	state.camOff = false;
	state.incoming = null;
	state.sfuStallRetries.clear();
	state.sfuRestarts = 0;
	state.sessionPeers.clear();
	state.floating = false;
	const floatEl = $id('nc-call-float');
	if (floatEl) floatEl.classList.add('nc-call-hidden');
	const overlayEl = $id('nc-call-overlay');
	if (overlayEl) overlayEl.classList.remove('nc-call-minimized');

	hideOverlay();
	updateHeader();
	updateTimer();
}

function clearRingTimer() {
	if (state.ringTimer) {
		clearTimeout(state.ringTimer);
		state.ringTimer = null;
	}
}

function clearJoinTimer() {
	if (state.joinTimer) {
		clearTimeout(state.joinTimer);
		state.joinTimer = null;
	}
}

/* ------------------------------------------------------------------ */
/* 对外事件                                                            */
/* ------------------------------------------------------------------ */

export function handlePeerLeft(idx, clientId) {
	if (idx !== activeRoomIndex) return;

	if (state.publicInvite && clientId === state.publicInvite.hostId) {
		clearPublicInvite();
	}

	if (inCall() && clientId === state.hostId && !state.isHost) {
		cleanupAll();
		systemMsg(t('call.host_left', '主持人已结束通话'));
		return;
	}
	if (inCall() && state.participants.has(clientId)) {
		removeParticipant(clientId);
		updateHeader();
	}
}

export function resetWebRTC() {
	if (inCall()) {
		if (state.isHost) {
			const notify = new Set(state.sessionPeers);
			state.participants.forEach((p) => notify.add(p.clientId));
			notify.delete(myId());
			notify.forEach((cid) => signal('end', { reason: 'room_switch' }, cid));
			if (state.mode === 'public') broadcast('public-end', {});
		} else if (state.hostId) {
			signal('leave', {}, state.hostId);
		}
	}
	if (state.status === 'incoming') {
		declineInvite('canceled');
		return;
	}
	clearPublicInvite();
	closePicker();
	cleanupAll();
}

/* ------------------------------------------------------------------ */
/* 界面：浮层 / 视频宫格                                                */
/* ------------------------------------------------------------------ */

function showOverlay(view) {
	const overlay = $id('nc-call-overlay');
	if (!overlay) return;
	overlay.classList.remove('nc-call-hidden');
	overlay.dataset.view = view;
	if (view !== 'incoming') {
		// 已经进入通话了，之前那条“可重新加入”的横幅要收起来
		state.rejoin = false;
		hideBanner();
	}

	const hero = $id('nc-call-incoming-hero');
	const grid = $id('nc-call-grid');
	const actions = $id('nc-call-incoming-actions');
	const controls = $id('nc-call-controls');

	if (hero) hero.classList.toggle('nc-call-hidden', view !== 'incoming');
	if (grid) grid.classList.toggle('nc-call-hidden', view === 'incoming');
	if (actions) actions.classList.toggle('nc-call-hidden', view !== 'incoming');
	if (controls) controls.classList.toggle('nc-call-hidden', view === 'incoming');

	const camBtn = $id('nc-call-cam');
	if (camBtn) camBtn.classList.toggle('nc-call-hidden', state.callType === 'audio');

	const gridEl = $id('nc-call-grid');
	if (gridEl) gridEl.classList.toggle('nc-call-audio', state.callType === 'audio');

	updateMuteButton();
	updateCamButton();
	updateHeader();
}

function hideOverlay() {
	const overlay = $id('nc-call-overlay');
	if (overlay) overlay.classList.add('nc-call-hidden');

	const grid = $id('nc-call-grid');
	if (grid) grid.innerHTML = '';

	const timer = $id('nc-call-timer');
	if (timer) timer.textContent = '00:00';
	const status = $id('nc-call-status-line');
	if (status) status.textContent = '';
	const name = $id('nc-call-peer-name');
	if (name) name.textContent = '';

	const heroAvatar = $id('nc-call-incoming-avatar');
	if (heroAvatar) heroAvatar.innerHTML = '';
}

function warnMeshCrowded() {
	if (state.transport !== 'mesh' || state.meshWarned) return;
	if (state.status !== 'active') return;
	if (state.participants.size <= MESH_SOFT_LIMIT) return;
	state.meshWarned = true;
	systemMsg(t('call.mesh_crowded', '当前是点对点直连，人数较多时上行占用大，可能卡顿'));
}

function updateHeader() {
	warnMeshCrowded();
	const nameEl = $id('nc-call-peer-name');
	const titleEl = $id('nc-call-title');
	const countEl = $id('nc-call-count');

	const title = state.callType === 'video' ? t('call.video_call', '视频通话') : t('call.audio_call', '语音通话');

	if (state.status === 'incoming') {
		const inv = state.incoming || {};
		if (nameEl) nameEl.textContent = inv.hostName || '';
		if (titleEl) titleEl.textContent = title;
	} else {
		const count = state.participants.size;
		if (nameEl) {
			nameEl.textContent = state.mode === 'public'
				? t('call.public_call', '公开通话')
				: (state.isHost ? t('call.my_call', '我的通话') : (state.hostName || ''));
		}
		if (titleEl) titleEl.textContent = title;
		if (countEl) countEl.textContent = count > 0 ? peopleLabel(count) : '';
	}
	if (state.status === 'incoming' && countEl) countEl.textContent = '';
}

function renderIncomingHero(name) {
	const avatar = $id('nc-call-incoming-avatar');
	const nameEl = $id('nc-call-incoming-name');
	const desc = $id('nc-call-incoming-desc');
	if (avatar) avatar.innerHTML = safeAvatar(name);
	if (nameEl) nameEl.textContent = name;
	if (desc) {
		desc.textContent = state.callType === 'video'
			? t('call.invite_video_desc', '邀请你加入视频通话')
			: t('call.invite_audio_desc', '邀请你加入语音通话');
	}
}

function setStatusText(text) {
	const el = $id('nc-call-status-line');
	if (el) el.textContent = text;
}

function renderSelfTile() {
	if (!myId()) return;
	ensureTile(myId(), myName() || t('call.me', '我'), true);
}

function ensureTile(clientId, name, isLocal) {
	let tile = state.tiles.get(clientId);
	if (tile) {
		if (name && tile.nameEl && tile.nameEl.textContent !== name) tile.nameEl.textContent = name;
		return tile;
	}

	const grid = $id('nc-call-grid');
	if (!grid) return null;

	const el = document.createElement('div');
	el.className = 'nc-call-tile' + (isLocal ? ' nc-call-tile-local' : '');
	el.dataset.peer = clientId;
	el.innerHTML = `
		<video autoplay playsinline ${isLocal ? 'muted' : ''}></video>
		<div class="nc-call-tile-avatar">${safeAvatar(name)}</div>
		<div class="nc-call-tile-flags">
			<span class="nc-flag nc-flag-mic nc-call-hidden" title="">
				<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-11 5.7"/><path d="M5 10v2a7 7 0 0 0 1.4 4.2"/><line x1="3" y1="3" x2="21" y2="21"/></svg>
			</span>
			<span class="nc-flag nc-flag-cam nc-call-hidden" title="">
				<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/><line x1="3" y1="3" x2="21" y2="21"/></svg>
			</span>
		</div>
		<div class="nc-call-tile-bottom">
			<span class="nc-call-tile-name"></span>
			<span class="nc-call-tile-state"></span>
		</div>`;

	const tileObj = {
		el,
		video: el.querySelector('video'),
		avatar: el.querySelector('.nc-call-tile-avatar'),
		flagsEl: el.querySelector('.nc-call-tile-flags'),
		micFlag: el.querySelector('.nc-flag-mic'),
		camFlag: el.querySelector('.nc-flag-cam'),
		nameEl: el.querySelector('.nc-call-tile-name'),
		stateEl: el.querySelector('.nc-call-tile-state'),
		stream: null,
		clientId,
		isLocal
	};
	tileObj.nameEl.textContent = name || 'Anonymous';
	state.tiles.set(clientId, tileObj);
	grid.appendChild(el);
	updateStageClass();
	return tileObj;
}

function removeTile(clientId) {
	const tile = state.tiles.get(clientId);
	if (tile && tile.el) tile.el.remove();
	state.tiles.delete(clientId);
	updateStageClass();
}

function setTileState(clientId, text) {
	const tile = state.tiles.get(clientId);
	if (tile && tile.stateEl) tile.stateEl.textContent = text || '';
}

/* ------------------------------------------------------------------ */
/* 悬浮窗                                                              */
/* ------------------------------------------------------------------ */

function setFloating(on) {
	state.floating = !!on;
	const overlay = $id('nc-call-overlay');
	const float = $id('nc-call-float');
	if (overlay) overlay.classList.toggle('nc-call-minimized', state.floating);
	if (float) float.classList.toggle('nc-call-hidden', !state.floating || !inCall());
	updateFloatCard();
}

function updateFloatCard() {
	const text = $id('nc-call-float-text');
	if (!text) return;
	const count = state.participants.size || 1;
	const typeLabel = state.callType === 'video' ? t('call.video_call', '视频通话') : t('call.audio_call', '语音通话');
	text.textContent = `${typeLabel} · ${peopleLabel(count)}`;
	const timer = $id('nc-call-float-timer');
	if (timer) timer.textContent = state.startedAt ? formatDuration(Date.now() - state.startedAt) : '00:00';
}

// 悬浮窗拖动：指针事件 + 边界夹取，松手后不越界
function initFloatDrag() {
	const card = $id('nc-call-float');
	if (!card || card.dataset.dragBound) return;
	card.dataset.dragBound = '1';
	let startX = 0;
	let startY = 0;
	let originX = 0;
	let originY = 0;
	let dragging = false;
	const clamp = () => {
		const rect = card.getBoundingClientRect();
		const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
		const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
		card.style.left = `${Math.min(Math.max(8, card.offsetLeft), maxLeft)}px`;
		card.style.top = `${Math.min(Math.max(8, card.offsetTop), maxTop)}px`;
		card.style.right = 'auto';
		card.style.bottom = 'auto';
	};
	card.addEventListener('pointerdown', (event) => {
		if (event.target.closest('button')) return;
		dragging = true;
		try { card.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
		card.classList.add('nc-call-float-dragging');
		startX = event.clientX;
		startY = event.clientY;
		originX = card.offsetLeft;
		originY = card.offsetTop;
		card.style.left = `${originX}px`;
		card.style.top = `${originY}px`;
		card.style.right = 'auto';
		card.style.bottom = 'auto';
	});
	card.addEventListener('pointermove', (event) => {
		if (!dragging) return;
		card.style.left = `${originX + event.clientX - startX}px`;
		card.style.top = `${originY + event.clientY - startY}px`;
	});
	const stop = (event) => {
		if (!dragging) return;
		dragging = false;
		card.classList.remove('nc-call-float-dragging');
		try { card.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
		clamp();
	};
	card.addEventListener('pointerup', (event) => {
		const moved = Math.abs(event.clientX - startX) + Math.abs(event.clientY - startY);
		stop(event);
		// 没怎么移动就当作点击：展开回通话界面
		if (dragging === false && moved < 6 && !event.target.closest('button')) setFloating(false);
	});
	card.addEventListener('pointercancel', stop);
}

/* ------------------------------------------------------------------ */
/* 摄像头切换                                                          */
/* ------------------------------------------------------------------ */

// 摄像头枚举只在拿到权限后才可信；手机上有时只报一个设备，
// 但 facingMode 依然能切前后摄，所以不能只靠数量判断
async function updateFlipButton() {
	const btn = $id('nc-call-flip');
	if (!btn) return;
	let show = false;
	if (state.callType === 'video' && state.localStream) {
		if (isMobileDevice()) {
			show = true;
		} else if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
			try {
				const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
				show = devices.length > 1;
			} catch (error) {
				show = false;
			}
		}
	}
	btn.classList.toggle('nc-call-hidden', !show);
}

// 当前面向：优先看轨道设置，其次看上次切换的结果
function currentFacing() {
	const track = state.localStream && state.localStream.getVideoTracks()[0];
	const settings = (track && typeof track.getSettings === 'function') ? track.getSettings() : null;
	if (settings && settings.facingMode === 'environment') return 'environment';
	if (settings && settings.facingMode === 'user') return 'user';
	return state.facing || 'user';
}

// 切换前后摄像头：换一条采集轨，再给所有发送端 replaceTrack（不需要重新协商）
async function switchCamera() {
	if (state.callType !== 'video' || state.switchCameraBusy) return;
	const stream = state.localStream;
	if (!stream) return;
	state.switchCameraBusy = true;
	try {
		const current = stream.getVideoTracks()[0];
		const want = currentFacing() === 'environment' ? 'user' : 'environment';
		const base = {
			width: { ideal: isMobileDevice() ? 640 : 1280 },
			height: { ideal: isMobileDevice() ? 480 : 720 },
			frameRate: { ideal: 30, max: 30 }
		};
		let captured = null;
		// 1) 先用 facingMode 切面向：手机上前置/后置最可靠，不依赖 enumerateDevices 的条数
		try {
			captured = await navigator.mediaDevices.getUserMedia({
				video: { ...base, facingMode: { exact: want } },
				audio: false
			});
		} catch (error) {
			console.warn('[webrtc] facingMode switch failed', error);
		}
		// 2) 再退回按设备列表轮换
		if (!captured) {
			const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
			if (devices.length > 1) {
				const currentId = current && typeof current.getSettings === 'function' ? (current.getSettings().deviceId || '') : '';
				const index = Math.max(0, devices.findIndex((d) => d.deviceId === currentId));
				const next = devices[(index + 1) % devices.length];
				try {
					captured = await navigator.mediaDevices.getUserMedia({
						video: { ...base, deviceId: { exact: next.deviceId } },
						audio: false
					});
				} catch (error) {
					console.warn('[webrtc] deviceId switch failed', error);
				}
			}
		}
		if (!captured) {
			systemMsg(t('call.no_other_camera', '没有其他摄像头可切换'));
			return;
		}
		const track = captured.getVideoTracks()[0];
		if (!track) return;
		track.enabled = !state.camOff;
		// 以浏览器实际给到的朝向为准，避免请求和后端结果不一致时镜像状态出错
		const settings = typeof track.getSettings === 'function' ? track.getSettings() : null;
		if (settings && (settings.facingMode === 'environment' || settings.facingMode === 'user')) {
			state.facing = settings.facingMode;
		} else {
			state.facing = want;
		}
		if (current) stream.removeTrack(current);
		stream.addTrack(track);
		const swap = async (pc) => {
			if (!pc || typeof pc.getSenders !== 'function') return;
			for (const sender of pc.getSenders()) {
				if (!sender || !sender.track || sender.track.kind !== 'video') continue;
				try { await sender.replaceTrack(track); } catch (error) { console.warn('[webrtc] replaceTrack failed', error); }
				applySenderLimits(sender, track);
			}
		};
		await swap(state.sfu && state.sfu.pc);
		for (const p of state.participants.values()) await swap(p && p.pc);
		if (current) { try { current.stop(); } catch (error) { /* ignore */ } }
		attachSelfStream();
	} catch (error) {
		console.warn('[webrtc] switchCamera failed', error);
		systemMsg(t('call.camera_switch_failed', '切换摄像头失败'));
	} finally {
		state.switchCameraBusy = false;
	}
}

function attachSelfStream() {
	const tile = ensureTile(myId(), myName() || t('call.me', '我'), true);
	if (!tile || !state.localStream) return;
	tile.stream = state.localStream;
	tile.video.srcObject = state.localStream;
	tile.video.muted = true;
	playVideo(tile.video);
	updateTileVideo(tile);
	// 前置摄像头预览要镜像（自拍习惯），后置不能镜像，否则画面左右颠倒
	if (tile.el) tile.el.classList.toggle('nc-call-facing-rear', currentFacing() === 'environment');
	// 媒体到手后再决定要不要显示翻转按钮（没有权限时设备枚举不可靠）
	updateFlipButton();
}

function attachRemoteStream(clientId, stream) {
	const p = state.participants.get(clientId);
	if (p) p.stream = stream;
	const tile = ensureTile(clientId, (p && p.name) || 'Anonymous', false);
	if (!tile) return;
	tile.stream = stream;
	tile.video.srcObject = stream;
	playVideo(tile.video);
	updateTileVideo(tile);
}

function playVideo(video) {
	try {
		const played = video.play();
		if (played && typeof played.catch === 'function') played.catch(() => {});
	} catch (error) { /* ignore */ }
}

function updateTileVideo(tile) {
	const track = tile.stream && tile.stream.getVideoTracks ? tile.stream.getVideoTracks()[0] : null;
	let hasVideo = !!(track && track.readyState === 'live' && track.enabled);
	if (tile.isLocal) {
		// 自己关掉摄像头：显示头像，而不是一块黑屏
		if (state.camOff) hasVideo = false;
	} else {
		const peer = state.peerMedia.get(tile.clientId);
		if (peer && peer.camOff) hasVideo = false;
	}
	const showVideo = state.callType === 'video' && hasVideo;
	tile.video.classList.toggle('nc-call-hidden', !showVideo);
	tile.avatar.classList.toggle('nc-call-hidden', showVideo);
	updateTileFlags(tile);
}

// 静音/关摄像头的小图标，让房间里所有人都看得到
// Small mic/camera badges so everyone in the call can see the state
function updateTileFlags(tile) {
	if (!tile || !tile.flagsEl) return;
	const flags = tile.isLocal ? { muted: !!state.muted, camOff: !!state.camOff } : (state.peerMedia.get(tile.clientId) || {});
	if (tile.micFlag) {
		tile.micFlag.classList.toggle('nc-call-hidden', !flags.muted);
		tile.micFlag.title = t('call.mic_off', '已静音');
	}
	if (tile.camFlag) {
		const showCam = !!flags.camOff && state.callType === 'video';
		tile.camFlag.classList.toggle('nc-call-hidden', !showCam);
		tile.camFlag.title = t('call.cam_off_short', '摄像头已关闭');
	}
}

function updateStageClass() {
	const grid = $id('nc-call-grid');
	if (grid) grid.dataset.count = String(state.tiles.size || 0);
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
	state.muted = !state.muted;
	state.localStream.getAudioTracks().forEach(track => { track.enabled = !state.muted; });
	updateMuteButton();
	const tile = state.tiles.get(myId());
	if (tile) updateTileFlags(tile);
	broadcastMediaState();
}

function toggleCam() {
	if (!state.localStream || state.callType !== 'video') return;
	state.camOff = !state.camOff;
	state.localStream.getVideoTracks().forEach(track => { track.enabled = !state.camOff; });
	updateCamButton();
	const tile = state.tiles.get(myId());
	if (tile) updateTileVideo(tile);
	broadcastMediaState();
}

/* ------------------------------------------------------------------ */
/* 公开通话横幅 / 成员多选                                             */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 重新加入（挂断/拒绝后，通话还在就能回去）                            */
/* ------------------------------------------------------------------ */

function rememberCall(info) {
	if (!info || !info.sessionId) return;
	state.lastCall = {
		sessionId: info.sessionId,
		mode: info.mode === 'public' ? 'public' : 'direct',
		hostId: info.hostId || null,
		hostName: info.hostName || '',
		callType: info.callType === 'video' ? 'video' : 'audio'
	};
}

function forgetCall() {
	state.lastCall = null;
	state.rejoin = false;
	hideBanner();
}

function showRejoinBanner() {
	const info = state.lastCall;
	if (!info || inCall() || state.status === 'incoming') return;
	state.rejoin = true;
	state.publicInvite = {
		sessionId: info.sessionId,
		callType: info.callType,
		hostId: info.hostId,
		hostName: info.hostName,
		count: 0
	};
	showBanner();
}

async function rejoinCall() {
	const info = state.lastCall;
	if (!info || inCall() || state.status === 'incoming') return;
	if (info.mode === 'public') {
		await joinPublic();
		return;
	}
	// 受邀请的通话：向主持人请求重新邀请，收到 invite 后走正常接听流程
	if (!info.hostId) return;
	hideBanner();
	if (!signal('rejoin-request', { callType: info.callType }, info.hostId, info.sessionId)) {
		systemMsg(t('call.rejoin_failed', '重新加入失败，请让发起人重新邀请'));
		return;
	}
	systemMsg(t('call.rejoin_waiting', '已请求重新加入，等待发起人确认…'));
}

function onRejoinRequest(clientId, name, data) {
	const sid = (data && data.sessionId) || state.sessionId;
	if (!inCall() || (data && data.sessionId && data.sessionId !== state.sessionId)) {
		// 这通通话已经不在了，告诉对方别再挂着“重新加入”的横幅
		signal('end', { reason: 'ended' }, clientId, sid);
		return;
	}
	if (state.participants.size >= MAX_PARTICIPANTS) {
		signal('full', {}, clientId);
		return;
	}
	state.sessionPeers.add(clientId);
	signal('invite', { callType: state.callType, mode: state.mode }, clientId);
}

function onPublicInvite(clientId, name, data) {
	if (inCall() || state.status === 'incoming') return;
	if (!data.sessionId) return;

	state.publicInvite = {
		sessionId: data.sessionId,
		callType: data.callType === 'video' ? 'video' : 'audio',
		hostId: clientId || data.hostId,
		hostName: data.hostName || name,
		count: data.count || 0
	};
	rememberCall({
		sessionId: data.sessionId,
		mode: 'public',
		hostId: state.publicInvite.hostId,
		hostName: state.publicInvite.hostName,
		callType: state.publicInvite.callType
	});
	if (state.dismissedSession !== data.sessionId) showBanner();
}

function showBanner() {
	const info = state.publicInvite;
	const banner = $id(PUBLIC_BANNER_ID);
	const text = $id('nc-call-banner-text');
	const joinBtn = $id('nc-call-banner-join');
	if (!banner || !info) return;

	if (text) {
		if (state.rejoin) {
			text.textContent = `${info.hostName || t('call.someone', '有人')} ${t('call.still_active', '的通话仍在进行')}`;
		} else {
			const typeLabel = info.callType === 'video' ? t('call.video_call', '视频通话') : t('call.audio_call', '语音通话');
			const count = info.count ? ` · ${peopleLabel(info.count)}` : '';
			text.textContent = `${info.hostName} ${t('call.banner_suffix', '发起了')}${typeLabel}${count}`;
		}
	}
	if (joinBtn) joinBtn.textContent = state.rejoin ? t('call.rejoin', '重新加入') : t('call.join', '加入');
	banner.classList.remove('nc-call-hidden');
}

function hideBanner() {
	const banner = $id(PUBLIC_BANNER_ID);
	if (banner) banner.classList.add('nc-call-hidden');
}

function clearPublicInvite() {
	state.publicInvite = null;
	hideBanner();
}

/* ------------------------------------------------------------------ */
/* 界面骨架 / Bootstrap                                                */
/* ------------------------------------------------------------------ */

const OVERLAY_HTML = `
<div id="nc-call-overlay" class="nc-call-overlay nc-call-hidden" role="dialog" aria-modal="true">
	<div class="nc-call-card">
		<div class="nc-call-header">
			<div class="nc-call-peer-meta">
				<div class="nc-call-peer-name" id="nc-call-peer-name"></div>
				<div class="nc-call-title" id="nc-call-title"></div>
				<div class="nc-call-status-line" id="nc-call-status-line"></div>
			</div>
			<div class="nc-call-meta-right">
				<span class="nc-call-count" id="nc-call-count"></span>
				<span class="nc-call-timer" id="nc-call-timer">00:00</span>
			</div>
		</div>

		<div class="nc-call-stage">
			<div class="nc-call-grid" id="nc-call-grid"></div>
			<div class="nc-call-incoming-hero nc-call-hidden" id="nc-call-incoming-hero">
				<div class="nc-call-incoming-avatar" id="nc-call-incoming-avatar"></div>
				<div class="nc-call-incoming-name" id="nc-call-incoming-name"></div>
				<div class="nc-call-incoming-desc" id="nc-call-incoming-desc"></div>
			</div>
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
			<button type="button" class="nc-call-ctrl nc-call-hidden" id="nc-call-flip" title="">
				<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<path d="M20 5v5h-5"></path>
					<path d="M4 19v-5h5"></path>
					<path d="M19.5 10A7.5 7.5 0 0 0 6 6.5L4 9"></path>
					<path d="M4.5 14A7.5 7.5 0 0 0 18 17.5l2-2.5"></path>
				</svg>
			</button>
			<button type="button" class="nc-call-ctrl" id="nc-call-min" title="">
				<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<rect x="3" y="5" width="18" height="14" rx="2"></rect>
					<line x1="9" y1="12" x2="15" y2="12"></line>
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

<div id="nc-call-float" class="nc-call-float nc-call-hidden">
	<span class="nc-call-float-dot"></span>
	<div class="nc-call-float-body">
		<span class="nc-call-float-text" id="nc-call-float-text"></span>
		<span class="nc-call-float-timer" id="nc-call-float-timer">00:00</span>
	</div>
	<button type="button" class="nc-call-float-btn" id="nc-call-float-restore">展开</button>
	<button type="button" class="nc-call-float-btn nc-call-float-danger" id="nc-call-float-hangup">挂断</button>
</div>

<div id="nc-call-banner" class="nc-call-banner nc-call-hidden">
	<span class="nc-call-banner-dot"></span>
	<span class="nc-call-banner-text" id="nc-call-banner-text"></span>
	<button type="button" class="nc-call-banner-join" id="nc-call-banner-join">加入</button>
	<button type="button" class="nc-call-banner-dismiss" id="nc-call-banner-dismiss" aria-label="dismiss">✕</button>
</div>

<div id="nc-call-picker" class="nc-call-picker nc-call-hidden">
	<div class="nc-call-picker-backdrop" id="nc-call-picker-backdrop"></div>
	<div class="nc-call-picker-card" role="dialog" aria-modal="true">
		<div class="nc-call-picker-header">
			<span id="nc-call-picker-title"></span>
			<button type="button" class="nc-call-picker-cancel" id="nc-call-picker-cancel" aria-label="cancel">✕</button>
		</div>
		<div class="nc-call-picker-list" id="nc-call-picker-list"></div>
		<label class="nc-call-public-toggle">
			<input type="checkbox" id="nc-call-public-check">
			<span id="nc-call-public-label"></span>
		</label>
		<div class="nc-call-picker-footer">
			<button type="button" class="nc-call-picker-btn secondary" id="nc-call-picker-cancel2"></button>
			<button type="button" class="nc-call-picker-btn primary" id="nc-call-picker-start" disabled></button>
		</div>
	</div>
</div>
`;

const BUTTONS_HTML = `
<div class="nc-call-buttons" id="nc-call-buttons" hidden>
	<button type="button" class="nc-call-menu-item" data-plus-action="file">
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<path d="M10.6875 3.75C8.96439 3.75 7.5 5.23565 7.5 7.15385L7.5 15.4615C7.5 18.1444 9.55201 20.25 12 20.25C14.448 20.25 16.5 18.1444 16.5 15.4615V7.15385H18V15.4615C18 18.8963 15.351 21.75 12 21.75C8.649 21.75 6 18.8963 6 15.4615L6 7.15385C6 4.48383 8.06137 2.25 10.6875 2.25C13.3136 2.25 15.375 4.48383 15.375 7.15385V15.4615C15.375 17.3669 13.9013 18.9808 12 18.9808C10.0987 18.9808 8.625 17.3669 8.625 15.4615V7.15385H10.125V15.4615C10.125 16.615 11.0018 17.4808 12 17.4808C12.9982 17.4808 13.875 16.615 13.875 15.4615V7.15385C13.875 5.23565 12.4106 3.75 10.6875 3.75Z"></path>
		</svg>
		<span class="nc-call-menu-label" data-label="file"></span>
	</button>
	<button type="button" class="nc-call-start-btn nc-call-menu-item" data-call-type="audio" title="">
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path>
		</svg>
		<span class="nc-call-menu-label" data-label="audio"></span>
	</button>
	<button type="button" class="nc-call-start-btn nc-call-menu-item" data-call-type="video" title="">
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<polygon points="23 7 16 12 23 17 23 7"></polygon>
			<rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>
		</svg>
		<span class="nc-call-menu-label" data-label="video"></span>
	</button>
</div>
`;

function mountUI() {
	if ($id('nc-call-overlay')) return;
	document.body.insertAdjacentHTML('beforeend', OVERLAY_HTML);

	// 「+」菜单浮在输入区上方，默认收起
	// The "+" menu floats above the composer and starts collapsed
	const inputArea = $('.chat-input-area');
	if (inputArea) inputArea.insertAdjacentHTML('beforeend', BUTTONS_HTML);
	else document.body.insertAdjacentHTML('beforeend', BUTTONS_HTML);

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
	// 菜单里的文字标签
	const labels = {
		file: t('ui.send_file', '发送文件'),
		audio: t('call.audio_call', '语音通话'),
		video: t('call.video_call', '视频通话')
	};
	document.querySelectorAll('#nc-call-buttons .nc-call-menu-label').forEach((el) => {
		el.textContent = labels[el.dataset.label] || '';
	});
	const plus = $id('chat-plus-btn');
	if (plus) {
		plus.title = t('ui.more_actions', '更多');
		plus.setAttribute('aria-label', plus.title);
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

	const bannerJoin = $id('nc-call-banner-join');
	if (bannerJoin) bannerJoin.textContent = t('call.join', '加入');

	const publicLabel = $id('nc-call-public-label');
	if (publicLabel) publicLabel.textContent = t('call.public_toggle', '公开：房间内任何人都可以加入');

	const startBtn = $id('nc-call-picker-start');
	if (startBtn) startBtn.textContent = t('call.start', '开始通话');

	const cancelBtn = $id('nc-call-picker-cancel2');
	if (cancelBtn) cancelBtn.textContent = t('call.cancel', '取消');

	updateMuteButton();
	updateCamButton();
	updateFlipButton();
}

function bindUIEvents() {
	initFloatDrag();
	const bind = (id, handler) => {
		const el = $id(id);
		if (el) el.addEventListener('click', handler);
	};

	bind('nc-call-accept', () => acceptInvite());
	bind('nc-call-decline', () => declineInvite('declined'));
	bind('nc-call-hangup', () => endCall('hangup'));
	bind('nc-call-min', () => setFloating(true));
	bind('nc-call-float-restore', () => setFloating(false));
	bind('nc-call-float-hangup', () => endCall('hangup'));
	bind('nc-call-flip', () => { switchCamera().catch(() => {}); });
	bind('nc-call-mute', () => toggleMute());
	bind('nc-call-cam', () => toggleCam());

	bind('nc-call-banner-join', () => {
		if (state.rejoin) {
			rejoinCall().catch((error) => {
				console.error('[webrtc] rejoin failed', error);
				systemMsg(t('call.rejoin_failed', '重新加入失败，请让发起人重新邀请'));
			});
			return;
		}
		joinPublic().catch((error) => {
			console.error('[webrtc] joinPublic failed', error);
			systemMsg(t('call.join_failed', '加入通话失败，请重试'));
			cleanupAll();
		});
	});
	bind('nc-call-banner-dismiss', () => {
		if (state.publicInvite) state.dismissedSession = state.publicInvite.sessionId;
		state.rejoin = false;
		hideBanner();
	});

	const buttons = $id('nc-call-buttons');
	if (buttons) {
		buttons.querySelectorAll('.nc-call-start-btn').forEach((btn) => {
			btn.addEventListener('click', () => {
				buttons.hidden = true;
				const plus = $id('chat-plus-btn');
				if (plus) plus.classList.remove('is-open');
				startCall(btn.getAttribute('data-call-type') === 'video' ? 'video' : 'audio')
					.catch((error) => {
						console.error('[webrtc] startCall failed', error);
						systemMsg(t('call.start_failed', '发起通话失败，请重试'));
					});
			});
		});

		// 「+」：点开菜单；点空白处收起
		const plusBtn = $id('chat-plus-btn');
		if (plusBtn) {
			plusBtn.addEventListener('click', (event) => {
				event.stopPropagation();
				buttons.hidden = !buttons.hidden;
				plusBtn.classList.toggle('is-open', !buttons.hidden);
			});
			document.addEventListener('click', (event) => {
				if (buttons.hidden) return;
				if (buttons.contains(event.target) || plusBtn.contains(event.target)) return;
				buttons.hidden = true;
				plusBtn.classList.remove('is-open');
			});
		}

		// 文件走原来的附件按钮（隐藏的那个），复用文件上传模态框
		const fileItem = buttons.querySelector('[data-plus-action="file"]');
		if (fileItem) {
			fileItem.addEventListener('click', () => {
				buttons.hidden = true;
				const plus = $id('chat-plus-btn');
				if (plus) plus.classList.remove('is-open');
				const attach = document.querySelector('.chat-attach-btn');
				if (attach) attach.click();
			});
		}
	}
}

/* ------------------------------------------------------------------ */
/* 成员多选面板                                                        */
/* ------------------------------------------------------------------ */

// 两人房间 / 已选中私聊对象时直接呼叫，不弹选择面板
function quickPlan() {
	const rd = getRoom();
	if (!rd) return null;
	const others = (rd.userList || []).filter(u => u.clientId !== rd.myId);
	if (rd.privateChatTargetId) {
		const target = others.find(u => u.clientId === rd.privateChatTargetId);
		if (target) return { mode: 'direct', targets: [target] };
	}
	if (others.length === 1) return { mode: 'direct', targets: [others[0]] };
	return null;
}

function pickPlan(type) {
	return new Promise((resolve) => {
		const picker = $id('nc-call-picker');
		const list = $id('nc-call-picker-list');
		const startBtn = $id('nc-call-picker-start');
		const publicCheck = $id('nc-call-public-check');
		if (!picker || !list || !startBtn || !publicCheck) return resolve(null);

		const rd = getRoom();
		const others = rd ? (rd.userList || []).filter(u => u.clientId !== rd.myId) : [];
		const selected = new Set();
		if (rd && rd.privateChatTargetId && others.some(u => u.clientId === rd.privateChatTargetId)) {
			selected.add(rd.privateChatTargetId);
		} else if (others.length === 1) {
			selected.add(others[0].clientId);
		}

		publicCheck.checked = false;
		list.innerHTML = '';

		const refresh = () => {
			const isPublic = publicCheck.checked;
			list.querySelectorAll('input[type="checkbox"]').forEach((input) => {
				input.disabled = isPublic;
			});
			startBtn.disabled = !(isPublic || selected.size > 0);
		};

		others.forEach((user) => {
			const name = peerNameOf(user, 'Anonymous');
			const row = document.createElement('label');
			row.className = 'nc-call-picker-item';
			const input = document.createElement('input');
			input.type = 'checkbox';
			input.className = 'nc-call-picker-check';
			input.dataset.clientId = user.clientId;
			input.checked = selected.has(user.clientId);
			input.addEventListener('change', () => {
				if (input.checked) selected.add(user.clientId);
				else selected.delete(user.clientId);
				refresh();
			});
			const avatar = document.createElement('span');
			avatar.className = 'nc-call-picker-avatar';
			avatar.innerHTML = safeAvatar(name);
			const label = document.createElement('span');
			label.className = 'nc-call-picker-name';
			label.textContent = name;
			row.appendChild(input);
			row.appendChild(avatar);
			row.appendChild(label);
			list.appendChild(row);
		});

		if (others.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'nc-call-picker-empty';
			empty.textContent = t('call.no_peer', '房间里没有可邀请的成员');
			list.appendChild(empty);
		}

		const title = $id('nc-call-picker-title');
		if (title) {
			title.textContent = type === 'video'
				? t('call.choose_peer_video', '视频通话：选择成员')
				: t('call.choose_peer_audio', '语音通话：选择成员');
		}

		state.pickerResolver = (plan) => {
			publicCheck.removeEventListener('change', onPublicChange);
			startBtn.removeEventListener('click', onStart);
			resolve(plan);
		};

		const onPublicChange = () => refresh();
		const onStart = () => {
			const finish = state.pickerResolver;
			state.pickerResolver = null;
			closePicker(true);
			if (!finish) return;
			if (publicCheck.checked) {
				finish({ mode: 'public', targets: [] });
			} else {
				const targets = others.filter(u => selected.has(u.clientId));
				finish(targets.length ? { mode: 'direct', targets } : null);
			}
		};

		publicCheck.addEventListener('change', onPublicChange);
		startBtn.addEventListener('click', onStart);
		const cancel = () => {
			const finish = state.pickerResolver;
			state.pickerResolver = null;
			closePicker(true);
			if (finish) finish(null);
		};
		const cancelBtn = $id('nc-call-picker-cancel2');
		const closeBtn = $id('nc-call-picker-cancel');
		const backdrop = $id('nc-call-picker-backdrop');
		cancelBtn.onclick = cancel;
		closeBtn.onclick = cancel;
		backdrop.onclick = cancel;

		refresh();
		picker.classList.remove('nc-call-hidden');
	});
}

function closePicker(skipResolve = false) {
	const picker = $id('nc-call-picker');
	if (picker) picker.classList.add('nc-call-hidden');
	if (!skipResolve && state.pickerResolver) {
		const finish = state.pickerResolver;
		state.pickerResolver = null;
		finish(null);
	}
}

/* ------------------------------------------------------------------ */
/* 初始化 / Bootstrap                                                  */
/* ------------------------------------------------------------------ */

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
		if ($id('nc-call-overlay')) localizeStaticUI();
		updateHeader();
	});

	// 插拔/切换摄像头后重新判断按钮是否需要显示
	if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
		navigator.mediaDevices.addEventListener('devicechange', () => { updateFlipButton(); });
	}

	window.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape') return;
		const picker = $id('nc-call-picker');
		if (picker && !picker.classList.contains('nc-call-hidden')) {
			closePicker();
			return;
		}
		if (state.status === 'incoming') {
			declineInvite('declined');
		} else if (inCall()) {
			endCall('hangup');
		}
	});

	// 切到后台时把上行码率压到最低，回到前台恢复
	document.addEventListener('visibilitychange', () => {
		if (inCall()) refreshSenderLimits();
	});

	window.addEventListener('beforeunload', () => {
		if (inCall()) {
			if (state.isHost) {
				const notify = new Set(state.sessionPeers);
				state.participants.forEach((p) => notify.add(p.clientId));
				notify.delete(myId());
				notify.forEach((cid) => signal('end', { reason: 'unload' }, cid));
				if (state.mode === 'public') broadcast('public-end', {});
			} else if (state.hostId) {
				signal('leave', {}, state.hostId);
			}
			cleanupAll();
		}
	});
}
