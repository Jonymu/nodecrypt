// 分批推送测试 / Batched push tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { pushToUsers } from '../worker/push.js';

test('pushToUsers splits large groups into batches and dedupes ids', async () => {
	const batches = [];
	const env = {
		CHAT_ROOM: {
			idFromName: () => 'room',
			get: () => ({
				fetch: async (url, init) => {
					batches.push(JSON.parse(init.body).userIds);
					return new Response('{}', { status: 200 });
				}
			})
		}
	};
	const ids = Array.from({ length: 120 }, (_, index) => 'u' + index);
	ids.push('u0');
	await pushToUsers(env, ids, { type: 'update' });
	assert.deepEqual(batches.map((batch) => batch.length), [50, 50, 20]);
	assert.equal(batches.flat().length, 120);
	assert.equal(new Set(batches.flat()).size, 120);
});
