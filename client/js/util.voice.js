// 语音消息：点麦克风开始录音，再点一下发送
// Voice messages: tap the mic to record, tap again to send

import { $, $id, on } from './util.dom.js';
import { t } from './util.i18n.js';
import { composerExtras } from './util.composer.js';

const MAX_SECONDS = 120;
const MIN_SECONDS = 0.6;

let onSendCb = null;
let recorder = null;
let stream = null;
let chunks = [];
let startedAt = 0;
let tickTimer = null;
let barEl = null;
let sending = false;
// 这段录音是不是要丢掉：点「取消」时置位，stop() 之后就不会再发出去
// Marks the current take as discarded so it is never sent after stop()
let discarding = false;
let recorderMime = '';

function pickMime() {
	const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
	for (const type of candidates) {
		try {
			if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) return type;
		} catch (error) { /* ignore */ }
	}
	return '';
}

function formatDuration(seconds) {
	const total = Math.max(0, Math.round(seconds || 0));
	const m = Math.floor(total / 60);
	const s = total % 60;
	return m + ':' + String(s).padStart(2, '0');
}

function ensureBar() {
	if (barEl && document.body.contains(barEl)) return barEl;
	const host = composerExtras();
	if (!host) return null;
	barEl = document.createElement('div');
	barEl.className = 'voice-bar';
	barEl.id = 'voice-bar';
	barEl.hidden = true;
	barEl.innerHTML = `
		<span class="voice-dot"></span>
		<span class="voice-timer" id="voice-timer">0:00</span>
		<span class="voice-hint" id="voice-hint"></span>
		<button type="button" class="voice-btn voice-cancel" id="voice-cancel"></button>
		<button type="button" class="voice-btn voice-send" id="voice-send"></button>`;
	host.appendChild(barEl);
	barEl.querySelector('#voice-cancel').addEventListener('click', () => cancelRecording());
	barEl.querySelector('#voice-send').addEventListener('click', () => finishRecording(true));
	return barEl;
}

function localizeBar() {
	const bar = ensureBar();
	if (!bar) return;
	bar.querySelector('#voice-hint').textContent = t('voice.recording', '正在录音…');
	bar.querySelector('#voice-cancel').textContent = t('ui.cancel', '取消');
	bar.querySelector('#voice-send').textContent = t('voice.send', '发送');
	const btn = $id('chat-voice-btn');
	if (btn) {
		btn.title = t('voice.start', '发送语音消息');
		btn.setAttribute('aria-label', btn.title);
	}
}

function updateTimer() {
	const bar = ensureBar();
	if (!bar) return;
	const seconds = (Date.now() - startedAt) / 1000;
	const timer = bar.querySelector('#voice-timer');
	if (timer) timer.textContent = formatDuration(seconds);
	if (seconds >= MAX_SECONDS) finishRecording(true);
}

function showBar(show) {
	const bar = ensureBar();
	if (bar) bar.hidden = !show;
	const btn = $id('chat-voice-btn');
	if (btn) btn.classList.toggle('is-recording', !!show);
}

async function startRecording() {
	if (sending || recorder) return;
	if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
		if (window.addSystemMsg) window.addSystemMsg(t('voice.unsupported', '当前浏览器不支持录音'));
		return;
	}
	try {
		stream = await navigator.mediaDevices.getUserMedia({ audio: true });
	} catch (error) {
		if (window.addSystemMsg) window.addSystemMsg(t('voice.permission', '需要麦克风权限才能发语音'));
		return;
	}
	const mime = pickMime();
	try {
		recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
	} catch (error) {
		stopStream();
		if (window.addSystemMsg) window.addSystemMsg(t('voice.unsupported', '当前浏览器不支持录音'));
		return;
	}
	chunks = [];
	discarding = false;
	recorderMime = mime || 'audio/webm';
	startedAt = Date.now();
	recorder.ondataavailable = (event) => {
		// 已经点了取消：丢掉 stop() 时补发的最后一段数据
		// Cancelled: drop the trailing chunk that stop() still delivers
		if (discarding) return;
		if (event.data && event.data.size) chunks.push(event.data);
	};
	recorder.onstop = () => { handleStopped(); };
	recorder.start(200);
	localizeBar();
	showBar(true);
	tickTimer = setInterval(updateTimer, 200);
	updateTimer();
}

function stopStream() {
	if (stream) {
		stream.getTracks().forEach((track) => {
			try { track.stop(); } catch (error) { /* ignore */ }
		});
	}
	stream = null;
}

function handleStopped() {
	const duration = (Date.now() - startedAt) / 1000;
	const mime = recorderMime || 'audio/webm';
	const cancelled = discarding;
	recorder = null;
	discarding = false;
	stopStream();
	if (tickTimer) {
		clearInterval(tickTimer);
		tickTimer = null;
	}
	showBar(false);
	const parts = cancelled ? [] : chunks;
	chunks = [];
	if (cancelled) return;
	if (!parts.length) return;
	const blob = new Blob(parts, { type: mime });
	if (blob.size < 800 || duration < MIN_SECONDS) {
		if (window.addSystemMsg) window.addSystemMsg(t('voice.too_short', '太短了，说久一点再发送'));
		return;
	}
	const reader = new FileReader();
	reader.onload = () => {
		const dataUrl = String(reader.result || '');
		if (!dataUrl) return;
		if (typeof onSendCb === 'function') {
			onSendCb({ dataUrl, duration: Math.round(duration), mime });
		}
	};
	reader.readAsDataURL(blob);
}

function finishRecording(send) {
	const rec = recorder;
	if (!rec) return;
	if (!send) {
		// 取消：标记丢弃，再走正常的 stop 流程清理界面和麦克风
		// Cancel: mark as discarded, then let the normal stop path clean up
		discarding = true;
		if (tickTimer) {
			clearInterval(tickTimer);
			tickTimer = null;
		}
		try {
			if (rec.state !== 'inactive') rec.stop();
			else handleStopped();
		} catch (error) {
			handleStopped();
		}
		return;
	}
	try {
		if (rec.state !== 'inactive') rec.stop();
		else handleStopped();
	} catch (error) {
		handleStopped();
	}
}

function cancelRecording() {
	finishRecording(false);
}

export function setupVoiceRecorder(onSend) {
	onSendCb = onSend || null;
	const btn = $id('chat-voice-btn');
	if (!btn) return;
	localizeBar();
	btn.addEventListener('click', (event) => {
		event.preventDefault();
		event.stopPropagation();
		if (recorder) finishRecording(true);
		else startRecording();
	});
	window.addEventListener('languageChange', localizeBar);
}

export function isRecording() {
	return !!recorder;
}
