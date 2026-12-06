# NodeCrypt

**An open-source end-to-end encrypted chat room** — the server only relays ciphertext and never sees your messages. This project is built for **self-hosting and personal use**, so the deployer is trusted; see "Threat Model" below.

> **Migration in progress**: moving from room-based chat to accounts (unique ID + password, free-form names, groups, server-stored messages). Account mode is now the home page: [/](https://chat.120985.xyz/); 1:1 Secret Chat (no server storage) is available. The old room mode is temporarily at [/room](https://chat.120985.xyz/), removed after the switch.

**[Live demo](https://chat.120985.xyz)** · [中文 README](README.md) · [ISC License](LICENSE)

## 🔗 Open Source

Based on [shuaiplus/nodecrypt](https://github.com/shuaiplus/nodecrypt) and maintained independently; the encryption scheme follows upstream. Upstream changes are not synced automatically.

## ✨ Features

- **End-to-end encryption**: messages, private chats and call signaling; the server holds no keys and stores no messages (self-hosted, deployer trusted).
- **Rooms with a password**: the password participates in key derivation; rooms with different passwords cannot read each other.
- **Private chat**: its own thread, invisible to the rest of the room, stored locally.
- **Voice / video calls**: 1:1 P2P; 3–6 participants via SFU, falling back to mesh.
- **Rich messages and local history**: images/video/voice/files, quotes/recall/@ mentions; optional history in the browser.

## 🚀 Quick Start

### Live demo

<https://chat.120985.xyz>

### Deploy to Cloudflare Workers

One-click deploy:

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button?projectName=NodeCrypt)](https://deploy.workers.cloudflare.com/?url=https://github.com/Jonymu/nodecrypt)

Manual deploy:

```bash
npm install
npm run build    # build the frontend into dist/
npm run deploy   # deploy the Worker + static assets
```

You need Node.js 18+ and a Cloudflare account (`npx wrangler login`). Calls with 3+ participants also need two secrets for the SFU relay — see "Enabling the SFU" below. You can also use "Import from GitHub" in the Cloudflare dashboard with your own repository and get automatic deploys on every push.

### Local development

```bash
npm install
npm run build
npm run dev     # wrangler dev, http://localhost:8787 by default
```

Browsers only allow `getUserMedia` in a **secure context** (HTTPS or localhost), so develop on `localhost`.

### Docker

```bash
docker build -t nodecrypt .
docker run -d --name nodecrypt -p 80:80 nodecrypt
```

The image runs the Node signaling server in `server/server.js`; it has no SFU relay, so calls with 3+ participants use mesh, and the room directory and link previews (which need the Worker's `/api/*`) show an unavailable hint — everything else works the same. Pushes to `main` build the image automatically (you can also run `Docker Build and Push` manually from the Actions tab), so the prebuilt `ghcr.io/jonymu/nodecrypt` is available too.

## ⚙️ Configuration

Set Worker variables with `wrangler secret put NAME`; non-sensitive values can go into `[vars]` in `wrangler.toml`.

| Variable | Default | Purpose |
|---|---|---|
| `CF_REALTIME_APP_ID` / `CF_REALTIME_APP_SECRET` | unset | Cloudflare Realtime credentials; without them SFU is off and falls back to mesh |
| `SFU_MONTHLY_LIMIT_GB` | `1000` | Monthly SFU egress budget; `0` / negative / non-numeric = unlimited |
| `CF_ACCOUNT_ID` / `CF_API_TOKEN` | unset | Billing reconciliation; the token needs Billing Read only |
| `CF_REALTIME_METRIC_MATCH` | `realtime` | Keyword matching the Realtime billing metric |
| `KVAULT_URL` / `KVAULT_TOKEN` | unset | K-Vault base URL and upload token; without them attachments stay P2P |
| `KVAULT_FOLDER` | `nodecrypt` | K-Vault upload folder |
| `KVAULT_MAX_MB` | `25` | Per-file upload limit (MB) |

- Daily reconciliation cron: `17 3 * * *` (UTC), see `wrangler.toml`.
- Over budget, new SFU sessions/subscriptions return 503 and clients fall back to mesh; ongoing calls continue.

Browser-local configuration:

| Key | Default | Purpose |
|---|---|---|
| `settings` | notify/sound=false, theme=theme1, linkPreview=true | Language follows the browser |
| `nodecrypt_ice_servers` | two public STUN servers | Custom ICE/TURN; an array replaces the defaults |
| `nodecrypt_history_v1` | empty | Local history, 120 messages / ~120KB per room / 20 rooms |

Default ICE: `stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`.

## 📦 Files and history

- **Files**: with K-Vault configured, attachments are uploaded through the Worker and sent as links; files are stored as-is (plaintext) and anyone with the link can open them. Without it, the original P2P chunked transfer is used.
- **History**: enable "Cloud history backup" in settings; records are encrypted with a key derived from the room password and stored in D1. Restore only happens when local history is empty, so newer local messages are not overwritten.

Cloud history needs a D1 database (optional; without it the feature stays off):

```bash
wrangler d1 create nodecrypt
wrangler d1 execute nodecrypt --remote --file=worker/schema.sql
# put database_id into [[d1_databases]] (binding = "DB") in wrangler.toml and uncomment it
```

## 📝 Project Introduction

NodeCrypt is an end-to-end encrypted chat room built for **self-hosting and personal use**: encryption and decryption happen in the client, the server only relays ciphertext and holds no keys or messages. It protects against network observers, middleboxes and people outside the room — not against the deployer.

- Frontend: native ES modules + Vite; backend: Cloudflare Workers + Durable Objects; transport: WebSocket.

## 🔐 End-to-End Encryption Architecture

> **Trust model**: built for self-hosting and personal use; the deployer is trusted. We do not claim protection against a malicious deployer — that cannot be achieved while the browser client is served by the same server.

### Core Principles

- **Blind relay**: an honest server only forwards ciphertext and never parses or stores message content
- **No stored messages**: messages never reach a database; only the public room directory (name, description, password flag) and the server key pair live in Durable Object storage
- **End-to-end encryption**: messages, private chats and call signaling are encrypted between clients; the server and network middleboxes cannot read plaintext (with a trusted deployer, see "Threat Model")
- **No history to recover**: the server stores no ciphertext, so newcomers cannot read earlier messages; local history is plaintext and readable if the device is taken
- **Anonymous**: no real identity required, temporary anonymous chat is supported

### Privacy Protection

- **Live member list**: the online list is fully transparent and every join or leave is announced to all members in real time
- **No history for newcomers**: the server keeps no messages, so a new member cannot see earlier chat
- **Encrypted private chat**: clicking an avatar starts an end-to-end encrypted 1:1 conversation invisible to the rest of the room
- **Two opt-in exceptions**: publishing a room to the home page stores its name and description on the server (messages stay encrypted); enabling link previews makes this server fetch a URL's title and cover image once. Both can be turned off at any time.

### Room Password Mechanism

The room password acts as a **key derivation factor**: `Final Shared Key = ECDH_Shared_Key XOR SHA256(Room Password)`

- **Password isolation**: rooms with different passwords cannot decrypt each other's messages
- **Server blind spot**: the server never learns the password, but it still puts you into the same-named channel; a wrong password shows up as a failed handshake, not as a refused join
- **The password is the safety margin**: it goes through one SHA-256 and is XORed with the ECDH result, with no PBKDF2/Argon2-style slow KDF. An empty or weak password buys nothing against a malicious server

### Three-Layer Security

**Layer 1 — RSA-2048 server key pair**: the server generates an RSA-2048 key pair, keeps it in Durable Object storage and rotates it on a 24-hour rhythm while idle. It only signs the server-side ECDH public key; the key and signature arrive over the same connection with no out-of-band check, so this layer **does not authenticate the server or stop a man in the middle**.

**Layer 2 — ECDH-P384 key agreement**: every client generates an independent P-384 key pair and establishes its own transport key with the server.

**Layer 3 — Hybrid symmetric encryption**: AES-256-CBC between client and server, ChaCha20 between clients; every message uses an independent IV and nonce. Neither layer carries a MAC, so integrity relies on the connection and the endpoints themselves.

### Threat Model and Trust Boundary

This project is built for **self-hosting and personal use**: the deployer is the user, so a malicious deployer is not part of the threat model. What it protects against is network observers, middleboxes, people outside the room, and a stolen device:

| Scenario | Messages | Notes |
|---|---|---|
| The server (deployer) | unreadable | the deployer is trusted; the server still sees ciphertext, the room hash, member count, message sizes and timing |
| Network middlebox | unreadable | TLS plus end-to-end encryption, unless the client itself is replaced |
| Knows the room name, no password | cannot complete the handshake | the server lets them into the channel, but key exchange fails and no message is readable |
| Other members of the room | cannot see private chats | room broadcasts are visible to members; private messages go to one peer only |
| Calls with 3+ people over SFU | **server sees audio/video** | DTLS-SRTP terminates at the SFU; chat and signaling stay end-to-end encrypted |
| Local chat history | plaintext in localStorage | readable if the device or browser profile is taken |
| Share link `?r=&p=` | character shifting only | not encryption; anyone with the link can recover the room name and password |
| Public directory / link previews | server sees room name, description, fetched URL | both are opt-in and can be turned off; message content stays encrypted |

Bottom line: this is a tool for self-hosting and personal/small-group use. The room password is a door threshold that keeps out people who know the room name; **do not treat it as protection against the deployer or host** — the browser client is served by the same server, and no protocol can remove that.

Full sequence diagram: [`docs/security/ENCRYPTION-FLOW.md`](docs/security/ENCRYPTION-FLOW.md) (Chinese).

## 📞 Voice / Video Calls

Call entry points live behind the **"+"** next to the message input: send file, voice call, video call (WebRTC).

- **1:1 and group calls**: in a two-member room the other member is called directly; with 3+ members a multi-select picker appears, or mark the call as **Open** and everyone in the room sees a "Join call" banner (mesh limit: 6 participants).
- **Explicit consent**: the callee sees an incoming-call card, and media permissions are requested only after pressing Accept.
- **Host**: the person who starts the call; when the host hangs up the whole call ends, while other members just leave.
- **Signaling**: SDP / ICE travel through the existing end-to-end encrypted channel — direct invites point-to-point, open invites as an encrypted room broadcast. Neither the server nor other members can read them.
- **Media**: 1:1 calls are direct DTLS-SRTP peer-to-peer; **from 3 participants the call switches to an SFU relay** (next section), so each client uploads exactly one stream.
- **UI**: video grid, mute, camera toggle, hang up, participant count and timer; the call can be shrunk into a floating window, and after hanging up or declining you can rejoin from the banner at the top of the page.

### 3+ participants: SFU relay

Mesh upload grows with the participant count (6 people ≈ 5 upstream streams), so the call **automatically switches to an SFU from the third participant**:

| Participants | Transport | Your upload |
|---|---|---|
| 2 | P2P mesh | 1 stream |
| 3–6 | SFU relay | 1 stream (fixed) |

The host triggers the switch and everyone follows without interruption. **Privacy boundary (important)**: an SFU terminates DTLS-SRTP, so the **server side can see the audio and video**.

| Content | 1:1 direct | 3+ (SFU relay) |
|---|---|---|
| Chat messages | end-to-end encrypted | end-to-end encrypted |
| Call signaling (SDP/ICE) | end-to-end encrypted | end-to-end encrypted |
| Media | end-to-end encrypted (P2P) | **relayed through the server, visible to it** |

In other words, 3+ trades upload bandwidth for media passing through the server. If media must never touch the server, keep the call at 2 participants.

#### Enabling the SFU (Cloudflare Realtime)

1. Create a **Realtime** application in the Cloudflare dashboard and note its App ID / App Secret.
2. Store both as secrets (the App Secret stays server-side, it never reaches the browser):

```bash
wrangler secret put CF_REALTIME_APP_ID
wrangler secret put CF_REALTIME_APP_SECRET
```

3. Deploy again: `npm run deploy`.

The browser only talks to this project's `/api/sfu/*`; the Worker (`worker/sfu.js`) forwards those calls to `rtc.live.cloudflare.com` with the App Secret. Media itself does not touch the Worker — it flows between the browser and the Cloudflare edge.

#### Usage budget

SFU media bypasses the Worker, so usage is estimated from subscribed track-seconds (video 1.2 Mbps, audio 64 kbps). It is approximate and only a spending guard. See "Configuration" above for the variables and defaults.

- The default is **1000 GB/month** (the Realtime free tier). Set `SFU_MONTHLY_LIMIT_GB` to change it, or `0` to disable the cap:

```bash
wrangler secret put SFU_MONTHLY_LIMIT_GB   # e.g. 100
```

- When exceeded, new SFU sessions and subscriptions return 503 and the client falls back to mesh; ongoing calls continue.
- Inspect the estimate: `GET /api/sfu/usage` (`month` / `estimateBytes` / `billingBytes` / `source` / `usedBytes` / `limitBytes` / `liveTracks`).
- The estimate is approximate: tracks that never close are billed for at most 4 hours; each subscriber is counted separately, matching Cloudflare egress billing.

**Reconcile with Cloudflare billing (optional)**

The estimate can drift from the real bill. Give the Worker a read-only billing token and it will pull Realtime usage once a day:

1. Create an API token with **Account → Billing → Read** only.
2. Set the secrets:

```bash
wrangler secret put CF_ACCOUNT_ID
wrangler secret put CF_API_TOKEN
```

3. Deploy; the daily cron in `wrangler.toml` (03:17 UTC) does the rest.

- Realtime billing covers SFU and TURN together; this project only uses SFU by default, so the number is slightly conservative.
- The gate uses `max(estimate, billing)`; it falls back to the estimate when the API fails, no Realtime record matches, or the data is older than 72 hours.
- The metric match defaults to `realtime`; adjust with `CF_REALTIME_METRIC_MATCH` if your bill names it differently.
- The billing endpoint is Alpha and marked deprecated; failures only fall back to the estimate, they never disable SFU.

#### Automatic fallback

The call falls back to mesh without dropping (only the upload grows) when the secrets are missing (`/api/sfu/*` returns 501), Cloudflare errors out or the network fails, a remote video still has no picture after 5 seconds, or the page is not a secure context.

#### Compatibility and limits

- Any modern WebRTC browser can use the SFU relay (no `Insertable Streams` requirement).
- The SFU does not transcode, it only forwards RTP payloads, so there is no server-side transcoding or recording; upload is saved but **download is still N−1 streams**.
- The local dev server has no SFU and always takes the fallback; test the real path once after configuring the secrets.

### TURN for symmetric NAT

Only public STUN servers are configured by default, so peers behind symmetric NAT or strict firewalls may fail to connect. Configure your own TURN server from the browser console (stored in localStorage, refresh afterwards):

```js
localStorage.setItem('nodecrypt_ice_servers', JSON.stringify([
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'turn:your-turn.example.com:3478', username: 'user', credential: 'pass' }
]));
```

Reset: `localStorage.removeItem('nodecrypt_ice_servers')`.

### Troubleshooting: the other side gets no incoming call

Call invites are point-to-point encrypted messages, so both sides must already be securely connected (each sees the other in the room). Deploy `worker/index.js` together with the frontend, and reload either side that is still on an old page.

## 💾 Local Chat History

Chat messages live in memory by default; browser-local saving can be enabled:

- A **history button in the top-left corner** (login page and chat page) opens a "Room history" drawer with room name, nickname, last visit, message count and last message preview; entries can be removed one by one or cleared entirely.
- Clicking an entry opens a **read-only local copy** first: quotes, recall state and timestamps are there, but nothing connects and nobody in the room is disturbed. Press "Enter room" to actually join.
- Stored in `localStorage` (`nodecrypt_history_v1`), keyed by room + nickname; at most 120 messages / ~120 KB per room, with images and files reduced to a placeholder.
- Everything stays **on this device** and is never uploaded. Room passwords are stored locally too — press `×` to forget a room on a shared computer.
- Private threads are stored separately (room + peer nickname) and the viewer has "Room" / "@someone" tabs, so room and private messages never mix.
- Image messages also keep a 64px thumbnail and links keep their preview card, so the history still shows something; originals and videos are not stored (the ~120 KB per-room budget is unchanged).
- Custom avatars also stay local (`nodecrypt_avatars_v1`) and are only sent to people in the same room, inside the encrypted channel.

## 🛠️ Technical Implementation

- **Web Cryptography API**: native browser crypto with hardware acceleration
- **elliptic.js**: elliptic-curve cryptography, Curve25519 and P-384
- **aes-js**: pure JavaScript AES with multiple modes
- **js-chacha20**: ChaCha20 stream cipher in JavaScript
- **js-sha256**: SHA-256 implementation

## 🔬 Security Verification

All cryptography is open source and uses standard algorithms; independent audits are welcome. Browser devtools expose the full encrypt/decrypt path, and packet captures show that every WebSocket payload is unreadable ciphertext.

## ⚠️ Security Recommendations

- **The room password is a door threshold**: use the dice button to generate a 15-char random one to keep out people who know the room name; it is not protection against the deployer.
- Do not treat a share link as a secret: the room name and password are only obfuscated, not encrypted.
- Media in calls with 3+ people goes through the SFU; keep calls at 2 people if media must stay off the server.
- Use a current browser for the security and performance of the crypto APIs.

## 🤝 Security Contributions

Security researchers are welcome to report vulnerabilities and audit the code. Critical issues are fixed within 24 hours.

## 📄 License

ISC, see [LICENSE](LICENSE).

## ⚠️ Disclaimer

This project is for learning and technical research only and must not be used for illegal activity. Users must comply with the laws and regulations of their jurisdiction. The author accepts no liability for consequences arising from use of this software.

---

**NodeCrypt** — truly end-to-end encrypted communication 🔐

*"In the digital age, encryption is the last line of defense for privacy."*
