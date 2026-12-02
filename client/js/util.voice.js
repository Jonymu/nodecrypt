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
	try {
		const mime = pickMime();
		recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
	} catch (error) {
		stopStream();
		if (window.addSystemMsg) window.addSystemMsg(t('voice.unsupported', '当前浏览器不支持录音'));
		return;
	}
	chunks = [];
	startedAt = Date.now();
	recorder.ondataavailable = (event) => {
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
	const mime = (recorder && recorder.mimeType) || 'audio/webm';
	recorder = null;
	stopStream();
	if (tickTimer) {
		clearInterval(tickTimer);
		tickTimer = null;
	}
	showBar(false);
	const parts = chunks;
	chunks = [];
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
	if (!recorder) return;
	if (!send) {
		// 取消：丢掉已经录到的数据
		chunks = [];
		const rec = recorder;
		recorder = null;
		try { rec.stop(); } catch (error) { /* ignore */ }
		if (tickTimer) clearInterval(tickTimer);
		tickTimer = null;
		stopStream();
		showBar(false);
		return;
	}
	try {
		recorder.stop();
	} catch (error) {
		recorder = null;
		stopStream();
		showBar(false);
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
