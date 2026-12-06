// Telegram 文件存储辅助函数测试 / Telegram storage helper tests

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	pickTelegramFileId,
	telegramApiBase,
	telegramConfigured,
	telegramFetchFile,
	telegramMaxBytes,
	telegramUpload
} from '../worker/telegram.js';

test('telegramConfigured requires both token and chat id', () => {
	assert.equal(telegramConfigured({}), false);
	assert.equal(telegramConfigured({ TG_BOT_TOKEN: 't' }), false);
	assert.equal(telegramConfigured({ TG_CHAT_ID: '1' }), false);
	assert.equal(telegramConfigured({ TG_BOT_TOKEN: 't', TG_CHAT_ID: '1' }), true);
});

test('telegramApiBase defaults to cloud API and normalizes custom base', () => {
	assert.equal(telegramApiBase({}), 'https://api.telegram.org');
	assert.equal(telegramApiBase({ TG_API_BASE: 'https://tg.example.com/' }), 'https://tg.example.com');
	assert.equal(telegramApiBase({ TG_API_BASE: 'not a url' }), 'https://api.telegram.org');
});

test('telegramMaxBytes is 20MB on cloud API and 2GB on a custom API', () => {
	assert.equal(telegramMaxBytes({}), 20 * 1024 * 1024);
	assert.equal(telegramMaxBytes({ TG_API_BASE: 'http://127.0.0.1:8081' }), 2000 * 1024 * 1024);
	assert.equal(telegramMaxBytes({ TG_MAX_MB: '50' }), 20 * 1024 * 1024);
	assert.equal(telegramMaxBytes({ TG_API_BASE: 'http://127.0.0.1:8081', TG_MAX_MB: '50' }), 50 * 1024 * 1024);
	assert.equal(telegramMaxBytes({ TG_API_BASE: 'http://127.0.0.1:8081', TG_MAX_MB: '5000' }), 2000 * 1024 * 1024);
});

test('pickTelegramFileId reads document and largest photo', () => {
	assert.equal(pickTelegramFileId({ document: { file_id: 'doc-1' } }), 'doc-1');
	assert.equal(pickTelegramFileId({ photo: [
		{ file_id: 'small', file_size: 10 },
		{ file_id: 'large', file_size: 100 }
	] }), 'large');
	assert.equal(pickTelegramFileId({}), null);
});

test('telegramUpload posts sendDocument and returns file_id', async () => {
	const original = globalThis.fetch;
	let seen = null;
	globalThis.fetch = async (url, init) => {
		seen = { url: String(url), init };
		return new Response(JSON.stringify({ ok: true, result: { message_id: 7, document: { file_id: 'abc' } } }), {
			status: 200,
			headers: { 'content-type': 'application/json' }
		});
	};
	try {
		const file = new File([new Uint8Array([1, 2, 3])], 'a.txt', { type: 'text/plain' });
		const result = await telegramUpload({ TG_BOT_TOKEN: 't', TG_CHAT_ID: '-100' }, file);
		assert.deepEqual(result, { fileId: 'abc', messageId: 7 });
		assert.match(seen.url, /\/bott\/sendDocument$/);
		assert.ok(seen.init.body instanceof FormData);
		assert.equal(seen.init.body.get('chat_id'), '-100');
	} finally {
		globalThis.fetch = original;
	}
});

test('telegramFetchFile resolves file_path then forwards Range', async () => {
	const original = globalThis.fetch;
	const calls = [];
	globalThis.fetch = async (url) => {
		calls.push(String(url));
		if (String(url).includes('/getFile')) {
			return new Response(JSON.stringify({ ok: true, result: { file_path: 'documents/file_1.txt' } }), { status: 200 });
		}
		return new Response('abc', {
			status: 206,
			headers: { 'content-range': 'bytes 0-2/3', 'content-length': '3' }
		});
	};
	try {
		const upstream = await telegramFetchFile({ TG_BOT_TOKEN: 't', TG_CHAT_ID: '1' }, 'fid', { range: 'bytes=0-2' });
		assert.equal(upstream.status, 206);
		assert.match(calls[1], /\/file\/bott\/documents\/file_1\.txt$/);
	} finally {
		globalThis.fetch = original;
	}
});

test('telegramFetchFile returns null when getFile fails', async () => {
	const original = globalThis.fetch;
	globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, description: 'not found' }), { status: 404 });
	try {
		const upstream = await telegramFetchFile({ TG_BOT_TOKEN: 't', TG_CHAT_ID: '1' }, 'missing');
		assert.equal(upstream, null);
	} finally {
		globalThis.fetch = original;
	}
});
