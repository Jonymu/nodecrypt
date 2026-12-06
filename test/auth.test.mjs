// 账号模块单元测试 / Account helper tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHandle, normalizeDisplayName, validPassword, hashPassword, verifyPassword } from '../worker/auth.js';

test('normalizeHandle enforces the ID charset and length', () => {
	assert.equal(normalizeHandle('  Alice_01  '), 'Alice_01');
	assert.equal(normalizeHandle('ab'), null);
	assert.equal(normalizeHandle('a b'), null);
	assert.equal(normalizeHandle('a'.repeat(32)), 'a'.repeat(32));
	assert.equal(normalizeHandle('a'.repeat(33)), null);
});

test('normalizeDisplayName allows free-form names but rejects empty/control', () => {
	assert.equal(normalizeDisplayName('  Alice  '), 'Alice');
	assert.equal(normalizeDisplayName('a   b'), 'a b');
	assert.equal(normalizeDisplayName(''), null);
	assert.equal(normalizeDisplayName('a'.repeat(33)), null);
	assert.equal(normalizeDisplayName('bad\u0000name'), null);
});

test('validPassword enforces the length window', () => {
	assert.equal(validPassword('12345'), false);
	assert.equal(validPassword('123456'), true);
	assert.equal(validPassword('x'.repeat(128)), true);
	assert.equal(validPassword('x'.repeat(129)), false);
	assert.equal(validPassword(null), false);
});

test('PBKDF2 hash verifies and rejects a wrong password', async () => {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const hash = await hashPassword('correct horse', salt);
	assert.equal(typeof hash, 'string');
	assert.equal(await verifyPassword('correct horse', btoa(String.fromCharCode(...salt)), hash), true);
	assert.equal(await verifyPassword('wrong horse', btoa(String.fromCharCode(...salt)), hash), false);
});

test('same password with different salts produces different hashes', async () => {
	const one = await hashPassword('secret123', new Uint8Array(16).fill(1));
	const two = await hashPassword('secret123', new Uint8Array(16).fill(2));
	assert.notEqual(one, two);
});
