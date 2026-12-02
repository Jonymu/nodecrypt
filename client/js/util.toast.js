// 轻量提示条：昵称/房间名冲突之类的即时反馈
// Tiny toast for instant feedback such as name conflicts

let host = null;
let timer = null;

function ensureHost() {
	if (host && document.body.contains(host)) return host;
	host = document.createElement('div');
	host.className = 'toast-host';
	host.id = 'toast-host';
	document.body.appendChild(host);
	return host;
}

export function showToast(message, kind = 'error') {
	if (!message) return;
	const box = ensureHost();
	box.innerHTML = '';
	const el = document.createElement('div');
	el.className = 'toast toast-' + kind;
	el.textContent = message;
	box.appendChild(el);
	// 动画：先出现再淡出
	requestAnimationFrame(() => el.classList.add('show'));
	if (timer) clearTimeout(timer);
	timer = setTimeout(() => {
		el.classList.remove('show');
		setTimeout(() => { if (el.parentNode) el.remove(); }, 250);
	}, 2600);
}
