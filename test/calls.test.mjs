// 1:1 通话 ICE 配置测试 / Call ICE configuration tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { staticTurnServers, iceServersFor } from '../worker/calls.js';

test('staticTurnServers only accepts complete TURN credentials', () => {
	assert.deepEqual(staticTurnServers({}), []);
	assert.deepEqual(staticTurnServers({ TURN_URLS: 'turn:example.com:3478' }), []);
	assert.deepEqual(staticTurnServers({
		TURN_URLS: 'turn:example.com:3478,turns:example.com:5349',
		TURN_USERNAME: 'u',
		TURN_CREDENTIAL: 'p'
	}), [{
		urls: ['turn:example.com:3478', 'turns:example.com:5349'],
		username: 'u',
		credential: 'p'
	}]);
});

test('iceServersFor always includes public STUN first', async () => {
	const servers = await iceServersFor({});
	assert.equal(servers.length, 2);
	assert.match(servers[0].urls, /stun:/);
});
