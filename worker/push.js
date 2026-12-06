// 实时推送：把事件交给 DO，由它转发给在线 socket
// Realtime push: hand events to the DO, which fans out to online sockets

export async function pushToUsers(env, userIds, payload) {
	const ids = Array.from(new Set((userIds || []).filter(Boolean).map(String))).slice(0, 200);
	if (!ids.length) return;
	try {
		const id = env.CHAT_ROOM.idFromName('skylark-room');
		await env.CHAT_ROOM.get(id).fetch('https://skylark.internal/internal/push', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ userIds: ids, payload })
		});
	} catch (error) {
		console.warn('[push] failed', error && (error.message || error));
	}
}

export async function pushToChatMembers(env, chatId, payload) {
	const rows = await env.DB.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').bind(chatId).all();
	await pushToUsers(env, (rows.results || []).map((row) => row.user_id), payload);
}
