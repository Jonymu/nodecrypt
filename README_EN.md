# NodeCrypt

**An open-source end-to-end encrypted chat room** — the server only relays ciphertext and never sees your messages. This project is built for **self-hosting and personal use**, so the deployer is trusted; see "Threat Model" below.

**[Live demo](https://chat.120985.xyz)** · [中文 README](README.md) · [ISC License](LICENSE)

## 🔗 Project Origin

This project started from [shuaiplus/NodeCrypt](https://github.com/shuaiplus/nodecrypt) by [@shuaiplus](https://github.com/shuaiplus). It is now maintained independently and has diverged noticeably from upstream (SFU group calls, local chat history, UI and interaction changes).

- **No upstream tracking**: there is no sync workflow; upstream changes have to be picked by hand.
- **Independent releases**: deployment config, CI and the Docker image (`ghcr.io/jonymu/nodecrypt`) target this repository only.
- **Want a version closer to the original design?** Use the [upstream repository](https://github.com/shuaiplus/nodecrypt).

The cryptographic protocol and the three-layer key design come from upstream — credits to the original author.

## ✨ Features

- **End-to-end encrypted chat**: messages, private chats and call signaling are end-to-end encrypted; the server holds no keys and stores no message content. Built for self-hosting, the deployer is trusted.
- **Rooms with a password**: the room password participates in key derivation, so rooms with different passwords cannot read each other.
- **Private chat**: click an avatar to open a 1:1 end-to-end encrypted conversation the room cannot see. Private chats are their own thread — never mixed into the room timeline — and are stored locally as well. Messages show avatar and nickname on both sides.
- **Rich messages**: images, GIFs (kept animated), short videos, voice messages and audio files all play right in the chat; other files use the chunked batch transfer. Plus emoji, custom avatars, clickable links with preview cards, multiple themes and an English/Chinese UI.
- **Message actions**: recall (quotes of it turn into "message recalled"), quote-reply and @mentions (mentioned messages are highlighted and flagged in the room list); a scroll-to-bottom button whenever you scroll up.
- **Voice / video calls**: 1:1 calls are direct DTLS-SRTP peer-to-peer; from 3 participants the call switches to an SFU relay so your upload stays at one stream.
- **Local chat history**: optionally stored in the browser and kept across refreshes and restarts — never uploaded; opening a room from history shows the local copy without connecting.
- **Room directory**: publish a room on the home page (with or without a password) or keep it private; only rooms with people online are listed.
- **No account**: join with an anonymous nickname, nothing is registered or persisted.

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

### Worker variables / secrets

Set with `wrangler secret put NAME`; non-sensitive values can go into `[vars]` in `wrangler.toml`.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `CF_REALTIME_APP_ID` | no | unset | Cloudflare Realtime App ID; without it SFU is off and 3+ calls fall back to mesh |
| `CF_REALTIME_APP_SECRET` | no | unset | Realtime App Secret, server side only |
| `SFU_MONTHLY_LIMIT_GB` | no | `1000` | Monthly SFU egress budget in GB; `0`, negative or non-numeric = unlimited |
| `CF_ACCOUNT_ID` | no | unset | Account ID for billing reconciliation; enabled only together with the token |
| `CF_API_TOKEN` | no | unset | Needs `Account → Billing → Read` only; pulls Realtime usage daily |
| `CF_REALTIME_METRIC_MATCH` | no | `realtime` | Keyword used to match the Realtime billing metric |

Notes:

- Missing either SFU secret: `/api/sfu/*` returns 501 and clients fall back to mesh.
- Missing either billing variable: the daily sync is skipped and the local estimate is used.
- `SFU_MONTHLY_LIMIT_GB` and `CF_REALTIME_METRIC_MATCH` are not sensitive; `CF_API_TOKEN` must be a secret.
- The daily cron lives in `wrangler.toml`: `17 3 * * *` (UTC).

### wrangler.toml

| Field | Value | Purpose |
|---|---|---|
| `name` | `nodecrypt` | Worker name |
| `main` | `worker/index.js` | Worker entry |
| `compatibility_date` | `2024-09-23` | Workers runtime compatibility date |
| `compatibility_flags` | `["nodejs_compat"]` | Allows `node:crypto` and friends |
| `[assets]` | `./dist` | Vite output; SPA fallback, Worker first |
| `[durable_objects]` | `CHAT_ROOM` | Room, directory and quota state |
| `[[migrations]]` | `v1` | `ChatRoom` uses SQLite-backed storage |
| `[triggers]` | `17 3 * * *` | Daily billing reconciliation |

### Browser-local configuration

| Key | Default | Purpose |
|---|---|---|
| `settings` | see below | Notifications, sound, theme, language, link previews |
| `nodecrypt_ice_servers` | two public STUN servers | Custom ICE/TURN; an array **replaces** the defaults |
| `nodecrypt_history_v1` | empty | Local history; 120 messages / ~120KB per room / 20 rooms |
| `nodecrypt_avatars_v1` | empty | Custom avatars, up to 40 |
| `nodecrypt_last_user` | empty | Last used nickname |
| `nodecrypt_server_key` | — | Legacy, written but never read |

`settings` defaults: `notify=false`, `sound=false`, `theme=theme1`, `linkPreview=true`, language follows the browser.

Default ICE:

```js
[
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' }
]
```

### Fixed limits (code constants)

| Limit | Value |
|---|---|
| Relay frame | 8 MB (all recipients' ciphertext included) |
| Inline media source | image 8 MB / video 3 MB / audio 5 MB |
| Call participants | 6 |
| Nickname / room / password | 15 characters |
| Public directory | 200 rooms / 30-day TTL |
| SFU track accounting cap | 4 hours |
| SFU session creation | 10 per minute per IP |
| `/api/unfurl` | 30 per minute per IP (per isolate) |

> These are code constants, not environment variables.

## 📝 Project Introduction

NodeCrypt is an end-to-end encrypted chat system built for **self-hosting and personal use**: the deployer is trusted, the server holds no keys and stores no message content. It protects against network observers, middleboxes and people outside the room — not against the deployer. All encryption and decryption happen locally in the client, and the server is only a blind relay for ciphertext.

### System Architecture

- **Frontend**: ES6+ modular JavaScript, no framework
- **Backend**: Cloudflare Workers + Durable Objects
- **Transport**: WebSocket, bidirectional in real time
- **Build**: Vite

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

## 🔄 Complete Encryption Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    participant O as Other Clients

    Note over C,S: Phase 1: Server key exchange (RSA-2048)
    C->>S: WebSocket connection
    S->>C: RSA-2048 public key

    Note over C,S: Phase 2: Client-server key exchange (P-384 ECDH)
    C->>S: P-384 ECDH public key
    S->>C: P-384 public key + RSA signature
    Note over C: Verify signature and derive AES-256 key
    Note over S: Derive AES-256 key from P-384 ECDH

    Note over C,S: Phase 3: Room authentication
    C->>S: Join request (room hash, AES-256 encrypted)
    Note over S: Add client to room/channel
    S->>C: Member list (other client IDs, encrypted)

    Note over C,O: Phase 4: Inter-client key exchange (Curve25519)
    Note over C: Generate a Curve25519 key pair per member
    C->>S: Curve25519 public key bundle (AES-256 encrypted)
    S->>O: Forward client C's public key
    O->>S: Return other clients' Curve25519 public keys
    S->>C: Forward other clients' public keys

    Note over C,O: Phase 5: Password-enhanced key derivation
    Note over C: Client key = ECDH_Curve25519(own private, peer public) XOR SHA256(password)
    Note over O: Client key = ECDH_Curve25519(own private, peer public) XOR SHA256(password)

    Note over C,O: Phase 6: Identity authentication
    C->>S: Username (ChaCha20 encrypted with client key)
    S->>O: Forward encrypted username
    O->>S: Username (ChaCha20 encrypted with client key)
    S->>C: Forward encrypted username
    Note over C,O: Both clients now verify each other's identity

    Note over C,O: Phase 7: Secure message transmission (double layer)
    Note over C: 1. ChaCha20(message)<br/>2. AES-256(transport wrapper)
    C->>S: Double-layer encrypted message
    Note over S: Decrypt AES-256 transport layer<br/>Extract ChaCha20 payload<br/>Cannot decrypt the content
    S->>O: Forward ChaCha20 payload
    Note over O: Decrypt AES-256 transport layer<br/>ChaCha20 yields the message
```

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

SFU media bypasses the Worker, so usage is estimated from subscribed track-seconds (video 1.2 Mbps, audio 64 kbps). It is approximate and only a spending guard. See "Configuration" above for every variable, default and fixed limit.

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
