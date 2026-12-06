// P1 基础件测试：HKDF 标准向量、GCM 与 Node 原生实现互操作、篡改检测、计数器编码
// P1 tests: HKDF RFC vector, GCM interop with node:crypto, tamper detection, counter encoding

import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv } from 'node:crypto';
import {
	hkdf,
	deriveSessionKeys,
	importAeadKey,
	seal,
	open,
	nonceFor,
	readCounter
} from '../client/js/v2/aead.mjs';

const hex = (value) => new Uint8Array(Buffer.from(value.replace(/\s+/g, ''), 'hex'));
const toHex = (bytes) => Buffer.from(bytes).toString('hex');
const text = (value) => new TextEncoder().encode(value);

// 会话密钥是不可导出的 CryptoKey：用同一明文/计数器/AAD 的密文比较代替导出
// Session keys are non-extractable; compare ciphertexts instead of exporting them
async function probe(session, plaintext = 'probe') {
	return seal(session.a2b, session.noncePrefix, 0, text(plaintext), text('aad'));
}

test('HKDF-SHA256 matches RFC 5869 test case 1', async () => {
	const ikm = new Uint8Array(22).fill(0x0b);
	const salt = hex('000102030405060708090a0b0c');
	const info = hex('f0f1f2f3f4f5f6f7f8f9');
	const okm = await hkdf(ikm, salt, info, 42);
	assert.equal(
		toHex(okm),
		'3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865'
	);
});

test('deriveSessionKeys is deterministic, directional and transcript-bound', async () => {
	const secret = new Uint8Array(32).fill(7);
	const transcriptA = new Uint8Array(32).fill(1);
	const transcriptB = new Uint8Array(32).fill(2);

	const first = await deriveSessionKeys(secret, transcriptA);
	const second = await deriveSessionKeys(secret, transcriptA);
	const other = await deriveSessionKeys(secret, transcriptB);

	assert.deepEqual(await probe(first), await probe(second));
	assert.deepEqual(first.noncePrefix, second.noncePrefix);
	assert.equal(first.noncePrefix.length, 4);

	// 方向不同：同一 nonce 下的密文必须不同，且不能互相解密
	const viaA2b = await probe(first);
	const viaB2a = await seal(first.b2a, first.noncePrefix, 0, text('probe'), text('aad'));
	assert.notDeepEqual(viaA2b, viaB2a);
	await assert.rejects(() => open(first.b2a, first.noncePrefix, viaA2b, text('aad')));

	// transcript 不同：nonce 前缀与密钥都应变化
	assert.notDeepEqual(first.noncePrefix, other.noncePrefix);
	const viaOther = await seal(other.a2b, first.noncePrefix, 0, text('probe'), text('aad'));
	assert.notDeepEqual(viaA2b, viaOther);
	await assert.rejects(() => open(first.a2b, first.noncePrefix, viaOther, text('aad')));
});

test('AES-GCM frame is readable by node:crypto (and vice versa)', async () => {
	const rawKey = hex('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
	const key = await importAeadKey(rawKey);
	const prefix = hex('aabbccdd');
	const counter = 7;
	const aad = text('nodecrypt-v2|room|sender|msg-id');
	const plaintext = text('hello 世界 — v2');

	const frame = await seal(key, prefix, counter, plaintext, aad);
	assert.equal(readCounter(frame), counter);
	assert.equal(frame.length, 8 + plaintext.length + 16);

	// 我们的 seal → Node 的 GCM 解密
	const nonce = nonceFor(prefix, counter);
	const decipher = createDecipheriv('aes-256-gcm', Buffer.from(rawKey), Buffer.from(nonce));
	decipher.setAAD(Buffer.from(aad));
	const body = frame.slice(8);
	decipher.setAuthTag(Buffer.from(body.slice(body.length - 16)));
	const fromNode = Buffer.concat([
		decipher.update(Buffer.from(body.slice(0, body.length - 16))),
		decipher.final()
	]);
	assert.deepEqual(new Uint8Array(fromNode), plaintext);

	// Node 的 GCM 加密 → 我们的 open
	const cipher = createCipheriv('aes-256-gcm', Buffer.from(rawKey), Buffer.from(nonce));
	cipher.setAAD(Buffer.from(aad));
	const ct = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final()]);
	const nodeFrame = new Uint8Array(8 + ct.length + 16);
	new DataView(nodeFrame.buffer).setBigUint64(0, BigInt(counter));
	nodeFrame.set(new Uint8Array(ct), 8);
	nodeFrame.set(new Uint8Array(cipher.getAuthTag()), 8 + ct.length);

	const opened = await open(key, prefix, nodeFrame, aad);
	assert.deepEqual(opened, plaintext);
});

test('tampering and wrong AAD are rejected', async () => {
	const key = await importAeadKey(new Uint8Array(32).fill(9));
	const prefix = hex('01020304');
	const aad = text('aad');
	const frame = await seal(key, prefix, 1, text('secret'), aad);

	const tampered = frame.slice();
	tampered[10] ^= 0x01;
	await assert.rejects(() => open(key, prefix, tampered, aad));

	await assert.rejects(() => open(key, prefix, frame, text('other-aad')));
});

test('counter encoding and validation', async () => {
	const prefix = hex('00000000');
	assert.deepEqual(
		Array.from(nonceFor(prefix, 1).slice(4)),
		[0, 0, 0, 0, 0, 0, 0, 1]
	);
	assert.deepEqual(
		Array.from(nonceFor(prefix, 2 ** 48 - 1).slice(4)),
		[0, 0, 255, 255, 255, 255, 255, 255]
	);

	assert.throws(() => nonceFor(prefix, -1), RangeError);
	assert.throws(() => nonceFor(prefix, 2 ** 48), RangeError);
	assert.throws(() => nonceFor(hex('00'), 0), RangeError);

	const key = await importAeadKey(new Uint8Array(32).fill(3));
	await assert.rejects(() => seal(key, prefix, -1, text('x')), RangeError);

	const emptyFrame = await seal(key, prefix, 5, new Uint8Array(0), new Uint8Array(0));
	assert.deepEqual(await open(key, prefix, emptyFrame), new Uint8Array(0));
});
