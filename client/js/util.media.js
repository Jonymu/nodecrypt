// 图片 / 视频 / 动图：直接内联在气泡里，不当作普通文件传输
// Images, videos and GIFs: sent inline in the bubble instead of as file transfers

import { processImage } from './util.image.js';

// 内联上限：base64 会再膨胀约 1/3，WebSocket 单条上限 8MB
// Inline caps: base64 adds ~1/3 and the WebSocket message limit is 8 MB
export const MAX_INLINE_IMAGE = 8 * 1024 * 1024;
export const MAX_INLINE_VIDEO = 3 * 1024 * 1024;
export const MAX_INLINE_AUDIO = 5 * 1024 * 1024;

export function isImageFile(file) {
	return !!(file && /^image\//i.test(file.type || ''));
}

export function isVideoFile(file) {
	return !!(file && /^video\//i.test(file.type || ''));
}

export function isAudioFile(file) {
	return !!(file && /^audio\//i.test(file.type || ''));
}

export function isGifFile(file) {
	return !!(file && /^image\/gif$/i.test(file.type || ''));
}

function readAsDataURL(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result || ''));
		reader.onerror = () => reject(new Error('read failed'));
		reader.readAsDataURL(file);
	});
}

// 图片压一下（GIF 原样保留，否则动图会变成一张静图）
// Compress stills; keep GIFs untouched so they keep animating
export async function imageToInline(file) {
	if (!isImageFile(file)) return null;
	if (file.size > MAX_INLINE_IMAGE) return null;
	if (isGifFile(file)) {
		const dataUrl = await readAsDataURL(file);
		return dataUrl || null;
	}
	const dataUrl = await new Promise((resolve) => {
		try {
			processImage(file, (url) => resolve(url));
		} catch (error) {
			resolve('');
		}
	});
	if (dataUrl) return dataUrl;
	const fallback = await readAsDataURL(file).catch(() => '');
	return fallback || null;
}

export async function videoToInline(file) {
	if (!isVideoFile(file)) return null;
	if (file.size > MAX_INLINE_VIDEO) return null;
	const dataUrl = await readAsDataURL(file).catch(() => '');
	return dataUrl || null;
}

// 音频文件（mp3 / m4a / wav …）也直接内联，气泡里带播放器
// Audio files also go inline with a player in the bubble
export async function audioToInline(file) {
	if (!isAudioFile(file)) return null;
	if (file.size > MAX_INLINE_AUDIO) return null;
	const dataUrl = await readAsDataURL(file).catch(() => '');
	return dataUrl || null;
}

// 返回 { media: [...], rest: [...] }：媒体走内联，其余仍走原来的分片传输
// Media goes inline; everything else keeps the existing chunked transfer
export async function splitMediaFiles(files) {
	const media = [];
	const rest = [];
	for (const file of files) {
		if (isImageFile(file) && file.size <= MAX_INLINE_IMAGE) {
			media.push({ kind: 'image', file });
			continue;
		}
		if (isVideoFile(file) && file.size <= MAX_INLINE_VIDEO) {
			media.push({ kind: 'video', file });
			continue;
		}
		if (isAudioFile(file) && file.size <= MAX_INLINE_AUDIO) {
			media.push({ kind: 'audio', file });
			continue;
		}
		rest.push(file);
	}
	return { media, rest };
}

export function inlineMediaTooBigNotice(files) {
	const big = files.find((file) => isVideoFile(file) && file.size > MAX_INLINE_VIDEO);
	return big ? big.name : '';
}
