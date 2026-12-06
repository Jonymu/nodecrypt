// 好友状态与 1:1 限制测试 / Friend state and direct-message gate tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { messageGate } from '../worker/chats.js';
import { friendState } from '../worker/users.js';

test('friendState maps rows to UI states', () => {
	assert.equal(friendState('accepted', null), 'friend');
	assert.equal(friendState('pending', null), 'outgoing');
	assert.equal(friendState(null, 'pending'), 'incoming');
	assert.equal(friendState(null, null), 'none');
});

test('non-friends can send one text per day, no files', () => {
	assert.equal(messageGate({ chatType: 'direct', isFriend: true, kind: 'file', sentToday: 99 }), null);
	assert.equal(messageGate({ chatType: 'group', isFriend: false, kind: 'file', sentToday: 99 }), null);
	assert.equal(messageGate({ chatType: 'direct', isFriend: false, kind: 'file', sentToday: 0 }), 'friend_required');
	assert.equal(messageGate({ chatType: 'direct', isFriend: false, kind: 'text', sentToday: 0 }), null);
	assert.equal(messageGate({ chatType: 'direct', isFriend: false, kind: 'text', sentToday: 1 }), 'daily_limit');
});
