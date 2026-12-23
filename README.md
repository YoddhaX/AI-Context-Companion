# AI Context Companion

[![CI/CD Pipeline](https://github.com/vib3withsimran/AI-Context-Companion/actions/workflows/ci.yml/badge.svg)](https://github.com/vib3withsimran/AI-Context-Companion/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20Extension-Manifest%20V3-blue)](https://developer.chrome.com/docs/extensions/mv3/intro/)

**100% Free & Open Source · No Login Required.**

AI Context Companion helps developers, researchers, and everyday AI users track usage limits, improve rough prompts, and hand off structured conversation and coding context across AI assistants — locally in the browser, with optional Bring Your Own Key (BYOK) AI synthesis.

- **Website**: [ai-context-companion.vercel.app](https://ai-context-companion.vercel.app)
- **Chrome Web Store**: [Install AI Context Companion](https://chromewebstore.google.com/detail/ai-context-companion/dchpdeefnchcehnjjeggbamkmehhmahp)

---

## 🎬 Official Launch Trailer

[![Watch the Context Companion launch trailer](https://img.youtube.com/vi/gCRyzfxDDdk/maxresdefault.jpg)](https://www.youtube.com/watch?v=gCRyzfxDDdk)

Discover how Context Companion helps you track AI usage,
improve prompts and transfer context across AI assistants.
---

## Core Features

### 1. Usage Tracker
Monitor estimated local turn counts across supported AI web chats, plus Claude 5-hour session and 7-day weekly usage windows with reset countdowns, threshold notifications (`80%` default and `0%` window-reset alerts), and a toolbar percentage badge when `claude.ai` is active.

- Claude session/reply tracking relies on your active browser session and optional page-reply reader; other assistants use local turn-count estimates against configurable defaults in Settings.
- [![Watch Usage Tracker Video ShowCase](https://img.youtube.com/vi/XhnZQ-K3LaE/maxresdefault.jpg)](https://www.youtube.com/watch?v=XhnZQ-K3LaE)

### 2. Prompt Improver
Rewrite rough prompts into clear, actionable requests using four presets (`Clear`, `Code`, `Structured`, `Concise`) with Before/After comparison, model-aware formatting (XML for Claude, Markdown for others), and an in-chat floating bar (`Alt+I` with Undo).

- Works 100% offline with local heuristics by default, or with your own API key (BYOK).
- [![Watch Prompt Improver Video ShowCase](https://img.youtube.com/vi/B5h8ArNfOig/maxresdefault.jpg)](https://www.youtube.com/watch?v=B5h8ArNfOig)

### 3. Chat Handoff
Turn an active thread into a modular **Context Capsule** (`Goal`, `What Failed`, `Decisions`, `Code`, `Next Steps`, `Transcript`):

1. On a supported chat page, press `Alt+H` on Windows/Linux, or `Command+Shift+H` on macOS, to open the popup. If it doesn't open, click the extension icon.
2. Select the **Handoff** tab and use **Chat Handoff**.
3. Select **Capture this chat** to generate the capsule.

Copy the capsule to the clipboard, export it as a `.md` file, or insert it directly into another AI chat composer — **never auto-sent**; you review and press Enter.

- [![Watch Chat Handoff Video ShowCase](https://img.youtube.com/vi/65OYVfCaSvY/maxresdefault.jpg)](https://www.youtube.com/watch?v=65OYVfCaSvY)

### 4. Code Handoff
Preserve mid-project coding state when an assistant hits a limit:
- Extracts named and unnamed code blocks from chats and tracks file versions (`created`, `modified`, `unchanged` with 1-line change summaries).
- Inserts a `<<<HANDOFF_STATUS>>>` checkpoint prompt (manual send) or reads Claude `TurnStatus` progress UI.
- Parses local project `.zip` archives in-browser via `fflate` (skipping `node_modules/`, `.git/`, `.env*`, lockfiles, and binaries, enforcing `25 MB` compressed / `200 KB` per-file / `2000` files / `20 MB` inflated caps).
- Trims context to provider-keyed approximate token budgets (`Lean` / `Full`) and wraps output in `<handoff_data untrusted="true">` framing.

---

## Supported AI Assistants & Compatibility

| Provider | Chat Handoff & In-Chat Bar | Local Turn Tracking | Usage API / Reply Reader | Source Code Capture |
|---|---|---|---|---|
| **Claude** (`claude.ai`) | Supported | Supported | Supported (session + reply reader) | Default passive + manual |
| **ChatGPT** (`chatgpt.com`) | Supported | Supported | — | Manual / Coding mode |
| **Gemini** (`gemini.google.com`) | Supported | Supported | — | Manual / Coding mode |
| **DeepSeek** (`chat.deepseek.com`) | Supported | Supported | — | Manual / Coding mode |
| **Perplexity** (`perplexity.ai`) | Supported | Supported | — | Experimental (manual) |
| **Grok** (`grok.com`) | Supported | Supported | — | Experimental (manual) |
| **Copilot** (`copilot.microsoft.com`) | Supported | Supported | — | Experimental (manual) |

---

## Local-First, BYOK & Privacy

- **Zero Content Telemetry**: Conversations, prompts, code snippets, and handoffs stay in your browser (`chrome.storage.local` and extension-origin IndexedDB for 7-day coding snapshots).
- **Best-Effort Secret Sanitization**: Client-side pattern scrubbing redacts detected API keys, tokens, JWTs, and connection strings (`[REDACTED:<type>]`) before copying or calling a BYOK provider.
- **Optional BYOK**: Choose **Local** (`$0`, offline) or supply your own key for **Google Gemini**, **Groq**, **OpenAI**, or **Anthropic**.
- **Manifest V3 Permissions**:
  - `storage`: Local settings, handoff history, and usage state.
  - `activeTab` & `clipboardWrite`: Extract active thread on user action and copy Context Capsules.
  - `alarms`: Background usage refresh and 7-day coding snapshot TTL cleanup.
  - `scripting`: Required in v1.3.0 to register the `claude.ai` reply-limit reader (`claude-stream.content.ts`) that reads only numeric utilization and reset timestamps.

See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md) for full details.

---

## Quick Start (Extension Development)

```bash
git clone https://github.com/vib3withsimran/AI-Context-Companion.git
cd AI-Context-Companion
pnpm install
pnpm run dev
```

While `pnpm run dev` is running, open `chrome://extensions/`, enable **Developer mode**, and use **Load unpacked** to select `.output/chrome-mv3-dev`. For a production build (`pnpm run build`), select `.output/chrome-mv3`.

For full setup, testing, landing website, and Remotion video instructions, see:
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/ROADMAP.md](docs/ROADMAP.md)
- [promo-video/README.md](promo-video/README.md)

---

## Repository Structure

Three independently installable projects:

```text
ai-context-companion/
├── entrypoints/          # WXT MV3 extension (background, content scripts, popup, welcome)
├── lib/                  # Shared extension logic (providers, usage, improve, handoff, coding/)
├── tests/                # Vitest unit tests
├── docs/                 # Development, architecture, and roadmap docs
├── landing/              # Next.js 16 product & support website
└── promo-video/          # Independent Remotion video production studio
```

**Tech Stack**: WXT, React 18, TypeScript, Tailwind CSS, `fflate`, Vitest (Extension) · Next.js 16, Tailwind CSS, Framer Motion (Landing) · Remotion 4 (Video Studio).

---

## Contributing, Sponsorship & License

- Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) before opening an issue or PR.
- Support ongoing open-source maintenance via [GitHub Sponsors / Buy Me a Coffee](.github/FUNDING.yml).
- Licensed under the [MIT License](LICENSE).
