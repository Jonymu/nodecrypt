// SFU 代理测试 / SFU proxy tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSfu, sfuConfigured } from '../worker/sfu.js';

test('sfuConfigured requires both app id and secret', () => {
	assert.equal(sfuConfigured({}), false);
	assert.equal(sfuConfigured({ CF_REALTIME_APP_ID: 'a' }), false);
	assert.equal(sfuConfigured({ CF_REALTIME_APP_ID: 'a', CF_REALTIME_APP_SECRET: 'b' }), true);
});

test('handleSfu returns 501 without credentials', async () => {
	const response = await handleSfu(
		new Request('https://example.com/api/sfu/session', { method: 'POST' }),
		{},
		new URL('https://example.com/api/sfu/session'),
		{ id: 'u1' }
	);
	assert.equal(response.status, 501);
});

test('handleSfu proxies session creation with auth', async () => {
	const original = globalThis.fetch;
	let called = null;
	globalThis.fetch = async (url, init) => {
		called = { url: String(url), init };
		return new Response(JSON.stringify({ sessionId: 'session_12345678' }), {
			status: 200,
			headers: { 'content-type': 'application/json' }
		});
	};
	try {
		const response = await handleSfu(
			new Request('https://example.com/api/sfu/session', { method: 'POST' }),
			{ CF_REALTIME_APP_ID: 'app', CF_REALTIME_APP_SECRET: 'secret' },
			new URL('https://example.com/api/sfu/session'),
			{ id: 'u1' }
		);
		assert.equal(response.status, 200);
		assert.match(called.url, /\/v1\/apps\/app\/sessions\/new$/);
		assert.match(called.init.headers.Authorization, /^Bearer secret$/);
		assert.deepEqual(await response.json(), { sessionId: 'session_12345678' });
	} finally {
		globalThis.fetch = original;
	}
});
