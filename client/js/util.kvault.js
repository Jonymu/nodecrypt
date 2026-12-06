// K-Vault 上传客户端 / K-Vault upload client
//
// 只在服务端配置了 KVAULT_URL/KVAULT_TOKEN 时启用；文件由 Worker 代理上传，
// token 不会进入浏览器。文件按原样保存（明文），见 README 的隐私说明。

let statusPromise = null;

export function kvaultStatus() {
	if (!statusPromise) {
		statusPromise = fetch('/api/kvault/status', { headers: { accept: 'application/json' } })
			.then((response) => response.ok ? response.json() : { enabled: false })
			.catch(() => ({ enabled: false }));
	}
	return statusPromise;
}

export async function uploadToKvault(file) {
	const form = new FormData();
	form.append('file', file, file.name || 'file');
	const response = await fetch('/api/kvault/upload', { method: 'POST', body: form });
	const data = await response.json().catch(() => ({}));
	if (!response.ok || !data.url) {
		throw new Error(data.error || 'upload failed');
	}
	return data;
}
