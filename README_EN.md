# Skylark

Self-hosted private chat: accounts, 1:1 and groups, friends, files, voice/video calls, plus an ephemeral Secret Chat.

> Skylark evolved from the account branch of [shuaiplus/nodecrypt](https://github.com/shuaiplus/nodecrypt); the name, UI and data model are now independent. ISC licensed.

Live demo: <https://chat.120985.xyz>

## ✨ Features

- **Accounts**: unique ID (3–32 letters/digits/underscore, case-insensitive) plus a free display name; the ID is used to log in, search and add friends. Settings include password change, which signs out other sessions.
- **1:1 & groups**: find people by ID or create a group. Every group has a unique ID starting with `room` (custom suffix allowed, owner can rename it), searchable and joinable without an invite; messages can be deleted.
- **Friends**: send a request by ID; once accepted, messaging/files/calls are unrestricted.
- **Non-friend limits**: one text message per 24 hours per direction in a 1:1 chat; files and calls are blocked until you become friends.
- **Files**: stored on a Telegram bot by default (K-Vault style), falling back to R2/KV. Images, video and audio preview inline; file cards show name, size, type, dimensions and duration with a download button.
- **Avatars**: upload in profile settings; shown in the chat list, messages and call UI.
- **Link previews**: the first URL in a message becomes a card with title, description and cover image.
- **Voice/video calls**: 1:1 WebRTC P2P (friends only); group calls use Cloudflare Realtime SFU, with every participant publishing/subscribing to the same SFU and no app-level participant cap.
- **Secret Chat**: 1:1 P-256 ECDH + HKDF + AES-256-GCM, memory only on both client and server.
- **Realtime**: Durable Object WebSocket push, batched at 50 users per request for large groups; slow fallback polling while the WebSocket is online, paused when the page is hidden; unread badges and a title counter.
- **Read receipts & notifications**: 1:1 messages show a read marker, groups show "N read"; unread counts come from the server (correct across devices); system notifications can be enabled in settings and return to the chat on click.

## 🚀 Deploy (Cloudflare Workers)

Existing databases need the group-ID and rate-limit migrations:

```bash
npx wrangler d1 execute <db> --remote --file=worker/migrations/2026-12-07-group-id.sql
npx wrangler d1 execute <db> --remote --file=worker/migrations/2026-12-07-rate-limits.sql
npx wrangler d1 execute <db> --remote --file=worker/migrations/2026-12-07-read-receipts.sql
```

```bash
npm ci
npx wrangler d1 create skylark-chat
npx wrangler d1 execute skylark-chat --remote --file=worker/schema.sql
# put database_id into wrangler.toml [[d1_databases]] (binding = "DB")
npx wrangler secret put TG_BOT_TOKEN
npx wrangler secret put TG_CHAT_ID
# optional: group SFU calls
npx wrangler secret put CF_REALTIME_APP_ID
npx wrangler secret put CF_REALTIME_APP_SECRET
npm run build
npx wrangler deploy
```

Pushes to `main` trigger Cloudflare Workers Builds. Bind your custom domain to the Worker (this repo's Builds project uses the internal name `nodecrypt`; the UI/repo are Skylark).

## ⚙️ Configuration

| Variable / binding | Default | Purpose |
|---|---|---|
| `DB` (D1) | required | users, chats, members, messages, friendships, file metadata |
| `TG_BOT_TOKEN` | recommended for files | Telegram bot token |
| `TG_CHAT_ID` | recommended for files | private group/channel id that receives files |
| `TG_API_BASE` / `TG_MAX_MB` | unset | self-hosted local Bot API base and per-file limit (cloud API is fixed at 20MB) |
| `FILES_KV` (KV) | fallback | file bytes when Telegram is not configured, 20MB per file |
| `FILES` (R2) | optional | preferred over KV when Telegram is not configured |
| `CHAT_ROOM` (DO) | required | WebSocket push, Secret Chat/1:1 signalling, group-call membership |
| `CF_REALTIME_APP_ID` / `CF_REALTIME_APP_SECRET` | group calls | Cloudflare Realtime SFU credentials, used only in the Worker |
| `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL` | optional | standard TURN server, comma-separated URLs |
| `CF_TURN_KEY_ID` / `CF_TURN_API_TOKEN` | optional | generate short-lived Cloudflare Realtime TURN credentials |

- Passwords: PBKDF2-SHA256 with a random salt and 100000 iterations (Workers WebCrypto limit). Session tokens are stored as SHA-256 only.
- Telegram: create a bot with @BotFather, add it to a private group/channel, set `TG_CHAT_ID` (`-100...`). 20MB is the cloud Bot API download cap; self-host [local Bot API](https://github.com/tdlib/telegram-bot-api) for 2GB.

## 👥 Friends & limits

- `POST /api/friends/request {handle}`; the other side calls `POST /api/friends/accept {user_id}`.
- Relationships are symmetric: accepted means one row per direction; removing a friend deletes both.
- Non-friend 1:1: one text per 24h per sender; files return `friend_required`, the second message returns `daily_limit`.
- Groups ignore the friend rule. 1:1 calls are gated server-side (`call-*` from non-friends is rejected); group calls require group membership.

## 📞 Calls

- 1:1 voice/video over `RTCPeerConnection`; media is P2P and never touches the server. Signalling uses `/api/secret/ws` (relay only, no storage); both users must be online and friends.
- Group voice/video uses Cloudflare Realtime SFU: each participant opens one session, publishes local tracks and subscribes to remote tracks. Signalling uses `/api/chat/ws`; the DO verifies group membership.
- There is no app-level participant cap; large-group pushes are batched. SFU media is visible to Cloudflare and is not end-to-end encrypted.
- 1:1 calls use public STUN by default; configure `TURN_URLS` or Cloudflare TURN credentials for symmetric NAT. Group calls do not depend on peer-to-peer connectivity.

## 🔐 Security & privacy

- **Normal messages are readable by the server** (plaintext in D1). Only Secret Chat is end-to-end encrypted.
- **Secret Chat** messages live only in memory; nothing is written server-side or to localStorage. The server relays public keys and could MITM in theory; the UI shows a fingerprint for out-of-band comparison. No offline delivery or multi-device sync.
- Files go to Telegram by default; the deployer and Telegram can read them. Use Secret Chat for sensitive text (files not supported).
- A compromised device/browser is outside the protocol's protection. Self-hosting implies trusting the deployer.

## 🧱 Limitations

- No group E2EE; messages are plaintext by default.
- 1:1 calls default to STUN; configure TURN for symmetric NAT. Group calls require Cloudflare Realtime SFU credentials.
- No group call history, hand-raise or host controls; media was not verified in this repo's headless environment.
- File cap depends on storage (Telegram cloud / KV / R2 are all 20MB by default); Secret Chat has no files.
- Legacy room mode (public rooms, K-Vault proxy, cloud history) has been removed; `worker/sfu.js` remains only as the group-call proxy. An archive of the old code is kept outside the repo.
- No account recovery, per-member group read receipts, message editing or recall (messages can be deleted).

## 📄 License

ISC — see [LICENSE](LICENSE).

## ⚠️ Disclaimer

For learning and research only. Do not use it for illegal activity. The author accepts no liability for misuse.
