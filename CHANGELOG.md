# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-28

### Added

- Multiple PDF region images can be attached to one AI Chat question.
- Ordered image previews with independent removal and enlarged preview.
- PDF Fit Width, Fit Page, zoom controls, and responsive fixed-sidebar layout.
- PDF layout diagnostics for spread mode, zoom, container size, page size, and offset.
- Regression tests for PDF coordinate mapping, image attachments, provider messages, and layout mode resolution.

### Fixed

- Corrected PDF region coordinate mapping across zoom, scrolling, device-pixel-ratio, and canvas transforms.
- Fixed dark/blank PDF region captures caused by stale or incomplete canvas renders.
- Fixed Single Page mode retaining the internal two-page spread model during initial navigation.
- Preserved pending image attachments after failed AI requests for retry.

### Changed

- PDF defaults to Single Page + Fit Width while retaining user-selectable Auto Spread and Fit Page modes.
- Chat history preserves and renders all images attached to a message.

## [0.0.2] - 2026-03-25

### Added

- Web search tool for the reading companion, powered by Exa AI neural search
- Toggle button in the chat input bar to enable/disable web search
- Search indicator shown while the agent queries the web

## [0.0.1] - 2026-03-23

### Added

- Desktop ebook reader built with Next.js and Tauri, forked from Readest
- Support for EPUB, PDF, MOBI, AZW/AZW3, FB2, CBZ, TXT, and Markdown formats
- AI chat companion powered by Claude and GPT models with full chapter context
- Select text and send to AI chat for discussion
- Conversation persistence with per-book chat history saved to disk
- Drag-to-resize chat panel
- Highlights, notes, and annotations
- Text-to-Speech support
- Library management with author and series grouping
- Light/dark theme with system preference detection
- Claude Code and Codex CLI authentication support

[0.1.0]: https://github.com/JWMirror/Marginalia/compare/v0.0.2...v0.1.0
[0.0.2]: https://github.com/eddmann/Marginalia/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/eddmann/marginalia/releases/tag/v0.0.1
