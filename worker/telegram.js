// Telegram 文件存储 / Telegram file storage
//
// 思路取自 K-Vault（katelya77/K-Vault）：文件本体交给 Telegram 机器人，Worker 只
// 负责上传/下载转发，D1 只存 file_id 等元数据。
//
// 配置（wrangler secret / 环境变量）：
//   TG_BOT_TOKEN  机器人 token，必填
//   TG_CHAT_ID    接收文件的 chat/channel id，必填（机器人需在群/频道内）
//   TG_API_BASE   可选，自建 local Bot API 地址，如 http://127.0.0.1:8081
//   TG_MAX_MB     可选，单文件上限（默认：云 API 20MB，自建 API 2000MB）
//
// 注意：Telegram 云 Bot API 的上传上限是 50MB，但 getFile 下载只有 20MB，所以云
// API 下按 20MB 处理；要存更大的文件必须自建 local Bot API（上限 2GB），并同时
// 提高 TG_MAX_MB 和前端读取的 /api/files/config。

const CLOUD_API_BASE = 'https://api.telegram.org';
const MB = 1024 * 1024;
const CLOUD_MAX_MB = 20;
const LOCAL_MAX_MB = 2000;

export function telegramConfigured(env) {
	return Boolean(env && env.TG_BOT_TOKEN && env.TG_CHAT_ID);
}

export function telegramApiBase(env) {
	const raw = String((env && env.TG_API_BASE) || '').trim();
	if (!raw) return CLOUD_API_BASE;
	try {
		return new URL(raw).toString().replace(/\/+$/, '');
	} catch (error) {
		return CLOUD_API_BASE;
	}
}

export function telegramMaxBytes(env) {
	// 云 API 的 getFile 只能下载 20MB，上传再大也读不回来，因此固定 20MB。
	if (telegramApiBase(env) === CLOUD_API_BASE) return CLOUD_MAX_MB * MB;
	const configured = Number(env && env.TG_MAX_MB);
	if (Number.isFinite(configured) && configured > 0) {
		return Math.min(configured, LOCAL_MAX_MB) * MB;
	}
	return LOCAL_MAX_MB * MB;
}

export function pickTelegramFileId(result) {
	if (!result) return null;
	if (Array.isArray(result.photo) && result.photo.length) {
		return result.photo.reduce((prev, current) =>
			(prev && prev.file_size ? prev.file_size : 0) > (current && current.file_size ? current.file_size : 0)
				? prev
				: current
		).file_id;
	}
	if (result.document && result.document.file_id) return result.document.file_id;
	if (result.audio && result.audio.file_id) return result.audio.file_id;
	if (result.video && result.video.file_id) return result.video.file_id;
	if (result.voice && result.voice.file_id) return result.voice.file_id;
	return null;
}

function apiUrl(env, method, params) {
	const base = telegramApiBase(env);
	const query = params ? '?' + new URLSearchParams(params).toString() : '';
	return base + '/bot' + env.TG_BOT_TOKEN + '/' + method + query;
}

function fileUrl(env, filePath) {
	const base = telegramApiBase(env);
	return base + '/file/bot' + env.TG_BOT_TOKEN + '/' + String(filePath || '').replace(/^\/+/, '');
}

async function readJson(response) {
	try {
		return await response.json();
	} catch (error) {
		return null;
	}
}

function describeError(data, status) {
	if (data && data.description) return data.description;
	return 'telegram request failed (HTTP ' + status + ')';
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// 上传：一律用 sendDocument，保留原始文件名（图片用 sendPhoto 会丢文件名）。
export async function telegramUpload(env, file) {
	if (!telegramConfigured(env)) throw new Error('telegram storage is not configured');
	const form = new FormData();
	form.append('chat_id', String(env.TG_CHAT_ID));
	form.append('document', file, file.name || 'file');

	let response = null;
	let data = null;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 30000);
		try {
			response = await fetch(apiUrl(env, 'sendDocument'), {
				method: 'POST',
				body: form,
				signal: controller.signal
			});
		} catch (error) {
			if (attempt === 0) continue;
			throw new Error(error && error.name === 'AbortError' ? 'telegram upload timed out' : 'telegram upload failed');
		} finally {
			clearTimeout(timer);
		}
		data = await readJson(response);
		if (response.ok && data && data.ok) break;
		if (response.status === 429 && attempt === 0) {
			const wait = Math.min(Number(data && data.parameters && data.parameters.retry_after) || 1, 5);
			await sleep(wait * 1000);
			continue;
		}
		break;
	}

	if (!response || !response.ok || !data || !data.ok) {
		throw new Error(describeError(data, response ? response.status : 0));
	}
	const fileId = pickTelegramFileId(data.result);
	if (!fileId) throw new Error('telegram accepted the file but returned no file_id');
	return { fileId, messageId: (data.result && data.result.message_id) || null };
}

// 下载：先 getFile 拿 file_path，再把字节流原样转给客户端（支持 Range/206）。
// 返回上游 Response；拿不到 file_path 时返回 null，调用方按 404 处理。
export async function telegramFetchFile(env, fileId, { range, method } = {}) {
	if (!telegramConfigured(env)) return null;
	let meta = null;
	try {
		const response = await fetch(apiUrl(env, 'getFile', { file_id: fileId }));
		meta = await readJson(response);
		if (!response.ok || !meta || !meta.ok) return null;
	} catch (error) {
		return null;
	}
	const filePath = meta.result && meta.result.file_path;
	if (!filePath) return null;

	const headers = new Headers();
	if (range) headers.set('range', range);
	try {
		const upstream = await fetch(fileUrl(env, filePath), {
			method: method === 'HEAD' ? 'HEAD' : 'GET',
			headers
		});
		if (!upstream.ok && upstream.status !== 206) return null;
		return upstream;
	} catch (error) {
		return null;
	}
}
