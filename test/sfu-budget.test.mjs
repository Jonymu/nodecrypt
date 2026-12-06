// SFU 流量估算单元测试 / SFU usage estimate tests

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	monthOf,
	trackKind,
	bytesForMs,
	liveBytes,
	settleExpired,
	monthlyLimitBytes,
	MAX_TRACK_MS,
	DEFAULT_MONTHLY_LIMIT_GB
} from '../worker/sfu-budget.mjs';

test('monthOf uses UTC calendar months', () => {
	assert.equal(monthOf(Date.UTC(2026, 11, 31, 23, 59)), '2026-12');
	assert.equal(monthOf(Date.UTC(2027, 0, 1, 0, 0)), '2027-01');
});

test('trackKind maps camera to video and everything else to audio', () => {
	assert.equal(trackKind('camera'), 'video');
	assert.equal(trackKind('microphone'), 'audio');
	assert.equal(trackKind(''), 'audio');
	assert.equal(trackKind(undefined), 'audio');
});

test('bytesForMs caps at four hours', () => {
	assert.equal(bytesForMs('video', 1000), 150000);
	assert.equal(bytesForMs('audio', 1000), 8000);
	assert.equal(bytesForMs('video', MAX_TRACK_MS), 150000 * 4 * 3600);
	assert.equal(bytesForMs('video', MAX_TRACK_MS * 10), bytesForMs('video', MAX_TRACK_MS));
	assert.equal(bytesForMs('video', -1000), 0);
});

test('liveBytes sums active tracks with per-track cap', () => {
	const now = 1_000_000_000_000;
	const live = {
		a: { kind: 'video', startedAt: now - 1000 },
		b: { kind: 'audio', startedAt: now - 2000 },
		c: { kind: 'video', startedAt: now - MAX_TRACK_MS * 2 }
	};
	assert.equal(
		liveBytes(live, now),
		150000 + 16000 + bytesForMs('video', MAX_TRACK_MS)
	);
});

test('settleExpired rolls the month and bills expired tracks once', () => {
	const now = Date.UTC(2026, 11, 15);
	const usage = { month: '2026-11', bytes: 123 };
	const live = {
		old: { kind: 'video', startedAt: now - MAX_TRACK_MS - 1000 },
		fresh: { kind: 'audio', startedAt: now - 1000 }
	};
	const result = settleExpired(usage, live, now);
	assert.equal(result.usage.month, '2026-12');
	assert.equal(result.usage.bytes, bytesForMs('video', MAX_TRACK_MS));
	assert.equal(live.old, undefined);
	assert.ok(live.fresh);
	assert.equal(result.changed, true);

	// 二次结算不应重复计费
	const again = settleExpired(result.usage, live, now);
	assert.equal(again.usage.bytes, result.usage.bytes);
	assert.equal(again.changed, false);
});

test('monthlyLimitBytes defaults to the free tier and supports disabling', () => {
	assert.equal(monthlyLimitBytes(undefined), DEFAULT_MONTHLY_LIMIT_GB * 1024 ** 3);
	assert.equal(monthlyLimitBytes('10'), 10 * 1024 ** 3);
	assert.equal(monthlyLimitBytes(0), null);
	assert.equal(monthlyLimitBytes('-5'), null);
	assert.equal(monthlyLimitBytes('nope'), null);
});
