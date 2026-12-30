<div align="center">

<img src="./app/icon.svg" width="88" alt="Vault logo" />

# Vault

**A personal cloud drive, powered by your Telegram account.**

Organize your files, encrypt them before upload, and store encrypted data in Telegram Saved Messages.

[Features](#features) · [Architecture](#architecture) · [Getting Started](#getting-started) · [Security](#security) · [Project Status](#project-status)

</div>

---

## What is Vault?

Vault is a self-hostable cloud file manager that uses Telegram Saved Messages as its storage layer.

It combines a familiar drive-style interface with client-side encryption, resumable file transfers, folder organization, previews, favorites, and a local file index.

Vault uses a hybrid architecture: the browser handles encryption and decryption, while an authenticated Fastify API manages Telegram connectivity and encrypted file transport.

## Features

### File management

- **Telegram-backed storage** — store encrypted files in your own Telegram Saved Messages.
- **Folders and organization** — create nested folders, rename and move items, and upload directory structures.
- **File previews** — preview supported images, videos, audio, PDFs, and text files.
- **Favorites, recent files, and trash** — organize and manage your files.
- **Search and sorting** — navigate your collection with grid and list views.
- **Reference verification** — check whether indexed Telegram messages remain available.
- **JSON index backup** — export and import the Vault file/folder index as `vault.json`.

### Encryption and transfers

- **Client-side encryption** — files are encrypted using AES-256-GCM before leaving the browser.
- **Encrypted multipart transfers** — encrypted data is divided into 512 KiB chunks.
- **Authenticated chunks** — chunk authentication is bound to its position and total count.
- **Opaque Telegram objects** — uploaded objects use random `.bin` filenames and generic MIME types.
- **Resumable uploads** — large-upload checkpoints are stored locally in IndexedDB.
- **Parallel transfers** — bounded concurrent workers and retry handling improve transfer reliability.
- **Cancellation support** — uploads can be cancelled and interrupted large uploads can be resumed.
- **Backend Telegram transport** — the API handles Telegram file operations without receiving plaintext files or the Vault file-encryption key.

### Accounts and Telegram connection

- Vault account registration and login.
- Cookie-based API authentication using HTTP-only session cookies.
- Telegram phone-number, verification-code, and two-step verification login.
- Encrypted Telegram session persistence in PostgreSQL.
- Telegram account status and disconnect management.
- Password-protected file-encryption key stored in Telegram Saved Messages.

## Architecture

Vault separates the user interface and cryptographic operations from Telegram transport.

### High-level system architecture

```mermaid
flowchart TB
    USER([User]) --> BROWSER

    subgraph CLIENT["Browser · Next.js application"]
        BROWSER["Next.js / React UI"]
        STATE["Zustand state"]
        CRYPTO["Web Crypto API<br/>AES-256-GCM"]
        LOCAL[("IndexedDB / Dexie<br/>File index · folders · settings<br/>Thumbnails · upload checkpoints")]

        BROWSER <--> STATE
        BROWSER <--> LOCAL
        BROWSER --> CRYPTO
    end

    BROWSER <-->|Authenticated HTTPS<br/>JSON and binary ciphertext| API

    subgraph BACKEND["Vault API · Fastify / TypeScript"]
        API["Fastify API"]
        AUTH["Vault authentication<br/>Argon2id · session validation"]
        TGAUTH["Telegram authentication<br/>OTP · 2FA · session restoration"]
        FILES["Telegram file operations<br/>Upload · download · verify · delete"]
        LOCK["Per-user operation locking"]
        SESSION["Encrypted Telegram session management"]

        API --> AUTH
        API --> TGAUTH
        API --> FILES
        TGAUTH --> SESSION
        FILES --> LOCK
    end

    subgraph STORAGE["Persistent services"]
        DB[("PostgreSQL<br/>Prisma ORM<br/>Users · sessions · Telegram accounts<br/>Upload state")]
        TG[("Telegram MTProto<br/>Saved Messages<br/>Encrypted file objects<br/>Protected file-key record")]
    end

    AUTH <--> DB
    SESSION <--> DB
    LOCK <--> DB
    TGAUTH <--> TG
    FILES <-->|MTProto<br/>Encrypted file chunks| TG

    classDef client fill:#e8f1ff,stroke:#4b83c3,color:#142b45
    classDef server fill:#eaf8ef,stroke:#45996a,color:#173b27
    classDef data fill:#fff3df,stroke:#c58b36,color:#4b3210

    class BROWSER,STATE,CRYPTO,LOCAL client
    class API,AUTH,TGAUTH,FILES,LOCK,SESSION server
    class DB,TG data
```

### Component responsibilities

| Component | Responsibility |
|---|---|
| Next.js / React | User interface and file management |
| Zustand | Client application state |
| Web Crypto API | Browser-side AES-256-GCM encryption and decryption |
| IndexedDB / Dexie | Local file index, settings, thumbnails and upload checkpoints |
| Fastify API | Authentication, Telegram integration and file-operation endpoints |
| Teleproto | Backend Telegram MTProto communication |
| PostgreSQL | User accounts, sessions, Telegram account data and upload state |
| Telegram Saved Messages | Encrypted file storage and protected file-key record |

### Upload data flow

1. The user selects a file in the browser.
2. The browser obtains the Vault file-encryption key.
3. File data is encrypted locally using AES-256-GCM.
4. Encrypted chunks are sent to authenticated API endpoints.
5. The API restores the user's Telegram session and uploads ciphertext through MTProto.
6. Upload state is persisted so interrupted large uploads can resume.
7. The completed Telegram message reference is returned to the browser.
8. File metadata and transfer information are maintained in the local IndexedDB index.

### Download data flow

1. The browser requests a file using its Telegram message reference.
2. The authenticated API retrieves the encrypted file from Telegram.
3. Encrypted data is streamed back to the browser.
4. The browser decrypts and authenticates the chunks using the Vault file key.
5. The original file is reconstructed locally.

**Security boundary:** The API transports encrypted file data. It does not need the plaintext file contents or the browser's Vault file-encryption key.

### Storage model

- **Telegram:** encrypted file contents and the password-protected file-key record.
- **PostgreSQL:** Vault users, API sessions, Telegram account information, encrypted Telegram sessions and Telegram upload state.
- **Browser IndexedDB:** file/folder index, app settings, thumbnails, local Vault information and upload-resume checkpoints.

An imported JSON backup restores file metadata and references; it does not recreate missing Telegram messages or contain the encrypted file contents.

## Security

Security is a core design goal. This project is evolving and has not been presented as independently security-audited.

- **File encryption:** AES-256-GCM performed in the browser.
- **Chunk integrity:** authenticated additional data binds encrypted chunks to their position and total count.
- **Password derivation:** PBKDF2-SHA-256 with a per-record salt and 600,000 iterations by default.
- **Telegram session encryption:** AES-256-GCM using a server-side 32-byte key.
- **Vault password hashing:** Argon2id.
- **API sessions:** random session tokens delivered through HTTP-only cookies; SHA-256 token hashes stored in PostgreSQL.
- **Sensitive endpoint protection:** rate limits on Telegram login and sensitive Telegram operations.
- **Transfer isolation:** backend file transport operates on encrypted data.

### Important security and reliability notes

- Losing your Vault password can make encrypted files unrecoverable.
- Keep a secure backup of your Vault password.
- Never share Telegram login codes, Telegram 2FA passwords, API secrets or server encryption keys.
- `TELEGRAM_SESSION_KEY` must remain secret and stable. Losing or changing it without a migration can make stored Telegram sessions undecryptable.
- Telegram is an external storage provider. Account restrictions, message deletion and service limits can affect availability.
- Browser storage can be cleared. Keep regular JSON index backups.
- A JSON index backup is not a backup of file contents.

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
DATABASE_URL="postgresql://vault_user:your_password@localhost:5432/vault?schema=public"

PORT=4000
HOST=127.0.0.1
FRONTEND_URL="http://localhost:3000"

TELEGRAM_API_ID=your_telegram_api_id
TELEGRAM_API_HASH=your_telegram_api_hash

TELEGRAM_SESSION_KEY=your_base64_encoded_32_byte_key

NEXT_PUBLIC_API_URL="http://localhost:4000"
```

Generate the Telegram session encryption key:

```bash
openssl rand -base64 32
```

Keep the generated key secret and persistent. Never commit your real `.env` file.

### 3. Install dependencies

Frontend:

```bash
npm install
```

API:

```bash
cd server
npm install
cd ..
```

### 4. Set up the database

Make sure PostgreSQL is running and the database specified in `DATABASE_URL` exists.

Run the Prisma commands from the repository root:

```bash
npx prisma generate
npx prisma migrate deploy
```

For local development when creating or modifying migrations:

```bash
npx prisma migrate dev
```

### 5. Run the application

Start the API in one terminal:

```bash
cd server
npm run dev
```

Start the frontend in another terminal:

```bash
npm run dev
```

Default local addresses:

- Web application: `http://localhost:3000`
- API: `http://localhost:4000`
- API health check: `http://localhost:4000/health`

The health endpoint checks database connectivity; it does not independently verify Telegram connectivity.

## Project Status

| Component | Status |
|---|---|
| Main file-manager UI and navigation | Implemented |
| Local folders, favorites, recent files and trash | Implemented client-side |
| Browser-side AES-256-GCM encryption/decryption | Implemented |
| Backend Telegram file upload | Implemented |
| Backend Telegram file download | Implemented |
| Encrypted multipart transfers | Implemented |
| Large-file upload checkpoints and resume | Implemented |
| Upload cancellation and retry handling | Implemented |
| Telegram file verification and deletion | Implemented |
| Vault account registration and login | Implemented |
| Cookie-based API sessions | Implemented |
| PostgreSQL and Prisma foundation | Implemented |
| Telegram phone/code/2FA authentication | Implemented |
| Encrypted Telegram session persistence | Implemented |
| Telegram account status and disconnect | Implemented |
| Encrypted file-key record in Saved Messages | Implemented |
| Persistent file/folder metadata through API | Pending |
| Comprehensive integration and recovery testing | Pending |
| Production deployment and security review | Pending |

## Roadmap

- [ ] Persist file and folder metadata through the backend.
- [ ] Add comprehensive integration tests for authentication and the complete file lifecycle.
- [ ] Further validate transfer recovery under network failures and Telegram rate limits.
- [ ] Improve cross-device metadata synchronization.
- [ ] Complete deployment configuration and operational documentation.
- [ ] Conduct a security review.

## Contributing

Contributions, bug reports and suggestions are welcome. For substantial changes, open an issue first so the approach can be discussed before implementation.

## Disclaimer

Vault is an independent project and is not affiliated with, endorsed by or officially connected to Telegram. Telegram is a trademark of its respective owner. Use this project in accordance with Telegram's terms and applicable laws.

---

<div align="center">

**Your files. Your Telegram. Your Vault.**

</div>