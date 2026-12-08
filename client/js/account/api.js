// 账号模式 API 客户端 / Account-mode API client

async function request(path, options = {}) {
	const response = await fetch(path, { credentials: 'same-origin', ...options });
	let data = null;
	try {
		data = await response.json();
	} catch (error) {
		data = null;
	}
	if (!response.ok) {
		const error = new Error((data && data.error) || 'HTTP ' + response.status);
		error.status = response.status;
		throw error;
	}
	return data;
}

function sendJson(path, method, body) {
	return request(path, {
		method,
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
}

export function authStatus() {
	return request('/api/auth/status');
}

export async function me() {
	try {
		const data = await request('/api/auth/me');
		return data.user;
	} catch (error) {
		if (error.status === 401) return null;
		throw error;
	}
}

export function register(handle, displayName, password) {
	return sendJson('/api/auth/register', 'POST', { handle, display_name: displayName, password });
}

export function login(handle, password) {
	return sendJson('/api/auth/login', 'POST', { handle, password });
}

export function logout() {
	return sendJson('/api/auth/logout', 'POST', {});
}

export function changePassword(currentPassword, newPassword) {
	return sendJson('/api/auth/password', 'POST', {
		current_password: currentPassword,
		new_password: newPassword
	});
}

export function listChats() {
	return request('/api/chats');
}

export function chatDetail(chatId) {
	return request('/api/chats/' + encodeURIComponent(chatId));
}

export function updateGroup(chatId, patch) {
	return sendJson('/api/chats/' + encodeURIComponent(chatId), 'PATCH', patch);
}

export function createDirect(handle) {
	return sendJson('/api/chats', 'POST', { type: 'direct', handle });
}

export function createGroup(title, handles, groupId) {
	const body = { type: 'group', title, member_handles: handles };
	if (groupId) body.group_id = groupId;
	return sendJson('/api/chats', 'POST', body);
}

export function searchGroups(query) {
	return request('/api/chats/discover?q=' + encodeURIComponent(query));
}

export function messages(chatId, { before, beforeId, after, afterId, limit = 50 } = {}) {
	const params = new URLSearchParams();
	if (before) params.set('before', String(before));
	if (beforeId) params.set('beforeId', String(beforeId));
	if (after) params.set('after', String(after));
	if (afterId) params.set('afterId', String(afterId));
	params.set('limit', String(limit));
	return request('/api/chats/' + encodeURIComponent(chatId) + '/messages?' + params.toString());
}

export function sendMessage(chatId, body, kind = 'text') {
	return sendJson('/api/chats/' + encodeURIComponent(chatId) + '/messages', 'POST', { body, kind });
}

export function markRead(chatId, at) {
	return sendJson('/api/chats/' + encodeURIComponent(chatId) + '/read', 'POST', { at });
}

export function deleteMessage(chatId, messageId) {
	return request('/api/chats/' + encodeURIComponent(chatId) + '/messages/' + encodeURIComponent(messageId), {
		method: 'DELETE'
	});
}

export function fileConfig() {
	return request('/api/files/config');
}

// fetch 没有上传进度，这里用 XHR；onProgress 传 0–1。
export function uploadFile(file, onProgress) {
	return new Promise((resolve, reject) => {
		const form = new FormData();
		form.append('file', file, file.name || 'file');
		const xhr = new XMLHttpRequest();
		xhr.open('POST', '/api/files');
		xhr.withCredentials = true;
		if (typeof onProgress === 'function' && xhr.upload) {
			xhr.upload.addEventListener('progress', (event) => {
				if (event.lengthComputable) onProgress(event.loaded / event.total);
			});
		}
		xhr.addEventListener('load', () => {
			let data = null;
			try { data = JSON.parse(xhr.responseText); } catch (error) { data = null; }
			if (xhr.status >= 200 && xhr.status < 300 && data && data.file) resolve(data);
			else reject(new Error((data && data.error) || 'HTTP ' + xhr.status));
		});
		xhr.addEventListener('error', () => reject(new Error('network error')));
		xhr.addEventListener('abort', () => reject(new Error('upload aborted')));
		xhr.send(form);
	});
}

export function searchUsers(query) {
	return request('/api/users/search?q=' + encodeURIComponent(query));
}

export function updateProfile(patch) {
	return sendJson('/api/users/me', 'PATCH', patch);
}

export function listFriends() {
	return request('/api/friends');
}

export function friendRequests() {
	return request('/api/friends/requests');
}

export function requestFriend(handle) {
	return sendJson('/api/friends/request', 'POST', { handle });
}

export function acceptFriend(userId) {
	return sendJson('/api/friends/accept', 'POST', { user_id: userId });
}

export function removeFriend(userId) {
	return sendJson('/api/friends/remove', 'POST', { user_id: userId });
}

export function joinGroup(id) {
	return sendJson('/api/chats/join', 'POST', { id });
}

const previewCache = new Map();

export async function unfurl(url) {
	if (previewCache.has(url)) return previewCache.get(url);
	const data = await request('/api/unfurl?url=' + encodeURIComponent(url)).catch(() => null);
	const value = data && data.title ? data : null;
	previewCache.set(url, value);
	return value;
}

// Cloudflare Realtime SFU：浏览器只跟自己的 Worker 说话，App Secret 不出现。
export function sfuSession() {
	return sendJson('/api/sfu/session', 'POST', {});
}

export function sfuPublish(sessionId, sdp, tracks) {
	return sendJson('/api/sfu/session/' + encodeURIComponent(sessionId) + '/publish', 'POST', { sdp, tracks });
}

export function sfuSubscribe(sessionId, tracks) {
	return sendJson('/api/sfu/session/' + encodeURIComponent(sessionId) + '/subscribe', 'POST', { tracks });
}

export function sfuRenegotiate(sessionId, sdp) {
	return sendJson('/api/sfu/session/' + encodeURIComponent(sessionId) + '/renegotiate', 'PUT', { sdp });
}

export function sfuClose(sessionId, mids) {
	return sendJson('/api/sfu/session/' + encodeURIComponent(sessionId) + '/close', 'POST', { mids });
}
