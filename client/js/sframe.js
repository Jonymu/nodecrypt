// SFrame 端到端媒体帧加密 / SFrame end-to-end media frame encryption
//
// 为什么需要它 / Why this exists:
// - 2 人通话走 P2P mesh，DTLS-SRTP 本身就是端到端，不需要这一层
// - 3 人以上改走 SFU 中继（上行只有 1 路），但 SFU 会终止 DTLS-SRTP 看到明文
// - 用 Insertable Streams 在编码器之后、打包之前对整个媒体帧做 AES-GCM 加密，
//   SFU 只能看到密文，解密只发生在接收方浏览器 -> 保住“服务器无法解密”的定位
//
// 帧格式 / Frame format:
//   [ keyId:4 ][ counter:4 ][ ciphertext + tag:16 ]
//   头部 8 字节作为 AES-GCM 的 additionalData，因此头部被认证、不可篡改
//   IV 12 字节 = keyId(4) | counter(4) | salt4(4)，salt4 由密钥本身派生
//   每帧开销 8 + 16 = 24 字节（视频大帧可忽略；音频 20ms 一帧约 +10%）
//
// 密钥 / Keys:
//   由房间密码 + 发送者 id + 轮次(epoch) 经 HKDF-SHA256 派生，每个发送者一把，
//   通过 NodeCrypt 已有的端到端加密通道分发，SFU 与服务器都拿不到密码。

const HEADER_LEN = 8;
const TAG_LEN = 16;
const MIN_SEALED_LEN = HEADER_LEN + TAG_LEN;
const HKDF_SALT = new TextEncoder().encode('nodecrypt-sframe-v1');

export class SFrameError extends Error {
	constructor(code, message) {
		super(message || code);
		this.name = 'SFrameError';
		this.code = code;
	}
}

function subtleCrypto() {
	const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
	if (!c || !c.subtle) throw new SFrameError('NO_WEBCRYPTO', 'WebCrypto 不可用');
	return c.subtle;
}

function concatBytes(...parts) {
	const total = parts.reduce((sum, p) => sum + p.length, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const p of parts) {
		out.set(p, offset);
		offset += p.length;
	}
	return out;
}

/**
 * 派生某个发送者在某个轮次的媒体密钥
 * @param {object} options
 * @param {string} options.secret   房间密码（绝不出本机）
 * @param {string} options.senderId 发送者 clientId
 * @param {number} [options.epoch]  密钥轮次，换人/重连时递增
 */
export async function deriveFrameKey({ secret, senderId, epoch = 0 }) {
	if (typeof secret !== 'string' || secret.length === 0) throw new SFrameError('NO_SECRET', '缺少房间密钥');
	if (typeof senderId !== 'string' || senderId.length === 0) throw new SFrameError('NO_SENDER', '缺少发送者标识');
	const subtle = subtleCrypto();
	const enc = new TextEncoder();
	// 用 NUL 分隔，避免 "ab"+"c" 与 "a"+"bc" 撞成同一输入
	const ikm = enc.encode(`${secret}\u0000${senderId}\u0000${epoch}`);
	const base = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
	const bits = await subtle.deriveBits(
		{ name: 'HKDF', hash: 'SHA-256', salt: HKDF_SALT, info: enc.encode('sframe-v1') },
		base,
		256
	);
	const raw = new Uint8Array(bits);
	const key = await subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
	// keyId 取密钥摘要前 4 字节，接收方可据此发现“密钥不是同一把”
	const digest = new Uint8Array(await subtle.digest('SHA-256', concatBytes(raw, enc.encode('id'))));
	const saltDigest = new Uint8Array(await subtle.digest('SHA-256', concatBytes(raw, enc.encode('iv'))));
	return {
		key,
		keyId: new DataView(digest.buffer).getUint32(0),
		salt4: saltDigest.subarray(0, 4),
		senderId,
		epoch,
		counter: 0,
		lastCounter: -1,
		seen: new Set(),          // 重放窗口内的计数（抗乱序）
		sealed: 0,
		opened: 0
	};
}

const REPLAY_WINDOW = 128;

/**
 * 判断计数是否可接受（SRTP 式滑动窗口），并同步窗口状态
 * - 比已见最大计数大的：接受并按需前移窗口
 * - 落在窗口内且没见过的：接受（乱序/丢包重传）
 * - 其余：判定为重放，丢弃
 */
function acceptCounter(ctx, counter) {
	const last = ctx.lastCounter;
	if (counter > last) return true;
	if (counter <= last - REPLAY_WINDOW) return false;
	return !ctx.seen.has(counter);
}

function commitCounter(ctx, counter) {
	if (counter > ctx.lastCounter) ctx.lastCounter = counter;
	ctx.seen.add(counter);
	// 懒清理：窗口外（已不可能通过 acceptCounter）的计数直接丢掉
	if (ctx.seen.size > REPLAY_WINDOW * 2) {
		const floor = ctx.lastCounter - REPLAY_WINDOW;
		for (const c of ctx.seen) {
			if (c <= floor) ctx.seen.delete(c);
		}
	}
}

/**
 * 加密一帧
 * @returns {Promise<Uint8Array>} 带 8 字节头部的密文
 */
export async function sealFrame(ctx, data) {
	if (!ctx || !ctx.key) throw new SFrameError('NO_KEY', '缺少媒体密钥');
	// 计数器用尽（约 42 亿帧）时停止发送，由上层重新协商密钥，绝不复用 IV
	if (ctx.counter > 0xffffff00) throw new SFrameError('COUNTER_EXHAUSTED', '密钥轮次用尽');
	const subtle = subtleCrypto();
	const header = new Uint8Array(HEADER_LEN);
	const headerView = new DataView(header.buffer);
	headerView.setUint32(0, ctx.keyId);
	headerView.setUint32(4, ctx.counter);
	const iv = new Uint8Array(12);
	iv.set(header, 0);
	iv.set(ctx.salt4, 8);
	const cipher = await subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: header, tagLength: 128 },
		ctx.key,
		data
	);
	ctx.counter = (ctx.counter + 1) >>> 0;
	ctx.sealed += 1;
	const out = new Uint8Array(HEADER_LEN + cipher.byteLength);
	out.set(header, 0);
	out.set(new Uint8Array(cipher), HEADER_LEN);
	return out;
}

/**
 * 解密一帧
 * @returns {Promise<Uint8Array|null>} 解密后的明文；无法处理时返回 null（该帧丢弃）
 */
export async function openFrame(ctx, sealed) {
	if (!ctx || !ctx.key) return null;
	if (!sealed || sealed.length < MIN_SEALED_LEN) return null;
	const subtle = subtleCrypto();
	const view = new DataView(sealed.buffer, sealed.byteOffset, sealed.byteLength);
	const keyId = view.getUint32(0);
	if (keyId !== ctx.keyId) return null;                    // 不是这把密钥（例如密钥还没换过来）
	const counter = view.getUint32(4);
	// 重放保护用滑动窗口，而不是严格递增：真实网络里帧会乱序到达，
	// 严格递增会把晚到的关键帧当成重放丢掉，画面就再也起不来了。
	if (!acceptCounter(ctx, counter)) {
		ctx.droppedReplay = (ctx.droppedReplay || 0) + 1;
		return null;
	}
	const header = sealed.subarray(0, HEADER_LEN);
	const iv = new Uint8Array(12);
	iv.set(header, 0);
	iv.set(ctx.salt4, 8);
	let plain;
	try {
		plain = await subtle.decrypt(
			{ name: 'AES-GCM', iv, additionalData: header, tagLength: 128 },
			ctx.key,
			sealed.subarray(HEADER_LEN)
		);
	} catch (error) {
		ctx.droppedAuth = (ctx.droppedAuth || 0) + 1;
		return null;                                         // 认证失败：被篡改或密钥不匹配
	}
	commitCounter(ctx, counter);
	ctx.opened += 1;
	return new Uint8Array(plain);
}

/* ------------------------------------------------------------------ */
/* Insertable Streams 接入 / Browser wiring                            */
/* ------------------------------------------------------------------ */

/**
 * 能力探测：只有能拿到编码后帧（未打包）的浏览器才支持 SFrame
 * - Chrome / Edge / Android Chrome: createEncodedStreams ✅
 * - Firefox: 只有 RTCRtpScriptTransform（此处不接，回退 mesh）
 * - Safari: 两者都没有（回退 mesh）
 */
export function sframeSupported() {
	if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpReceiver === 'undefined') return false;
	if (typeof TransformStream === 'undefined') return false;
	return typeof RTCRtpSender.prototype.createEncodedStreams === 'function'
		&& typeof RTCRtpReceiver.prototype.createEncodedStreams === 'function';
}

function pipeTransform(readable, writable, transformer) {
	const stream = new TransformStream(transformer);
	// 通道关闭/取消是常态（挂断、切设备），用 catch 吞掉避免未处理拒绝冒泡
	readable.pipeThrough(stream).pipeTo(writable).catch(() => {});
}

/**
 * 给发送端挂加密：编码器输出 -> 加密 -> 打包
 * @param {RTCRtpSender} sender
 * @param {object} ctx deriveFrameKey 的结果
 * @param {object} [hooks] { onError, onFrame }
 */
export function encryptSender(sender, ctx, hooks = {}) {
	if (!sender || typeof sender.createEncodedStreams !== 'function') {
		throw new SFrameError('NO_ENCODED_STREAMS', '当前浏览器不支持编码帧访问');
	}
	const { readable, writable } = sender.createEncodedStreams();
	pipeTransform(readable, writable, {
		async transform(frame, controller) {
			try {
				const plain = new Uint8Array(frame.data);
				if (hooks.onFrame) hooks.onFrame(frame, plain);
				const sealed = await sealFrame(ctx, plain);
				frame.data = sealed.buffer;
				controller.enqueue(frame);
			} catch (error) {
				// 加密失败时丢弃该帧（宁可卡一帧也不发明文）
				if (hooks.onError) hooks.onError(error);
			}
		}
	});
	return true;
}

/**
 * 给接收端挂解密：解包 -> 解密 -> 解码器
 * @param {RTCRtpReceiver} receiver
 * @param {object} ctx
 * @param {object} [hooks] { onKeyMissing, onFrame }
 *
 * 关于关键帧：这里不做任何“关键帧过滤”，把解出来的帧原样交给解码器。
 * 两个实测结论（Chromium 1148，2026-12 验证）：
 * 1. 加密后接收端拿到的 frame.type 不可信（VP8 载荷描述符已被加密，Chrome 一律报 key），
 *    按 frame.type 过滤会把整条流丢干净。
 * 2. 解码器拿不到关键帧时会自行发 PLI 向发送方要关键帧，这是浏览器内建的恢复路径；
 *    如果我们在 transform 里丢掉 delta 帧，解码器没有输入就永远不发 PLI，画面会一直黑。
 */
export function decryptReceiver(receiver, ctxOrResolver, hooks = {}) {
	if (!receiver || typeof receiver.createEncodedStreams !== 'function') {
		throw new SFrameError('NO_ENCODED_STREAMS', '当前浏览器不支持编码帧访问');
	}
	const { readable, writable } = receiver.createEncodedStreams();
	// ctxOrResolver 可以是 ctx，也可以是返回 ctx 的函数：
	// ontrack 触发时“这一路是谁的”往往还没确定（订阅返回的 mid 要等 SDP 应用后才知道），
	// 那时挂不了正确的密钥，但挂流又必须趁早。用函数每帧现查，就能既趁早挂上、
	// 又不用等归属确定，避免“挂晚了整条流解不出来”。
	const resolve = typeof ctxOrResolver === 'function' ? ctxOrResolver : () => ctxOrResolver;
	pipeTransform(readable, writable, {
		async transform(frame, controller) {
			let ctx = null;
			try {
				ctx = resolve(new Uint8Array(frame.data));
			} catch (error) {
				ctx = null;
			}
			if (!ctx || !ctx.key) {
				// 归属/密钥还没确定：丢这一帧，等后面几帧再说
				if (hooks.onKeyMissing) hooks.onKeyMissing();
				return;
			}
			const plain = await openFrame(ctx, new Uint8Array(frame.data));
			if (!plain) {
				// 密钥不对 / 认证失败：这一帧没有可以交给解码器的内容
				if (hooks.onKeyMissing) hooks.onKeyMissing();
				return;
			}
			if (hooks.onFrame) hooks.onFrame(frame, plain);
			frame.data = plain.buffer;
			controller.enqueue(frame);
		}
	});
	return true;
}
