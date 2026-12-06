import { generateClientId, encryptMessage, decryptMessage, logEvent, isString, isObject, getTime } from './utils.js';
import { handleSfu } from './sfu.js';
import { handleUnfurl } from './unfurl.js';
import { trackKind, monthlyLimitBytes, monthOf, bytesForMs, liveBytes, settleExpired } from './sfu-budget.mjs';
import { monthRange, realtimeBytes } from './sfu-billing.mjs';
import { kvaultStatus, handleKvaultUpload } from './kvault.js';
import { historyStatus, handleHistory } from './history.js';
import { handleAuth, requireUser } from './auth.js';
import { handleChats } from './chats.js';
import { handleFiles } from './files.js';
import { handleUsers } from './users.js';
import { areFriends, handleFriends } from './friends.js';

const MAX_PUBLIC_ROOMS = 200;
const PUBLIC_ROOM_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });
}

// SFU 控制面：会话创建/订阅前先问 DO 预算，订阅/关闭后记录轨道时长
// SFU control plane: ask the DO for budget, then account subscribed track-seconds
async function sfuDo(env, path, init) {
  const id = env.CHAT_ROOM.idFromName('skylark-room');
  return env.CHAT_ROOM.get(id).fetch('https://skylark.internal' + path, init);
}

async function handleSfuRequest(request, env, url) {
  const limit = monthlyLimitBytes(env.SFU_MONTHLY_LIMIT_GB);
  const limitHeader = limit == null ? '' : String(limit);
  const baseHeaders = { 'x-limit-bytes': limitHeader };

  if (url.pathname === '/api/sfu/usage' && request.method === 'GET') {
    return sfuDo(env, '/internal/sfu-usage', { headers: baseHeaders });
  }

  if (url.pathname === '/api/sfu/session' && request.method === 'POST') {
    const denied = await sfuDo(env, '/internal/sfu-gate?mode=session', {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'x-client-ip': request.headers.get('CF-Connecting-IP') || 'unknown'
      }
    });
    if (!denied.ok) return denied;
    return handleSfu(request, env, url);
  }

  const isSubscribe = /^\/api\/sfu\/session\/[^/]+\/subscribe$/.test(url.pathname);
  if (isSubscribe && request.method === 'POST') {
    const denied = await sfuDo(env, '/internal/sfu-gate?mode=budget', {
      method: 'POST',
      headers: baseHeaders
    });
    if (!denied.ok) return denied;

    const response = await handleSfu(request, env, url);
    if (response.ok) {
      let data = null;
      try {
        data = await response.clone().json();
      } catch (error) {
        data = null;
      }
      const tracks = ((data && data.results) || [])
        .filter((track) => track && track.mid)
        .map((track) => ({ mid: String(track.mid), kind: trackKind(track.trackName) }));
      if (tracks.length > 0) {
        await sfuDo(env, '/internal/sfu-usage', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'add', tracks })
        }).catch(() => null);
      }
    }
    return response;
  }

  const isClose = /^\/api\/sfu\/session\/[^/]+\/close$/.test(url.pathname);
  if (isClose && request.method === 'POST') {
    // 必须在 handleSfu 消费 body 之前克隆
    let body = null;
    try {
      body = await request.clone().json();
    } catch (error) {
      body = null;
    }
    const response = await handleSfu(request, env, url);
    if (response.ok) {
      const mids = body && Array.isArray(body.mids) ? body.mids.filter(Boolean).map(String) : [];
      if (mids.length > 0) {
        await sfuDo(env, '/internal/sfu-usage', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'close', mids })
        }).catch(() => null);
      }
    }
    return response;
  }

  return handleSfu(request, env, url);
}

async function syncRealtimeBilling(env) {
  const accountId = env.CF_ACCOUNT_ID;
  const token = env.CF_API_TOKEN;
  if (!accountId || !token) return;

  const now = Date.now();
  const { from, to } = monthRange(now);
  const match = env.CF_REALTIME_METRIC_MATCH || 'realtime';
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/billable/usage?from=${from}&to=${to}`;
  try {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) {
      console.error('[sfu-billing] http ' + response.status);
      return;
    }
    const data = await response.json();
    if (!data || !Array.isArray(data.result)) {
      console.error('[sfu-billing] unexpected response');
      return;
    }
    const usage = realtimeBytes(data.result, match);
    await sfuDo(env, '/internal/sfu-billing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        month: monthOf(now),
        bytes: usage.bytes,
        matched: usage.matched,
        fetchedAt: now
      })
    });
  } catch (error) {
    console.error('[sfu-billing] failed', error && (error.stack || error.message));
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 处理 WebSocket：/api/secret/ws 由 DO 鉴权并转发；其余走旧房间模式
    const upgradeHeader = request.headers.get('Upgrade');
    if (upgradeHeader && upgradeHeader === 'websocket') {
      const id = env.CHAT_ROOM.idFromName('skylark-room');
      const stub = env.CHAT_ROOM.get(id);
      return stub.fetch(request);
    }

    // 公开房间目录（存在同一个 Durable Object 的 storage 里）
    if (url.pathname === '/api/rooms' || url.pathname.startsWith('/api/rooms/')) {
      const id = env.CHAT_ROOM.idFromName('skylark-room');
      return env.CHAT_ROOM.get(id).fetch(request);
    }

    // 链接预览：抓取目标网页的 OpenGraph 信息
    if (url.pathname === '/api/unfurl') {
      return handleUnfurl(request);
    }

    // 账号：注册 / 登录 / 会话
    if (url.pathname.startsWith('/api/auth/')) {
      return handleAuth(request, env, url);
    }

    // 文件上传/下载（需要登录）
    if (url.pathname === '/api/files' || url.pathname.startsWith('/api/files/')) {
      const user = await requireUser(request, env);
      if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
      return handleFiles(request, env, url, user);
    }

    // 用户搜索 / 资料（需要登录）
    if (url.pathname === '/api/users/search' || url.pathname === '/api/users/me') {
      const user = await requireUser(request, env);
      if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
      return handleUsers(request, env, url, user);
    }

    // 好友关系（需要登录）
    if (url.pathname === '/api/friends' || url.pathname.startsWith('/api/friends/')) {
      const user = await requireUser(request, env);
      if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
      return handleFriends(request, env, url, user);
    }

    // 会话 / 群 / 消息（需要登录）
    if (url.pathname === '/api/chats' || url.pathname.startsWith('/api/chats/')) {
      const user = await requireUser(request, env);
      if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
      return handleChats(request, env, url, user);
    }

    // 云端聊天记录（D1）：客户端加密后存取
    if (url.pathname === '/api/history/status') {
      return jsonResponse(historyStatus(env));
    }
    if (url.pathname === '/api/history') {
      return handleHistory(request, env);
    }

    // K-Vault 文件上传：token 只在 Worker，文件按原样保存
    if (url.pathname === '/api/kvault/status') {
      return jsonResponse(kvaultStatus(env));
    }
    if (url.pathname === '/api/kvault/upload') {
      if (request.method !== 'POST') return jsonResponse({ error: 'method not allowed' }, 405);
      return handleKvaultUpload(request, env);
    }

    // SFU 代理：只转发 SFU 控制面（SDP/会话），媒体不经过 Worker
    if (url.pathname.startsWith('/api/sfu/')) {
      return handleSfuRequest(request, env, url);
    }

    // 处理API请求
    if (url.pathname.startsWith('/api/')) {
      // ...API 逻辑...
      return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
    }

    // 其余全部交给 ASSETS 处理（自动支持 hash 文件名和 SPA fallback）
    return env.ASSETS.fetch(request);
  },

  // 每天校准一次 Cloudflare 账单里的 Realtime 用量（未配置 token 时直接跳过）
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(syncRealtimeBilling(env));
  }
};

export class ChatRoom {  constructor(state, env) {
    this.state = state;
    this.env = env;
    
    // Use objects like original server.js instead of Maps
    this.clients = {};
    this.channels = {};
    this.secretSockets = {};
    this.chatSockets = {};
    this.sfuReady = null;
    this.sfuUsage = null;
    this.sfuLive = null;
    this.sfuBilling = null;
    
    this.config = {
      seenTimeout: 60000,
      debug: false
    };
    
    // Initialize RSA key pair
    this.initRSAKeyPair();
  }

  async initRSAKeyPair() {
    try {
      let stored = await this.state.storage.get('rsaKeyPair');
      if (!stored) {
        console.log('Generating new RSA keypair...');
          const keyPair = await crypto.subtle.generateKey(
          {
            name: 'RSASSA-PKCS1-v1_5',
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: 'SHA-256'
          },
          true,
          ['sign', 'verify']
        );

        // 并行导出公钥和私钥以提高性能
        const [publicKeyBuffer, privateKeyBuffer] = await Promise.all([
          crypto.subtle.exportKey('spki', keyPair.publicKey),
          crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
        ]);
        
        stored = {
          rsaPublic: btoa(String.fromCharCode(...new Uint8Array(publicKeyBuffer))),
          rsaPrivateData: Array.from(new Uint8Array(privateKeyBuffer)),
          createdAt: Date.now() // 记录密钥创建时间，用于后续判断是否需要轮换
        };
        
        await this.state.storage.put('rsaKeyPair', stored);
        console.log('RSA key pair generated and stored');
      }
      
      // Reconstruct the private key
      if (stored.rsaPrivateData) {
        const privateKeyBuffer = new Uint8Array(stored.rsaPrivateData);
        
        stored.rsaPrivate = await crypto.subtle.importKey(
          'pkcs8',
          privateKeyBuffer,
          {
            name: 'RSASSA-PKCS1-v1_5',
            hash: 'SHA-256'
          },
          false,
          ['sign']
        );      }
        this.keyPair = stored;
      
      // 检查密钥是否需要轮换（如果已创建超过24小时）
      if (stored.createdAt && (Date.now() - stored.createdAt > 24 * 60 * 60 * 1000)) {
        // 如果没有任何客户端，则执行密钥轮换
        if (Object.keys(this.clients).length === 0) {
          console.log('密钥已使用24小时，进行轮换...');
          await this.state.storage.delete('rsaKeyPair');
          this.keyPair = null;
          await this.initRSAKeyPair();
        } else {
          // 否则标记需要在客户端全部断开后进行轮换
          await this.state.storage.put('pendingKeyRotation', true);
        }
      }
    } catch (error) {
      console.error('Error initializing RSA key pair:', error);
      throw error;
    }
  }

  // 公开房间目录：只存房间名、描述、是否需要密码和校验用的 token
  // Public room directory: name, description, password flag and an owner token
  async loadPublicRooms() {
    if (this.publicRooms) return this.publicRooms;
    try {
      const stored = await this.state.storage.get('publicRooms');
      this.publicRooms = isObject(stored) ? stored : {};
    } catch (error) {
      this.publicRooms = {};
    }
    return this.publicRooms;
  }

  async savePublicRooms() {
    const rooms = this.publicRooms || {};
    const now = Date.now();
    Object.keys(rooms).forEach((key) => {
      if (!rooms[key] || (now - (rooms[key].updatedAt || 0)) > PUBLIC_ROOM_TTL_MS) delete rooms[key];
    });
    const left = Object.keys(rooms);
    if (left.length > MAX_PUBLIC_ROOMS) {
      left.sort((a, b) => (rooms[a].updatedAt || 0) - (rooms[b].updatedAt || 0));
      left.slice(0, left.length - MAX_PUBLIC_ROOMS).forEach((key) => { delete rooms[key]; });
    }
    try {
      await this.state.storage.put('publicRooms', rooms);
    } catch (error) {
      logEvent('save-public-rooms', error, 'error');
    }
  }

  // 房间在服务器里是按 sha256(房间名) 分频道的，用同样的算法数一下在线人数
  // Channels are keyed by sha256(room name); reuse that to report live members
  async channelMemberCount(name) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(name)));
      const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      const list = this.channels[hash];
      return Array.isArray(list) ? list.length : 0;
    } catch (error) {
      return 0;
    }
  }

  async handleApi(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/rooms') {
      return jsonResponse({ error: 'not found' }, 404);
    }
    const rooms = await this.loadPublicRooms();

    if (request.method === 'GET') {
      const list = [];
      for (const key of Object.keys(rooms)) {
        const room = rooms[key];
        if (!room || !room.name) continue;
        const members = await this.channelMemberCount(room.name);
        // 房间里没人就不列出来：目录不是「房间注册表」
        // Only list rooms that currently have people in them
        if (members <= 0) continue;
        list.push({
          name: room.name,
          description: room.description || '',
          hasPassword: !!room.hasPassword,
          members,
          updatedAt: room.updatedAt || 0
        });
      }
      list.sort((a, b) => (b.members - a.members) || (b.updatedAt - a.updatedAt));
      return jsonResponse({ ok: true, rooms: list.slice(0, 60) });
    }

    if (request.method === 'POST') {
      let body = null;
      try {
        body = await request.json();
      } catch (error) {
        body = null;
      }
      if (!isObject(body)) return jsonResponse({ error: 'bad body' }, 400);
      const name = isString(body.name) ? body.name.trim() : '';
      const token = isString(body.token) ? body.token.trim() : '';
      if (!name || name.length > 64) return jsonResponse({ error: 'bad name' }, 400);
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return jsonResponse({ error: 'bad token' }, 400);
      const key = name.toLowerCase();
      const existing = rooms[key];
      if (existing && existing.token !== token) return jsonResponse({ error: 'forbidden' }, 403);
      const description = isString(body.description) ? body.description.trim().slice(0, 200) : '';
      rooms[key] = {
        name,
        description,
        hasPassword: !!body.hasPassword,
        token,
        createdAt: existing && existing.createdAt ? existing.createdAt : Date.now(),
        updatedAt: Date.now()
      };
      await this.savePublicRooms();
      return jsonResponse({ ok: true });
    }

    if (request.method === 'DELETE') {
      const name = (url.searchParams.get('name') || '').trim();
      const token = (url.searchParams.get('token') || '').trim();
      const key = name.toLowerCase();
      const existing = rooms[key];
      if (!existing) return jsonResponse({ ok: true });
      if (!token || existing.token !== token) return jsonResponse({ error: 'forbidden' }, 403);
      delete rooms[key];
      await this.savePublicRooms();
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: 'method not allowed' }, 405);
  }

  async loadSfuState() {
    if (!this.sfuReady) {
      this.sfuReady = (async () => {
        const usage = await this.state.storage.get('sfuUsage');
        const live = await this.state.storage.get('sfuLive');
        const billing = await this.state.storage.get('sfuBilling');
        this.sfuUsage = isObject(usage) ? usage : { month: monthOf(Date.now()), bytes: 0 };
        this.sfuLive = isObject(live) ? live : {};
        this.sfuBilling = isObject(billing) ? billing : null;
      })();
    }
    await this.sfuReady;
  }

  async persistSfuState() {
    await Promise.all([
      this.state.storage.put('sfuUsage', this.sfuUsage),
      this.state.storage.put('sfuLive', this.sfuLive)
    ]);
  }

  // 结算过期轨道并返回当前月的已用估算字节
  // Settle expired tracks and return the current month's estimated usage
  async sfuSnapshot(now) {
    await this.loadSfuState();
    const settled = settleExpired(this.sfuUsage, this.sfuLive, now);
    this.sfuUsage = settled.usage;
    this.sfuLive = settled.live;
    const estimateBytes = this.sfuUsage.bytes + liveBytes(this.sfuLive, now);
    const billing = this.sfuBilling;
    const billingFresh = isObject(billing) &&
      billing.month === this.sfuUsage.month &&
      Number(billing.matched) > 0 &&
      now - (Number(billing.fetchedAt) || 0) < 72 * 60 * 60 * 1000;
    const billingBytes = billingFresh ? Math.max(0, Number(billing.bytes) || 0) : null;
    const usedBytes = billingBytes == null ? estimateBytes : Math.max(estimateBytes, billingBytes);
    if (settled.changed) await this.persistSfuState();
    return {
      month: this.sfuUsage.month,
      estimateBytes,
      billingBytes,
      billingFetchedAt: billingFresh ? billing.fetchedAt : null,
      source: billingBytes == null ? 'estimate' : 'billing',
      usedBytes,
      liveTracks: Object.keys(this.sfuLive).length
    };
  }

  // 会话创建限流：10 次 / 分钟 / IP
  async consumeSfuIpQuota(request) {
    const ip = request.headers.get('x-client-ip') || 'unknown';
    const now = Date.now();
    const WINDOW_MS = 60 * 1000;
    const LIMIT = 10;

    let quota = await this.state.storage.get('sfuQuota');
    if (!isObject(quota)) quota = {};

    for (const key of Object.keys(quota)) {
      if (now - (quota[key].start || 0) > WINDOW_MS * 2) delete quota[key];
    }
    const keys = Object.keys(quota);
    if (keys.length > 500) {
      keys.sort((a, b) => (quota[a].start || 0) - (quota[b].start || 0));
      keys.slice(0, keys.length - 250).forEach((key) => delete quota[key]);
    }

    const entry = quota[ip];
    if (!entry || now - entry.start >= WINDOW_MS) {
      quota[ip] = { start: now, count: 1 };
    } else if (entry.count >= LIMIT) {
      await this.state.storage.put('sfuQuota', quota);
      return jsonResponse({ error: 'too many SFU sessions, try again later' }, 429);
    } else {
      entry.count += 1;
    }

    await this.state.storage.put('sfuQuota', quota);
    return null;
  }

  async handleSfuGate(request) {
    const url = new URL(request.url);
    if (url.searchParams.get('mode') === 'session') {
      const denied = await this.consumeSfuIpQuota(request);
      if (denied) return denied;
    }

    const limitBytes = Number(request.headers.get('x-limit-bytes')) || 0;
    const snapshot = await this.sfuSnapshot(Date.now());
    if (limitBytes > 0 && snapshot.usedBytes >= limitBytes) {
      return jsonResponse({
        error: 'sfu monthly budget exhausted',
        ...snapshot,
        limitBytes
      }, 503);
    }
    return jsonResponse({ ok: true, ...snapshot, limitBytes: limitBytes || null });
  }

  // 保存 Cloudflare 账单校准值（由每日 cron 写入）
  async handleSfuBilling(request) {
    let body = null;
    try {
      body = await request.json();
    } catch (error) {
      body = null;
    }
    if (!isObject(body) || typeof body.bytes !== 'number' || !isString(body.month)) {
      return jsonResponse({ error: 'bad body' }, 400);
    }

    await this.loadSfuState();
    this.sfuBilling = {
      month: body.month,
      bytes: Math.max(0, Math.round(body.bytes)),
      matched: Math.max(0, Math.round(Number(body.matched) || 0)),
      fetchedAt: Number(body.fetchedAt) || Date.now()
    };
    await this.state.storage.put('sfuBilling', this.sfuBilling);
    return jsonResponse({ ok: true });
  }

  async handleSfuUsage(request) {
    const now = Date.now();
    const limitBytes = Number(request.headers.get('x-limit-bytes')) || 0;

    if (request.method === 'GET') {
      const snapshot = await this.sfuSnapshot(now);
      return jsonResponse({ ok: true, ...snapshot, limitBytes: limitBytes || null });
    }

    let body = null;
    try {
      body = await request.json();
    } catch (error) {
      body = null;
    }
    if (!isObject(body)) return jsonResponse({ error: 'bad body' }, 400);

    await this.loadSfuState();
    const settled = settleExpired(this.sfuUsage, this.sfuLive, now);
    this.sfuUsage = settled.usage;
    this.sfuLive = settled.live;

    if (body.action === 'add' && Array.isArray(body.tracks)) {
      for (const track of body.tracks) {
        if (!track || !track.mid) continue;
        this.sfuLive[String(track.mid)] = {
          kind: track.kind === 'video' ? 'video' : 'audio',
          startedAt: now
        };
      }
      const mids = Object.keys(this.sfuLive);
      if (mids.length > 2000) {
        mids.sort((a, b) => (this.sfuLive[a].startedAt || 0) - (this.sfuLive[b].startedAt || 0));
        mids.slice(0, mids.length - 2000).forEach((mid) => {
          const track = this.sfuLive[mid];
          this.sfuUsage.bytes += bytesForMs(track.kind, now - track.startedAt);
          delete this.sfuLive[mid];
        });
      }
    } else if (body.action === 'close' && Array.isArray(body.mids)) {
      for (const mid of body.mids) {
        const track = this.sfuLive[String(mid)];
        if (!track) continue;
        this.sfuUsage.bytes += bytesForMs(track.kind, now - track.startedAt);
        delete this.sfuLive[String(mid)];
      }
    } else {
      return jsonResponse({ error: 'bad action' }, 400);
    }

    await this.persistSfuState();
    const snapshot = await this.sfuSnapshot(now);
    return jsonResponse({ ok: true, ...snapshot, limitBytes: limitBytes || null });
  }

  // 普通消息实时推送：每个用户可以有多个在线 socket
  handleChatSession(connection, uid) {
    connection.accept();
    if (!this.chatSockets[uid]) this.chatSockets[uid] = new Set();
    this.chatSockets[uid].add(connection);
    connection.addEventListener('message', (event) => {
      if (event.data === 'ping') {
        try { connection.send('pong'); } catch (error) { /* ignore */ }
      }
    });
    connection.addEventListener('close', () => {
      const set = this.chatSockets[uid];
      if (set) {
        set.delete(connection);
        if (!set.size) delete this.chatSockets[uid];
      }
    });
  }

  async handlePush(request) {
    const body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.userIds) || !isObject(body.payload)) {
      return jsonResponse({ error: 'bad body' }, 400);
    }
    const payload = JSON.stringify(body.payload);
    let sent = 0;
    for (const uid of body.userIds) {
      const set = this.chatSockets[String(uid)];
      if (!set) continue;
      for (const connection of set) {
        try { connection.send(payload); sent += 1; } catch (error) { /* ignore */ }
      }
    }
    return jsonResponse({ ok: true, sent });
  }

  // Secret Chat 转发：只做在线转发，不落库、不持久化
  // Secret Chat relay: online forwarding only, nothing is stored
  handleSecretSession(connection, uid, handle, name) {
    connection.accept();
    if (!this.secretSockets[uid]) this.secretSockets[uid] = new Set();
    this.secretSockets[uid].add(connection);

    const send = (payload) => {
      try { connection.send(JSON.stringify(payload)); } catch (error) { /* ignore */ }
    };

    connection.addEventListener('message', async (event) => {
      if (typeof event.data !== 'string' || event.data.length > 128 * 1024) return;
      let data = null;
      try { data = JSON.parse(event.data); } catch (error) { return; }
      if (!data || typeof data.type !== 'string') return;
      if (data.type === 'ping') { send({ type: 'pong' }); return; }

      const to = String(data.to || '');
      if (!to || to === uid) return;

      // 语音/视频通话要求双方已是好友（服务端兜底，前端也会提示）
      if (data.type.startsWith('call-')) {
        let allowed = false;
        try { allowed = await areFriends(this.env, uid, to); } catch (error) { allowed = false; }
        if (!allowed) {
          send({ type: 'call-error', code: 'friend_required' });
          return;
        }
      }

      const envelope = { ...data, from: uid, fromHandle: handle, fromName: name };
      const targets = this.secretSockets[to];
      if (targets && targets.size > 0) {
        for (const socket of targets) {
          try { socket.send(JSON.stringify(envelope)); } catch (error) { /* ignore */ }
        }
      } else if (data.type === 'offer' || data.type === 'message') {
        send({ type: 'error', code: 'offline', sessionId: data.sessionId || null });
      } else if (data.type.startsWith('call-')) {
        send({ type: 'call-error', code: 'offline' });
      }
    });

    connection.addEventListener('close', () => {
      const set = this.secretSockets[uid];
      if (set) {
        set.delete(connection);
        if (!set.size) delete this.secretSockets[uid];
      }
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/api/secret/ws') {
      const user = await requireUser(request, this.env);
      if (!user) return new Response('unauthorized', { status: 401 });
      const webSocketPair = new WebSocketPair();
      const [client, server] = Object.values(webSocketPair);
      this.handleSecretSession(server, user.id, user.handle, user.display_name);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/api/chat/ws') {
      const user = await requireUser(request, this.env);
      if (!user) return new Response('unauthorized', { status: 401 });
      const webSocketPair = new WebSocketPair();
      const [client, server] = Object.values(webSocketPair);
      this.handleChatSession(server, user.id);
      return new Response(null, { status: 101, webSocket: client });
    }

    // Check for WebSocket upgrade
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader !== 'websocket') {
      const url = new URL(request.url);
      // Worker 内部调用（外部无法直接访问这些路径）：预算门禁与用量记账
      if (url.pathname === '/internal/sfu-gate') {
        return this.handleSfuGate(request);
      }
      if (url.pathname === '/internal/sfu-usage') {
        return this.handleSfuUsage(request);
      }
      if (url.pathname === '/internal/sfu-billing') {
        return this.handleSfuBilling(request);
      }
      if (url.pathname === '/internal/push') {
        return this.handlePush(request);
      }
      // 非 WebSocket 请求：公开房间目录的 HTTP 接口
      return this.handleApi(request);
    }

    // Ensure RSA keys are initialized
    if (!this.keyPair) {
      await this.initRSAKeyPair();
    }

    const webSocketPair = new WebSocketPair();
    const [client, server] = Object.values(webSocketPair);

    // Accept the WebSocket connection
    this.handleSession(server);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }  // WebSocket connection event handler
  async handleSession(connection) {    connection.accept();

    // 清理旧连接
    await this.cleanupOldConnections();

    const clientId = generateClientId();

    if (!clientId || this.clients[clientId]) {
      this.closeConnection(connection);
      return;
    }

    logEvent('connection', clientId, 'debug');    // Store client information
    this.clients[clientId] = {
      connection: connection,
      seen: getTime(),
      key: null,
      shared: null,
      channel: null
    };

    // Send RSA public key
    try {
      logEvent('sending-public-key', clientId, 'debug');
      this.sendMessage(connection, JSON.stringify({
        type: 'server-key',
        key: this.keyPair.rsaPublic
      }));
    } catch (error) {
      logEvent('sending-public-key', error, 'error');
    }    // Handle messages
    connection.addEventListener('message', async (event) => {
      const message = event.data;

      if (!isString(message) || !this.clients[clientId]) {
        return;
      }

      this.clients[clientId].seen = getTime();

      if (message === 'ping') {
        this.sendMessage(connection, 'pong');
        return;
      }

      logEvent('message', [clientId, message], 'debug');      // Handle key exchange
      if (!this.clients[clientId].shared && message.length < 2048) {
        try {
          // Generate ECDH key pair using P-384 curve (equivalent to secp384r1)
          const keys = await crypto.subtle.generateKey(
            {
              name: 'ECDH',
              namedCurve: 'P-384'
            },
            true,
            ['deriveBits', 'deriveKey']
          );

          const publicKeyBuffer = await crypto.subtle.exportKey('raw', keys.publicKey);
          
          // Sign the public key using PKCS1 padding (compatible with original)
          const signature = await crypto.subtle.sign(
            {
              name: 'RSASSA-PKCS1-v1_5'
            },
            this.keyPair.rsaPrivate,
            publicKeyBuffer
          );

          // Convert hex string to Uint8Array for client public key
          const clientPublicKeyHex = message;
          const clientPublicKeyBytes = new Uint8Array(clientPublicKeyHex.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
          
          // Import client's public key
          const clientPublicKey = await crypto.subtle.importKey(
            'raw',
            clientPublicKeyBytes,
            { name: 'ECDH', namedCurve: 'P-384' },
            false,
            []
          );

          // Derive shared secret bits (equivalent to computeSecret in Node.js)
          const sharedSecretBits = await crypto.subtle.deriveBits(
            {
              name: 'ECDH',
              public: clientPublicKey
            },
            keys.privateKey,
            384 // P-384 produces 48 bytes (384 bits)
          );          // Take bytes 8-40 (32 bytes) for AES-256 key
          this.clients[clientId].shared = new Uint8Array(sharedSecretBits).slice(8, 40);

          const response = Array.from(new Uint8Array(publicKeyBuffer))
            .map(b => b.toString(16).padStart(2, '0')).join('') + 
            '|' + btoa(String.fromCharCode(...new Uint8Array(signature)));
          
          this.sendMessage(connection, response);

        } catch (error) {
          logEvent('message-key', [clientId, error], 'error');
          this.closeConnection(connection);
        }

        return;
      }

      // Handle encrypted messages
      if (this.clients[clientId].shared && message.length <= (8 * 1024 * 1024)) {
        this.processEncryptedMessage(clientId, message);
      }
    });    // Handle connection close
    connection.addEventListener('close', async (event) => {
      logEvent('close', [clientId, event], 'debug');

      const channel = this.clients[clientId].channel;

      if (channel && this.channels[channel]) {
        this.channels[channel].splice(this.channels[channel].indexOf(clientId), 1);

        if (this.channels[channel].length === 0) {
          delete(this.channels[channel]);
        } else {
          try {
            const members = this.channels[channel];

            for (const member of members) {
              const client = this.clients[member];              if (this.isClientInChannel(client, channel)) {
                this.sendMessage(client.connection, encryptMessage({
                  a: 'l',
                  p: members.filter((value) => {
                    return (value !== member ? true : false);
                  }),
                  s: member
                }, client.shared));
              }
            }

          } catch (error) {
            logEvent('close-list', [clientId, error], 'error');
          }
        }
      }

      if (this.clients[clientId]) {
        delete(this.clients[clientId]);
      }
    });
  }
  // Process encrypted messages
  processEncryptedMessage(clientId, message) {
    let decrypted = null;

    try {
      decrypted = decryptMessage(message, this.clients[clientId].shared);

      logEvent('message-decrypted', [clientId, decrypted], 'debug');

      if (!isObject(decrypted) || !isString(decrypted.a)) {
        return;
      }

      const action = decrypted.a;

      if (action === 'j') {
        this.handleJoinChannel(clientId, decrypted);
      } else if (action === 'c') {
        this.handleClientMessage(clientId, decrypted);
      } else if (action === 'w') {
        this.handleChannelMessage(clientId, decrypted);
      }

    } catch (error) {
      logEvent('process-encrypted-message', [clientId, error], 'error');
    } finally {
      decrypted = null;
    }
  }
  // Handle channel join requests
  handleJoinChannel(clientId, decrypted) {
    if (!isString(decrypted.p) || this.clients[clientId].channel) {
      return;
    }

    try {
      const channel = decrypted.p;

      this.clients[clientId].channel = channel;

      if (!this.channels[channel]) {
        this.channels[channel] = [clientId];
      } else {
        this.channels[channel].push(clientId);
      }

      this.broadcastMemberList(channel);

    } catch (error) {
      logEvent('message-join', [clientId, error], 'error');
    }
  }
  // Handle client messages
  handleClientMessage(clientId, decrypted) {
    if (!isString(decrypted.p) || !isString(decrypted.c) || !this.clients[clientId].channel) {
      return;
    }

    try {
      const channel = this.clients[clientId].channel;
      const targetClient = this.clients[decrypted.c];

      if (this.isClientInChannel(targetClient, channel)) {
        const messageObj = {
          a: 'c',
          p: decrypted.p,
          c: clientId
        };

        const encrypted = encryptMessage(messageObj, targetClient.shared);
        this.sendMessage(targetClient.connection, encrypted);

        messageObj.p = null;
      }

    } catch (error) {
      logEvent('message-client', [clientId, error], 'error');
    }
  }  // Handle channel messages
  handleChannelMessage(clientId, decrypted) {
    if (!isObject(decrypted.p) || !this.clients[clientId].channel) {
      return;
    }
    
    try {
      const channel = this.clients[clientId].channel;
      // 过滤有效的目标成员
      const validMembers = Object.keys(decrypted.p).filter(member => {
        const targetClient = this.clients[member];
        return isString(decrypted.p[member]) && this.isClientInChannel(targetClient, channel);
      });

      // 处理所有有效的目标成员
      for (const member of validMembers) {
        const targetClient = this.clients[member];
        const messageObj = {
          a: 'c',
          p: decrypted.p[member],
          c: clientId
        };        const encrypted = encryptMessage(messageObj, targetClient.shared);
        this.sendMessage(targetClient.connection, encrypted);

        messageObj.p = null;
      }

    } catch (error) {
      logEvent('message-channel', [clientId, error], 'error');
    }
  }
  // Broadcast member list to channel
  broadcastMemberList(channel) {
    try {
      const members = this.channels[channel];

      for (const member of members) {
        const client = this.clients[member];

        if (this.isClientInChannel(client, channel)) {
          const messageObj = {
            a: 'l',
            p: members.filter((value) => {
              return (value !== member ? true : false);
            }),
            s: member
          };

          const encrypted = encryptMessage(messageObj, client.shared);
          this.sendMessage(client.connection, encrypted);

          messageObj.p = null;
        }
      }
    } catch (error) {
      logEvent('broadcast-member-list', error, 'error');
    }
  }  // Check if client is in channel
  isClientInChannel(client, channel) {
    return (
      client &&
      client.connection &&
      client.shared &&
      client.channel &&
      client.channel === channel ?
      true :
      false
    );
  }
  // Send message helper
  sendMessage(connection, message) {
    try {
      // In Cloudflare Workers, WebSocket.READY_STATE_OPEN is 1
      if (connection.readyState === 1) {
        connection.send(message);
      }
    } catch (error) {
      logEvent('sendMessage', error, 'error');
    }
  }  // Close connection helper
  closeConnection(connection) {
    try {
      connection.close();    } catch (error) {
      logEvent('closeConnection', error, 'error');
    }
  }
  
  // 连接清理方法
  async cleanupOldConnections() {
    const seenThreshold = getTime() - this.config.seenTimeout;
    const clientsToRemove = [];

    // 先收集需要移除的客户端，避免在迭代时修改对象
    for (const clientId in this.clients) {
      if (this.clients[clientId].seen < seenThreshold) {
        clientsToRemove.push(clientId);
      }
    }

    // 然后一次性移除所有过期客户端
    for (const clientId of clientsToRemove) {
      try {
        logEvent('connection-seen', clientId, 'debug');
        this.clients[clientId].connection.close();
        delete this.clients[clientId];
      } catch (error) {
        logEvent('connection-seen', error, 'error');      }
    }
    
    // 如果没有任何客户端和房间，检查是否需要轮换密钥
    if (Object.keys(this.clients).length === 0 && Object.keys(this.channels).length === 0) {
      const pendingRotation = await this.state.storage.get('pendingKeyRotation');
      if (pendingRotation) {
        console.log('没有活跃客户端或房间，执行密钥轮换...');
        await this.state.storage.delete('rsaKeyPair');        await this.state.storage.delete('pendingKeyRotation');
        this.keyPair = null;
        await this.initRSAKeyPair();
      }
    }
    
    return clientsToRemove.length; // 返回清理的连接数量
  }
}
