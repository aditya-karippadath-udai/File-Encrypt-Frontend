<div align="center">

![Aegis File Encryption Tool — Live Cryptographic Hero](docs/svg/hero-aegis-live.svg)

# 🛡️ Aegis — File Encryption Tool

**A local-first, air-gapped, high-performance desktop file encryption & decryption suite powered by Tauri 2, Rust, Argon2id, and XChaCha20-Poly1305.**

[![Version](https://img.shields.io/badge/version-1.0.0-blue.svg?style=flat-square)](https://github.com/aegis-security/file-encryption-tool/releases)
[![License](https://img.shields.io/badge/license-Apache_2.0-emerald.svg?style=flat-square)](LICENSE)
[![Tauri](https://img.shields.io/badge/Tauri-2.11-orange.svg?style=flat-square&logo=tauri)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-1.77+-red.svg?style=flat-square&logo=rust)](https://www.rust-lang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB.svg?style=flat-square&logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Cipher](https://img.shields.io/badge/Cipher-XChaCha20--Poly1305-blueviolet.svg?style=flat-square)](https://en.wikipedia.org/wiki/ChaCha20-Poly1305)
[![KDF](https://img.shields.io/badge/KDF-Argon2id_RFC_9106-teal.svg?style=flat-square)](https://datatracker.ietf.org/doc/html/rfc9106)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg?style=flat-square)](#platform-support)
[![Security](https://img.shields.io/badge/Zero-Telemetry%20%7C%20Zero--Cloud-brightgreen.svg?style=flat-square)](#security-guarantees)

</div>

---

## 📖 Table of Contents

- [Overview](#-overview)
- [How It Works (Live Diagrams)](#-how-it-works-live-diagrams)
  - [Streaming Encryption & Decryption Pipeline](#1-streaming-encryption--decryption-pipeline)
  - [AEGIS v1 Binary Container Anatomy](#2-aegis-v1-binary-container-anatomy)
  - [Batch Worker Pool & Atomic Recovery](#3-batch-worker-pool--atomic-recovery)
  - [Hybrid Desktop & IPC Architecture](#4-hybrid-desktop--ipc-architecture)
- [Core Highlights](#-core-highlights)
- [Security Guarantees](#-security-guarantees)
- [Repository Layout](#-repository-layout)
- [Platform Support](#-platform-support)
- [Installation Guide](#-installation-guide)
  - [Pre-Built Binaries](#pre-built-binaries)
  - [Building from Source](#building-from-source)
- [🐧 Debian / Ubuntu (.deb) Package Guide](#-debian--ubuntu-deb-package-guide)
- [Automated CI/CD (.deb Release Workflow)](#-automated-cicd-deb-release-workflow)
- [Usage Guide](#-usage-guide)
- [Configuration & Performance Tuning](#-configuration--performance-tuning)
- [Troubleshooting & Linux Graphics](#-troubleshooting--linux-graphics)
- [Development & Verification](#-development--verification)
- [License](#-license)

---

## 🌟 Overview

**Aegis File Encryption Tool** is an industrial-grade, local-first desktop application designed for streaming authenticated encryption and decryption of sensitive files. Built on **Tauri 2** with a native **Rust** cryptographic core and a **React 19 / TypeScript** interface, Aegis keeps keys, passphrases, and plaintext strictly offline.

1. **Zero External Communication**: No cloud sync, no analytics, no outbound network sockets, and strict WebView Content Security Policy (`default-src 'self'; script-src 'self'`).
2. **Constant-Memory Streaming Cryptography**: Processes multi-gigabyte files in bounded chunks (default **64 KiB** in the Rust crypto stream) without loading entire files into RAM.
3. **Tamper-Evident Authenticated Containers**: Every chunk and metadata block is sealed with **XChaCha20-Poly1305** and Additional Authenticated Data (AAD) binding chunk index `k` and finality `is_last`.
4. **Crash-Resilient Atomic Writes**: Outputs stream to `.aegis_tmp_<uuid>` staging files and are atomically renamed only after full cryptographic verification.
5. **Startup Diagnostics & Error Resilience**: Includes a visible startup handshake gate (`StartupGate`), sanitized `ErrorBoundary`, and automatic Linux/VMware WebKitGTK graphics adaptation.

---

## 🔬 How It Works (Live Diagrams)

All diagrams below are **live animated SVGs** under [`docs/svg/`](docs/svg) illustrating Aegis's runtime pipelines, binary container layout, and IPC architecture.

### 1. Streaming Encryption & Decryption Pipeline

![Aegis Streaming Encryption and Decryption Pipeline](docs/svg/encryption-pipeline-live.svg)

1. **Read-Only Source & CSPRNG (`OsRng`)**: Aegis opens the source file read-only and draws a fresh 128-bit **Salt** (`16 B`) and 192-bit **BaseNonce** (`24 B`).
2. **Memory-Hard Key Derivation (`Argon2id`)**: Derives a 256-bit `DerivedKey` wrapped in `Zeroize` + `ZeroizeOnDrop` using RFC 9106 Argon2id (default: `64 MiB` RAM, `3` iterations, `4` lanes).
3. **Deterministic Per-Chunk Nonces & AAD**:
   - `chunk_nonce(k) = base_nonce[0..16] || (u64::from_be_bytes(base_nonce[16..24]).wrapping_add(k))`
   - `k = 0` encrypts `OriginalFileMetadata` JSON with the raw header preamble as AAD.
   - `k = 1..N` encrypts file chunks with `AAD = [k (8B BE) | is_last (1B)]`.
4. **Atomic Staging & Verification**: Encryption/decryption writes to `.aegis_tmp_<uuid>`, flushes all buffers, and renames atomically—or deletes the temp file cleanly on cancellation or authentication failure.

---

### 2. AEGIS v1 Binary Container Anatomy

![AEGIS v1 Binary Container Format](docs/svg/container-format-live.svg)

| Offset / Section | Field | Size | Purpose |
| :--- | :--- | :--- | :--- |
| Preamble | `MAGIC` | 5 bytes | Fixed ASCII `"AEGIS"` signature |
| Preamble | `version \| algorithm \| kdf \| nonce_strategy` | 4 bytes | `0x01 \| 0x01 \| 0x01 \| 0x01` (v1, XChaCha20-Poly1305, Argon2id, Sequential) |
| Preamble | `m_cost \| t_cost \| p_cost` | 12 bytes | Big-Endian `u32` Argon2id parameters |
| Preamble | `salt_len \| salt` | 1 + 16 bytes | Salt length prefix + 128-bit CSPRNG salt |
| Preamble | `base_nonce` | 24 bytes | 192-bit random base nonce |
| Preamble | `chunk_size` | 4 bytes | Big-Endian `u32` chunk size (`4 KiB` – `16 MiB`, default `64 KiB`) |
| Metadata | `meta_len \| encrypted_metadata` | 4 + N bytes | AEAD-sealed JSON (`file_name`, `file_size`, `extension`, `created_at`) using `k = 0` & Preamble AAD |
| Data Chunks | `[chunk_len (4B BE) \| is_last (1B) \| ciphertext + 16B tag]` | Stream | Sequential authenticated chunks (`k = 1..N`) terminating with `is_last = 1` |

---

### 3. Batch Worker Pool & Atomic Recovery

![Aegis Batch Worker Pool and Recovery](docs/svg/batch-recovery-live.svg)

- **Smart Quick Queue**: Dropping files onto **Dashboard** or **Encrypt** auto-classifies `.enc` / `.aegis` / `.vault` inputs for **Decryption** and all others for **Encryption**.
- **Conflict Planning (`OutputPathService`)**: Sanitizes filenames against path traversal and resolves collisions via **Ask**, **Auto-Rename** (`file (1).enc`), **Overwrite**, or **Skip**.
- **Multi-Worker `OperationManager`**: Runs `1` to `8` concurrent jobs with live progress telemetry, pause/resume, and instantaneous per-job cancellation.
- **Crash Recovery (`RecoveryService`)**: Scans directories on startup (`detect_stale_temp_files`) to let users inspect or clean orphaned `.aegis_tmp_*` files via `RecoveryBanner`.

---

### 4. Hybrid Desktop & IPC Architecture

![Aegis Hybrid Desktop Architecture](docs/svg/architecture-ipc-live.svg)

---

## ⚡ Core Highlights

- **🔒 Authenticated Streaming AEAD**: XChaCha20-Poly1305 with a 192-bit nonce per chunk and 128-bit Poly1305 authentication tag.
- **🛡️ Memory-Hard Key Derivation**: Argon2id (RFC 9106) configurable within safe bounds (`8 MiB – 1 GiB`, `1 – 32` iterations, `1 – 16` threads).
- **🧹 Zeroize Memory Scrubbing**: Derived keys and sensitive passphrase buffers implement `Zeroize` / `ZeroizeOnDrop`.
- **📦 Native Drag-and-Drop & File Pickers**: Native OS file/folder dialogs via `rfd` plus drag-and-drop batch queuing.
- **🐧 Smart Linux / VMware Rendering**: Automatically detects virtualized GPUs (VMware, VirtualBox, QEMU/KVM, Parallels) or missing `/dev/dri/renderD*` nodes and applies WebKitGTK software/compositing safeguards without degrading bare-metal GPU acceleration.
- **🩺 Startup Handshake & Error Boundary**: `StartupGate` verifies frontend readiness and backend `health_check()`/`get_app_info()`, while `ErrorBoundary` catches render exceptions with sanitized diagnostics (passwords, keys, and hex hashes redacted).

---

## 🔐 Security Guarantees

| Security Property | Implementation Details |
| :--- | :--- |
| **Confidentiality** | 256-bit symmetric encryption using XChaCha20 stream cipher. |
| **Integrity & Authenticity** | 128-bit Poly1305 MAC tag verified on header metadata and every data chunk. |
| **Anti-Reordering** | Big-endian 64-bit chunk index `k` is bound into both the nonce derivation and AAD. |
| **Anti-Truncation & Trailing Byte Defense** | Terminal chunk requires `is_last = 1` in AAD and rejects any trailing bytes past EOF. |
| **Metadata Privacy** | Original filename, size, extension, and timestamp are encrypted inside the container header (`k = 0`). |
| **Zero Data Leaks** | Plaintext inputs open read-only and are preserved unless explicitly removed by the user. |
| **Strict CSP** | Tauri WebView enforces `default-src 'self'; script-src 'self'` with zero external font/script network loads. |

See [SECURITY.md](SECURITY.md) for the vulnerability disclosure policy and cryptographic threat model.

---

## 📂 Repository Layout

```text
.
├── .github/workflows/
│   └── build-deb.yml            # Ubuntu 22.04 CI build, Rust/TS checks, .deb bundle & GitHub Release
├── docs/svg/                    # Live animated SVGs embedded in README
│   ├── hero-aegis-live.svg
│   ├── encryption-pipeline-live.svg
│   ├── container-format-live.svg
│   ├── batch-recovery-live.svg
│   └── architecture-ipc-live.svg
├── src/                         # React 19 + TypeScript + Tailwind CSS frontend
│   ├── components/              # AppLayout, StartupGate, RecoveryBanner, ErrorBoundary, Queue/File UI
│   ├── pages/                   # Dashboard, Encrypt, Decrypt, Queue, History, Session, Settings
│   ├── services/                # Tauri IPC wrappers & Browser WebCrypto evaluation fallbacks
│   ├── stores/                  # Zustand state stores (Queue, File, UI, Engine, Settings, Recovery)
│   └── utils/                   # Password strength meter & sanitized startupDiagnostics
└── src-tauri/                   # Tauri 2 + Rust native core
    ├── src/
    │   ├── commands/            # Tauri IPC command handlers
    │   ├── crypto/              # Argon2id KDF, BaseNonce, AEGIS v1 format, streaming encrypt/decrypt
    │   ├── operations/          # Concurrent batch OperationManager & scheduler
    │   ├── services/            # Encryption, Decryption, File, OutputPath, Recovery, Security, System
    │   ├── main.rs              # Linux/VMware WebKitGTK graphics auto-detection & entry point
    │   └── lib.rs               # Tauri builder, debug-only Web Inspector, clean shutdown handler
    └── tests/                   # Rust end-to-end cryptographic integration tests
```

---

## 💻 Platform Support

| Operating System | Architecture | Supported Formats | Status |
| :--- | :--- | :--- | :--- |
| **Linux (Debian / Ubuntu)** | `x86_64`, `aarch64` | `.deb` installer | ✅ Supported & CI Automated |
| **Linux (Universal)** | `x86_64` | `.AppImage` | ✅ Supported |
| **Windows** | `x86_64`, `ARM64` | `.msi`, `.exe` (NSIS) | ✅ Supported |
| **macOS** | Apple Silicon, Intel | `.dmg`, `.app` | ✅ Supported |
| **Web Browser** | Modern evergreen browsers | WebCrypto evaluation mode | ✅ Preview / UI Testing |

---

## 🚀 Installation Guide

### Pre-Built Binaries

Download the latest release installer from [Releases](https://github.com/aegis-security/file-encryption-tool/releases):

- **Ubuntu / Debian**:
  ```bash
  sudo apt update
  sudo apt install ./file-encryption-tool_1.0.0_amd64.deb
  ```
- **Windows**: Run `File-Encryption-Tool_1.0.0_x64-setup.exe` or `.msi`.
- **macOS**: Open `File-Encryption-Tool_1.0.0_universal.dmg` and drag **File Encryption Tool** to Applications.

---

### Building from Source

#### Prerequisites

1. **Node.js**: `v20+` / `v22 LTS` ([Download Node.js](https://nodejs.org/))
2. **Rust**: `v1.77+` ([Install Rust](https://rustup.rs/)):
   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```
3. **Linux System Dependencies (Ubuntu / Debian)**:
   ```bash
   sudo apt-get update
   sudo apt-get install -y \
     build-essential \
     curl \
     wget \
     file \
     libssl-dev \
     libayatana-appindicator3-dev \
     librsvg2-dev \
     patchelf \
     libgtk-3-dev \
     libwebkit2gtk-4.1-dev \
     libglib2.0-dev \
     pkg-config
   ```

#### Build & Run Commands

```bash
# 1. Install JavaScript dependencies
npm ci   # or npm install

# 2. Typecheck frontend
npm run lint

# 3. Run in browser development mode (http://localhost:3000)
npm run dev

# 4. Launch native Tauri 2 desktop app in development mode (auto-opens Web Inspector in debug builds)
npm run tauri dev

# 5. Build production frontend & Tauri release bundles
npm run build
npm run tauri build
```

---

## 🐧 Debian / Ubuntu (.deb) Package Guide

### Build Only the `.deb` Installer

```bash
npm run build
npm run tauri build -- --bundles deb
```

Output path:

```text
src-tauri/target/release/bundle/deb/file-encryption-tool_1.0.0_amd64.deb
```

### Install, Verify, Launch & Uninstall

```bash
# Install cleanly with automatic runtime dependency resolution
sudo apt install ./src-tauri/target/release/bundle/deb/file-encryption-tool_1.0.0_amd64.deb

# Verify installed files (/usr/bin/file-encryption-tool, .desktop entry, hicolor icons)
dpkg -s file-encryption-tool
dpkg -L file-encryption-tool

# Launch from terminal
file-encryption-tool

# Uninstall (keep user config) vs complete purge
sudo apt remove file-encryption-tool
sudo apt purge file-encryption-tool && sudo apt autoremove --purge -y
```

To remove user app cache/config completely after purging:

```bash
rm -rf ~/.config/com.aegis.fileencryption ~/.local/share/com.aegis.fileencryption ~/.cache/com.aegis.fileencryption
```

---

## 🤖 Automated CI/CD (`.deb` Release Workflow)

[`.github/workflows/build-deb.yml`](.github/workflows/build-deb.yml) automates Ubuntu `.deb` builds on `ubuntu-22.04` (Node.js 22 LTS + stable Rust + `rustfmt` + Cargo/npm caching):

1. Verifies system libraries (`webkit2gtk-4.1`, `gtk+-3.0`, `ayatana-appindicator3-0.1`, `openssl`, `librsvg-2.0`).
2. Runs `npm run lint`, `cargo fmt --check`, `cargo check --all-targets`, and `cargo test`.
3. Builds `npm run build` and `npm run tauri build -- --bundles deb` and uploads the `.deb` artifact.
4. Automatically publishes a GitHub Release when pushing a `v*` tag (e.g. `v1.0.0`) or when triggered manually via **Actions → Run workflow** with `publish_release: true` (PRs and pushes to `main` never auto-publish).

---

## 📖 Usage Guide

1. **Encrypt Files**: Open **Encrypt**, drop or pick files, verify the strength meter & passphrase, choose output behavior (adjacent or custom directory), and click **Encrypt Files**.
2. **Decrypt Files**: Open **Decrypt**, select `.enc` / `.aegis` / `.vault` containers, enter the original passphrase, and click **Decrypt Files**. Original filenames and timestamps are restored from encrypted header metadata.
3. **Quick Queue**: Drop mixed files directly onto **Dashboard** or **Encrypt**; Aegis auto-routes `.enc`/`.aegis`/`.vault` files to decryption and other files to encryption.
4. **Queue & History**: Monitor live worker progress (`1–8` concurrent jobs), pause/resume, cancel single items, and review session summaries.
5. **Crash Recovery**: Click **Check for Temporary Files** (or act on the startup `RecoveryBanner`) to inspect or clean up orphaned `.aegis_tmp_*` staging files.

---

## ⚙️ Configuration & Performance Tuning

| Setting | Default Value | Range / Options | Description |
| :--- | :--- | :--- | :--- |
| **Theme** | `dark` | `dark`, `light`, `system` | UI color theme persisted locally |
| **Max Concurrent Jobs** | `2` | `1` – `8` | Simultaneous worker threads in `OperationManager` |
| **Streaming Chunk Size** | `64 KiB` (Rust) | `4 KiB` – `16 MiB` | Per-chunk buffer size recorded in container header |
| **Argon2id Memory (`m_cost`)** | `64 MiB` (`65536 KiB`) | `8 MiB` – `1 GiB` | Memory hardness parameter (`crypto/key_derivation.rs`) |
| **Argon2id Iterations (`t_cost`)** | `3` | `1` – `32` | Time cost iterations (`crypto/key_derivation.rs`) |
| **Argon2id Parallelism (`p_cost`)** | `4` | `1` – `16` | Parallel lanes (`crypto/key_derivation.rs`) |
| **Default Conflict Strategy** | `ask` | `ask`, `rename`, `overwrite`, `skip` | Destination file collision handling |
| **Preserve Original Files** | `true` | `true` / `false` | Keeps source files untouched after processing |

---

## ❓ Troubleshooting & Linux Graphics

### Blank Window / WebKitGTK Rendering on Linux VMs (VMware, VirtualBox, QEMU)

On Linux, `src-tauri/src/main.rs` (`configure_linux_graphics_env`) automatically avoids blank WebKitGTK surfaces:
- Sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` if unset (keeps hardware GL active on bare-metal GPUs).
- Checks `/sys/class/dmi/id/*` for VM vendors (`vmware`, `virtualbox`, `qemu`, `kvm`, `bochs`, `parallels`) and checks `/dev/dri/renderD*`. When running inside a VM or without a hardware render node, it enables `WEBKIT_DISABLE_COMPOSITING_MODE=1` and `LIBGL_ALWAYS_SOFTWARE=1`.

Override switches when launching from terminal:

```bash
# Force hardware rendering (bypass VM/render-node auto-fallback)
AEGIS_FORCE_HARDWARE_RENDERING=1 file-encryption-tool

# Explicitly force software rendering on any Linux system
AEGIS_SOFTWARE_RENDERING=1 file-encryption-tool
```

### "Authentication failed: Invalid password or corrupted container."

The passphrase is incorrect, or the container header/metadata/chunks were modified or truncated. Double-check Caps Lock and keyboard layout; Aegis cannot recover lost passphrases.

### Missing WebKitGTK Shared Library on Linux

```bash
sudo apt install libwebkit2gtk-4.1-0
```

---

## 🧪 Development & Verification

```bash
# Frontend TypeScript verification & production build
npm run lint
npm run build

# Rust formatting, lints, and full cryptographic/service test suite
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## 📄 License

Licensed under the **Apache License, Version 2.0**. See [LICENSE](LICENSE) for full details.
