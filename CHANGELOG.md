# Changelog

All notable changes to the AI Context Companion project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.3.1] - 2026-12-24

### Added
- **Saved Handoff 1-Year Expiry**: Saved handoffs automatically expire after one year to keep local extension storage clean.
- **Real User Feedback & Interactive Feedback Modal (`landing/`)**: Replaced placeholder testimonials with real user reviews (`landing/data/testimonials.json`), added the WebGL `FlexCarousel` with contained vertical wheel scrolling, and added a 5-mood `FeedbackWidget` modal backed by `/api/feedback`.
- **Expanded Unit Test Suite**: Added tests covering typed secret redaction, usage rolling-window boundaries, Claude organization selection, usage storage schema recovery, offline scrapers (Perplexity, Grok, Copilot), provider hostname detection, and landing metadata/support/contact helpers.
- **CI/CD, Release & Contributor Automation**: Added path-filtered CI (`CI Summary`), Dependabot, draft GitHub release automation (`release.yml`), PR summary/conflict/status labels (`ready-to-merge`, `needs-fixes`, `resolve conflicts`), WoCS PR program labeling, and ESLint/Prettier tooling.

### Changed
- **Landing Origin & Deployment**: Centralized the landing site origin, removed the obsolete refund route from `sitemap.xml`, and configured `landing/vercel.json` to deploy only from `main`.
- **Documentation**: Updated `README.md`, `docs/RELEASE.md`, `docs/GITHUB_AUTOMATION.md`, `docs/DEVELOPMENT.md`, and landing FAQs.

### Fixed
- **Clipboard Error Reporting**: Surfaced clipboard copy failures in the UI instead of failing silently.
- **Contact Form Email Subjects**: Properly prefixed contact form email subjects.

---

## [1.3.0] - 2026-12-10

### Added
- **100% Free & Open Source (No Login Required)**: Removed all Pro/Team paywalls, sign-in prompts, Cloud Sync, and Razorpay checkout flows; every feature is now 100% free forever with voluntary external support links (`lib/support.ts`, `.github/FUNDING.yml`, and a `#support` section on the website).
- **Coding-Aware Handoff (Phases A–D)**: Code block extraction across providers, file versioning (`created | modified | unchanged`, 1-line change summaries), `<<<HANDOFF_STATUS>>>` checkpoint prompt + stale detection, Claude `TurnStatus` UI task reader, local `.zip` parsing (`fflate`, capped & secret-scrubbed), provider-keyed approximate token budgets (`Lean` / `Full`), dynamic Markdown fences, `<handoff_data untrusted="true">` framing, extension-origin IndexedDB 7-day snapshots, selector-health diagnostics, and experimental `.md` attachment.

### Changed
- **Removed Extension Cloud Dependencies**: Dropped `@supabase/supabase-js` and `optional_host_permissions` (`https://*.supabase.co/*`) from the Chrome extension (Supabase remains only on the website for optional anonymous uninstall feedback).
- **Usage Radar Defaults & Reset UX**: Auto-enabled Claude usage sync and reply stream reader by default (`scripting` moved to required permissions), switched icon badge to show only the 5-hour session limit, and replaced stale/unavailable placeholders with clean `0%` resets.
- **Security & BYOK Hardening**: Updated default BYOK models (`gemini-2.5-flash`, `claude-haiku-4-5-20251001`), added friendly `401/404/429` error messages, enforced `sender.id` validation on runtime messages, hardened `sanitizeSecrets` against ReDoS, and fixed macOS `Alt+I` via `e.code === 'KeyI'`.

---

## [1.0.1] - 2026-11-24

### Added
- **Official Chrome Web Store Approval**: Approved and published live on the Chrome Web Store.
- **Dual-Layer Secret Redaction**: Pre-call sanitization scrubbing raw transcripts client-side *before* dispatching to LLMs, followed by post-generation output scrubbing.
- **Expanded Secret Coverage**: Added pattern matching for Google Gemini API keys (`AIza…`), Groq keys (`gsk_…`), GitLab tokens (`glpat-…`), Slack tokens (`xox…`), Stripe keys (`sk_live_…`), JWTs, and database URLs.
- **Floating Pill All Targets**: Enabled all supported transfer targets in the in-chat floating action pill.
- **Timing-Safe Payments**: Implemented `crypto.timingSafeEqual` in Razorpay verification with graceful waitlist flow for Team tier.
- **Website Multi-Size Icons**: Added custom 16x16, 32x32, 48x48 `.ico` and Apple touch icon metadata.

### Changed
- **Gemini Key Header Security**: Transitioned API key transmission from URL query string parameter to secure `x-goog-api-key` HTTP header.
- **Model ID Defaults**: Upgraded default BYOK model identifiers to `gemini-2.0-flash` and `claude-3-5-haiku-20241022`.
- **Strict Diagnostics Opt-In**: PostHog and Sentry initialization are strictly gated behind the user diagnostics toggle; zero telemetry network calls are made if disabled.
- **Clean Support Channel**: Consolidated support channels under official `support@aicontextcompanion.com` alias.

### Fixed
- Fixed Claude DOM input listener by using `.closest()` target detection for ProseMirror contenteditable elements.
- Fixed `activeTab` permission resolution ensuring reliable provider detection on initial popup opening.
- Fixed TypeScript property resolution in Handoff tab secret sanitization (`.cleanText`).

---

## [1.0.0] - 2026-11-21

### Added
- **Modular Context Handoff**: 1-click chat capture generating structured Markdown Context Capsules with granular section toggles (Goal, What Failed, Decisions, Relevant Code, Next Steps, Transcript).
- **1-Click Cross-Model Auto-Transfer**: Seamlessly transfer context across Claude, ChatGPT, Gemini, and DeepSeek with automatic input injection.
- **In-Chat Floating Quick-Handoff Pill**: Injected via Shadow DOM inside Claude, ChatGPT, Gemini, and DeepSeek for instant copying and target model switching without opening the extension popup.
- **Multi-Tier Anchored Usage Engine**:
  - Telemetry reader connecting to active Claude sessions (`/api/organizations/${org.uuid}/usage`).
  - Observed DOM banner radar detecting message limits, model downgrades, and cooldown timers.
  - Calibrated anchored estimator projecting session usage using an EWMA learning rate with confidence intervals (`lo% – hi%`).
- **Live Token Estimator**: Heuristic character and code block token counter (~4 chars/prose token, ~3 chars/code token) displaying real-time context pressure in handoffs.
- **Client-Side Secret Sanitizer**: Automatic regex-based scrubbing of API keys (OpenAI, Anthropic, Gemini, Groq), GitHub tokens, Bearer headers, and private SSH keys prior to clipboard copying.
- **Multi-Model BYOK Engine**: Free offline heuristic summaries, plus optional AI summarization via user-provided keys for Groq (Llama 3.3 70B), Google Gemini 1.5, OpenAI GPT-4o, or Anthropic Claude 3.5.
- **Custom Themed Glass UI**: Modern dark-mode popup interface with custom glass dropdowns, interactive sliders, and smooth vertical scrolling.
- **Global Keyboard Shortcut**: `Alt+H` (`Cmd+Shift+H` on macOS) for instant thread capturing from any active browser tab.
- **In-App Feedback**: Dedicated feedback form in Settings saving user comments and bug reports into Supabase.

### Fixed
- Fixed Claude organization UUID parsing in usage telemetry (switching from numeric account IDs to 32-character UUIDs).
- Fixed popup layout height constraints preventing vertical scrolling on Windows Chromium.
- Fixed native select dropdown styling rendering unreadable white-on-white text in dark mode.
- Fixed service worker fetch credential handling under Manifest V3 host permissions.

### Security
- Audited manifest permissions to guarantee zero content telemetry.
- Published dedicated [PRIVACY.md](PRIVACY.md).
- Sanitized public documentation to remove personal emails and credentials.
