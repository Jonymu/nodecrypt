// NodeCrypt v2 — SPAKE2 (RFC 9382, P256-SHA256-HKDF-HMAC)（P1b 基础件，尚未接入运行时）
// NodeCrypt v2 — SPAKE2 over P-256, not wired into the runtime yet
//
// 为什么用 SPAKE2 而不是 CPace：两者都是 balanced PAKE；SPAKE2 有 RFC 9382 的
// P-256 测试向量，且不依赖 hash-to-curve。选型理由见 DECISIONS.md D11。
//
// 本模块只做协议数学与密钥调度；密码 → 标量 w 的慢速 KDF、身份绑定、SAS 与
// 重放窗口由协议层负责。测试向量见 test/v2-spake2.test.mjs。
//
// 约定：
// - 群：P-256（cofactor h = 1），点用 SEC1 未压缩编码（65 字节，0x04 前缀）
// - 角色：A 用 M，B 用 N；房间内建议按 clientId 字典序决定谁是 A
// - 输入 w 为 BigInt（0 < w < n），由密码经慢速 KDF 得到
// - 输出 Ke（16 字节）交给 aead.mjs 的 deriveSessionKeys 派生会话密钥

import { p256 } from '@noble/curves/nist.js';
import { hkdf } from './aead.mjs';

const Point = p256.Point;
const CURVE = Point.CURVE();
const ORDER = CURVE.n;
const COFACTOR = 1n;
const FIELD_BYTES = 32; // P-256 的 p 为 32 字节，w 按此长度大端编码

// RFC 9382 §6：P-256 的固定点 M / N（压缩 SEC1 编码）
const M = Point.fromHex('02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f');
const N = Point.fromHex('03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49');

const encoder = new TextEncoder();

function concat(...parts) {
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

// RFC 9382 §3.2：len() 是 8 字节小端长度
function len8(bytes) {
	const out = new Uint8Array(8);
	new DataView(out.buffer).setBigUint64(0, BigInt(bytes.length), true);
	return out;
}

function bigintToBytes(value, length) {
	const out = new Uint8Array(length);
	let v = value;
	for (let i = length - 1; i >= 0; i--) {
		out[i] = Number(v & 0xffn);
		v >>= 8n;
	}
	if (v !== 0n) throw new RangeError('value does not fit');
	return out;
}

function bytesToBigint(bytes) {
	let value = 0n;
	for (const byte of bytes) value = (value << 8n) | BigInt(byte);
	return value;
}

function mod(value) {
	const reduced = value % ORDER;
	return reduced < 0n ? reduced + ORDER : reduced;
}

function assertScalar(value, name) {
	if (typeof value !== 'bigint' || value <= 0n || value >= ORDER) {
		throw new RangeError(name + ' must be a scalar in (0, n)');
	}
}

function decodePoint(bytes, name) {
	if (!(bytes instanceof Uint8Array) || bytes.length !== 65 || bytes[0] !== 0x04) {
		throw new TypeError(name + ' must be an uncompressed P-256 point');
	}
	const point = Point.fromBytes(bytes);
	if (point.is0() || !point.isTorsionFree()) {
		throw new TypeError(name + ' is not a valid group element');
	}
	return point;
}

// 协议层用：password → w 必须走慢速 KDF（PBKDF2/scrypt/Argon2），这里只接受标量
export function scalarFromBytes(bytes) {
	return mod(bytesToBigint(bytes));
}

export function generateScalar() {
	const buffer = new Uint8Array(32);
	while (true) {
		crypto.getRandomValues(buffer);
		const value = bytesToBigint(buffer);
		if (value > 0n && value < ORDER) return value;
	}
}

// 生成本方第一轮消息：A 发送 w*M + x*P，B 发送 w*N + y*P
export function firstMessage(role, w, scalar) {
	if (role !== 'A' && role !== 'B') throw new TypeError('role must be A or B');
	assertScalar(w, 'w');
	assertScalar(scalar, 'scalar');
	const fixed = role === 'A' ? M : N;
	const point = Point.BASE.multiply(scalar).add(fixed.multiply(w));
	return point.toBytes(false);
}

// 计算 TT 与 Ke/Ka/KcA/KcB/确认消息
export async function finish({ role, w, scalar, ownMessage, peerMessage, idA, idB, aad }) {
	if (role !== 'A' && role !== 'B') throw new TypeError('role must be A or B');
	assertScalar(w, 'w');
	assertScalar(scalar, 'scalar');

	const peerPoint = decodePoint(peerMessage, 'peerMessage');
	decodePoint(ownMessage, 'ownMessage');
	const blind = role === 'A' ? N : M;
	const unblinded = peerPoint.subtract(blind.multiply(w));
	const kPoint = unblinded.multiply(COFACTOR).multiply(scalar);
	const kBytes = kPoint.toBytes(false);

	const aBytes = encoder.encode(idA || '');
	const bBytes = encoder.encode(idB || '');
	const wBytes = bigintToBytes(w, FIELD_BYTES);
	// TT 的顺序固定为 A 的消息在前、B 在后，与 role 无关
	const pA = role === 'A' ? ownMessage : peerMessage;
	const pB = role === 'A' ? peerMessage : ownMessage;
	const transcript = concat(
		len8(aBytes), aBytes,
		len8(bBytes), bBytes,
		len8(pA), pA,
		len8(pB), pB,
		len8(kBytes), kBytes,
		len8(wBytes), wBytes
	);

	const derived = await deriveFromTranscript({ transcript, aad });
	return {
		...derived,
		k: kBytes,
		confirmation: role === 'A' ? derived.confA : derived.confB
	};
}

async function deriveFromTranscript({ transcript, aad }) {
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', transcript));
	const ke = hash.slice(0, 16);
	const ka = hash.slice(16, 32);

	const confirmationInfo = concat(encoder.encode('ConfirmationKeys'), aad || new Uint8Array(0));
	const kc = await hkdf(ka, new Uint8Array(0), confirmationInfo, 32);
	const kcA = kc.slice(0, 16);
	const kcB = kc.slice(16, 32);

	return {
		ke,
		ka,
		kcA,
		kcB,
		confA: await hmac(kcA, transcript),
		confB: await hmac(kcB, transcript),
		transcript
	};
}

async function hmac(keyBytes, message) {
	const key = await crypto.subtle.importKey(
		'raw',
		keyBytes,
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	return new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
}

// 常量时间比较，用于校验对方的确认消息
export function equalBytes(a, b) {
	if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) {
		return false;
	}
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
	return diff === 0;
}
