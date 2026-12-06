# NodeCrypt

**Account-based chat**: log in with a unique ID and password, use 1:1 or group chats, messages stored in Cloudflare D1 by default; 1:1 Secret Chat is optional end-to-end encryption with no stored messages.

**[Live demo](https://chat.120985.xyz)** · [中文 README](README.md) · [ISC License](LICENSE)

## ✨ Features

- **Accounts**: unique ID (3–32 letters/numbers/underscores) + free-form display name + password. Names may repeat; the ID is used for login, search and adding people.
- **1:1 and group chats**: group names may repeat and are distinguished by an internal `chat_id`; members are added by ID.
- **Messages**: plaintext in D1 by default, paginated history; realtime WebSocket push while online, with HTTP polling as a fallback.
- **Files/images**: uploaded while logged in; bytes live in Telegram (bot `sendDocument`), falling back to R2 / KV when Telegram is not configured. The cloud Bot API caps files at 20MB; a self-hosted local Bot API raises that. Images/video/audio inline, other files download. Secret Chat does not support files yet.
- **Secret Chat**: 1:1 E2EE (P-256 ECDH + AES-256-GCM). **Neither the server nor the device stores messages**; they disappear on refresh/exit. Both sides must be online.
- **No phone number or email**: only ID, display name and password hash are stored.

## 🚀 Quick start

Requires Node.js 18+ and a Cloudflare account.

```bash
npm ci
npm run build

npx wrangler login

npx wrangler d1 create nodecrypt
npx wrangler d1 execute nodecrypt --remote --file=worker/schema.sql
```

Put the printed `database_id` into `wrangler.toml`, uncomment the block and keep `binding = "DB"`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "nodecrypt"
database_id = "<your-database-id>"
```

Deploy:

```bash
npm run deploy
```

Pushing to `main` also deploys through Cloudflare Workers Builds.

Local development:

```bash
npx wrangler d1 execute nodecrypt --local --file=worker/schema.sql
npm run build
npm run dev
```

## ⚙️ Configuration

| Variable / binding | Default | Purpose |
|---|---|---|
| `DB` (D1) | required | users, chats, members, messages, file metadata |
| `TG_BOT_TOKEN` | recommended for files | Telegram bot token (`wrangler secret put TG_BOT_TOKEN`) |
| `TG_CHAT_ID` | recommended for files | chat/channel id that receives files; the bot must be a member |
| `TG_API_BASE` / `TG_MAX_MB` | unset | self-hosted local Bot API base and per-file limit (cloud default 20MB) |
| `FILES_KV` (KV) | fallback | file bytes when Telegram is not configured, 20MB per file |
| `FILES` (R2) | optional | preferred over KV when Telegram is not configured |
| `CF_REALTIME_*` / `KVAULT_*` / `SFU_*` | unset | legacy room-mode Worker features; not used by the account UI |

- Telegram storage setup: create a bot with @BotFather, add it to a private group/channel, put that chat id (`-100...`) in `TG_CHAT_ID`, then `npx wrangler secret put TG_BOT_TOKEN` and `npx wrangler secret put TG_CHAT_ID`. Only the bot can read that chat.
- 20MB is the Telegram cloud Bot API download cap. For larger files, self-host [local Bot API](https://github.com/tdlib/telegram-bot-api), set `TG_API_BASE` (e.g. `http://127.0.0.1:8081`) and `TG_MAX_MB`; the client limit is read from `/api/files/config`.
- Passwords use PBKDF2-SHA256 with a random salt and 100000 iterations (the Workers WebCrypto limit).
- Session tokens are stored as SHA-256 only; the browser holds an httpOnly cookie.
- The daily `17 3 * * *` cron only reconciles legacy SFU billing; ignore it in account mode.

## 🔐 Security and privacy

- **Default cloud messages are readable by the server**: plaintext in D1. Do not expect Secret Chat guarantees there.
- **Secret Chat**: public keys are relayed by the server; messages live only in memory on both sides. Nothing is written to the server or to localStorage. A malicious deployer could MITM in theory; the UI shows a fingerprint for out-of-band comparison.
- Secret Chat has no offline delivery: both sides must be online.
- A compromised device/browser is outside the protocol's protection.

## 📦 Project origin

Based on [shuaiplus/nodecrypt](https://github.com/shuaiplus/nodecrypt), maintained independently; the account model, server-side message storage and Secret Chat are new in this repository. Upstream changes are not synced automatically.

## 🧱 Current limits

- Messages are plaintext by default; group chats have no E2EE.
- No voice/video calls (the old room UI is removed; SFU backend code remains but is not wired to the account UI).
- Secret Chat does not accept files; files go to Telegram by default (20MB cloud cap, 2GB with a local Bot API), otherwise R2/KV.
- No account recovery, contacts or read receipts; a 15-second HTTP poll remains as a fallback when the realtime socket drops.
- The old room frontend is deleted; legacy backend endpoints/DO logic still need cleanup.

## 📄 License

ISC, see [LICENSE](LICENSE).

## ⚠️ Disclaimer

For learning and research only. Do not use it for illegal activities. Users must comply with local laws; the authors accept no liability.
