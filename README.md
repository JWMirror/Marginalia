
<p align="center">
  <img src="docs/logo.png" width="256" height="256" alt="Marginalia">
</p>

# Marginalia

A desktop ebook reader with a built-in AI companion.

> _Marginalia (n.) — notes, comments, and annotations made in the margins of a book; from Latin marginalis, "of the margin."_

## About This Fork

This is a personal fork of [Marginalia](https://github.com/eddmann/Marginalia), originally developed by [Edd Mann](https://github.com/eddmann).

This fork focuses on improving the AI-assisted reading experience for technical textbooks, mathematics, and personal learning.

### Enhancements over the original version

- Improved Codex OAuth authentication and error handling.
- Dynamic discovery of available Codex models.
- Codex as the default AI provider, while retaining Anthropic support.
- Markdown and LaTeX mathematical rendering.
- Accurate PDF region selection with coordinate-safe cropping.
- Multiple PDF image attachments in a single AI question.
- Single-page PDF Fit Width and double-page Fit Page defaults with responsive layout.
- Removal of inactive cloud synchronization controls.
- Improved diagnostic logging, rendering tests, and PDF layout diagnostics.
- Documentation of local-first storage and data privacy.

The original project name, authorship, and license are retained.

<p align="center">
  <img src="docs/screenshot-reader.png" alt="Marginalia showing an ebook chapter with the AI chat sidebar open">
</p>

<table>
  <tr>
    <td><img src="docs/screenshot-highlight-text.png" alt="Selecting a code passage with the highlight and annotation toolbar"></td>
    <td><img src="docs/screenshot-highlight-chat.png" alt="Asking a question about a highlighted code snippet"></td>
  </tr>
</table>

*Screenshots from the original Marginalia project.*

## What it does

Marginalia was originally built to aid in reading technical books, inspired by Andrej Karpathy's [reader3](https://github.com/karpathy/reader3).

Select a passage, ask a question, and have an ongoing conversation about it without leaving the page.

Marginalia combines a slimmed-down fork of [Readest](https://github.com/readest/readest), an open-source ebook reader, with [Pi](https://github.com/badlogic/pi-mono), an AI agent framework, into a single desktop app.

Read on the left, chat on the right. The AI knows what book you're reading, what chapter you're in, and has the full chapter text as context.

## Features

### Reading

- EPUB, PDF, MOBI, AZW/AZW3, FB2, CBZ, TXT, Markdown
- Page and scroll mode
- Highlights, bookmarks, and annotations
- Export annotations as Markdown
- Full-text search
- Dark, light, and automatic themes
- Customizable fonts, margins, and layout

### AI Chat

- Collapsible sidebar panel
- Select text and click "Ask AI" to discuss it
- Full chapter text included as context
- Multiple conversations per book, persisted across sessions
- Web search for real-world context beyond the book
- Dynamic discovery of available Codex models
- Claude model support
- Automatic loading of authentication credentials
- Markdown and LaTeX mathematical rendering
- PDF region selection and image-based questions
- Improved authentication and error handling

## Local-first storage

The desktop app is local-first. Imported books, reading progress, bookmarks, notes, and chat history are stored in the local application data directory.

The current desktop UI does not automatically upload books or synchronize library data to Readest cloud services. Legacy cloud code and metadata fields remain for compatibility with existing data and are not used by the local import flow.

AI questions are a separate external transfer: the question and the relevant book context are sent to the selected AI provider. If an image is attached, that image is sent as well.

When web search is enabled, search queries are also sent to the configured search service.

Do not include sensitive information in book content or questions unless you intend to share it with those services.

## How it works

The app uses existing Claude Code and Codex CLI credentials without requiring separate API keys for these integrations.

Credentials are loaded from:

- **Claude Code** — macOS Keychain (service `Claude Code-credentials`)
- **Codex CLI** — `~/.codex/auth.json`

Codex is the preferred default provider in this fork. Available Codex models are discovered dynamically rather than relying solely on a hardcoded model list.

Model availability depends on your account and provider.

If you encounter a Codex authentication error, authenticate again using:

```bash
codex login
```

## Installation

### This Fork

Prebuilt macOS Apple Silicon packages for this fork are available from the
[JWMirror/Marginalia releases](https://github.com/JWMirror/Marginalia/releases).
The packages are built for personal use and may not be Apple Developer signed
or notarized.

To build the modified version from source:

```bash
git clone https://github.com/JWMirror/Marginalia.git
cd Marginalia
make install
make build
```

The `v0.1.0` release includes the current PDF layout and region-selection fixes,
multi-image AI attachments, and the associated regression tests.

### Original Marginalia

The original version is available through Homebrew:

```bash
brew install eddmann/tap/marginalia
```

Prebuilt releases of the original project are also available from [GitHub Releases](https://github.com/eddmann/Marginalia/releases):

- **macOS:** `.dmg` (Apple Silicon and Intel)
- **Linux:** `.AppImage` or `.deb`

These installation methods provide the original version, not the enhancements included in this fork.

## Development

Requires Rust, Node.js 20+, and pnpm.

```bash
make install   # Install all dependencies
make dev       # Start development server
make build     # Build production app
make lint      # Run all linting
make fmt       # Format all code
make clean     # Remove all build artifacts
```

## Built with

- [Marginalia](https://github.com/eddmann/Marginalia) — original project
- [Readest](https://github.com/readest/readest) — ebook reader
- [Pi](https://github.com/badlogic/pi-mono) — AI agent framework
- [Tauri v2](https://tauri.app) — native desktop runtime

## License

AGPL-3.0 — the same license as the original Marginalia project and Readest.

See [LICENSE](LICENSE) for details.
