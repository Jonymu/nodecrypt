// SFU 月度流量估算 / SFU monthly egress estimate
//
// SFU 媒体不经过 Worker（浏览器 ↔ Cloudflare 边缘），所以这里按“订阅轨道的时长 ×
// 码率”估算 Cloudflare 的 egress 计费量。它和真实账单会有偏差，只用于兜底限流：
// 超过预算就关闭新 SFU 会话/订阅，前端回退 mesh。
//
// Media never passes through the Worker, so this estimates Cloudflare egress from
// subscribed track-seconds. It is approximate and only used as a spending guard.

export const DEFAULT_MONTHLY_LIMIT_GB = 1000; // Cloudflare Realtime 每月免费额度
export const MAX_TRACK_MS = 4 * 60 * 60 * 1000; // 单条轨道最多计 4 小时，防止崩溃后无限累计

// 保守估值：视频按 1.2 Mbps、音频按 64 kbps（实际会随人数/隐藏页降码率）
export const TRACK_BYTES_PER_SECOND = {
	video: 150000,
	audio: 8000
};

export function monthOf(ts) {
	const date = new Date(ts);
	return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0');
}

export function trackKind(trackName) {
	return String(trackName || '').toLowerCase() === 'camera' ? 'video' : 'audio';
}

export function bytesForMs(kind, ms) {
	const rate = TRACK_BYTES_PER_SECOND[kind] || TRACK_BYTES_PER_SECOND.audio;
	const capped = Math.max(0, Math.min(Number(ms) || 0, MAX_TRACK_MS));
	return Math.round(rate * capped / 1000);
}

export function liveBytes(live, now) {
	let total = 0;
	for (const mid of Object.keys(live || {})) {
		const track = live[mid];
		if (track && typeof track.startedAt === 'number') {
			total += bytesForMs(track.kind, now - track.startedAt);
		}
	}
	return total;
}

// 跨月重置 + 结算超过 4 小时的轨道；直接修改传入对象并返回是否变化
export function settleExpired(usage, live, now) {
	let changed = false;
	const month = monthOf(now);
	if (!usage || usage.month !== month) {
		usage = { month, bytes: 0 };
		changed = true;
	}
	for (const mid of Object.keys(live || {})) {
		const track = live[mid];
		if (!track || typeof track.startedAt !== 'number') {
			delete live[mid];
			changed = true;
			continue;
		}
		if (now - track.startedAt >= MAX_TRACK_MS) {
			usage.bytes += bytesForMs(track.kind, MAX_TRACK_MS);
			delete live[mid];
			changed = true;
		}
	}
	return { usage, live, changed };
}

// 环境变量 SFU_MONTHLY_LIMIT_GB：未配置 = 1000 GB；0/负数/非法 = 不限制
export function monthlyLimitBytes(raw) {
	if (raw === undefined || raw === null || raw === '') {
		return DEFAULT_MONTHLY_LIMIT_GB * 1024 ** 3;
	}
	const gb = Number(raw);
	if (!Number.isFinite(gb) || gb <= 0) return null;
	return Math.round(gb * 1024 ** 3);
}
