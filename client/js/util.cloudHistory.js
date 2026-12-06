// 云端聊天记录：客户端加密后存 D1 / Encrypted chat history on D1
//
// 记录 id 和 AES 密钥由 room + password + nickname 经 PBKDF2 派生；服务端只存
// 密文。开启后才上传，恢复只在本机记录为空时发生，避免覆盖本地较新的消息。

import { exportRecord, importRecord } from './util.history.js';

const ITERATIONS = 120000;
const cache = new Map();
let statusPromise = null;
let pending = null;
let timer = null;

function settings() {
	try {
		return JSON.parse(localStorage.getItem('settings') || '{}') || {};
	} catch (error) {
		return {};
	}
}

export function cloudHistoryEnabled() {
	return settings().cloudHistory === true;
}

export function cloudHistoryStatus() {
	if (!statusPromise) {
		statusPromise = fetch('/api/history/status', { headers: { accept: 'application/json' } })
			.then((response) => response.ok ? response.json() : { enabled: false })
			.catch(() => ({ enabled: false }));
	}
	return statusPromise;
}

function b64(bytes) {
	const array = new Uint8Array(bytes);
	let binary = '';
	const chunk = 0x8000;
	for (let i = 0; i < array.length; i += chunk) {
		binary += String.fromCharCode.apply(null, array.subarray(i, i + chunk));
	}
	return btoa(binary);
}

function fromB64(value) {
	const binary = atob(value);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

async function derive(roomName, password, userName) {
	const cacheKey = `${roomName}\u0000${userName}\u0000${password}`;
	if (cache.has(cacheKey)) return cache.get(cacheKey);
	const encoder = new TextEncoder();
	const salt = encoder.encode('nodecrypt-history:' + String(roomName || '').trim().toLowerCase());
	const base = await crypto.subtle.importKey('raw', encoder.encode(String(password || '')), 'PBKDF2', false, ['deriveBits']);
	const bits = new Uint8Array(await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
		base,
		512
	));
	const id = Array.from(bits.slice(0, 32)).map((b) => b.toString(16).padStart(2, '0')).join('');
	const key = await crypto.subtle.importKey('raw', bits.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
	const value = { id, key };
	cache.set(cacheKey, value);
	return value;
}

async function encrypt(record, key) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const plaintext = new TextEncoder().encode(JSON.stringify(record));
	const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
	return b64(iv) + '.' + b64(ciphertext);
}

async function decrypt(payload, key) {
	const [ivPart, dataPart] = String(payload).split('.');
	if (!ivPart || !dataPart) return null;
	const plaintext = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: fromB64(ivPart) },
		key,
		fromB64(dataPart)
	);
	return JSON.parse(new TextDecoder().decode(plaintext));
}

async function uploadRoom(rd) {
	if (!cloudHistoryEnabled() || !rd || !rd.roomName) return;
	const status = await cloudHistoryStatus();
	if (!status.enabled) return;
	const { id, key } = await derive(rd.roomName, rd.password, rd.myUserName);
	const record = exportRecord(rd);
	const ciphertext = await encrypt(record, key);
	const response = await fetch('/api/history', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ id, ciphertext, updatedAt: record.updatedAt })
	});
	if (!response.ok) console.warn('[cloudHistory] upload failed', response.status);
}

export function scheduleCloudSync(rd) {
	if (!cloudHistoryEnabled() || !rd) return;
	pending = rd;
	if (timer) return;
	timer = setTimeout(() => {
		timer = null;
		const current = pending;
		pending = null;
		if (current) uploadRoom(current).catch((error) => console.warn('[cloudHistory] sync failed', error));
	}, 3000);
}

export async function restoreCloudHistory(rd) {
	if (!cloudHistoryEnabled() || !rd) return false;
	// 只有系统提示不算本地记录；避免覆盖用户真正发过的消息
	const hasLocal = Array.isArray(rd.messages) && rd.messages.some((msg) => msg && msg.type !== 'system');
	if (hasLocal) return false;
	const status = await cloudHistoryStatus();
	if (!status.enabled) return false;
	const { id, key } = await derive(rd.roomName, rd.password, rd.myUserName);
	const response = await fetch('/api/history?id=' + id, { headers: { accept: 'application/json' } });
	if (response.status === 404) return false;
	const data = await response.json().catch(() => null);
	if (!data || !data.ok || !data.ciphertext) return false;
	const record = await decrypt(data.ciphertext, key);
	if (!record || !Array.isArray(record.messages)) return false;
	importRecord(record);
	rd.messages = record.messages;
	if (record.privates && typeof record.privates === 'object') rd.privates = record.privates;
	return true;
}

export function initCloudHistory() {
	window.__cloudHistorySave = scheduleCloudSync;
	window.__cloudHistoryRestore = restoreCloudHistory;
}
