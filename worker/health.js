// 健康检查 / Health check
//
// 部署后最容易踩的坑是新代码先上线、D1 迁移还没跑。这里只做表存在性探测，
// 不返回任何用户数据。

const REQUIRED_TABLES = ['users', 'sessions', 'chats', 'chat_members', 'messages', 'files', 'friendships', 'profiles', 'rate_limits', 'chat_reads'];

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

export async function handleHealth(env) {
	if (!env || !env.DB) {
		return json({ ok: false, error: 'd1 not bound', missing: REQUIRED_TABLES }, 503);
	}
	const missing = [];
	try {
		const rows = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
		const present = new Set((rows.results || []).map((row) => String(row.name)));
		for (const table of REQUIRED_TABLES) {
			if (!present.has(table)) missing.push(table);
		}
	} catch (error) {
		return json({ ok: false, error: 'd1 query failed', missing: REQUIRED_TABLES }, 503);
	}
	const result = {
		ok: missing.length === 0,
		missing,
		storage: env.TG_BOT_TOKEN && env.TG_CHAT_ID ? 'telegram' : env.FILES ? 'r2' : env.FILES_KV ? 'kv' : 'none',
		sfu: Boolean(env.CF_REALTIME_APP_ID && env.CF_REALTIME_APP_SECRET),
		time: new Date().toISOString()
	};
	return json(result, missing.length ? 503 : 200);
}
