// 会话/消息校验测试 / Chat validation tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle, normalizeBody, clampLimit, normalizeFileBody } from '../worker/chats.js';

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

test('normalizeFileBody keeps safe media metadata', () => {
	const body = normalizeFileBody(JSON.stringify({
		fileId: '123e4567-e89b-12d3-a456-426614174000',
		name: 'photo.png',
		size: 1024,
		mime: 'image/png',
		width: 800,
		height: 600,
		duration: 1.234
	}));
	assert.equal(body.width, 800);
	assert.equal(body.height, 600);
	assert.equal(body.duration, 1.23);
	const weird = normalizeFileBody(JSON.stringify({
		fileId: '123e4567-e89b-12d3-a456-426614174000',
		name: 'clip.mp4',
		size: 1024,
		mime: 'video/mp4',
		width: -1,
		height: 999999,
		duration: Infinity
	}));
	assert.equal(weird.width, undefined);
	assert.equal(weird.height, undefined);
	assert.equal(weird.duration, undefined);
});
