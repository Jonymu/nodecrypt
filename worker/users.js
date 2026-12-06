// 用户搜索 / User search
//
// 登录后按用户名模糊查找，用于发起 1:1 或建群；默认最多 20 条。

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
	});
}

export async function handleUserSearch(request, env, url, user) {
	if (!env.DB) return json({ error: 'accounts are not configured' }, 503);
	const query = String(url.searchParams.get('q') || '').trim().toLowerCase();
	if (query.length < 1) return json({ users: [] });
	const escaped = query.replace(/[\\%_]/g, '\\$&');
	try {
		const rows = await env.DB.prepare(
			"SELECT id, handle, display_name FROM users WHERE handle_lower LIKE ? ESCAPE '\\' AND id <> ? " +
			'ORDER BY handle_lower LIMIT 20'
		).bind(`%${escaped}%`, user.id).all();
		return json({ users: rows.results || [] });
	} catch (error) {
		console.error('[users]', error && (error.stack || error.message));
		return json({ error: 'server error' }, 500);
	}
}
