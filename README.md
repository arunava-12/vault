<div align="center">

<img src="./app/icon.svg" width="88" alt="Vault logo" />

# Vault

**A personal cloud drive, powered by your Telegram account.**

Organize your files, encrypt them before upload, and keep the encrypted data in Telegram Saved Messages.

[Features](#features) · [Architecture](#architecture) · [Getting Started](#getting-started) · [Security](#security) · [Roadmap](#project-status)

</div>

![Vault application screenshot](./public/screens/app.jpg)

---

## What is Vault?

Vault is a self-hostable file manager that uses Telegram Saved Messages as its storage layer. It combines a familiar drive-style interface with client-side file encryption, folders, previews, favorites, and a local file index.

Vault is currently under active development. The frontend file-transfer path and the newer account/API infrastructure are at different stages of migration. See [Project status](#project-status) before using it with important files.

## Features

### File management

- **Telegram-backed storage** — upload encrypted files to your own Telegram Saved Messages.
- **Folders and organization** — create nested folders, rename and move items, and upload directory structures.
- **File previews** — preview supported images, videos, audio, PDFs, and text files in the app.
- **Favorites, recent files, and trash** — keep frequently used files close and restore items moved to trash.
- **Search, sorting, and grid/list views** — navigate a growing file collection.
- **Reference verification** — check whether indexed Telegram messages are still available.
- **JSON index backup** — export and import the Vault file/folder index as `vault.json`.

### Encryption and transfers

- **Client-side file encryption** — files are encrypted in the browser with AES-256-GCM before they are sent to Telegram.
- **Encrypted chunks** — data is split into Telegram-compatible 512 KiB encrypted parts. Each chunk is authenticated and bound to its position in the file.
- **Opaque Telegram objects** — uploads use a random `.bin` filename and a generic MIME type; the readable name and file metadata remain in the local index.
- **Resumable large uploads** — completed upload-part information is stored locally. Re-select the same file after a reload to attempt to resume an interrupted large upload.
- **Bounded concurrency and retries** — uploads use parallel part workers and retry retryable network/rate-limit failures.
- **Account-dependent Telegram limits** — the uploader enforces Telegram's documented per-file part limits; the effective maximum depends on the connected account.

### Accounts and Telegram connection

- **Vault accounts** — register and sign in with an email address and password.
- **Server-managed sessions** — authenticated API sessions use an HTTP-only cookie and are stored as token hashes in PostgreSQL.
- **Telegram login** — connect a Telegram account using a phone number, verification code, and Telegram two-step verification when enabled.
- **Encrypted Telegram session persistence** — the API encrypts Telegram session strings before storing them in PostgreSQL.
- **Password-protected file key** — the account's file-encryption key is wrapped with the Vault password and stored in Telegram Saved Messages.

## Architecture

Vault now has a frontend and a separate API service.

### High-level system architecture

```mermaid
flowchart TB
    U([User]) -->|HTTPS| WEB

    subgraph CLIENT["Browser · Next.js application"]
        WEB["Next.js / React UI"]
        STATE["Zustand state"]
        CRYPTO["Web Crypto API<br/>AES-256-GCM"]
        LOCAL[("IndexedDB · Dexie<br/>file index · folders · settings<br/>thumbnails · upload checkpoints")]
        TGWEB["Browser Telegram client<br/>MTProto · current file transfers"]
        WEB <--> STATE
        WEB <--> LOCAL
        WEB --> CRYPTO
        CRYPTO --> TGWEB
    end

    WEB <-->|JSON API · HTTP-only session cookie| API

    subgraph SERVER["Vault API · Fastify / TypeScript"]
        API["Fastify API"]
        AUTH["Vault authentication<br/>Argon2id · session validation"]
        TGAUTH["Telegram auth service<br/>OTP · 2FA · account status"]
        KEYREC["File-key record service"]
        SCRYPT["Telegram session crypto<br/>AES-256-GCM"]
        API --> AUTH
        API --> TGAUTH
        API --> KEYREC
        TGAUTH --> SCRYPT
    end

    subgraph DATA["Persistent services"]
        DB[("PostgreSQL<br/>Prisma · users · sessions<br/>Telegram account + encrypted session")]
        TG[("Telegram MTProto<br/>Saved Messages<br/>encrypted file objects + key record")]
    end

    AUTH <--> DB
    SCRYPT <--> DB
    TGAUTH <--> TG
    KEYREC <--> TG
    TGWEB <-->|Encrypted file chunks<br/>upload / download| TG

    classDef client fill:#e8f1ff,stroke:#4b83c3,color:#142b45
    classDef server fill:#eaf8ef,stroke:#45996a,color:#173b27
    classDef data fill:#fff3df,stroke:#c58b36,color:#4b3210
    class WEB,STATE,CRYPTO,LOCAL,TGWEB client
    class API,AUTH,TGAUTH,KEYREC,SCRYPT server
    class DB,TG data
```

> **Current implementation boundary:** the Fastify API owns Vault authentication, Telegram login/session persistence, account management, and the encrypted file-key record. File upload/download still use the browser-side Telegram client. The diagram shows that existing split; the browser-to-Telegram transfer path is intended to move behind authenticated API routes.

| Area | Current implementation |
| --- | --- |
| Web application | Next.js App Router, React, TypeScript |
| Styling and UI | Tailwind CSS, Radix UI primitives, shadcn/ui components |
| Client state | Zustand |
| Local file index | Dexie / IndexedDB, isolated per authenticated Vault user |
| File transfers | Browser-side Telegram client using MTProto |
| File encryption | Web Crypto API, AES-256-GCM |
| API | Fastify with TypeScript |
| Database | PostgreSQL with Prisma ORM |
| Vault password hashing | Argon2id |
| API session tokens | Random tokens, SHA-256 hashes in the database, HTTP-only cookies |
| Telegram integration | Teleproto / MTProto in the API for authentication and file-key records |
| Tests | Vitest |

### Data flow

1. A user creates a Vault account or signs in through the API.
2. The user connects a Telegram account through the API's login flow.
3. The API encrypts and persists the Telegram session in PostgreSQL.
4. The browser uses the Vault password to protect the file-encryption key. The encrypted key record is stored in Saved Messages through the API.
5. The current file-transfer implementation encrypts file data in the browser and uploads it to Telegram using the browser-side Telegram client.
6. File/folder metadata and transfer-resume state are stored in the browser's per-user IndexedDB database.

**Important:** the API currently handles Vault authentication, Telegram authentication/session persistence, account status, disconnect, and the encrypted file-key record. The existing file upload/download implementation is still browser-side; server-side file-operation migration is not complete.

### Storage model

- **Telegram:** encrypted file contents and the password-protected file-key record.
- **PostgreSQL:** Vault users, hashed API session tokens, Telegram account metadata, and encrypted Telegram session data. The schema also defines file/folder models, but the current browser file index is still stored in IndexedDB.
- **Browser IndexedDB:** file and folder metadata, app settings, thumbnails, the local Vault record/remembered key, and upload-resume data.

An imported JSON backup restores the file index and references; it does not recreate missing Telegram messages or contain the encrypted file contents.

## Security

Security is a core design goal, but the project is still evolving. Do not treat this README as an independent security audit.

- **File contents:** encrypted in the browser with AES-256-GCM before upload.
- **Chunk integrity:** each encrypted chunk uses authenticated additional data tied to its chunk number and total count.
- **Vault password derivation:** the browser Vault record uses PBKDF2-SHA-256 with a per-record salt. The current implementation uses 600,000 iterations by default.
- **Telegram session at rest:** encrypted by the API using AES-256-GCM and a server-side 32-byte key from `TELEGRAM_SESSION_KEY`.
- **Vault account passwords:** hashed with Argon2id; plaintext passwords are not stored.
- **API sessions:** random bearer tokens are delivered in HTTP-only cookies; only SHA-256 token hashes are stored in the database.
- **Rate limits:** Telegram login and sensitive Telegram endpoints have per-session/IP rate limits.

### Important security and reliability notes

- Your Vault password protects access to the file-encryption key. Losing it can make your encrypted files unrecoverable.
- Keep a secure backup of your Vault password. Do not share your Telegram login code, Telegram 2FA password, API secrets, or server encryption key.
- The API's `TELEGRAM_SESSION_KEY` is essential. Back it up securely and keep it stable; losing or changing it without a migration can make stored Telegram sessions undecryptable.
- Telegram is an external storage provider. Account restrictions, message deletion, service limits, or Telegram changes can affect availability.
- Browser storage can be cleared by the user or browser. Keep regular JSON index backups, and remember that an index backup is not a file-content backup.
- The current architecture is hybrid: Telegram session secrets are stored encrypted on the API, while file transfer currently happens from the browser. Avoid describing the project as a backend-free or fully serverless application.

## Getting Started

### Prerequisites

- Node.js compatible with the versions declared by the project.
- npm.
- PostgreSQL.
- A Telegram account.
- Telegram API credentials from [my.telegram.org](https://my.telegram.org).

### 1. Clone the repository

```bash
git clone https://github.com/arunava-12/vault.git
cd vault
```

### 2. Configure the environment

Create a root `.env` file:

```env
# PostgreSQL connection
DATABASE_URL="postgresql://vault_user:your_password@localhost:5432/vault?schema=public"

# API server
PORT=4000
HOST=127.0.0.1
FRONTEND_URL="http://localhost:3000"

# Telegram API credentials from https://my.telegram.org
TELEGRAM_API_ID=your_telegram_api_id
TELEGRAM_API_HASH=your_telegram_api_hash

# Base64-encoded 32-byte key used to encrypt Telegram sessions at rest.
# Generate one with: openssl rand -base64 32
TELEGRAM_SESSION_KEY=your_base64_encoded_32_byte_key

# Browser application
NEXT_PUBLIC_API_URL="http://localhost:4000"
```

Generate the Telegram session encryption key:

```bash
openssl rand -base64 32
```

Use the generated value for `TELEGRAM_SESSION_KEY`. Keep this value secret and persistent. Never commit your real `.env` file.

### 3. Install dependencies

Install the frontend dependencies from the repository root:

```bash
npm install
```

Install the API dependencies:

```bash
cd server
npm install
cd ..
```

### 4. Set up the database

Make sure PostgreSQL is running and the database named in `DATABASE_URL` exists. Then run the Prisma migrations from the repository root:

```bash
npx prisma generate
npx prisma migrate deploy
```

For local development when creating or modifying migrations, use:

```bash
npx prisma migrate dev
```

### 5. Run the API and frontend

Start the API in one terminal:

```bash
cd server
npm run dev
```

Start the frontend in another terminal from the repository root:

```bash
npm run dev
```

The default local addresses are:

- Web application: http://localhost:3000
- API: http://localhost:4000
- API health check: http://localhost:4000/health

The API health endpoint checks database connectivity. A healthy response confirms that the API can reach PostgreSQL; it does not verify Telegram connectivity.

## Project Status

Vault is actively being migrated from its original browser-only design to a hybrid architecture with a dedicated API and database.

| Component | Status |
| --- | --- |
| Main file-manager UI and navigation | Implemented |
| Local folders, file index, favorites, recent, and trash | Implemented client-side |
| Browser-side AES-256-GCM file encryption | Implemented |
| Browser-side Telegram upload/download | Implemented; still uses the legacy browser Telegram client |
| Large-file multipart upload and resume metadata | Implemented client-side |
| JSON file-index export/import | Implemented client-side |
| Vault account registration and login | Implemented in API |
| Cookie-based API sessions | Implemented in API |
| PostgreSQL + Prisma foundation and migrations | Implemented |
| Telegram phone/code/2FA authentication | Implemented in API |
| Encrypted Telegram session persistence | Implemented in API |
| Telegram account status and disconnect endpoints | Implemented in API |
| Encrypted file-key record in Saved Messages via API | Implemented |
| Move file upload/download operations to API | In progress / not yet implemented |
| Persist file/folder operations through authenticated API | Not yet implemented |
| Production deployment and security review | Not documented as complete |

## Roadmap

- [ ] Move Telegram file uploads and downloads from the browser client to authenticated API routes.
- [ ] Persist file and folder metadata through the backend instead of relying solely on IndexedDB.
- [ ] Add integration tests for the complete authentication and file lifecycle.
- [ ] Validate transfer recovery, Telegram rate limits, and session restoration under real network failures.
- [ ] Complete deployment configuration, operational documentation, and a security review.

## Contributing

Contributions, bug reports, and suggestions are welcome. For substantial changes, open an issue first so the approach can be discussed before implementation.

## Disclaimer

Vault is an independent project and is not affiliated with, endorsed by, or officially connected to Telegram. Telegram is a trademark of its respective owner. Use the project in accordance with Telegram's terms and applicable laws.

---

<div align="center">

**Your files. Your Telegram. Your Vault.**

</div>
