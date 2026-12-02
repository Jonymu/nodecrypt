# NodeCrypt

**An open-source end-to-end encrypted chat room** — the server only relays ciphertext and never sees your messages.

**[Live demo](https://chat.120985.xyz)** · [中文 README](README.md) · [ISC License](LICENSE)

## ✨ Features

- **Zero-knowledge chat**: messages, private chats and call signaling are end-to-end encrypted; the server, its host and any network intermediary only ever see ciphertext.
- **Rooms with a password**: the room password participates in key derivation, so rooms with different passwords cannot read each other.
- **Private chat**: click an avatar to open a 1:1 end-to-end encrypted conversation that the rest of the room cannot see.
- **Rich messages**: images and files (batch upload), emoji, avatars, multiple themes, English and Chinese UI.
- **Voice / video calls**: 1:1 calls are direct DTLS-SRTP peer-to-peer; from 3 participants the call switches to an SFU relay so your upload stays at one stream.
- **Floating call window**: shrink a call into a draggable pill and keep chatting; on phones the front/rear camera can be switched.
- **Local chat history**: optionally stored in the browser and kept across refreshes and restarts — never uploaded.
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

You need Node.js 18+ and a Cloudflare account (`npx wrangler login`). Calls with 3+ participants also need two secrets for the SFU relay — see "Enabling the SFU" below.

Alternatively, use "Import from GitHub" in the Cloudflare dashboard with your own fork; every push then rebuilds and deploys automatically.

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

The image runs the Node signaling server in `server/server.js`. It has no SFU relay, so calls with 3+ participants use mesh. Every push to `main` builds the image automatically (you can also run `Docker Build and Push` manually from the Actions tab), so the prebuilt one is available too:

```bash
docker run -d --name nodecrypt -p 80:80 ghcr.io/jonymu/nodecrypt
```

## 📝 Project Introduction

NodeCrypt is a truly end-to-end encrypted chat system with a complete zero-knowledge architecture: servers, network intermediaries and even administrators cannot obtain any plaintext message content. All encryption and decryption happen locally in the client, and the server is only a blind relay for ciphertext.

### System Architecture

- **Frontend**: ES6+ modular JavaScript, no framework
- **Backend**: Cloudflare Workers + Durable Objects
- **Transport**: WebSocket, bidirectional in real time
- **Build**: Vite

## 🔗 Project Origin

This project started from [shuaiplus/NodeCrypt](https://github.com/shuaiplus/nodecrypt) by [@shuaiplus](https://github.com/shuaiplus). It has since diverged considerably (SFU group calls, local chat history, floating call window and rejoin, front/rear camera switching, UI and interaction changes) and is maintained as an **independent project**:

- **No upstream tracking**: there is no upstream sync workflow and no automatic merge; upstream changes have to be picked by hand.
- **Independent releases**: deployment config, CI and the Docker image (`ghcr.io/jonymu/nodecrypt`) all target this repository only.
- **Want a version closer to the original design?** Use the [upstream repository](https://github.com/shuaiplus/nodecrypt).

The cryptographic protocol and the three-layer key design come from upstream — credits to the original author.

## 🔐 Zero-Knowledge Architecture

### Core Principles

- **Blind relay**: the server can never decrypt message content, it only forwards ciphertext
- **No database**: nothing is persisted; all data lives in memory temporarily
- **End-to-end encryption**: messages are encrypted from sender to receiver, no hop in between can decrypt them
- **Forward secrecy**: no historical ciphertext exists to be recovered, so a leaked key cannot expose earlier messages
- **Anonymous**: no real identity required, temporary anonymous chat is supported

### Privacy Protection

- **Live member list**: the online list is fully transparent and every join or leave is announced to all members in real time
- **No history for newcomers**: the server keeps no messages, so a new member cannot see earlier chat
- **Encrypted private chat**: clicking an avatar starts an end-to-end encrypted 1:1 conversation invisible to the rest of the room

### Room Password Mechanism

The room password acts as a **key derivation factor**: `Final Shared Key = ECDH_Shared_Key XOR SHA256(Room Password)`

- **Password isolation**: rooms with different passwords cannot decrypt each other's messages
- **Server blind spot**: the server can never learn the room password

### Three-Layer Security

#### Layer 1: RSA-2048 server identity

- The server generates a temporary RSA-2048 key pair on startup and rotates it every 24 hours
- Clients verify the server public key on connect, preventing man-in-the-middle attacks
- The private key only exists in server memory and is never persisted

#### Layer 2: ECDH-P384 key agreement

- Every client generates an independent elliptic-curve key pair (P-384)
- Clients establish a shared key with the server through ECDH
- Each client has its own encrypted channel to the server

#### Layer 3: Hybrid symmetric encryption

- **Client to server**: AES-256-CBC for control messages
- **Client to client**: ChaCha20 for the actual chat content
- Every message uses an independent IV and nonce

## 🔄 Complete Encryption Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    participant O as Other Clients

    Note over C,S: Phase 1: Server identity authentication (RSA-2048)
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

Two buttons next to the message input: **Voice call** and **Video call** (WebRTC).

- **1:1 and group calls**: in a two-member room the other member is called directly; with 3+ members a multi-select picker appears. You can also mark the call as **Open**, which shows a "Join call" banner to everyone in the room (mesh limit: 6 participants).
- **Explicit consent**: the callee sees an incoming-call card, and media permissions are requested only after pressing Accept.
- **Open calls**: non-participants see a floating banner with the host and participant count and can join or dismiss it at any time.
- **Host**: the person who starts the call; when the host hangs up the whole call ends, while other members just leave.
- **Signaling**: SDP / ICE travel through the existing end-to-end encrypted channel — direct invites point-to-point, open invites as an encrypted room broadcast. Neither the server nor other members can read them.
- **Media**: 1:1 calls are direct DTLS-SRTP peer-to-peer; **from 3 participants the call switches to an SFU relay** (next section), so each client uploads exactly one stream.
- **UI**: video grid, mute, camera toggle, hang up, participant count and timer; full-screen mobile layout with safe-area support.
- **Floating window**: minimize an ongoing call into a draggable pill (participant count + timer) while you keep chatting; tap it or press "expand" to return.
- **Camera flip**: on phones the button is always offered for video calls and switches front/rear through `facingMode` (no dependency on device enumeration, so it works even when the browser reports a single camera). The swap uses `replaceTrack` — no renegotiation, no interruption. Only the front preview is mirrored; the rear view keeps its real orientation.
- **Rejoin**: after hanging up or declining, a "rejoin" banner stays **at the top of the page** (under the header) for as long as the call is running — open calls rejoin directly, invited calls ask the host to invite again.

### 3+ participants: SFU relay

Mesh upload grows with the participant count (6 people ≈ 5 upstream streams), so the call **automatically switches to an SFU from the third participant**:

| Participants | Transport | Your upload |
|---|---|---|
| 2 | P2P mesh | 1 stream |
| 3–6 | SFU relay | 1 stream (fixed) |

The host triggers the switch and everyone follows; video keeps playing (the status line briefly shows "switching to server relay").

**Privacy boundary (important)**: an SFU terminates DTLS-SRTP, so the **server side can see the audio and video**.

| Content | 1:1 direct | 3+ (SFU relay) |
|---|---|---|
| Chat messages | end-to-end encrypted | end-to-end encrypted |
| Call signaling (SDP/ICE) | end-to-end encrypted | end-to-end encrypted |
| Media | end-to-end encrypted (P2P) | **relayed through the server, visible to it** |

In other words, 3+ trades upload bandwidth for media passing through the server. If media must never touch the server, keep the call at 2 participants. (Browser-side frame encryption leaves some receivers unable to decode the video, so it is not used.)

#### Enabling the SFU (Cloudflare Realtime)

1. Create a **Realtime** application in the Cloudflare dashboard and note its App ID / App Secret.
2. Store both as secrets (the App Secret stays server-side, it never reaches the browser):

```bash
wrangler secret put CF_REALTIME_APP_ID
wrangler secret put CF_REALTIME_APP_SECRET
```

3. Deploy again: `npm run deploy`.

The browser only talks to this project's `/api/sfu/*`; the Worker (`worker/sfu.js`) forwards those calls to `rtc.live.cloudflare.com` with the App Secret. Media itself does not touch the Worker (an HTTP service cannot carry UDP media) — it flows between the browser and the Cloudflare edge.

#### Automatic fallback

In all of these cases the call falls back to mesh without dropping (only the upload grows) and appends one system message:

- the two secrets above are not configured (`/api/sfu/*` returns 501)
- Cloudflare returns an error or the network fails
- a remote video still has no picture after 5 seconds (broken SFU forwarding) — the whole call drops back to P2P
- the page is not a secure context

#### Compatibility and limits

- Any modern WebRTC browser can use the SFU relay (no `Insertable Streams` requirement).
- The SFU does not transcode, it only forwards RTP payloads, so there is no server-side transcoding or recording.
- Upload is saved; **download is still N−1 streams** (you still receive everyone).
- The local dev server has no SFU, so it always takes the fallback; test the real path once after configuring the secrets.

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

- Call invites are point-to-point encrypted messages, so both sides must already be securely connected (each sees the other in the room).
- Deploy `worker/index.js` together with the frontend (`npm run deploy`). A client-only update still works, but keeping both in sync is recommended.
- If either side is still on an old page, reload it so the new code is loaded.

## 💾 Local Chat History

Chat messages live in memory by default; browser-local saving can be enabled:

- A **history button in the top-left corner** (login page and chat page) opens a "Room history" drawer with room name, nickname, last visit, message count and last message preview — one click enters the room. Entries can be removed one by one or cleared entirely.
- Each room is stored in `localStorage` (`nodecrypt_history_v1`), so refresh, closing the tab or restarting the browser keeps it.
- Records are keyed by room + nickname, so two accounts in the same browser do not overwrite each other.
- To stay inside the ~5 MB quota: max 120 messages and ~120 KB of text per room; images and files are reduced to a `[image]` / `[file] filename` placeholder.
- Everything stays **on this device** and is never uploaded; clearing browser data removes it. Room passwords are stored locally too — press `×` to forget a room on a shared computer.

## 🛠️ Technical Implementation

- **Web Cryptography API**: native browser crypto with hardware acceleration
- **elliptic.js**: elliptic-curve cryptography, Curve25519 and P-384
- **aes-js**: pure JavaScript AES with multiple modes
- **js-chacha20**: ChaCha20 stream cipher in JavaScript
- **js-sha256**: SHA-256 implementation

## 🔬 Security Verification

- **Encryption process**: browser devtools expose the full encrypt/decrypt path, confirming messages are ciphertext in transit.
- **Traffic analysis**: packet captures show that all WebSocket payloads are unreadable ciphertext.
- **Code audit**: all cryptography is open source and uses standard algorithms; independent audits are welcome.

## ⚠️ Security Recommendations

- **Use a strong room password**: it directly determines end-to-end encryption strength.
- **Keep it secret**: if the room password leaks, that room's traffic can be decrypted.
- **Use a current browser**: for the security and performance of the crypto APIs.

## 🤝 Security Contributions

Security researchers are welcome to report vulnerabilities and audit the code. Critical issues are fixed within 24 hours.

## 📄 License

ISC, see [LICENSE](LICENSE).

## ⚠️ Disclaimer

This project is for learning and technical research only and must not be used for illegal activity. Users must comply with the laws and regulations of their jurisdiction. The author accepts no liability for consequences arising from use of this software.

---

**NodeCrypt** — truly end-to-end encrypted communication 🔐

*"In the digital age, encryption is the last line of defense for privacy."*
