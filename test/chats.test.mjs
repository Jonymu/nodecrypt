// 会话/消息校验测试 / Chat validation tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle, normalizeBody, clampLimit } from '../worker/chats.js';

test('normalizeTitle trims and enforces 1-64 chars', () => {
	assert.equal(normalizeTitle('  Team  '), 'Team');
	assert.equal(normalizeTitle(''), null);
	assert.equal(normalizeTitle('x'.repeat(64)), 'x'.repeat(64));
	assert.equal(normalizeTitle('x'.repeat(65)), null);
});

test('normalizeBody rejects empty and oversized messages', () => {
	assert.equal(normalizeBody('  hello  '), 'hello');
	assert.equal(normalizeBody(''), null);
	assert.equal(normalizeBody('x'.repeat(4000)), 'x'.repeat(4000));
	assert.equal(normalizeBody('x'.repeat(4001)), null);
	assert.equal(normalizeBody(123), null);
});

test('clampLimit bounds pagination size', () => {
	assert.equal(clampLimit('20'), 20);
	assert.equal(clampLimit('0'), 50);
	assert.equal(clampLimit('9999'), 100);
	assert.equal(clampLimit('abc'), 50);
});
