// 共享限流 / Shared rate limit
//
// Workers 会同时跑多个 isolate，进程内 Map 的计数不能当全局限流。这里把
// 计数放进 D1，用单条 UPSERT 原子累加；表不存在时退回进程内计数，避免
// 忘记跑迁移直接把登录/发消息打挂。

const memory = new Map();

function memoryHit(key, limit, windowMs) {
	const now = Date.now();
	if (memory.size > 2000) memory.clear();
	const bucket = memory.get(key);
	if (!bucket || now - bucket.start >= windowMs) {
		memory.set(key, { start: now, count: 1 });
		return { allowed: 1 <= limit, count: 1, limit };
	}
	bucket.count += 1;
	return { allowed: bucket.count <= limit, count: bucket.count, limit };
}

export async function consumeRateLimit(env, key, limit, windowMs = 60 * 1000) {
	const now = Date.now();
	const windowStart = now - windowMs;
	if (env && env.DB) {
		try {
			const row = await env.DB.prepare(
				'INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ' +
				'ON CONFLICT(key) DO UPDATE SET ' +
				'  count = CASE WHEN rate_limits.window_start <= ? THEN 1 ELSE rate_limits.count + 1 END, ' +
				'  window_start = CASE WHEN rate_limits.window_start <= ? THEN ? ELSE rate_limits.window_start END ' +
				'RETURNING count'
			).bind(key, now, windowStart, windowStart, now).first();
			const count = Number(row && row.count) || 0;
			return { allowed: count <= limit, count, limit };
		} catch (error) {
			console.warn('[rate-limit] D1 unavailable, using isolate memory', error && (error.message || error));
		}
	}
	return memoryHit(key, limit, windowMs);
}
