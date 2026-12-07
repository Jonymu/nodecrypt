// 实时推送：把事件交给 DO，由它转发给在线 socket
// Realtime push: hand events to the DO, which fans out to online sockets

const PUSH_BATCH = 50;

export async function pushToUsers(env, userIds, payload) {
	const ids = Array.from(new Set((userIds || []).filter(Boolean).map(String)));
	if (!ids.length) return;
	const id = env.CHAT_ROOM.idFromName('skylark-room');
	// 大群不要一次把几千个 ID 塞进一个 DO 请求：分批发送，单批失败不影响其他批。
	for (let i = 0; i < ids.length; i += PUSH_BATCH) {
		const batch = ids.slice(i, i + PUSH_BATCH);
		try {
			await env.CHAT_ROOM.get(id).fetch('https://skylark.internal/internal/push', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ userIds: batch, payload })
			});
		} catch (error) {
			console.warn('[push] batch failed', error && (error.message || error));
		}
	}
}

export async function pushToChatMembers(env, chatId, payload) {
	const rows = await env.DB.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').bind(chatId).all();
	await pushToUsers(env, (rows.results || []).map((row) => row.user_id), payload);
}
