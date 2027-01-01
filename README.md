<div align="center">

<img src="./app/icon.svg" width="88" alt="Vault logo" />

# Vault

### Your personal cloud drive, powered by Telegram.

Encrypt files in your browser. Store ciphertext in your Telegram Saved Messages. Manage everything through a clean drive-style interface.

[Features](#-features) · [Architecture](#-architecture) · [Security](#-security) · [Run locally](#-run-locally) · [Deployment](#-production-deployment)

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-149eca?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript)
![Fastify](https://img.shields.io/badge/API-Fastify-000000?logo=fastify)
![PostgreSQL](https://img.shields.io/badge/Database-PostgreSQL-4169e1?logo=postgresql)
![Status](https://img.shields.io/badge/Status-Active%20Development-brightgreen)

</div>

---

## ✨ Features

| Area | What Vault offers |
|---|---|
| **File management** | Folders, rename, move, favorites, recent files, trash, search and sorting |
| **Previews** | Supported images, videos, audio, PDFs and text files |
| **Encryption** | Browser-side AES-256-GCM encryption before upload |
| **Transfers** | Encrypted multipart uploads, retries, cancellation and resumable checkpoints |
| **Telegram storage** | Encrypted file objects in your own Saved Messages |
| **Accounts** | Vault registration, login and HTTP-only session cookies |
| **Telegram login** | Phone number, verification code and two-step verification |
| **Local data** | IndexedDB file index, settings, thumbnails and upload checkpoints |
| **Backup** | Export and import the Vault metadata index as `vault.json` |

**Transfer details**
- 512 KiB encrypted chunks.
- Chunk authentication bound to position and total chunk count.
- Bounded parallel workers and retry handling.
- Random `.bin` filenames and generic MIME types for stored objects.
- Backend handles Telegram transport; it does not receive plaintext files or the Vault file-encryption key.

---

## 🏗️ Architecture

The browser owns file encryption and decryption. The API manages authentication and Telegram transport.

### System overview

```mermaid
flowchart TB
    U([User])

    subgraph CLIENT["Browser · Next.js / React"]
      UI["Vault interface"]
      STATE["Zustand"]
      CRYPTO["Web Crypto API<br/>AES-256-GCM"]
      LOCAL[("IndexedDB / Dexie<br/>Index · settings · thumbnails<br/>upload checkpoints")]
      UI <--> STATE
      UI <--> LOCAL
      UI --> CRYPTO
    end

    subgraph API["Vault API · Fastify / TypeScript"]
      AUTH["Vault authentication<br/>Argon2id · sessions"]
      TGAUTH["Telegram authentication<br/>OTP · 2FA · restore"]
      FILES["Telegram file operations<br/>upload · download · verify · delete"]
      LOCK["Per-user operation locking"]
      SESS["Encrypted Telegram sessions"]
      TGAUTH --> SESS
      FILES --> LOCK
    end

    DB[("Neon PostgreSQL<br/>Users · sessions · Telegram data<br/>upload state")]
    TG[("Telegram Saved Messages<br/>Encrypted file objects<br/>protected file-key record")]

    U --> UI
    UI <-->|HTTPS · JSON · ciphertext| AUTH
    UI <-->|HTTPS · binary ciphertext| FILES
    AUTH <--> DB
    SESS <--> DB
    LOCK <--> DB
    TGAUTH <--> TG
    FILES <-->|MTProto · ciphertext| TG
```

### Production deployment

```mermaid
flowchart LR
    B["User's browser"]
    F["Render<br/>Static frontend"]
    A["Render<br/>Fastify API"]
    D[("Neon<br/>PostgreSQL")]
    T[("Telegram<br/>Saved Messages")]

    B -->|HTTPS| F
    B <-->|HTTPS · API requests| A
    A <-->|TLS connection| D
    A <-->|MTProto · encrypted files| T
```

### Upload flow

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant B as Browser
    participant A as Vault API
    participant T as Telegram

    U->>B: Select file
    B->>B: Encrypt with AES-256-GCM
    B->>A: Send encrypted chunks
    A->>T: Upload ciphertext via MTProto
    T-->>A: File/message reference
    A-->>B: Upload result
    B->>B: Update local file index
```

### Download flow

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant A as Vault API
    participant T as Telegram

    B->>A: Request file by reference
    A->>T: Retrieve encrypted file
    T-->>A: Ciphertext
    A-->>B: Stream ciphertext
    B->>B: Authenticate and decrypt chunks
    B-->>B: Reconstruct original file
```

### Data locations

| Data | Location |
|---|---|
| Encrypted file contents | Telegram Saved Messages |
| Vault users and API sessions | PostgreSQL |
| Encrypted Telegram sessions | PostgreSQL |
| Telegram upload state | PostgreSQL |
| File/folder index and settings | Browser IndexedDB |
| Upload-resume checkpoints | Browser IndexedDB |
| Vault file-encryption key record | Password-protected record in Telegram Saved Messages |

> `vault.json` backs up file metadata and references. It does not contain file contents and cannot restore Telegram messages that have been deleted.

---

## 🔐 Security

| Layer | Implementation |
|---|---|
| File encryption | AES-256-GCM in the browser |
| Chunk integrity | Authenticated data binds chunks to position and total count |
| Password-based key derivation | PBKDF2-SHA-256, per-record salt, 600,000 iterations by default |
| Vault password storage | Argon2id password hashing |
| API sessions | Random tokens in HTTP-only cookies; SHA-256 token hashes in PostgreSQL |
| Telegram session storage | AES-256-GCM with a server-side 32-byte key |
| Sensitive operations | Rate limits on Telegram login and sensitive Telegram endpoints |
| Transport | HTTPS in production |

**Keep in mind**
- Keep your Vault password and Telegram credentials private.
- Keep `TELEGRAM_SESSION_KEY` secret and stable.
- Do not replace the session key without a planned migration; existing encrypted Telegram sessions may become unreadable.
- Keep secure backups of your Vault password and `vault.json`.
- Telegram availability, account restrictions and message deletion can affect access to stored files.
- Browser data can be cleared; export your index regularly.

> **Security status:** Vault has not undergone an independent professional security audit.

---

## 🧰 Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16, React 19, TypeScript |
| Styling and UI | Tailwind CSS, Radix UI, Lucide |
| State | Zustand |
| Browser storage | IndexedDB, Dexie |
| Cryptography | Web Crypto API, AES-256-GCM |
| Backend | Fastify 5, TypeScript |
| Telegram | Teleproto / MTProto |
| Database | PostgreSQL, Prisma 6 |
| Hosting | Render |
| Managed database | Neon |
| File storage | Telegram Saved Messages |
| Tests | Vitest |

---

## 🚀 Run locally

### Requirements

- Node.js 26.x and npm
- PostgreSQL
- Telegram account
- Telegram API credentials from [my.telegram.org](https://my.telegram.org)

### 1. Clone

```bash
git clone https://github.com/arunava-12/vault.git
cd vault
```

### 2. Configure environment

Create `.env` in the repository root:

```env
# Database
DATABASE_URL="postgresql://vault_user:your_password@localhost:5432/vault?schema=public"
DIRECT_URL="postgresql://vault_user:your_password@localhost:5432/vault?schema=public"

# API
PORT=4000
HOST=127.0.0.1
FRONTEND_URL="http://localhost:3000"

# Telegram
TELEGRAM_API_ID=your_telegram_api_id
TELEGRAM_API_HASH=your_telegram_api_hash
TELEGRAM_SESSION_KEY=your_base64_encoded_32_byte_key

# Frontend
NEXT_PUBLIC_API_URL="http://localhost:4000"
```

Generate a 32-byte Telegram session encryption key:

```bash
openssl rand -base64 32
```

Use a separate key for each environment. Never commit `.env` or share its contents.

### 3. Install dependencies

```bash
npm ci
npm ci --prefix server
```

### 4. Prepare the database

Run from the repository root:

```bash
npx prisma generate
npx prisma migrate deploy
```

For local schema development and new migrations:

```bash
npx prisma migrate dev
```

### 5. Start the API

Terminal 1:

```bash
npm --prefix server run dev
```

### 6. Start the frontend

Terminal 2:

```bash
npm run dev
```

### Local URLs

| Service | Address |
|---|---|
| Frontend | `http://localhost:3000` |
| API | `http://localhost:4000` |
| Health check | `http://localhost:4000/health` |

The health endpoint checks API and database availability. It does not independently verify Telegram connectivity.

---

## ☁️ Production deployment

### Hosting layout

| Service | Provider | Role |
|---|---|---|
| `vault-frontend` | Render Static Site | Next.js static export |
| `vault-api` | Render Web Service | Fastify API |
| `vault-production` | Neon | PostgreSQL |
| File storage | Telegram | Encrypted file objects |

### Render configuration

**Frontend — Static Site**

| Setting | Value |
|---|---|
| Root directory | Repository root |
| Build command | `npm ci && npm run build` |
| Publish directory | `out` |
| Environment | `NEXT_PUBLIC_API_URL` = public backend API base URL |

**Backend — Web Service**

| Setting | Value |
|---|---|
| Root directory | Repository root |
| Build command | `npm ci --prefix server --include=dev && cd server && npx prisma migrate deploy --schema=../prisma/schema.prisma && npm run build` |
| Start command | `npm --prefix server start` |
| Environment | `NODE_ENV=production` plus backend variables below |

### Production environment variables

Configure these in the Render backend environment. Never put production secrets in Git.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Neon pooled PostgreSQL connection string |
| `DIRECT_URL` | Neon direct connection string for Prisma migrations |
| `FRONTEND_URL` | Exact deployed frontend origin, without a trailing slash |
| `PORT` | Port supplied by Render |
| `HOST` | Bind address; use `0.0.0.0` in the hosted service if required by the deployment configuration |
| `TELEGRAM_API_ID` | Telegram application ID |
| `TELEGRAM_API_HASH` | Telegram application hash |
| `TELEGRAM_SESSION_KEY` | Persistent Base64-encoded 32-byte session encryption key |
| `NODE_ENV` | `production` |

Set `NEXT_PUBLIC_API_URL` on the frontend to the deployed backend's public base URL **before building**. Next.js embeds this public variable into the generated frontend.

### Database and migrations

- Use the Neon pooled URL for application connections.
- Use the Neon direct URL for Prisma migration operations.
- Deploy schema changes through committed Prisma migrations.
- The Render build runs `prisma migrate deploy` before compiling the backend.
- Do not use `prisma migrate dev` against production.

### Deployment checklist

- [ ] Configure production environment variables.
- [ ] Confirm frontend and backend origins match CORS configuration.
- [ ] Confirm Neon database connectivity.
- [ ] Confirm all Prisma migrations are applied.
- [ ] Confirm `/health` returns `status: ok` and `database: connected`.
- [ ] Register or sign in and verify session persistence.
- [ ] Connect Telegram.
- [ ] Upload, download and delete a small test file.
- [ ] Review deployment logs for errors.

### Rollback notes

1. Open the Render service and select **Events**.
2. Identify the last known-good deployment.
3. Use Render's rollback/redeploy option where available.
4. Check `/health` and application login after rollback.
5. Avoid rolling back to code that expects a database schema newer than the deployed migration state.
6. Do not delete or reset the Neon database as a rollback strategy.
7. Preserve current environment variables and encryption keys during rollback.

---

## 🧪 Quality checks

Run from the repository root:

```bash
# Frontend TypeScript
npx tsc --noEmit

# Backend TypeScript
npx tsc --noEmit -p server/tsconfig.json

# Automated tests
npx vitest run

# Backend dependency audit
npm audit --prefix server

# Whitespace and patch validation
git diff --check
```

### Latest recorded verification

| Check | Result |
|---|---:|
| Vitest files | 19 passed |
| Automated tests | 142 passed |
| Frontend TypeScript | Passed |
| Backend TypeScript | Passed |
| Backend npm audit | 0 vulnerabilities |
| Production API health | `ok` |
| Production database | `connected` |
| Production file lifecycle | Upload, download and delete verified |

These are recorded verification results, not a guarantee that every future deployment will pass.

---

## 📍 Project status

| Area | Status |
|---|---|
| File manager and navigation | Implemented |
| Local folders, favorites, recent files and trash | Implemented |
| Browser-side file encryption/decryption | Implemented |
| Backend Telegram upload and download | Implemented |
| Encrypted multipart and resumable transfers | Implemented |
| Upload cancellation and retry handling | Implemented |
| Telegram file verification and deletion | Implemented |
| Vault registration, login and sessions | Implemented |
| Telegram phone/code/2FA authentication | Implemented |
| Encrypted Telegram session persistence | Implemented |
| PostgreSQL and Prisma integration | Implemented |
| Production frontend and backend deployment | Deployed |
| Production health and file lifecycle checks | Verified |
| Cross-device metadata synchronization | Future improvement |
| Independent security audit | Not yet completed |

---

## 🗺️ Roadmap

- [ ] Persistent, cross-device file and folder metadata.
- [ ] More recovery testing under network failures and Telegram rate limits.
- [ ] Improved metadata synchronization.
- [ ] Independent security review.
- [ ] Further performance and accessibility improvements.

---

## 🤝 Contributing

Bug reports, ideas and pull requests are welcome.

For substantial changes, open an issue first so the implementation approach can be discussed.

## Disclaimer

Vault is an independent project and is not affiliated with, endorsed by or officially connected to Telegram. Telegram is a trademark of its respective owner. Use Vault in accordance with Telegram's terms and applicable laws.

---

<div align="center">

**Your files. Your Telegram. Your Vault.**

Built with care. Stored on your terms.

</div>
