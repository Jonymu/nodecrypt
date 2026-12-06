// NodeCrypt v2 — AEAD 与密钥调度（P1 基础件，尚未接入运行时）
// NodeCrypt v2 — AEAD and key schedule (P1 building block, not wired in yet)
//
// 设计见 docs/security/ZERO-KNOWLEDGE.md §4.3。约定：
// - AES-256-GCM，128-bit 认证标签；WebCrypto 原生支持，Node 20+ 也可用
// - nonce = 4 字节会话前缀 + 8 字节大端计数器
// - 帧 = counter(8) || ciphertext||tag；计数器随帧传输，接收方需做单调性检查（协议层负责）
// - AAD 由协议层构造，至少包含版本、房间 hash、发送者与消息 id
//
// 这一层只提供密码学原语，不含 PAKE、身份签名与重放窗口；见 TASKS.md P1。

const VERSION = 2;
const PREFIX_BYTES = 4;
const COUNTER_BYTES = 8;
const TAG_BYTES = 16;
const MAX_COUNTER = 2 ** 48 - 1;

const EMPTY = new Uint8Array(0);
const encoder = new TextEncoder();

function utf8(value) {
	return encoder.encode(value);
}

function toBytes(value) {
	if (value instanceof Uint8Array) return value;
	if (value instanceof ArrayBuffer) return new Uint8Array(value);
	if (typeof value === 'string') return utf8(value);
	throw new TypeError('expected Uint8Array, ArrayBuffer or string');
}

function assertPrefix(prefix) {
	if (!(prefix instanceof Uint8Array) || prefix.length !== PREFIX_BYTES) {
		throw new RangeError('nonce prefix must be ' + PREFIX_BYTES + ' bytes');
	}
}

function assertCounter(counter) {
	if (!Number.isSafeInteger(counter) || counter < 0 || counter > MAX_COUNTER) {
		throw new RangeError('counter must be an integer in [0, 2^48-1]');
	}
}

// HKDF-SHA256（Extract + Expand），用于从 PAKE 共享密钥派生会话密钥
// HKDF-SHA256 (extract + expand), used to derive session keys from the PAKE secret
export async function hkdf(ikm, salt, info, length) {
	if (!Number.isSafeInteger(length) || length <= 0) {
		throw new RangeError('length must be a positive integer');
	}
	const key = await crypto.subtle.importKey('raw', toBytes(ikm), 'HKDF', false, ['deriveBits']);
	const bits = await crypto.subtle.deriveBits({
		name: 'HKDF',
		hash: 'SHA-256',
		salt: salt == null ? EMPTY : toBytes(salt),
		info: info == null ? EMPTY : toBytes(info)
	}, key, length * 8);
	return new Uint8Array(bits);
}

export async function importAeadKey(rawKey) {
	if (toBytes(rawKey).length !== 32) {
		throw new RangeError('AES-256-GCM key must be 32 bytes');
	}
	return crypto.subtle.importKey('raw', toBytes(rawKey), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// 从 PAKE 结果派生双向密钥与 nonce 前缀
// Derive per-direction keys and the nonce prefix from the PAKE result
export async function deriveSessionKeys(pakeSecret, transcriptHash) {
	const prk = await hkdf(pakeSecret, transcriptHash, utf8('nodecrypt-v2'), 32);
	const a2b = await hkdf(prk, EMPTY, utf8('a2b'), 32);
	const b2a = await hkdf(prk, EMPTY, utf8('b2a'), 32);
	const noncePrefix = await hkdf(prk, EMPTY, utf8('nonce-prefix'), PREFIX_BYTES);
	return {
		version: VERSION,
		a2b: await importAeadKey(a2b),
		b2a: await importAeadKey(b2a),
		noncePrefix
	};
}

export function nonceFor(prefix, counter) {
	assertPrefix(prefix);
	assertCounter(counter);
	const nonce = new Uint8Array(PREFIX_BYTES + COUNTER_BYTES);
	nonce.set(prefix, 0);
	new DataView(nonce.buffer).setBigUint64(PREFIX_BYTES, BigInt(counter));
	return nonce;
}

export function readCounter(frame) {
	if (!(frame instanceof Uint8Array) || frame.length < COUNTER_BYTES + TAG_BYTES) {
		throw new RangeError('frame is too short');
	}
	const value = new DataView(frame.buffer, frame.byteOffset, frame.byteLength)
		.getBigUint64(0);
	if (value > BigInt(MAX_COUNTER)) {
		throw new RangeError('counter out of range');
	}
	return Number(value);
}

// 加密一帧。调用方必须保证同一 (key, counter) 只用一次。
// Encrypt one frame. Callers must never reuse a (key, counter) pair.
export async function seal(key, noncePrefix, counter, plaintext, aad = EMPTY) {
	const nonce = nonceFor(noncePrefix, counter);
	const ciphertext = await crypto.subtle.encrypt({
		name: 'AES-GCM',
		iv: nonce,
		additionalData: toBytes(aad),
		tagLength: 128
	}, key, toBytes(plaintext));
	const body = new Uint8Array(ciphertext);
	const frame = new Uint8Array(COUNTER_BYTES + body.length);
	new DataView(frame.buffer).setBigUint64(0, BigInt(counter));
	frame.set(body, COUNTER_BYTES);
	return frame;
}

// 解密并校验一帧；认证失败会抛错。
// Decrypt and authenticate one frame; throws when authentication fails.
export async function open(key, noncePrefix, frame, aad = EMPTY) {
	const counter = readCounter(frame);
	const nonce = nonceFor(noncePrefix, counter);
	const plaintext = await crypto.subtle.decrypt({
		name: 'AES-GCM',
		iv: nonce,
		additionalData: toBytes(aad),
		tagLength: 128
	}, key, frame.slice(COUNTER_BYTES));
	return new Uint8Array(plaintext);
}
