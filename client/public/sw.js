// 只用于通知点击回跳，不做离线缓存 / Notification click handler only.
self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const chatId = event.notification.data && event.notification.data.chatId;
	event.waitUntil((async () => {
		const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
		for (const client of clientsList) {
			client.postMessage({ type: 'notification-click', chatId });
			if ('focus' in client) await client.focus();
			return;
		}
		if (self.clients.openWindow) await self.clients.openWindow('./');
	})());
});
