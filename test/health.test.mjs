// 健康检查测试 / Health check tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHealth } from '../worker/health.js';

function fakeDb(tables, fail = false) {
	return {
		prepare() {
			return {
				all() {
					if (fail) throw new Error('d1 down');
					return { results: tables.map((name) => ({ name })) };
				}
			};
		}
	};
}

const ALL = ['users', 'sessions', 'chats', 'chat_members', 'messages', 'files', 'friendships', 'profiles', 'rate_limits', 'chat_reads'];

test('health reports ok when all tables exist', async () => {
	const res = await handleHealth({ DB: fakeDb(ALL) });
	assert.equal(res.status, 200);
	const data = await res.json();
	assert.equal(data.ok, true);
	assert.deepEqual(data.missing, []);
});

test('health fails when a migration table is missing', async () => {
	const res = await handleHealth({ DB: fakeDb(ALL.filter((name) => name !== 'chat_reads')) });
	assert.equal(res.status, 503);
	const data = await res.json();
	assert.equal(data.ok, false);
	assert.deepEqual(data.missing, ['chat_reads']);
});

test('health fails without a D1 binding or when the query throws', async () => {
	assert.equal((await handleHealth({})).status, 503);
	assert.equal((await handleHealth({ DB: fakeDb(ALL, true) })).status, 503);
});
