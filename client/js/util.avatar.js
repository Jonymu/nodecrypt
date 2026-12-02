// Import dicebear avatar libraries
// 导入 dicebear 头像库
import * as dicebearCore from '@dicebear/core';
import * as dicebearMicah from '@dicebear/micah';
// Predefined background colors
// 预设背景色数组
const bgColors = ["f87171", "fb923c", "09acf4", "fb923c", "f472b6", "a78bfa", "34d399"];
// Pick a color based on seed string
// 根据种子字符串选择颜色
function pickColor(seed) {
	let hash = 0;
	for (let i = 0; i < seed.length; i++) hash = seed.charCodeAt(i) + ((hash << 5) - hash);
	return bgColors[Math.abs(hash) % bgColors.length]
}
// Create SVG avatar for user name
// 为用户名生成 SVG 头像
export function createAvatarSVG(userName) {
	return dicebearCore.createAvatar(dicebearMicah, {
		seed: userName,
		baseColor: ["f7e1c3", "f9c9b6", "f2d6cb", "f8ce8e", "eac393"],
		backgroundColor: [pickColor(userName)]
	}).toString()
}

/* ------------------------------------------------------------------ */
/* 自定义头像                                                           */
/* Custom avatars                                                      */
/*                                                                    */
/* 头像只保存在本机 localStorage（自己的 + 收到过的别人的），             */
/* 不经过服务器；发消息时把头像塞进现有的端到端加密通道里。              */
/* Avatars stay in localStorage; they travel inside the existing E2EE   */
/* channel, never through the server in clear text.                    */
/* ------------------------------------------------------------------ */

const AVATAR_KEY = 'nodecrypt_avatars_v1';
const MAX_PEER_AVATARS = 40;     // 最多记住多少个别人的头像
const MAX_AVATAR_CHARS = 24000;  // 单个 data URL 上限（约 18KB）

// 只接受本机生成的图片 data URL，防止把任意字符串当 HTML 插进页面
// Only accept image data URLs so nothing else can be injected into the DOM
export function normalizeAvatar(value) {
	if (typeof value !== 'string') return '';
	if (value.length > MAX_AVATAR_CHARS) return '';
	if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) return '';
	return value;
}

function avatarKey(name) {
	return String(name || '').trim().toLowerCase();
}

function readAvatars() {
	try {
		const raw = localStorage.getItem(AVATAR_KEY);
		if (!raw) return {};
		const data = JSON.parse(raw);
		return data && typeof data === 'object' ? data : {};
	} catch (error) {
		console.warn('[avatar] read failed', error);
		return {};
	}
}

function writeAvatars(map) {
	const keys = Object.keys(map);
	if (keys.length > MAX_PEER_AVATARS) {
		// 超出上限时丢掉最早写入的（Map 插入顺序即写入顺序）
		keys.slice(0, keys.length - MAX_PEER_AVATARS).forEach((k) => { delete map[k]; });
	}
	try {
		localStorage.setItem(AVATAR_KEY, JSON.stringify(map));
		return true;
	} catch (error) {
		console.warn('[avatar] write failed', error);
		return false;
	}
}

export function getCustomAvatar(name) {
	const key = avatarKey(name);
	if (!key) return '';
	const map = readAvatars();
	return normalizeAvatar(map[key]) || '';
}

export function setCustomAvatar(name, dataUrl) {
	const key = avatarKey(name);
	if (!key) return false;
	const map = readAvatars();
	const clean = normalizeAvatar(dataUrl);
	if (!clean) {
		delete map[key];
		return writeAvatars(map);
	}
	// 重新插入到末尾，保持「最近使用」的顺序
	delete map[key];
	map[key] = clean;
	return writeAvatars(map);
}

export function clearCustomAvatar(name) {
	const key = avatarKey(name);
	if (!key) return false;
	const map = readAvatars();
	if (!map[key]) return false;
	delete map[key];
	return writeAvatars(map);
}

// 把图片文件压成 128×128 的头像，避免几 MB 的原图塞进 localStorage/消息
// Downscale any picked image to a 128×128 avatar so storage and messages stay small
export function fileToAvatar(file) {
	return new Promise((resolve, reject) => {
		if (!file || !/^image\//.test(file.type || '')) {
			reject(new Error('not an image'));
			return;
		}
		const url = URL.createObjectURL(file);
		const img = new Image();
		img.onload = () => {
			try {
				const size = 128;
				const canvas = document.createElement('canvas');
				canvas.width = size;
				canvas.height = size;
				const ctx = canvas.getContext('2d');
				const side = Math.min(img.naturalWidth || size, img.naturalHeight || size);
				const sx = ((img.naturalWidth || size) - side) / 2;
				const sy = ((img.naturalHeight || size) - side) / 2;
				ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
				let out = canvas.toDataURL('image/webp', 0.82);
				if (!/^data:image\/webp/.test(out)) out = canvas.toDataURL('image/jpeg', 0.85);
				URL.revokeObjectURL(url);
				resolve(normalizeAvatar(out));
			} catch (error) {
				URL.revokeObjectURL(url);
				reject(error);
			}
		};
		img.onerror = () => {
			URL.revokeObjectURL(url);
			reject(new Error('image decode failed'));
		};
		img.src = url;
	});
}

// 统一出口：有自定义头像用 <img>，没有就用原来的 dicebear SVG
// One entry point: use the uploaded image when present, fall back to dicebear SVG
export function avatarHTML(name) {
	const custom = getCustomAvatar(name);
	if (custom) {
		return `<img class="avatar-img" src="${custom}" alt="" draggable="false">`;
	}
	return createAvatarSVG(name);
}

// 直接写进已有元素（调用方通常已经做过 script 清理，这里再兜一层）
// Write straight into an element, with the same script stripping used elsewhere
export function applyAvatar(el, name) {
	if (!el) return;
	el.innerHTML = avatarHTML(name).replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
}
