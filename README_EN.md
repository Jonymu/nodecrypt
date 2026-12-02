# NodeCrypt

🌐 **[中文版 README](README.md)**

## 🚀 Deployment Instructions

### Method 1: One-Click Deploy to Cloudflare Workers

Click the button below for one-click deployment to Cloudflare Workers:
[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button?projectName=NodeCrypt)](https://deploy.workers.cloudflare.com/?url=https://github.com/shuaiplus/NodeCrypt)
> Note: This method creates a new project based on the main repository. Future updates to the main repository will not be automatically synchronized.

### Method 2: Auto-Sync Fork and Deploy (Recommended for Long-term Maintenance)
1. First, fork this project to your own GitHub account.
2. Open the Cloudflare Workers console, select "Import from GitHub," and choose your forked repository for deployment.
> This project has built-in auto-sync workflow. After forking, no action is required. Updates from the main repository will automatically sync to your fork, and Cloudflare will automatically redeploy without manual maintenance.

### Method 3: Docker One-Click Deployment (Recommended for Self-hosting)

```bash
docker run -d --name nodecrypt -p 80:80 ghcr.io/shuaiplus/nodecrypt
```

Access http://localhost:80

### Method 4: Local Development Deployment
After cloning the project and installing dependencies, use `npm run dev` to start the development server.
Use `npm run deploy` to deploy to Cloudflare Workers.

## 📝 Project Introduction

NodeCrypt is a truly end-to-end encrypted chat system that implements a complete zero-knowledge architecture. The entire system design ensures that servers, network intermediaries, and even system administrators cannot access any plaintext message content. All encryption and decryption operations are performed locally on the client side, with the server serving only as a blind relay for encrypted data.

### System Architecture
- **Frontend**: ES6+ modular JavaScript, no framework dependencies
- **Backend**: Cloudflare Workers + Durable Objects
- **Communication**: Real-time bidirectional WebSocket communication
- **Build**: Vite modern build tool

## 📞 Voice / Video Calls

Two buttons next to the message input: **Voice call** and **Video call** (WebRTC).

- **1:1 and group calls**: in a two-member room the other member is called directly; with 3+ members a multi-select picker appears. You can also mark the call as **Open**, which shows a "Join call" banner to everyone in the room (mesh limit: 6 participants).
- **Explicit consent**: the callee sees an incoming-call card and media permissions are requested only after pressing Accept.
- **Open calls**: non-participants see a floating banner with the host and participant count and can join or dismiss it at any time.
- **Host**: the person who starts the call; when the host hangs up the whole call ends, while other members just leave.
- **Signaling**: SDP / ICE travel through NodeCrypt's existing end-to-end encrypted channel — direct invites point-to-point, open invites as an encrypted room broadcast. Neither the server nor other members can read them.
- **Media**: 1:1 calls are direct DTLS-SRTP peer-to-peer; **from 3 participants the call switches to an SFU relay** (next section), so each client uploads exactly one stream.
- **UI**: video grid, mute, camera toggle, hang up, participant count and timer; full-screen mobile layout with safe-area support.
- **Floating window**: minimize an ongoing call into a draggable pill (participant count + timer) while you keep chatting; tap it or press "expand" to return.
- **Camera flip**: on phones the button is always offered for video calls and switches front/back through `facingMode` (no dependency on device enumeration, so it works even when Chrome reports a single camera); the swap uses `replaceTrack` — no renegotiation, no interruption. The local preview is mirrored only for the front camera (the rear view is no longer flipped). On desktop it appears only when more than one camera exists.
- **Rejoin**: after hanging up or declining, a "rejoin" banner stays **at the top of the page** (under the header) for as long as the call is still running — public calls rejoin directly, invited calls ask the host to invite again.
- Requires **HTTPS or localhost** (browsers only allow `getUserMedia` in a secure context).

## 💾 Local chat history

Chat messages used to live only in memory and vanished on refresh. They can now be kept in the browser:

- A **history button in the top-left corner** (login page and chat page) opens a "Room history" drawer with name, nickname, last visit, message count and the last message preview — one click enters the room; entries can be removed one by one or cleared entirely;
- Per-room history is stored in `localStorage` (`nodecrypt_history_v1`), so refresh, closing the tab, or restarting the browser keeps it;
- Records are keyed by room + nickname, so two accounts in the same browser do not overwrite each other;
- To stay inside the ~5 MB quota: max 120 messages and ~120 KB of text per room, and images/files are reduced to a `[image]` / `[file] filename` placeholder;
- Everything stays **on this device** and is never uploaded; clearing browser data removes it. Room passwords are stored locally too — press `×` to forget a room on a shared computer.

### 3+ participants: SFU relay

Mesh upload grows with the participant count (6 people ≈ 5 upstream streams), so the call **automatically switches to an SFU from the third participant**:

| Participants | Transport | Your upload |
|---|---|---|
| 2 | P2P mesh | 1 stream |
| 3–6 | SFU relay | 1 stream (fixed) |

The host triggers the switch and everyone follows; video keeps playing (the status line briefly shows "switching to server relay").

**Privacy boundary (important)**: an SFU terminates DTLS-SRTP, so the **server side can see the audio/video**.

| Content | 1:1 direct | 3+ (SFU relay) |
|---|---|---|
| Chat messages | end-to-end encrypted | end-to-end encrypted |
| Call signaling (SDP/ICE) | end-to-end encrypted | end-to-end encrypted |
| Media | end-to-end encrypted (P2P) | **relayed through the server, visible to it** |

An earlier revision encrypted media frames in the browser (SFrame) to keep the server out of the media path. In real three-client calls that produced "ciphertext decrypts fine but the video never decodes" on some receivers, leaving people with a black tile, so it has been **removed entirely**. Call media for 3+ now goes through the SFU unencrypted; keep a call at 2 participants if media must never touch the server.

#### Enabling the SFU (Cloudflare Realtime)

1. Create a **Realtime** application in the Cloudflare dashboard and note its App ID / App Secret.
2. Store both as secrets (the App Secret stays server-side; it never reaches the browser):

```bash
wrangler secret put CF_REALTIME_APP_ID
wrangler secret put CF_REALTIME_APP_SECRET
```

3. Deploy again: `npm run deploy`.

The browser only talks to this project's `/api/sfu/*`; the Worker (`worker/sfu.js`) forwards those calls to `rtc.live.cloudflare.com` with the App Secret. Media itself does not touch the Worker (an HTTP service cannot handle UDP media) — it flows between the browser and the Cloudflare edge.

#### Automatic fallback

In all of these cases the call falls back to mesh without dropping (only the upload grows) and prints one system message:

- the two secrets above are not configured (`/api/sfu/*` returns 501)
- Cloudflare returns an error or the network fails
- a remote video still has no picture after 5 seconds (broken SFU forwarding) — the whole call drops back to P2P
- the page is not a secure context

#### Compatibility and limits

- Any modern WebRTC browser can use the SFU relay (no `Insertable Streams` requirement any more).
- The SFU does not transcode, it only forwards RTP payloads, so there is no server-side recording/transcoding.
- Upload is saved; **download is still N−1 streams** (you still receive everyone).
- The real Cloudflare edge path needs one live test after you configure the secrets; the local dev server has no SFU, so it always takes the fallback.

### TURN for symmetric NAT

Only public STUN servers are configured by default; peers behind symmetric NAT or strict firewalls may fail to connect. Configure your own TURN server from the browser console (stored in localStorage, refresh afterwards):

```js
localStorage.setItem('nodecrypt_ice_servers', JSON.stringify([
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'turn:your-turn.example.com:3478', username: 'user', credential: 'pass' }
]));
```

Reset: `localStorage.removeItem('nodecrypt_ice_servers')`.

> Group calls use a mesh topology, so upstream bandwidth grows with the number of participants — keep it to 4-6 people. Call events are not persisted as chat history, only a system notice is appended.

### Troubleshooting: the other side gets no incoming call

- Call invites are point-to-point encrypted messages, so both sides must already be securely connected (each sees the other in the room).
- Deploy `worker/index.js` together with the frontend (`npm run deploy`): the new server tells every client its own id with the member list, which the invite needs to carry the correct host information. A client-only update still works (the client falls back automatically), but keeping both in sync is recommended.
- If either side is still on an old page, reload it so the new code is loaded.

## 🔐 Zero-Knowledge Architecture Design

### Core Principles
- **Server Blind Relay**: The server can never decrypt message content, only responsible for encrypted data relay
- **No Database Storage**: The system does not use any persistent storage; all data exists only temporarily in memory
- **End-to-End Encryption**: Messages are encrypted from sender to receiver throughout the entire process; no intermediary can decrypt them
- **Forward Secrecy**: Even if keys are compromised, historical messages cannot be decrypted because there are no historical messages at all
- **Anonymous Communication**: Users do not need to register real identities; supports temporary anonymous chat
- **Rich Experience**: Support for sending images and files, with optional themes and languages

### Privacy Protection Mechanisms

- **Real-time Member Notifications**: The room online list is completely transparent; any member joining or leaving will notify all members in real-time
- **No Historical Messages**: Newly joined users cannot see any historical chat records
- **Private Chat Encryption**: Clicking on a user's avatar can initiate end-to-end encrypted private conversations that are completely invisible to other room members

### Room Password Mechanism

Room passwords serve as **key derivation factors** in end-to-end encryption: `Final Shared Key = ECDH_Shared_Key XOR SHA256(Room Password)`

- **Password Error Isolation**: Rooms with different passwords cannot decrypt each other's messages
- **Server Blind Spot**: The server can never know the room password

### Three-Layer Security System

#### Layer 1: RSA-2048 Server Identity Authentication
- Server generates temporary RSA-2048 key pairs on startup, automatically rotated every 24 hours
- Client verifies server public key on connection to prevent man-in-the-middle attacks
- Private keys exist only in server memory and are never persistently stored

#### Layer 2: ECDH-P384 Key Agreement
- Each client generates independent elliptic curve key pairs (P-384 curve)
- Establishes shared keys through Elliptic Curve Diffie-Hellman key exchange protocol
- Each client has an independent encrypted channel with the server

#### Layer 3: Hybrid Symmetric Encryption
- **Server Communication**: Uses AES-256-CBC to encrypt control messages between client and server
- **Client Communication**: Uses ChaCha20 to encrypt actual chat content between clients
- Each message uses independent initialization vectors (IV) and nonces

## 🔄 Complete Encryption Process

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    participant O as Other Clients

    Note over C,S: Phase 1: Server Identity Authentication (RSA-2048)
    C->>S: WebSocket Connection
    S->>C: RSA-2048 Public Key
    
    Note over C,S: Phase 2: Client-Server Key Exchange (P-384 ECDH)
    C->>S: P-384 ECDH Public Key
    S->>C: P-384 Public Key + RSA Signature
    Note over C: Verify RSA signature and derive AES-256 key
    Note over S: Derive AES-256 key from P-384 ECDH
    
    Note over C,S: Phase 3: Room Authentication
    C->>S: Join Request (Room Hash, AES-256 encrypted)
    Note over S: Add client to room/channel
    S->>C: Member List (Other client IDs, encrypted)
    
    Note over C,O: Phase 4: Inter-Client Key Exchange (Curve25519)
    Note over C: Generate Curve25519 key pair for each member
    C->>S: Curve25519 Public Key Bundle (AES-256 encrypted)
    S->>O: Forward Client C's public key
    O->>S: Return other clients' Curve25519 public keys
    S->>C: Forward other clients' public keys
    
    Note over C,O: Phase 5: Password-Enhanced Key Derivation
    Note over C: Client Key = ECDH_Curve25519(own private key, other's public key) XOR SHA256(password)
    Note over O: Client Key = ECDH_Curve25519(own private key, other's public key) XOR SHA256(password)
    
    Note over C,O: Phase 6: Identity Authentication
    C->>S: Username (ChaCha20 encrypted with client key)
    S->>O: Forward encrypted username
    O->>S: Username (ChaCha20 encrypted with client key)
    S->>C: Forward encrypted username
    Note over C,O: Both clients now verify each other's identity
    
    Note over C,O: Phase 7: Secure Message Transmission (Double-layer encryption)
    Note over C: 1. ChaCha20 encrypt(message content)<br/>2. AES-256 encrypt(transport layer wrapper)
    C->>S: Double-layer encrypted message
    Note over S: Decrypt AES-256 transport layer<br/>Extract ChaCha20 encrypted data<br/>Cannot decrypt message content
    S->>O: Forward ChaCha20 encrypted data
    Note over O: Decrypt AES-256 transport layer<br/>ChaCha20 decrypt to get message content
```

## 🛠️ Technical Implementation

- **Web Cryptography API**: Native browser encryption implementation with hardware acceleration
- **elliptic.js**: Elliptic curve cryptography library implementing Curve25519 and P-384
- **aes-js**: Pure JavaScript AES implementation supporting multiple modes
- **js-chacha20**: JavaScript implementation of ChaCha20 stream cipher
- **js-sha256**: SHA-256 hash algorithm implementation

## 🔬 Security Verification

### Encryption Process Verification
Users can observe the complete encryption and decryption process through browser developer tools to verify that messages are indeed encrypted during transmission.

### Network Traffic Analysis
Network packet capture tools can verify that all WebSocket transmitted data is unreadable encrypted content.

### Code Security Audit
All encryption-related code is completely open source, using standard cryptographic algorithms. Security researchers are welcome to conduct independent audits.

## ⚠️ Security Recommendations

- **Use Strong Room Passwords**: Room passwords directly affect end-to-end encryption strength; complex passwords are recommended
- **Password Confidentiality**: If a room password is leaked, all communication content in that room may be decrypted
- **Use Latest Modern Browsers**: Ensure security and performance of cryptographic APIs

## 🤝 Security Contributions

Security researchers are welcome to report vulnerabilities and conduct security audits. Critical security issues will be fixed within 24 hours.

## 📄 Open Source License

This project uses the ISC open source license.

## ⚠️ Disclaimer

This project is for educational and technical research purposes only and must not be used for any illegal or criminal activities. Users should comply with the relevant laws and regulations of their country and region. The project author assumes no legal responsibility for any consequences arising from the use of this software. Please use this project legally and compliantly.

---

**NodeCrypt** - True End-to-End Encrypted Communication 🔐

*"In the digital age, encryption is the last line of defense for privacy"*
