// 共享限流回退测试 / Shared rate-limit fallback tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeRateLimit } from '../worker/rate-limit.js';

test('rate limit falls back to isolate memory without D1', async () => {
	const key = 'test:' + crypto.randomUUID();
	assert.equal((await consumeRateLimit(null, key, 2, 60000)).allowed, true);
	assert.equal((await consumeRateLimit(null, key, 2, 60000)).allowed, true);
	const blocked = await consumeRateLimit(null, key, 2, 60000);
	assert.equal(blocked.allowed, false);
	assert.equal(blocked.count, 3);
});

test('rate limit uses atomic D1 upsert when available', async () => {
	let count = 0;
	const env = {
		DB: {
			prepare(sql) {
				assert.match(sql, /ON CONFLICT\(key\) DO UPDATE/);
				return {
					bind() {
						return {
							first() {
								count += 1;
								return { count };
							}
						};
					}
				};
			}
		}
	};
	const key = 'test:' + crypto.randomUUID();
	assert.equal((await consumeRateLimit(env, key, 2, 60000)).allowed, true);
	assert.equal((await consumeRateLimit(env, key, 2, 60000)).allowed, true);
	assert.equal((await consumeRateLimit(env, key, 2, 60000)).allowed, false);
});
