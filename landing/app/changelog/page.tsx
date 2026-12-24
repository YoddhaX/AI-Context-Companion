import React from "react";
import Link from "next/link";
import { ArrowLeft, Sparkles } from "lucide-react";

export const metadata = {
  title: "Changelog — AI Context Companion",
  description: "Product updates, releases, and improvements for AI Context Companion.",
};

export default function ChangelogPage() {
  return (
    <div className="min-h-screen bg-[#FAFAF8] text-zinc-900 py-16 px-4">
      <div className="max-w-3xl mx-auto space-y-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-900"
        >
          <ArrowLeft className="size-3.5" />
          Back to AI Context Companion
        </Link>

        <div className="border-b border-stone-200 pb-6 space-y-2">
          <div className="size-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center mb-2">
            <Sparkles className="size-5" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-zinc-900">
            Product Changelog
          </h1>
          <p className="text-xs text-zinc-500">Tracking every improvement and frontier model release.</p>
        </div>

        <div className="space-y-8">
          {/* Release v1.3.1 */}
          <div className="border border-stone-200 bg-white rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-base text-zinc-900 flex items-center gap-2">
                Version 1.3.1 — Handoff Polish, Real Feedback &amp; Reliability
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  Latest
                </span>
              </span>
              <span className="text-xs text-zinc-500 font-mono">December 24, 2026</span>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-700 leading-relaxed">
              <li><strong>Saved Handoff Expiry:</strong> Saved handoffs now expire automatically after 1 year to keep local storage clean.</li>
              <li><strong>Clipboard &amp; Contact Fixes:</strong> Clipboard copy failures now surface clearly in the UI, and contact form email subjects are properly prefixed.</li>
              <li><strong>Real Community Feedback &amp; Modal:</strong> Updated the website with real user reviews, the interactive <code>FlexCarousel</code>, and a 5-mood feedback modal backed by <code>/api/feedback</code>.</li>
              <li><strong>Reliability &amp; Automation:</strong> Expanded unit test coverage across redaction, usage windows, Claude org selection, storage recovery, and offline scrapers, plus ESLint/Prettier and CI/release automation.</li>
            </ul>
          </div>

          {/* Release v1.3.0 */}
          <div className="border border-stone-200 bg-white/80 rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-base text-zinc-900 flex items-center gap-2">
                Version 1.3.0 — 100% Free Forever &amp; Coding-Aware Handoff
              </span>
              <span className="text-xs text-zinc-500 font-mono">December 10, 2026</span>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-700 leading-relaxed">
              <li><strong>100% Free Forever &amp; No Login Required:</strong> Removed all Pro/Team paywalls, sign-in prompts, and cloud sync; every feature is unlocked for everyone with voluntary open-source support links.</li>
              <li><strong>Coding-Aware Handoff:</strong> Extracts code blocks across providers, tracks file versions (<code>created</code> / <code>modified</code> / <code>unchanged</code>) with 1-line change summaries, supports <code>&lt;&lt;&lt;HANDOFF_STATUS&gt;&gt;&gt;</code> checkpoints, Claude <code>TurnStatus</code> task reading, local <code>.zip</code> parsing with streaming safety caps &amp; secret scrubbing, provider-keyed token budgets (<code>Lean</code> / <code>Full</code>), and 7-day local IndexedDB snapshots (automatic by default on <code>claude.ai</code> only, or via <em>Coding mode</em> in Settings).</li>
              <li><strong>All-Provider Toolbar % Badge:</strong> Extension icon now displays your active session <code>%</code> badge whenever you are on Claude, ChatGPT, Gemini, DeepSeek, Perplexity, Grok, or Copilot—and stays hidden on non-AI tabs.</li>
              <li><strong>Security &amp; BYOK Hardening:</strong> Updated default BYOK models (<code>gemini-2.5-flash</code>, <code>claude-haiku-4-5-20251001</code>), friendly <code>401/404/429</code> messages, ReDoS-hardened secret redaction, and macOS <code>Alt+I</code> support.</li>
            </ul>
          </div>

          {/* Release v1.2.2 */}
          <div className="border border-stone-200 bg-white/80 rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-base text-zinc-900 flex items-center gap-2">
                Version 1.2.2 — Onboarding, Exit Survey &amp; Badge Polish
              </span>
              <span className="text-xs text-zinc-500 font-mono">December 3, 2026</span>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-700 leading-relaxed">
              <li>Added an interactive, step-by-step Welcome Setup page on install (<code>welcome.html</code>) with 1-click permission setup, toolbar pin check, and quick launch buttons for Claude, ChatGPT, Gemini, and DeepSeek.</li>
              <li>Moved the 24-hour &quot;What&apos;s new&quot; indicator into a compact top-bar badge and added the extension version tag next to the header title.</li>
              <li>Refined the toolbar badge to show only the percentage (no <code>W</code> prefix) strictly on <code>claude.ai</code>, clearing cleanly when switching tabs or browser windows.</li>
              <li>Added an anonymous exit-feedback survey (<code>/uninstall</code>) with a direct Chrome Web Store reinstall link.</li>
            </ul>
          </div>

          {/* Release v1.2.1 */}
          <div className="border border-stone-200 bg-white/80 rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-base text-zinc-900 flex items-center gap-2">
                Version 1.2.1 — Update Banner &amp; Sync Discovery
              </span>
              <span className="text-xs text-zinc-500 font-mono">December 3, 2026</span>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-700 leading-relaxed">
              <li>Added a 24-hour &quot;What&apos;s new&quot; banner in the popup after extension updates linking directly to the changelog.</li>
              <li>Added a subtle, dismissible sign-in hint in the Handoff tab so users can discover optional cloud backup.</li>
              <li>Faster popup load: lazy-loaded secondary tabs and removed unused Sentry/PostHog SDKs and host permission.</li>
              <li>Lighter in-chat observer: throttled DOM message checks with <code>requestIdleCallback</code> during streaming replies.</li>
              <li>Faster website mobile load: skipped downloading hidden desktop hero images on mobile and added dynamic code-splitting for below-the-fold sections.</li>
            </ul>
          </div>

          {/* Release v1.2.0 */}
          <div className="border border-stone-200 bg-white/80 rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-base text-zinc-900 flex items-center gap-2">
                Version 1.2.0 — Claude Usage Radar v2 &amp; Smart Alerts
              </span>
              <span className="text-xs text-zinc-500 font-mono">December 2, 2026</span>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-700 leading-relaxed">
              <li>Added full Claude Usage Radar supporting both paid <code>/usage</code> API sync and Free-plan limits via an optional runtime-registered reply reader (<code>As of last reply</code>, numbers only, never chats).</li>
              <li>Added multi-organization selection &amp; pinning for Claude accounts with multiple workspaces.</li>
              <li>Cleaned up Usage tab: Claude Usage Radar (5h &amp; weekly limits) appears when <code>claude.ai</code> is open, while other pages show Claude&apos;s 5-hour window inside All Assistants.</li>
              <li>Upgraded toolbar badge to display <code>%</code> on <code>claude.ai</code> only with 3-tier color coding (Indigo &lt;60%, Amber 60–79%, Rose Red at threshold).</li>
              <li>Added customizable threshold alerts and automatic <code>0%</code> window-reset notifications for all supported AI tools, with a toggle in Settings.</li>
              <li>Removed the <code>cookies</code> permission and moved the Claude reply reader to Chrome&apos;s optional <code>scripting</code> permission.</li>
            </ul>
          </div>

          {/* Release v1.1.0 */}
          <div className="border border-stone-200 bg-white/80 rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-base text-zinc-900 flex items-center gap-2">
                Version 1.1.0 — Prompt Improver v2 Release
              </span>
              <span className="text-xs text-zinc-500 font-mono">December 1, 2026</span>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-700 leading-relaxed">
              <li>Upgraded floating pill into a split bar (<code>✨ Improve | 🧠 Companion ▾</code>) plus <code>Alt+I</code> shortcut for instant in-chat prompt rewriting with 1-click Undo.</li>
              <li>Added 4 rewrite presets (<code>Clear</code>, <code>Code</code>, <code>Structured</code>, <code>Concise</code>) with model-aware formatting (Claude XML tags vs. Markdown).</li>
              <li>Integrated pre-call secret redaction guard in Prompt Improver so API keys and tokens are scrubbed before BYOK LLM calls.</li>
              <li>Upgraded local heuristic engine to auto-detect and wrap unformatted code blocks in fenced markdown.</li>
              <li>Added Before / After comparison view and clarity/token breakdown in the popup Improve tab.</li>
              <li>Fixed BYOK prompt-rewriting framing so short questions are rewritten into better prompts instead of being answered.</li>
            </ul>
          </div>

          {/* Release v1.0.1 */}
          <div className="border border-stone-200 bg-white/80 rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-base text-zinc-900 flex items-center gap-2">
                Version 1.0.1 — Store Approval &amp; Security Release
              </span>
              <span className="text-xs text-zinc-500 font-mono">November 24, 2026</span>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-700 leading-relaxed">
              <li>Official Google Chrome Web Store approval and direct listing integration.</li>
              <li>Dual-layer pre-call LLM transcript sanitization ensuring sensitive secrets never leave browser unredacted.</li>
              <li>Expanded regex sanitizer covering Gemini (`AIza…`), Groq, GitLab, Slack, Stripe, JWTs, and database URLs.</li>
              <li>Switched Gemini API authentication to secure `x-goog-api-key` HTTP request header.</li>
              <li>Upgraded default BYOK model IDs to Gemini 2.0 Flash and Claude 3.5 Haiku.</li>
              <li>Strict privacy opt-in: Sentry and PostHog are completely dormant when diagnostics are toggled off.</li>
              <li>Timing-safe cryptographic verification for Razorpay payment webhooks with Team waitlist integration.</li>
            </ul>
          </div>

          {/* Release v1.0.0 */}
          <div className="border border-stone-200 bg-white/70 rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-base text-zinc-900 flex items-center gap-2">
                Version 1.0.0 — Launch Release
              </span>
              <span className="text-xs text-zinc-500 font-mono">November 21, 2026</span>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-zinc-700 leading-relaxed">
              <li>Full support for Claude 3.7 Sonnet, ChatGPT (GPT-4o, o1, o3-mini), Gemini 2.0 Flash, DeepSeek-V3/R1.</li>
              <li>Multi-tier anchored usage radar with EWMA turn velocity tracking and confidence intervals.</li>
              <li>Floating quick-handoff action pill mounted directly into chat interfaces.</li>
              <li>Local client-side secret sanitizer stripping API keys and authorization headers.</li>
              <li>Context Capsule generation with 97% token compression (~280 tokens per handoff).</li>
              <li>Supabase Row Level Security encrypted cloud capsule synchronization.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
