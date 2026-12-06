// 群 ID 测试 / Group ID tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGroupId, randomGroupId } from '../worker/chats.js';

test('normalizeGroupId prefixes room and validates suffix', () => {
	assert.equal(normalizeGroupId('abc'), 'roomabc');
	assert.equal(normalizeGroupId('ROOM_team1'), 'room_team1');
	assert.equal(normalizeGroupId('room'), null);
	assert.equal(normalizeGroupId('a'.repeat(40)), null);
	assert.equal(normalizeGroupId('bad id!'), null);
	assert.equal(normalizeGroupId(''), null);
});

test('randomGroupId always starts with room and is 12 chars', () => {
	const id = randomGroupId(() => 0);
	assert.equal(id, 'roomaaaaaaaa');
	assert.match(id, /^room[a-z0-9]{8}$/);
	const other = randomGroupId(() => 0.999999);
	assert.match(other, /^room[a-z0-9]{8}$/);
	assert.notEqual(id, other);
});
