// Cloudflare 账单用量解析 / Parse Cloudflare billable usage
//
// GET /accounts/{id}/billable/usage?from=&to= 返回按天、按计费项拆分的 FOCUS
// 记录。这里只挑出 Realtime（SFU/TURN 共用额度）的 GB 记录，作为估算的校准值。
// 接口是 Alpha/已弃用，失败时调用方必须回退到本地估算。

export function monthRange(now) {
	const date = new Date(now);
	const year = date.getUTCFullYear();
	const month = String(date.getUTCMonth() + 1).padStart(2, '0');
	const day = String(date.getUTCDate()).padStart(2, '0');
	return {
		from: `${year}-${month}-01`,
		to: `${year}-${month}-${day}`
	};
}

// 只统计带 GB/MB/Bytes 单位的 Realtime 记录；返回匹配条数供调用方判断可信度
export function realtimeBytes(records, match = 'realtime') {
	const needle = String(match || 'realtime').toLowerCase();
	let bytes = 0;
	let matched = 0;

	for (const record of Array.isArray(records) ? records : []) {
		if (!record || typeof record !== 'object') continue;
		const label = [
			record.x_ProductFamilyName,
			record.x_BillableMetricName,
			record.x_BillableMetricId,
			record.ChargeDescription
		].filter(Boolean).join(' ').toLowerCase();
		if (!label.includes(needle)) continue;

		const quantity = Number(record.ConsumedQuantity);
		if (!Number.isFinite(quantity) || quantity < 0) continue;

		const unit = String(record.ConsumedUnit || '').toLowerCase();
		let factor = 0;
		if (unit === 'gb' || unit === 'gib') factor = 1024 ** 3;
		else if (unit === 'mb' || unit === 'mib') factor = 1024 ** 2;
		else if (unit === 'bytes' || unit === 'byte') factor = 1;
		if (!factor) continue;

		bytes += quantity * factor;
		matched += 1;
	}

	return { bytes: Math.round(bytes), matched };
}
