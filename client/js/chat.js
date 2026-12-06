// Import necessary modules
// 导入必要的模块
import {
	avatarHTML,
	applyAvatar
} from './util.avatar.js';
import {
	roomsData,
	activeRoomIndex,
	currentThread,
	togglePrivateChat
} from './room.js';
import {
	escapeHTML,
	textToHTML
} from './util.string.js';
import {
	$,
	$id,
	createElement,
	on,
	off,
	addClass,
	removeClass
} from './util.dom.js';
import {
	formatFileSize
} from './util.file.js';
import {
	t
} from './util.i18n.js';
import {
	scheduleSave
} from './util.history.js';
import {
	setQuote
} from './util.composer.js';
import {
	maybeRenderPreview,
	renderSavedPreview,
	cancelPreview
} from './util.linkPreview.js';

const SAFE_MID = /^[A-Za-z0-9_-]{1,48}$/;

// 只有本程序生成的 id 才允许进入选择器
// Only ids we could have produced may be used in a selector
export function isSafeMid(mid) {
	return typeof mid === 'string' && SAFE_MID.test(mid);
}

// Render the chat area
// 渲染聊天区域
export function renderChatArea() {
	const chatArea = $id('chat-area');
	if (!chatArea) return;
	if (activeRoomIndex < 0 || !roomsData[activeRoomIndex]) {
		chatArea.innerHTML = '';
		return
	}
	chatArea.innerHTML = '';
	// 私聊模式只画私聊线程，房间消息不掺进来
	// In private mode only the private thread is drawn
	const thread = currentThread(roomsData[activeRoomIndex]);
	const list = thread && Array.isArray(thread.messages) ? thread.messages : [];
	list.forEach(m => {
		const meta = {
			mid: m.mid,
			quote: m.quote,
			mention: m.mention,
			recalled: m.recalled,
			preview: m.preview
		};
		if (m.type === 'me') addMsg(m.text, true, m.msgType || 'text', m.timestamp, meta);
		else if (m.type === 'system') addSystemMsg(m.text, true, m.timestamp);
		else addOtherMsg(m.text, m.userName, m.avatar, true, m.msgType || 'text', m.timestamp, meta)
	});
	resetScrollState(chatArea);
}

function timeOf(ts) {
	const date = new Date(ts);
	return date.getHours().toString().padStart(2, '0') + ':' + date.getMinutes().toString().padStart(2, '0');
}

// 图片消息的正文（新旧三种格式都兼容）
// Body markup for image messages (all three historical formats)
function imageContent(text) {
	if (typeof text === 'object' && text && text.images && Array.isArray(text.images)) {
		const messageText = text.text ? textToHTML(text.text) : '';
		const imageElements = text.images.map(imgData => {
			const safeImgSrc = escapeHTML(imgData).replace(/javascript:/gi, '');
			return `<img src="${safeImgSrc}" alt="image" class="bubble-img">`;
		}).join('');
		if (messageText && imageElements) {
			return `<div class="mixed-content"><div class="message-text">${messageText}</div>${imageElements}</div>`;
		}
		return imageElements || messageText;
	}
	if (typeof text === 'object' && text && text.image) {
		const safeImgSrc = escapeHTML(text.image).replace(/javascript:/gi, '');
		const messageText = text.text ? textToHTML(text.text) : '';
		if (messageText) {
			return `<div class="mixed-content"><div class="message-text">${messageText}</div><img src="${safeImgSrc}" alt="image" class="bubble-img"></div>`;
		}
		return `<img src="${safeImgSrc}" alt="image" class="bubble-img">`;
	}
	const safeImgSrc = escapeHTML(String(text == null ? '' : text)).replace(/javascript:/gi, '');
	return `<img src="${safeImgSrc}" alt="image" class="bubble-img">`;
}

function fmtTime(seconds) {
	const total = Math.max(0, Math.round(seconds || 0));
	return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

// 语音消息 / 音频文件：气泡里做一个简单的播放器
// Voice messages and audio files get a compact player inside the bubble
function audioContent(text) {
	let list = [];
	let name = '';
	let duration = 0;
	let voice = false;
	if (text && typeof text === 'object') {
		if (Array.isArray(text.audios)) list = text.audios;
		name = typeof text.name === 'string' ? text.name : '';
		duration = Number(text.duration) || 0;
		voice = !!text.voice;
	} else if (typeof text === 'string' && text) {
		list = [text];
	}
	const title = voice ? t('voice.title', '语音消息') : (name || t('voice.audio_file', '音频文件'));
	return list.map((src) => {
		if (typeof src !== 'string') return '';
		if (!/^data:audio\/|^data:video\/webm|^blob:|^https?:\/\//i.test(src)) return '';
		const safe = escapeHTML(src).replace(/javascript:/gi, '');
		return `
			<div class="bubble-audio${voice ? ' is-voice' : ''}" data-duration="${duration}">
				<button type="button" class="audio-play" aria-label="${t('voice.play', '播放')}">
					<svg class="icon-play" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
					<svg class="icon-pause" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>
				</button>
				<span class="audio-body">
					<span class="audio-title">${escapeHTML(title)}</span>
					<span class="audio-track"><span class="audio-fill"></span></span>
				</span>
				<span class="audio-time">${duration ? fmtTime(duration) : '0:00'}</span>
				<audio preload="metadata" src="${safe}"></audio>
			</div>`;
	}).join('');
}

// 播放器交互：一次绑定，进度条和按钮状态跟着走
// Player wiring: bind once, keep the progress bar and button state in sync
function hydrateAudio(root) {
	if (!root || !root.querySelectorAll) return;
	root.querySelectorAll('.bubble-audio').forEach((wrap) => {
		if (wrap.dataset.ready) return;
		wrap.dataset.ready = '1';
		const audio = wrap.querySelector('audio');
		if (!audio) return;
		const fill = wrap.querySelector('.audio-fill');
		const timeEl = wrap.querySelector('.audio-time');
		const total = Number(wrap.dataset.duration) || 0;
		const render = () => {
			const d = isFinite(audio.duration) && audio.duration ? audio.duration : total;
			const cur = audio.currentTime || 0;
			if (fill) fill.style.width = d ? Math.min(100, (cur / d) * 100) + '%' : '0%';
			if (timeEl) timeEl.textContent = fmtTime(audio.paused ? (d || total) : cur);
		};
		audio.addEventListener('timeupdate', render);
		audio.addEventListener('loadedmetadata', render);
		audio.addEventListener('play', render);
		audio.addEventListener('pause', render);
		audio.addEventListener('ended', () => {
			wrap.classList.remove('is-playing');
			audio.currentTime = 0;
			render();
		});
		render();
	});
}

// 视频：用浏览器的原生播放器，发出去就能直接点开看
// Video: the native player, playable straight from the bubble
function videoContent(text) {
	const list = [];
	if (text && typeof text === 'object' && Array.isArray(text.videos)) {
		text.videos.forEach((item) => list.push(item));
	} else if (typeof text === 'string') {
		list.push(text);
	}
	return list.map((src) => {
		if (typeof src !== 'string') return '';
		if (!/^data:video\/|^blob:|^https?:\/\//i.test(src)) return '';
		const safe = escapeHTML(src).replace(/javascript:/gi, '');
		return `<video class="bubble-video" src="${safe}" controls playsinline preload="metadata"></video>`;
	}).join('');
}

// K-Vault 云文件：消息里只带链接；图片/视频/音频直接内联，其余给下载链接
// K-Vault cloud file: inline media when possible, otherwise a download link
function cloudFileContent(text) {
	if (!text || typeof text !== 'object') return '';
	const share = /^https?:\/\//i.test(String(text.url || '')) ? String(text.url) : '';
	const direct = /^https?:\/\//i.test(String(text.download || '')) ? String(text.download) : share;
	if (!direct) return '';
	const name = escapeHTML(String(text.name || 'file'));
	const size = formatFileSize(Number(text.size) || 0);
	const mime = String(text.mime || '');
	const safeUrl = escapeHTML(direct);
	const safeDownload = escapeHTML(share || direct);
	let preview = '';
	if (/^image\//i.test(mime)) {
		preview = `<a href="${safeDownload}" target="_blank" rel="noopener noreferrer"><img class="bubble-img" src="${safeUrl}" alt="${name}"></a>`;
	} else if (/^video\//i.test(mime)) {
		preview = `<video class="bubble-video" src="${safeUrl}" controls playsinline preload="metadata"></video>`;
	} else if (/^audio\//i.test(mime)) {
		preview = `<audio controls src="${safeUrl}"></audio>`;
	}
	return `${preview}<div class="cloud-file"><a href="${safeDownload}" target="_blank" rel="noopener noreferrer">${name}</a><span class="cloud-file-size">${size}</span></div>`;
}

function quoteHtml(quote) {
	if (!quote || (!quote.text && !quote.name)) return '';
	const name = escapeHTML(quote.name || '');
	const text = escapeHTML(quote.text || '');
	const mid = isSafeMid(quote.mid) ? quote.mid : '';
	return `<button type="button" class="bubble-quote" data-qmid="${mid}"><span class="bubble-quote-name">${name}</span><span class="bubble-quote-text">${text}</span></button>`;
}

// 组装一个气泡（自己 / 别人 / 系统共用）
// Build one bubble element (used by own, other and system messages)
function buildBubble(opts) {
	const { isMe, text, msgType, ts, meta } = opts;
	let className = 'bubble ' + (isMe ? 'me' : 'other');
	if (msgType && msgType.includes('_private')) className += ' private-message';
	if (msgType === 'file' || msgType === 'file_private') className += ' file-bubble';
	if (meta && meta.mention) className += ' mention-me';
	if (meta && meta.recalled) className += ' recalled';

	const isCloudBubble = msgType === 'cloud_file' || msgType === 'cloud_file_private';
	const isImageBubble = msgType === 'image' || msgType === 'image_private' || msgType === 'image_thumb';
	const isVideoBubble = msgType === 'video' || msgType === 'video_private';
	const isAudioBubble = msgType === 'audio' || msgType === 'audio_private';
	if (isCloudBubble) className += ' cloud-bubble';
	if (isImageBubble) className += msgType === 'image_thumb' ? ' media-bubble thumb-bubble' : ' media-bubble';
	if (isVideoBubble) className += ' media-bubble';
	if (isAudioBubble) className += ' audio-bubble';

	let contentHtml = '';
	if (meta && meta.recalled) {
		contentHtml = `<span class="bubble-content bubble-recalled">${t('msg.recalled', '消息已撤回')}</span>`;
	} else if (isImageBubble) {
		contentHtml = imageContent(text);
	} else if (isVideoBubble) {
		contentHtml = videoContent(text);
	} else if (isAudioBubble) {
		contentHtml = audioContent(text);
	} else if (isCloudBubble) {
		contentHtml = cloudFileContent(text);
	} else if (msgType === 'file' || msgType === 'file_private') {
		contentHtml = renderFileMessage(text, isMe);
	} else {
		contentHtml = textToHTML(typeof text === 'string' ? text : String(text == null ? '' : text));
	}

	const bubble = document.createElement('div');
	bubble.className = className;
	if (isSafeMid(meta && meta.mid)) bubble.dataset.mid = meta.mid;
	bubble.innerHTML = (meta && meta.recalled ? `<span class="bubble-content bubble-recalled">${t('msg.recalled', '消息已撤回')}</span>` : (quoteHtml(meta && meta.quote) + `<span class="bubble-content">${contentHtml}</span>`)) + `<span class="bubble-meta">${timeOf(ts)}</span>`;
	return bubble;
}

// 新消息到达时：贴着底部就跟随滚动，否则只累计未读数
// Follow the bottom when we are already there, otherwise just count unread
function afterAppend(chatArea, force) {
	const nearBottom = chatArea.scrollHeight - chatArea.scrollTop - chatArea.clientHeight < 90;
	if (force || nearBottom) {
		chatArea.scrollTop = chatArea.scrollHeight;
		state.unreadBelow = 0;
	} else if (!force) {
		state.unreadBelow += 1;
	}
	updateScrollButton();
}

const state = { unreadBelow: 0, bound: false };
let scrollBtn = null;

function ensureScrollButton() {
	if (scrollBtn && document.body.contains(scrollBtn)) return scrollBtn;
	const main = document.querySelector('.main');
	if (!main) return null;
	scrollBtn = document.createElement('button');
	scrollBtn.type = 'button';
	scrollBtn.id = 'scroll-bottom-btn';
	scrollBtn.className = 'scroll-bottom-btn';
	scrollBtn.hidden = true;
	scrollBtn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg><span class="scroll-bottom-count"></span>`;
	scrollBtn.addEventListener('click', () => {
		const chatArea = $id('chat-area');
		if (!chatArea) return;
		chatArea.scrollTo({ top: chatArea.scrollHeight, behavior: 'smooth' });
		resetScrollState(chatArea);
	});
	main.appendChild(scrollBtn);
	return scrollBtn;
}

function updateScrollButton() {
	const btn = ensureScrollButton();
	const chatArea = $id('chat-area');
	if (!btn || !chatArea) return;
	const nearBottom = chatArea.scrollHeight - chatArea.scrollTop - chatArea.clientHeight < 90;
	btn.hidden = nearBottom && state.unreadBelow === 0;
	const countEl = btn.querySelector('.scroll-bottom-count');
	if (countEl) countEl.textContent = state.unreadBelow > 0 ? String(state.unreadBelow > 99 ? '99+' : state.unreadBelow) : '';
}

function resetScrollState(chatArea) {
	state.unreadBelow = 0;
	updateScrollButton();
	if (chatArea) chatArea.scrollTop = chatArea.scrollHeight;
}

// 给图片消息拍一张 64px 小图，存进本地记录当预览（原图太大不进 localStorage）
// Make a 64px thumbnail for the local record; the original is far too big for localStorage
function makeThumb(src) {
	return new Promise((resolve) => {
		try {
			const img = new Image();
			img.onload = () => {
				try {
					const size = 64;
					const canvas = document.createElement('canvas');
					canvas.width = size;
					canvas.height = size;
					const ctx = canvas.getContext('2d');
					const side = Math.min(img.naturalWidth || size, img.naturalHeight || size);
					ctx.drawImage(img, ((img.naturalWidth || size) - side) / 2, ((img.naturalHeight || size) - side) / 2, side, side, 0, 0, size, size);
					resolve(canvas.toDataURL('image/webp', 0.6));
				} catch (error) {
					resolve('');
				}
			};
			img.onerror = () => resolve('');
			img.src = src;
		} catch (error) {
			resolve('');
		}
	});
}

function attachThumbs(mid, text) {
	if (!mid || !text || !Array.isArray(text.images) || !text.images.length) return;
	Promise.all(text.images.slice(0, 3).map(makeThumb)).then((list) => {
		const thumbs = list.filter(Boolean);
		if (!thumbs.length) return;
		const rd = roomsData[activeRoomIndex];
		const msg = findMessage(rd, mid);
		if (!msg) return;
		msg.thumbs = thumbs;
		scheduleSave(rd);
	}).catch(() => {});
}

// 预览卡片：新消息抓一次并存进本地记录，历史消息直接画存下来的那份
// Preview cards: fetch once and save it, history just draws the saved copy
function wirePreview(container, text, msgType, mid, isHistory, saved) {
	if (!container) return;
	if (saved) {
		renderSavedPreview(container, saved);
		return;
	}
	if (isHistory || !mid) return;
	maybeRenderPreview(container, text, msgType, (data) => {
		const rd = roomsData[activeRoomIndex];
		const msg = findMessage(rd, mid);
		if (!msg) return;
		msg.preview = data;
		scheduleSave(rd);
	});
}

// Add a message to the chat area
// 添加消息到聊天区域
export function addMsg(text, isHistory = false, msgType = 'text', timestamp = null, meta = {}) {
	let ts = isHistory ? timestamp : (timestamp || Date.now());
	if (!ts) return;
	const mid = meta.mid || null;
	const rd = roomsData[activeRoomIndex];
	if (!isHistory && activeRoomIndex >= 0) {
		const store = currentThread(rd);
		(store.messages || (store.messages = [])).push({
			type: 'me',
			text,
			msgType,
			timestamp: ts,
			mid,
			quote: meta.quote || null,
			mention: !!meta.mention,
			pt: meta.pt || null
		});
		scheduleSave(rd)
	}
	const chatArea = $id('chat-area');
	if (!chatArea) return;
	const bubble = buildBubble({ isMe: true, text, msgType, ts, meta: { ...meta, mid } });

	// 自己发的消息也带头像和名字，左右两侧看起来对称
	// Own messages get an avatar and name too, mirroring the other side
	const wrap = createElement('div', { class: 'bubble-own-wrap' });
	const main = createElement('div', { class: 'bubble-own-main' });
	const nameEl = createElement('div', { class: 'bubble-own-name' });
	nameEl.textContent = (rd && rd.myUserName) || t('ui.me_short', '我');
	main.appendChild(nameEl);
	main.appendChild(bubble);
	const avatarEl = createElement('span', { class: 'avatar bubble-own-avatar' });
	applyAvatar(avatarEl, (rd && rd.myUserName) || 'me');
	wrap.appendChild(main);
	wrap.appendChild(avatarEl);

	chatArea.appendChild(wrap);
	afterAppend(chatArea, isHistory);
	wirePreview(bubble.querySelector('.bubble-content'), text, msgType, mid || meta.mid, isHistory, meta.preview);
	hydrateAudio(wrap);
	if (!isHistory && (msgType === 'image' || msgType === 'image_private')) attachThumbs(mid, text);
	return bubble;
}

// Add a message from another user to the chat area
// 添加来自其他用户的消息到聊天区域
export function addOtherMsg(msg, userName = '', avatar = '', isHistory = false, msgType = 'text', timestamp = null, meta = {}) {
	if (!userName && activeRoomIndex >= 0) {
		const rd = roomsData[activeRoomIndex];
		// 优先使用文件消息自带的 userName 字段
		if (msg && msg.userName) {
			userName = msg.userName;
		} else if (rd && msg && msg.clientId && rd.userMap[msg.clientId]) {
			userName = rd.userMap[msg.clientId].userName || rd.userMap[msg.clientId].username || rd.userMap[msg.clientId].name || t('ui.anonymous', 'Anonymous')
		}
	}
	userName = userName || t('ui.anonymous', 'Anonymous');
	let ts = isHistory ? timestamp : (timestamp || Date.now());
	if (!ts) return;
	const chatArea = $id('chat-area');
	if (!chatArea) return;

	const bubbleWrap = createElement('div', { class: 'bubble-other-wrap' });
	const bubble = buildBubble({ isMe: false, text: msg, msgType, ts, meta: { ...meta } });
	bubble.classList.add('other');
	const nameEl = createElement('div', { class: 'bubble-other-name' });
	nameEl.textContent = userName;
	const main = createElement('div', { class: 'bubble-other-main' });
	main.appendChild(nameEl);
	main.appendChild(bubble);

	const avatarEl = createElement('span', { class: 'avatar' });
	applyAvatar(avatarEl, userName);
	bubbleWrap.appendChild(avatarEl);
	bubbleWrap.appendChild(main);
	chatArea.appendChild(bubbleWrap);
	afterAppend(chatArea, isHistory);
	wirePreview(bubble.querySelector('.bubble-content'), msg, msgType, meta.mid, isHistory, meta.preview);
	hydrateAudio(bubbleWrap);
	if (!isHistory && (msgType === 'image' || msgType === 'image_private')) attachThumbs(meta.mid, msg);
	return bubbleWrap;
}

// Add a system message to the chat area
// 添加系统消息到聊天区域
export function addSystemMsg(text, isHistory = false, timestamp = null, sessionOnly = false) {
	if (!isHistory && activeRoomIndex >= 0) {
		const ts = timestamp || Date.now();
		roomsData[activeRoomIndex].messages.push({
			type: 'system',
			text,
			timestamp: ts,
			// sessionOnly：只属于本次连接（例如“连接已加密”），刷新后不该反复出现
			sessionOnly: !!sessionOnly
		});
		scheduleSave(roomsData[activeRoomIndex])
	}
	const chatArea = $id('chat-area');
	if (!chatArea) return;
	const safeText = textToHTML(text);
	const div = createElement('div', {
		class: 'bubble system'
	}, `<span class="bubble-content">${safeText}</span>`);
	chatArea.appendChild(div);
	afterAppend(chatArea, isHistory);
}

/* ------------------------------------------------------------------ */
/* 撤回                                                                */
/* ------------------------------------------------------------------ */

function messageLists(rd) {
	const lists = [];
	if (rd && Array.isArray(rd.messages)) lists.push(rd.messages);
	if (rd && rd.privates) {
		Object.keys(rd.privates).forEach((key) => {
			const thread = rd.privates[key];
			if (thread && Array.isArray(thread.messages)) lists.push(thread.messages);
		});
	}
	return lists;
}

function findMessage(rd, mid) {
	if (!rd || !isSafeMid(mid)) return null;
	for (const list of messageLists(rd)) {
		for (let i = list.length - 1; i >= 0; i--) {
			if (list[i] && list[i].mid === mid) return list[i];
		}
	}
	return null;
}

function markRecalledInDom(mid) {
	if (!isSafeMid(mid)) return;
	// 引用了这条消息的地方也标成「已撤回」，不留原文
	document.querySelectorAll('#chat-area .bubble-quote').forEach((quote) => {
		if (quote.dataset.qmid !== mid) return;
		const textEl = quote.querySelector('.bubble-quote-text');
		if (textEl) textEl.textContent = t('msg.quoted_recalled', '消息已撤回');
	});
	const bubbles = document.querySelectorAll('#chat-area [data-mid]');
	bubbles.forEach((el) => {
		if (el.dataset.mid !== mid) return;
		el.classList.add('recalled');
		const quote = el.querySelector('.bubble-quote');
		if (quote) quote.remove();
		const content = el.querySelector('.bubble-content');
		if (content) {
			content.className = 'bubble-content bubble-recalled';
			content.textContent = t('msg.recalled', '消息已撤回');
		}
	});
}

// 本机立即把消息标成已撤回，再交给服务器转发给房间成员
// Mark locally first, then tell the room through the encrypted channel
export function recallMessage(mid) {
	const rd = roomsData[activeRoomIndex];
	const msg = findMessage(rd, mid);
	if (!rd || !msg || msg.recalled) return false;
	msg.recalled = true;
	markRecalledInDom(mid);
	cancelPreview(mid);
	scheduleSave(rd);
	if (rd.chat) {
		const payload = { mid };
		if (msg.msgType && msg.msgType.includes('_private') && msg.pt) {
			rd.chat.sendDirectMessage(msg.pt, 'recall', payload);
		} else {
			rd.chat.sendChannelMessage('recall', payload);
		}
	}
	return true;
}

// 收到别人的撤回：更新本地记录和界面
// A peer recalled something: update the stored record and the bubble
export function applyRemoteRecall(mid, idx) {
	const room = roomsData[typeof idx === 'number' ? idx : activeRoomIndex];
	const msg = findMessage(room, mid);
	if (!msg) return;
	msg.recalled = true;
	if (typeof idx !== 'number' || idx === activeRoomIndex) markRecalledInDom(mid);
	cancelPreview(mid);
	scheduleSave(room);
}

/* ------------------------------------------------------------------ */
/* 消息菜单：复制 / 引用 / 撤回                                          */
/* ------------------------------------------------------------------ */

let menuEl = null;
// 右键/长按会先清掉选区，所以在按下时把选中内容记下来
// Right click / long press clears the selection first, so remember it on press
let pendingSelection = null;

function captureSelection() {
	const selection = window.getSelection();
	if (!selection || selection.isCollapsed) {
		pendingSelection = null;
		return;
	}
	const text = String(selection).trim();
	if (!text) {
		pendingSelection = null;
		return;
	}
	const node = selection.anchorNode;
	const el = node && (node.nodeType === 1 ? node : node.parentElement);
	const bubble = el && el.closest ? el.closest('.bubble') : null;
	pendingSelection = bubble ? { bubble, text } : null;
}

function ensureMenu() {
	if (menuEl && document.body.contains(menuEl)) return menuEl;
	menuEl = document.createElement('div');
	menuEl.className = 'msg-menu';
	menuEl.id = 'msg-menu';
	menuEl.hidden = true;
	document.body.appendChild(menuEl);
	document.addEventListener('click', (event) => {
		if (menuEl && !menuEl.hidden && !menuEl.contains(event.target)) hideMenu();
	});
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') hideMenu();
	});
	return menuEl;
}

function hideMenu() {
	if (menuEl) menuEl.hidden = true;
}

// 复制只用消息本身的文字：不要把预览卡片/引用块一起带进去
// Copy the message text only, never the preview card or the quote block
function bubbleTextOf(el) {
	const rd = roomsData[activeRoomIndex];
	const msg = findMessage(rd, el.dataset.mid || '');
	if (msg && typeof msg.text === 'string' && msg.text) return msg.text;
	const content = el.querySelector('.bubble-content');
	if (!content) return '';
	if (content.querySelector('.bubble-img')) return '';
	const clone = content.cloneNode(true);
	clone.querySelectorAll('.link-preview').forEach((node) => node.remove());
	return (clone.innerText || '').trim();
}

function openMenu(x, y, bubbleEl) {
	const rd = roomsData[activeRoomIndex];
	const mid = bubbleEl.dataset.mid || '';
	const msg = findMessage(rd, mid);
	const menu = ensureMenu();
	const isMe = bubbleEl.classList.contains('me');
	const recalled = !msg || msg.recalled;
	const items = [];
	const text = bubbleTextOf(bubbleEl);
	const selectedText = pendingSelection && pendingSelection.bubble === bubbleEl ? pendingSelection.text : '';
	pendingSelection = null;
	if (text || selectedText) items.push({ key: 'copy', label: t('msg.copy', '复制') });
	if (!recalled) items.push({ key: 'quote', label: t('msg.quote', '引用') });
	if (isMe && !recalled && msg && msg.mid) items.push({ key: 'recall', label: t('msg.recall', '撤回') });
	if (!items.length) return;
	menu.innerHTML = items.map((it) => `<button type="button" class="msg-menu-item" data-act="${it.key}">${it.label}</button>`).join('');
	menu.hidden = false;
	const rect = menu.getBoundingClientRect();
	menu.style.left = Math.min(Math.max(8, x), window.innerWidth - rect.width - 8) + 'px';
	menu.style.top = Math.min(Math.max(8, y), window.innerHeight - rect.height - 8) + 'px';
	menu.onclick = (event) => {
		const btn = event.target.closest('.msg-menu-item');
		if (!btn) return;
		const act = btn.dataset.act;
		hideMenu();
		if (act === 'copy') {
			// 选中了部分文字就只复制选中的那段
			// Copy only the selected part when the user selected something
			const payload = selectedText || text;
			if (payload && navigator.clipboard && navigator.clipboard.writeText) {
				navigator.clipboard.writeText(payload).catch(() => {});
			}
		} else if (act === 'quote') {
			if (msg) setQuote(msg);
		} else if (act === 'recall') {
			recallMessage(mid);
		}
	};
}

// 桌面右键 + 手机长按，都打开同一个菜单
// Right click on desktop and long press on touch both open the same menu
export function setupMessageActions() {
	if (state.bound) return;
	state.bound = true;
	const chatArea = $id('chat-area');
	if (!chatArea) return;
	let pressTimer = null;
	let pressPoint = null;

	on(chatArea, 'mousedown', captureSelection, true);
	on(chatArea, 'pointerdown', captureSelection, true);
	on(chatArea, 'contextmenu', (event) => {
		const bubble = event.target.closest('.bubble');
		if (!bubble || bubble.classList.contains('system')) return;
		event.preventDefault();
		openMenu(event.clientX, event.clientY, bubble);
	});
	on(chatArea, 'pointerdown', (event) => {
		if (event.pointerType === 'mouse') return;
		const bubble = event.target.closest('.bubble');
		if (!bubble || bubble.classList.contains('system')) return;
		pressPoint = { x: event.clientX, y: event.clientY, bubble };
		pressTimer = setTimeout(() => {
			if (!pressPoint) return;
			openMenu(pressPoint.x, pressPoint.y, pressPoint.bubble);
			pressPoint = null;
		}, 480);
	});
	const cancelPress = () => {
		if (pressTimer) clearTimeout(pressTimer);
		pressTimer = null;
		pressPoint = null;
	};
	on(chatArea, 'pointerup', cancelPress);
	on(chatArea, 'pointermove', (event) => {
		if (!pressPoint) return;
		if (Math.abs(event.clientX - pressPoint.x) > 10 || Math.abs(event.clientY - pressPoint.y) > 10) cancelPress();
	});
	on(chatArea, 'pointercancel', cancelPress);
	on(chatArea, 'scroll', updateScrollButton);
	window.addEventListener('resize', updateScrollButton);

	// 链接预览：点图片看大图，点正文展开/收起，只有链接本身跳转
	// Link previews: image opens large, body expands, only links navigate
	on(chatArea, 'click', (event) => {
		const img = event.target.closest('.link-preview-img');
		// 图片交给 setupImagePreview 打开大图，这里只要不把它当成「展开」就行
		// The image modal is opened by setupImagePreview; just don't toggle here
		if (img) return;
		if (event.target.closest('a')) return;
		const card = event.target.closest('.link-preview');
		if (!card) return;
		card.classList.toggle('expanded');
		const more = card.querySelector('.link-preview-more');
		if (more) more.textContent = card.classList.contains('expanded')
			? t('ui.preview_collapse', '收起')
			: t('ui.preview_expand', '展开');
	});

	// 播放 / 暂停语音和音频：同时只放一条
	// Play/pause voice and audio messages, one at a time
	on(chatArea, 'click', (event) => {
		const btn = event.target.closest('.audio-play');
		if (!btn) return;
		const wrap = btn.closest('.bubble-audio');
		const audio = wrap && wrap.querySelector('audio');
		if (!audio) return;
		if (audio.paused) {
			chatArea.querySelectorAll('.bubble-audio audio').forEach((other) => {
				if (other !== audio) other.pause();
			});
			const played = audio.play();
			if (played && typeof played.catch === 'function') played.catch(() => {});
			wrap.classList.add('is-playing');
		} else {
			audio.pause();
			wrap.classList.remove('is-playing');
		}
	});

	// 点引用块跳到原消息（找不到就忽略）
	on(chatArea, 'click', (event) => {
		const quote = event.target.closest('.bubble-quote');
		if (!quote) return;
		const mid = quote.dataset.qmid;
		if (!isSafeMid(mid)) return;
		const target = chatArea.querySelector(`[data-mid="${mid}"]`);
		if (!target) return;
		// 只滚动聊天区自身：scrollIntoView 会把整个页面/布局一起滚，
		// 手机上表现为“界面整体上滑、底下留白”
		// Scroll the chat area only; scrollIntoView also scrolls ancestors,
		// which shows up on phones as the whole UI sliding up
		const areaRect = chatArea.getBoundingClientRect();
		const targetRect = target.getBoundingClientRect();
		const top = chatArea.scrollTop + (targetRect.top - areaRect.top) - Math.max(0, (chatArea.clientHeight - targetRect.height) / 2);
		chatArea.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
		target.classList.add('bubble-flash');
		setTimeout(() => target.classList.remove('bubble-flash'), 1200);
	});
	updateScrollButton();
}

let privateBanner = null;

function ensurePrivateBanner() {
	if (privateBanner && document.body.contains(privateBanner)) return privateBanner;
	const main = document.querySelector('.main');
	const chatArea = $id('chat-area');
	if (!main || !chatArea) return null;
	privateBanner = document.createElement('div');
	privateBanner.className = 'private-banner';
	privateBanner.id = 'private-banner';
	privateBanner.innerHTML = `<span class="private-banner-text"></span><button type="button" class="private-banner-back" id="private-banner-back"></button>`;
	main.insertBefore(privateBanner, chatArea);
	privateBanner.querySelector('#private-banner-back').addEventListener('click', () => {
		const rd = roomsData[activeRoomIndex];
		if (rd) togglePrivateChat(rd.privateChatTargetId, rd.privateChatTargetName);
	});
	return privateBanner;
}

function renderPrivateBanner(rd) {
	const bar = ensurePrivateBanner();
	if (!bar) return;
	const active = !!(rd && rd.privateChatTargetId);
	bar.hidden = !active;
	if (!active) return;
	const name = rd.privateChatTargetName || t('ui.anonymous', '匿名用户');
	bar.querySelector('.private-banner-text').textContent = t('ui.private_banner', '与 {name} 的私聊，房间其他人看不到').replace('{name}', name);
	bar.querySelector('#private-banner-back').textContent = t('ui.private_back', '返回房间');
}

// Update the style of the chat input area
// 更新聊天输入区域的样式
export function updateChatInputStyle() {
	const rd = roomsData[activeRoomIndex];
	const chatInputArea = $('.chat-input-area');
	const placeholder = $('.input-field-placeholder');
	const inputMessageInput = $('.input-message-input');
	if (!chatInputArea || !placeholder || !inputMessageInput) return;	if (rd && rd.privateChatTargetId) {
		addClass(chatInputArea, 'private-mode');
		addClass(inputMessageInput, 'private-mode');
		placeholder.textContent = `${t('ui.private_message_to', 'Private Message to')} ${escapeHTML(rd.privateChatTargetName)}`
	} else {
		removeClass(chatInputArea, 'private-mode');
		removeClass(inputMessageInput, 'private-mode');
		placeholder.textContent = t('ui.message', 'Message')
	}
	const html = inputMessageInput.innerHTML.replace(/<br\s*\/?>(\s*)?/gi, '').replace(/&nbsp;/g, '').replace(/\u200B/g, '').trim();
	placeholder.style.opacity = (html === '') ? '1' : '0';
	renderPrivateBanner(rd);
}

// Setup image preview functionality
// 设置图片预览功能
export function setupImagePreview() {
	on($id('chat-area'), 'click', function(e) {
		const target = e.target;
		if (target.tagName === 'IMG' && target.closest('.bubble-content')) {
			showImageModal(target.src)
		}
	})
}

// Show the image modal
// 显示图片模态框
export function showImageModal(src) {
	const modal = createElement('div', {
		class: 'img-modal-bg'
	}, `<div class="img-modal-blur"></div><div class="img-modal-content img-modal-content-overflow"><img src="${src}"class="img-modal-img"/><span class="img-modal-close">&times;</span></div>`);
	document.body.appendChild(modal);
	on($('.img-modal-close', modal), 'click', () => modal.remove());
	on(modal, 'click', (e) => {
		if (e.target === modal) modal.remove()
	});
	const img = $('img', modal);
	let scale = 1;
	let isDragging = false;
	let lastX = 0,
		lastY = 0;
	let offsetX = 0,
		offsetY = 0;
	img.ondragstart = function(e) {
		e.preventDefault()
	};
	on(img, 'wheel', function(ev) {
		ev.preventDefault();
		const prevScale = scale;
		scale += ev.deltaY < 0 ? 0.1 : -0.1;
		scale = Math.max(0.2, Math.min(5, scale));
		if (scale === 1) {
			offsetX = 0;
			offsetY = 0
		}
		updateTransform()
	});

	function updateTransform() {
		img.style.transform = `translate(${offsetX}px,${offsetY}px)scale(${scale})`;
		img.style.cursor = scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in'
	}
	on(img, 'mousedown', function(ev) {
		if (scale <= 1) return;
		isDragging = true;
		lastX = ev.clientX;
		lastY = ev.clientY;
		img.style.cursor = 'grabbing';
		document.body.style.userSelect = 'none'
	});

	function onMouseMove(ev) {
		if (!isDragging) return;
		offsetX += ev.clientX - lastX;
		offsetY += ev.clientY - lastY;
		lastX = ev.clientX;
		lastY = ev.clientY;
		updateTransform()
	}

	function onMouseUp() {
		if (isDragging) {
			isDragging = false;
			img.style.cursor = 'grab';
			document.body.style.userSelect = ''
		}
	}
	on(window, 'mousemove', onMouseMove);
	on(window, 'mouseup', onMouseUp);
	on(img, 'dblclick', function() {
		scale = 1;
		offsetX = 0;
		offsetY = 0;
		updateTransform()
	});
	const cleanup = () => {
		off(window, 'mousemove', onMouseMove);
		off(window, 'mouseup', onMouseUp);
		document.body.style.userSelect = ''
	};
	on(modal, 'remove', cleanup);
	on($('.img-modal-close', modal), 'click', cleanup);
	updateTransform()
}

// Render file message content
// 渲染文件消息内容
function renderFileMessage(fileData, isSender) {
	const {
		fileId,
		fileName,
		originalSize,
		totalVolumes,
		fileCount,
		isArchive
	} = fileData || {};
	
	// For archive files, show file count and total size
	let displayName, displayMeta;
	if (isArchive && fileCount) {
		// 使用 i18n，保持原格式
		displayName = `${fileCount}${t('file.files', ' files')}`;
		displayMeta = `${t('file.total', 'Total')}: ${formatFileSize(originalSize)}`;
	} else {
		displayName = fileName;
		displayMeta = formatFileSize(originalSize);
	}
	
	const safeDisplayName = escapeHTML(displayName);
	// fileId comes from the sender: escape it, and never put it inside inline script (#29)
	const safeFileId = escapeHTML(fileId);

	// Check actual file transfer status
	const transfer = window.fileTransfers ? window.fileTransfers.get(fileId) : null;
	let statusText = '';
	let progressWidth = '0%';
	let downloadBtnStyle = 'display: none;';
	let showProgress = false;
	
	if (transfer) {
		if (transfer.status === 'sending') {
			const progress = (transfer.sentVolumes / transfer.totalVolumes) * 100;
			progressWidth = `${progress}%`;
			statusText = `Sending ${transfer.sentVolumes}/${transfer.totalVolumes}`;
			showProgress = true;
		} else if (transfer.status === 'receiving') {
			const progress = (transfer.receivedVolumes.size / transfer.totalVolumes) * 100;
			progressWidth = `${progress}%`;
			statusText = `Receiving ${transfer.receivedVolumes.size}/${transfer.totalVolumes}`;
			showProgress = true;
		} else if (transfer.status === 'completed') {
			// 完成时不显示任何状态，只显示下载按钮
			downloadBtnStyle = isSender ? 'display: none;' : 'display: flex;';
		}	} else if (isSender) {
		// 发送方历史消息，不显示状态和下载按钮
		downloadBtnStyle = 'display: none;';
	} else {
		// 接收方历史消息，直接显示下载按钮（带动画效果）
		downloadBtnStyle = 'display: flex;';
	}
	// Different icon for archives vs single files
	const fileIcon = isArchive ? '📦' : '📄';

	return `
		<div class="file-message" data-file-id="${safeFileId}">
			<div class="file-main-content">
				<div class="file-info">
					<div class="file-icon">${fileIcon}</div>
					<div class="file-details">
						<div class="file-name" title="${safeDisplayName}">${safeDisplayName}</div>
						<div class="file-meta">${displayMeta}</div>
					</div>
				</div>
				<button class="file-download-btn show" style="${downloadBtnStyle}" onclick="window.downloadFile(this.closest('.file-message').dataset.fileId)">
					<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><g stroke-width="0"></g><g stroke-linecap="round" stroke-linejoin="round"></g><g> <path fill-rule="evenodd" clip-rule="evenodd" d="M8 10C8 7.79086 9.79086 6 12 6C14.2091 6 16 7.79086 16 10V11H17C18.933 11 20.5 12.567 20.5 14.5C20.5 16.433 18.933 18 17 18H16.9C16.3477 18 15.9 18.4477 15.9 19C15.9 19.5523 16.3477 20 16.9 20H17C20.0376 20 22.5 17.5376 22.5 14.5C22.5 11.7793 20.5245 9.51997 17.9296 9.07824C17.4862 6.20213 15.0003 4 12 4C8.99974 4 6.51381 6.20213 6.07036 9.07824C3.47551 9.51997 1.5 11.7793 1.5 14.5C1.5 17.5376 3.96243 20 7 20H7.1C7.65228 20 8.1 19.5523 8.1 19C8.1 18.4477 7.65228 18 7.1 18H7C5.067 18 3.5 16.433 3.5 14.5C3.5 12.567 5.067 11 7 11H8V10ZM13 11C13 10.4477 12.5523 10 12 10C11.4477 10 11 10.4477 11 11V16.5858L9.70711 15.2929C9.31658 14.9024 8.68342 14.9024 8.29289 15.2929C7.90237 15.6834 7.90237 16.3166 8.29289 16.7071L11.2929 19.7071C11.6834 20.0976 12.3166 20.0976 12.7071 19.7071L15.7071 16.7071C16.0976 16.3166 16.0976 15.6834 15.7071 15.2929C15.3166 14.9024 14.6834 14.9024 14.2929 15.2929L13 16.5858V11Z" fill="currentColor"></path> </g></svg>
				</button>
			</div>
			${showProgress ? `<div class="file-progress-container">
				<div class="file-progress-bar">
					<div class="file-progress" style="width: ${progressWidth}"></div>
				</div>
				<div class="file-status">${statusText}</div>
			</div>` : ''}
		</div>
	`;
}

// Automatically adjust the height of the input area
// 自动调整输入区域的高度
export function autoGrowInput() {
	const input = $('.input-message-input');
	if (!input) return;
	input.style.height = 'auto';
	input.style.height = input.scrollHeight + 'px'
}

// Handle pasting text as plain text
// 处理粘贴为纯文本
function handlePasteAsPlainText(element) {
	if (!element) return;
	on(element, 'paste', function(e) {
		e.preventDefault();
		let text = '';
		if (e.clipboardData || window.clipboardData) {
			text = (e.clipboardData || window.clipboardData).getData('text/plain')
		}
		if (document.queryCommandSupported('insertText')) {
			document.execCommand('insertText', false, text)
		} else {
			const selection = window.getSelection();
			if (selection.rangeCount) {
				const range = selection.getRangeAt(0);
				range.deleteContents();
				const textNode = document.createTextNode(text);
				range.insertNode(textNode);
				range.setStartAfter(textNode);
				range.setEndAfter(textNode);
				selection.removeAllRanges();
				selection.addRange(range)
			}
		}
	})
}

// Setup input placeholder functionality
// 设置输入框占位符功能
export function setupInputPlaceholder() {
	const input = $('.input-message-input');
	const placeholder = $('.input-field-placeholder');
	if (!input || !placeholder) return;

	function checkEmpty() {
		const html = input.innerHTML.replace(/<br\s*\/?>(\s*)?/gi, '').replace(/&nbsp;/g, '').replace(/\u200B/g, '').trim();
		if (html === '') {
			placeholder.style.opacity = '1'
		} else {
			placeholder.style.opacity = '0'
		}
		autoGrowInput()
	}
	on(input, 'input', checkEmpty);
	on(input, 'blur', checkEmpty);
	on(input, 'focus', checkEmpty);
	handlePasteAsPlainText(input);
	checkEmpty();
	autoGrowInput();
	updateChatInputStyle()
}
