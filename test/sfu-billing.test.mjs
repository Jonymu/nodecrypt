// 账单用量解析测试 / Billable usage parser tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { monthRange, realtimeBytes } from '../worker/sfu-billing.mjs';

test('monthRange returns the current UTC month up to today', () => {
	assert.deepEqual(monthRange(Date.UTC(2026, 11, 6)), {
		from: '2026-12-01',
		to: '2026-12-06'
	});
	assert.deepEqual(monthRange(Date.UTC(2026, 0, 1)), {
		from: '2026-01-01',
		to: '2026-01-01'
	});
});

test('realtimeBytes sums GB records and ignores other products', () => {
	const records = [
		{
			x_ProductFamilyName: 'Realtime',
			x_BillableMetricName: 'Realtime Egress',
			ConsumedUnit: 'GB',
			ConsumedQuantity: 2.5
		},
		{
			x_ProductFamilyName: 'Realtime',
			x_BillableMetricName: 'Realtime Egress',
			ConsumedUnit: 'GB',
			ConsumedQuantity: 0.5
		},
		{
			x_ProductFamilyName: 'Workers',
			x_BillableMetricName: 'Workers Standard Requests',
			ConsumedUnit: 'Requests',
			ConsumedQuantity: 1000
		}
	];
	const result = realtimeBytes(records);
	assert.equal(result.matched, 2);
	assert.equal(result.bytes, 3 * 1024 ** 3);
});

test('realtimeBytes converts MB/bytes and skips unknown units', () => {
	const records = [
		{ x_ProductFamilyName: 'Realtime', ConsumedUnit: 'MB', ConsumedQuantity: 512 },
		{ x_ProductFamilyName: 'Realtime', ConsumedUnit: 'Bytes', ConsumedQuantity: 100 },
		{ x_ProductFamilyName: 'Realtime', ConsumedUnit: 'Hours', ConsumedQuantity: 3 },
		{ x_ProductFamilyName: 'Realtime', ConsumedUnit: 'GB', ConsumedQuantity: 'nope' }
	];
	const result = realtimeBytes(records);
	assert.equal(result.matched, 2);
	assert.equal(result.bytes, 512 * 1024 ** 2 + 100);
});

test('realtimeBytes supports a custom metric match and empty input', () => {
	const records = [
		{ x_ProductFamilyName: 'Cloudflare Calls', ConsumedUnit: 'GB', ConsumedQuantity: 1 }
	];
	assert.equal(realtimeBytes(records, 'calls').matched, 1);
	assert.deepEqual(realtimeBytes(null), { bytes: 0, matched: 0 });
	assert.deepEqual(realtimeBytes([], 'realtime'), { bytes: 0, matched: 0 });
});
