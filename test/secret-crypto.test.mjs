// Secret Chat 加密测试 / Secret Chat crypto tests

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	generateKeyPair, exportPublicKey, deriveSessionKey, importRawKey, encryptText, decryptText, fingerprint
} from '../client/js/account/secretCrypto.mjs';

test('two peers derive the same key and exchange AES-GCM text', async () => {
	const a = await generateKeyPair();
	const b = await generateKeyPair();
	const aPub = await exportPublicKey(a);
	const bPub = await exportPublicKey(b);
	const aKey = await deriveSessionKey(a.privateKey, bPub, 'session-1');
	const bKey = await deriveSessionKey(b.privateKey, aPub, 'session-1');
	assert.equal(aKey.rawKey, bKey.rawKey);

	const payload = await encryptText(await importRawKey(aKey.rawKey), 'hello secret');
	const plaintext = await decryptText(bKey.key, payload.iv, payload.ciphertext);
	assert.equal(plaintext, 'hello secret');
});

test('different session ids derive different keys', async () => {
	const a = await generateKeyPair();
	const b = await generateKeyPair();
	const aPub = await exportPublicKey(a);
	const bPub = await exportPublicKey(b);
	const one = await deriveSessionKey(a.privateKey, bPub, 's1');
	const two = await deriveSessionKey(a.privateKey, bPub, 's2');
	assert.notEqual(one.rawKey, two.rawKey);
});

test('fingerprints match regardless of order', async () => {
	assert.equal(await fingerprint('aaa', 'bbb'), await fingerprint('bbb', 'aaa'));
});
