// SFU 传输层（Cloudflare Realtime SFU）/ SFU transport for Cloudflare Realtime
//
// 为什么用它 / Why:
// 3 人以上 mesh 时每个客户端要发 N-1 路，上行随人数线性增长。走 SFU 后每个
// 客户端只发 1 路（上行固定），由 SFU 把这一路分发给其他人。
//
// 零知识怎么办 / Zero-knowledge:
// 普通 SFU 会终止 DTLS-SRTP，看得到明文。所以媒体帧在这里是加密的（见 sframe.js），
// SFU 只转发密文包；密钥由房间密码本地派生，服务器和 SFU 都拿不到。
//
// 协议（后端 Worker 代理，App Secret 只在 Worker 里）：
//   POST /api/sfu/session                      -> { sessionId }
//   POST /api/sfu/session/{id}/publish         { sdp, tracks:[{mid,trackName}] } -> { answer }
//   POST /api/sfu/session/{id}/subscribe       { tracks:[{sessionId,trackName}] }  -> { offer, results }
//   PUT  /api/sfu/session/{id}/renegotiate     { sdp } -> { ok }
//   POST /api/sfu/session/{id}/close           { mids:[...] } -> { ok }
//
// Cloudflare 侧（Worker 内部调用）：
//   POST /v1/apps/{appId}/sessions/new
//   POST /v1/apps/{appId}/sessions/{sid}/tracks/new
//   PUT  /v1/apps/{appId}/sessions/{sid}/renegotiate
//   PUT  /v1/apps/{appId}/sessions/{sid}/tracks/close

const DEFAULT_SFU_ICE = [
	{ urls: 'stun:stun.cloudflare.com:3478' }
];

const ICE_TIMEOUT_MS = 5000;

export class SfuError extends Error {
	constructor(code, message, detail) {
		super(message || code);
		this.name = 'SfuError';
		this.code = code;
		this.detail = detail;
	}
}

function waitIceComplete(pc, timeoutMs = ICE_TIMEOUT_MS) {
	if (pc.iceGatheringState === 'complete') return Promise.resolve();
	return new Promise((resolve) => {
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			pc.removeEventListener('icegatheringstatechange', onChange);
			resolve();
		};
		const onChange = () => {
			if (pc.iceGatheringState === 'complete') finish();
		};
		pc.addEventListener('icegatheringstatechange', onChange);
		// 超时也要继续：拿到部分候选比卡死好（SFU 有 TURN 兜底）
		setTimeout(finish, timeoutMs);
	});
}

async function readJson(response) {
	let body = null;
	try {
		body = await response.json();
	} catch (error) {
		body = null;
	}
	if (!response.ok) {
		throw new SfuError('HTTP_' + response.status, (body && body.error) || `SFU 请求失败 (${response.status})`, body);
	}
	return body || {};
}

/**
 * 一条到 SFU 的媒体连接：上行只发自己的 1 路，下行订阅其他人的路
 */
export class SfuConnection {
	constructor(options = {}) {
		this.endpoint = options.endpoint || '/api/sfu';
		this.iceServers = options.iceServers || DEFAULT_SFU_ICE;
		this.onTrack = options.onTrack || (() => {});
		this.onStateChange = options.onStateChange || (() => {});
		this.onError = options.onError || (() => {});
		this.sessionId = null;
		this.pc = null;
		this.closed = false;
		this.published = new Map();   // trackName -> { mid }
		this.midToPublication = new Map(); // mid -> { clientId, trackName }
		this.queue = Promise.resolve();    // 同一 session 的变更必须串行
	}

	/* --------------------------- 底层请求 --------------------------- */

	request(method, path, body) {
		const init = { method, headers: { 'Content-Type': 'application/json' } };
		if (body !== undefined) init.body = JSON.stringify(body);
		return fetch(this.endpoint + path, init).then(readJson);
	}

	// 会话级变更串行化：Cloudflare 要求同一 session 上一次变更完成后再开始下一次
	enqueue(task) {
		const run = this.queue.then(task, task);
		this.queue = run.catch(() => {});
		return run;
	}

	/* --------------------------- 生命周期 --------------------------- */

	async open() {
		if (this.pc) return this.pc;
		if (this.opening) return this.opening;      // 并发只建一次会话
		this.opening = this.createConnection();
		try {
			return await this.opening;
		} finally {
			this.opening = null;
		}
	}

	async createConnection() {
		const created = await this.request('POST', '/session', {});
		if (!created.sessionId) throw new SfuError('NO_SESSION', 'SFU 未返回 sessionId', created);
		this.sessionId = created.sessionId;
		const pc = new RTCPeerConnection({ iceServers: this.iceServers });
		this.pc = pc;
		pc.onconnectionstatechange = () => {
			if (this.closed) return;
			this.onStateChange(pc.connectionState);
		};
		pc.ontrack = (event) => {
			const mid = event.transceiver && event.transceiver.mid;
			const publication = mid ? this.midToPublication.get(mid) : null;
			this.onTrack({
				track: event.track,
				stream: (event.streams && event.streams[0]) || null,
				mid,
				clientId: publication ? publication.clientId : null,
				trackName: publication ? publication.trackName : null
			});
		};
		return pc;
	}

	/**
	 * 发布本地上行：整个通话只有这一条上行
	 * @param {MediaStream} stream
	 * @param {object} options
	 * @param {(sender:RTCRtpSender, track:MediaStreamTrack, trackName:string)=>void} options.prepareSender
	 *        必须在 addTransceiver 之后同步调用（浏览器一旦开始协商就拒绝挂加密）
	 */
	publish(stream, options = {}) {
		return this.enqueue(async () => {
			const pc = await this.open();
			const sessionId = this.sessionId;
			if (!sessionId) throw new SfuError('NO_SESSION', 'SFU 会话已失效');
			const prepare = options.prepareSender || (() => {});
			const tracks = stream.getTracks();
			if (tracks.length === 0) throw new SfuError('NO_TRACKS', '没有可发布的轨道');
			const entries = [];
			for (const track of tracks) {
				const trackName = track.kind === 'video' ? 'camera' : 'microphone';
				const transceiver = pc.addTransceiver(track, { direction: 'sendonly' });
				// 同步挂加密，不能 await
				prepare(transceiver.sender, track, trackName);
				entries.push({ transceiver, trackName });
			}
			const offer = await pc.createOffer();
			await pc.setLocalDescription(offer);
			await waitIceComplete(pc);
			const payload = {
				sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
				tracks: entries.map((entry) => ({
					mid: entry.transceiver.mid,
					trackName: entry.trackName
				}))
			};
			const res = await this.request('POST', `/session/${sessionId}/publish`, payload);
			const answer = res.answer || res.sessionDescription;
			if (!answer || !answer.sdp) throw new SfuError('NO_ANSWER', 'SFU 未返回应答', res);
			await pc.setRemoteDescription(answer);
			entries.forEach((entry) => {
				this.published.set(entry.trackName, { mid: entry.transceiver.mid });
			});
			return { published: Array.from(this.published.keys()), sessionId: this.sessionId };
		});
	}

	/**
	 * 订阅其他人的发布（可以一次订阅多条，来自不同发布者）
	 * @param {Array<{clientId:string, sessionId:string, trackName:string}>} publications
	 */
	subscribe(publications) {
		return this.enqueue(async () => {
			const wanted = (publications || []).filter((p) => p && p.sessionId && p.trackName);
			if (wanted.length === 0) return { subscribed: [] };
			const pc = await this.open();
			const sessionId = this.sessionId;
			if (!sessionId) throw new SfuError('NO_SESSION', 'SFU 会话已失效');
			const res = await this.request('POST', `/session/${sessionId}/subscribe`, {
				tracks: wanted.map((p) => ({ sessionId: p.sessionId, trackName: p.trackName }))
			});
			const offer = res.offer || res.sessionDescription;
			if (!offer || !offer.sdp) throw new SfuError('NO_OFFER', 'SFU 未返回 offer', res);
			// 先把 mid 映射建好，再应用 SDP：ontrack 里要按 mid 认人。
			// Cloudflare 的返回里没有我们自己的 clientId，所以按 sessionId + trackName
			// 回到本次请求里找发布者；找不到再退回下标（返回顺序与请求一致）。
			(res.results || []).forEach((item, index) => {
				if (!item || !item.mid) return;
				const byId = wanted.find((w) => w.sessionId === item.sessionId
					&& (!item.trackName || w.trackName === item.trackName));
				const matched = byId || wanted.find((w) => w.sessionId === item.sessionId) || wanted[index] || null;
				this.midToPublication.set(item.mid, {
					clientId: (matched && matched.clientId) || item.clientId || null,
					trackName: item.trackName || (matched && matched.trackName) || null,
					sessionId: item.sessionId || (matched && matched.sessionId) || null
				});
			});
			await pc.setRemoteDescription(offer);
			// Cloudflare 在响应里不给 remote track 的 mid（返回空串），只能在应用 SDP 之后
			// 把“还没归属的 recvonly transceiver”和本次请求的条目对应起来。
			//
			// 不能按下标对：SDP 里 m-line 的先后顺序由 SFU 决定（音频还是视频先、跨发布者
			// 怎么穿插），和我们的请求顺序无关。对错了人就会拿错的密钥去解密，表现为
			// 远端 framesDecoded 一直是 0。所以优先按“远端轨道类型”认领。
			const singlePublisher = wanted.every((w) => w.sessionId === wanted[0].sessionId);
			const unassigned = pc.getTransceivers().filter((t) => t.mid
				&& !this.midToPublication.has(t.mid)
				&& (t.direction === 'recvonly' || t.currentDirection === 'recvonly'));
			const claimed = new Set();
			unassigned.forEach((transceiver) => {
				let match = null;
				if (singlePublisher) {
					const remote = transceiver.receiver && transceiver.receiver.track;
					const kind = remote && remote.kind === 'audio' ? 'microphone' : 'camera';
					match = wanted.find((w) => w.trackName === kind && !claimed.has(w)) || null;
				}
				if (!match) match = wanted.find((w) => !claimed.has(w)) || null;
				if (!match) return;
				claimed.add(match);
				this.midToPublication.set(transceiver.mid, {
					clientId: match.clientId || null,
					trackName: match.trackName || null,
					sessionId: match.sessionId || null
				});
			});
			await pc.setLocalDescription(await pc.createAnswer());
			await waitIceComplete(pc);
			await this.request('PUT', `/session/${sessionId}/renegotiate`, {
				sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp }
			});
			return { subscribed: (res.results || []).map((item) => item.mid) };
		});
	}

	/** 只停止转发（不做 SDP 协商），用于某人离开 */
	async closeTracks(mids) {
		const list = (mids || []).filter(Boolean);
		if (list.length === 0 || !this.sessionId) return;
		await this.request('POST', `/session/${this.sessionId}/close`, { mids: list }).catch((error) => {
			this.onError(error);
		});
	}

	async close() {
		this.closed = true;
		if (this.pc) {
			try {
				this.pc.getTransceivers().forEach((t) => {
					try { t.stop(); } catch (error) { /* 已停止 */ }
				});
				this.pc.close();
			} catch (error) { /* 忽略 */ }
			this.pc = null;
		}
		const mids = Array.from(this.published.values()).map((item) => item.mid);
		this.published.clear();
		this.midToPublication.clear();
		if (this.sessionId && mids.length) {
			await this.closeTracks(mids);
		}
		this.sessionId = null;
	}
}
