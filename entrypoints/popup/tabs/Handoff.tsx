import { useState } from 'react';
import { Btn, Card, Muted, useFlash, useItem } from '../ui';
import { askTab } from '@/lib/tab';
import { getSettings, handoffsItem, pendingItem, supportBannerDismissedAtItem } from '@/lib/storage';
import { getActiveSupportUrl, shouldShowSupportPrompt } from '@/lib/support';
import { buildHandoff, renderCapsule, retainHandoffs, sanitizeSecrets, type HandoffSections } from '@/lib/handoff';
import { PROVIDERS, PROVIDER_IDS } from '@/lib/providers';
import { formatTokenCount, estimateConversationTokens } from '@/lib/tokens';
import { browser } from '#imports';
import { track } from '@/lib/analytics';
import { DEFAULT_CAPSULE_OPTIONS, type CapsuleOptions, type Conversation, type Handoff as H, type ProviderId } from '@/lib/types';
import CodeHandoff from './CodeHandoff';

const INITIAL_VISIBLE_HANDOFFS = 6;

export default function Handoff({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const [text, setText] = useState('');
  const [conv, setConv] = useState<Conversation | null>(null);
  const [sections, setSections] = useState<HandoffSections | null>(null);
  const [options, setOptions] = useState<CapsuleOptions>(DEFAULT_CAPSULE_OPTIONS);
  const [sanitizedCount, setSanitizedCount] = useState(0);
  const [engineUsed, setEngineUsed] = useState<string>('Local Heuristics');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [flash, setFlash] = useFlash();
  const [history, setHistory] = useItem<H[]>(handoffsItem, []);
  // A handoff older than a year is not part of the saved list — dropped on read
  // as well as on save, so it disappears even when nothing new is written.
  const savedHistory = retainHandoffs(history);
  const [supportDismissedAt, setSupportDismissedAt] = useItem<number>(supportBannerDismissedAtItem, 0);
  const [handoffSuccess, setHandoffSuccess] = useState(false);
  const [mode, setMode] = useState<'chat' | 'code'>('chat');
  const [showAllHistory, setShowAllHistory] = useState(false);

  const hasMoreHistory = savedHistory.length > INITIAL_VISIBLE_HANDOFFS;
  const visibleHistory =
    showAllHistory && hasMoreHistory ? savedHistory : savedHistory.slice(0, INITIAL_VISIBLE_HANDOFFS);

  const capture = async () => {
    setBusy(true);
    setErr('');
    try {
      const c = await askTab<Conversation>('GET_CONVERSATION');
      if (!c || !c.messages.length)
        throw new Error(
          'No conversation found. Open a chat on ChatGPT, Claude, Gemini, DeepSeek, Perplexity, or Grok (reload tab once after installing).',
        );
      setConv(c);
      const r = await buildHandoff(c, await getSettings(), options);
      setSections(r.sections);
      setText(r.text);
      setSanitizedCount(r.sanitizedCount);
      setEngineUsed(r.providerUsed);
      setHandoffSuccess(true);
      if (r.error) {
        setFlash(`AI API key issue (${r.error.slice(0, 35)}). Switched to Local Mode.`);
      }
      track('handoff_generated', { mode: r.mode, provider: c.provider });
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleOption = (key: keyof CapsuleOptions) => {
    if (!sections) return;
    const nextOpts = { ...options, [key]: !options[key] };
    setOptions(nextOpts);
    const r = renderCapsule(sections, nextOpts);
    setText(r.text);
    setSanitizedCount(r.sanitizedCount);
    setEngineUsed((prev) => (prev.includes('AI') ? `${prev} (Modules Reconfigured)` : 'Local Heuristics'));
  };

  const save = async () => {
    const clean = sanitizeSecrets(text).cleanText;
    const title = clean.split('\n')[0].replace(/^#\s*(Context handoff:)?\s*/i, '') || 'Handoff';
    await setHistory(
      retainHandoffs([
        {
          id: crypto.randomUUID(),
          title,
          provider: conv?.provider ?? null,
          content: clean,
          createdAt: Date.now(),
        },
        ...history,
      ]),
    );
    setFlash('Saved');
  };

  const downloadMarkdown = () => {
    const clean = sanitizeSecrets(text).cleanText;
    const title = clean.split('\n')[0].replace(/^#\s*(Context handoff:)?\s*/i, '') || 'handoff';
    const filename = `${title.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}.md`;
    const blob = new Blob([clean], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setFlash('Downloaded .md');
  };

  const transfer = async (to: ProviderId) => {
    const clean = sanitizeSecrets(text).cleanText;
    await pendingItem.setValue({ provider: to, text: clean, expires: Date.now() + 120_000 });
    await navigator.clipboard.writeText(clean).catch(() => {});
    await browser.tabs.create({ url: PROVIDERS[to].newUrl });
    track('handoff_transferred', { to });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex rounded-xl border border-white/10 bg-white/5 p-0.5 text-[11px]">
        <button
          type="button"
          onClick={() => setMode('chat')}
          className={`flex-1 rounded-lg py-1 font-medium transition ${
            mode === 'chat' ? 'bg-indigo-500 text-white' : 'text-white/60 hover:text-white'
          }`}
        >
          Chat Handoff
        </button>
        <button
          type="button"
          onClick={() => setMode('code')}
          className={`flex-1 rounded-lg py-1 font-medium transition ${
            mode === 'code' ? 'bg-indigo-500 text-white' : 'text-white/60 hover:text-white'
          }`}
        >
          Code Handoff
        </button>
      </div>

      {mode === 'code' ? (
        <CodeHandoff />
      ) : (
        <>
          <Btn variant="primary" onClick={capture} disabled={busy}>
            {busy ? 'Reading chat…' : 'Capture this chat'}
          </Btn>
      {err && <Muted className="text-rose-300">{err}</Muted>}

      {conv?.limitWarning?.detected && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/15 p-2.5 text-amber-200">
          <div className="flex items-center gap-1.5 font-medium text-[12px]">
            <span>⚠️</span>
            <span>{conv.limitWarning.message}</span>
          </div>
          {conv.limitWarning.resetsIn && (
            <p className="mt-0.5 text-[11px] text-amber-300/80">{conv.limitWarning.resetsIn}</p>
          )}
        </div>
      )}

      {sections && (
        <div className="flex flex-col gap-1.5 rounded-xl border border-white/10 bg-white/5 p-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium tracking-wide uppercase text-white/50">
              Capsule Modules ({engineUsed})
            </span>
            <div className="flex items-center gap-1.5">
              {conv && (
                <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-200">
                  ⚡ ~{formatTokenCount(estimateConversationTokens(conv.messages).totalTokens)} tokens
                </span>
              )}
              {sanitizedCount > 0 && (
                <span className="flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                  🛡️ {sanitizedCount} sanitized
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              { key: 'includeProblem', label: 'Goal' },
              { key: 'includeTried', label: 'What Failed' },
              { key: 'includeDecisions', label: 'Decisions' },
              { key: 'includeCode', label: 'Code' },
              { key: 'includeNext', label: 'Next Steps' },
              { key: 'includeTranscript', label: 'Transcript' },
            ].map(({ key, label }) => {
              const active = options[key as keyof CapsuleOptions];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggleOption(key as keyof CapsuleOptions)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? 'border border-sky-400/40 bg-sky-500/25 text-sky-200'
                      : 'border border-white/10 bg-white/5 text-white/40 hover:text-white/60'
                  }`}
                >
                  {active ? '✓ ' : '+ '}
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {text && (
        <Card className="flex flex-col gap-2.5">
          <textarea
            className="field h-44 resize-none font-mono text-[12px] leading-relaxed"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex gap-2">
            <Btn
              className="flex-1"
              onClick={async () => {
                const clean = sanitizeSecrets(text).cleanText;
                await navigator.clipboard.writeText(clean).catch(() => {});
                setFlash('Copied to clipboard');
              }}
            >
              Copy
            </Btn>
            <Btn className="flex-1" onClick={downloadMarkdown}>
              Export .md
            </Btn>
            <Btn className="flex-1" onClick={save}>
              Save
            </Btn>
          </div>
          <Muted>
            {flash || 'Transfer to another assistant (auto-copies and pastes into chat):'}
          </Muted>
          <div className="flex flex-wrap gap-1.5">
            {PROVIDER_IDS.filter((p) => p !== conv?.provider).map((p) => (
              <button
                key={p}
                onClick={() => transfer(p)}
                className="rounded-full border border-sky-400/20 bg-sky-500/10 px-2.5 py-1 text-[12px] font-medium text-sky-200 transition hover:bg-sky-500/20"
              >
                → {PROVIDERS[p].name}
              </button>
            ))}
          </div>
        </Card>
      )}

      {savedHistory.length > 0 && (
        <Card className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-white/50">Saved handoffs</span>
            {hasMoreHistory && <span className="text-[11px] text-white/40">{savedHistory.length} saved</span>}
          </div>
          {visibleHistory.map((h) => (
            <div key={h.id} className="flex items-center justify-between gap-2">
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => {
                  setText(h.content);
                  setConv(null);
                  setSections(null);
                }}
              >
                <p className="truncate text-[13px] hover:text-white">{h.title}</p>
                <Muted>{new Date(h.createdAt).toLocaleDateString()}</Muted>
              </button>
              <button
                type="button"
                aria-label={`Delete ${h.title}`}
                className="text-white/30 hover:text-rose-300"
                onClick={() => {
                  const next = savedHistory.filter((x) => x.id !== h.id);
                  if (next.length <= INITIAL_VISIBLE_HANDOFFS) {
                    setShowAllHistory(false);
                  }
                  setHistory(next);
                }}
              >
                ✕
              </button>
            </div>
          ))}
          {hasMoreHistory && (
            <button
              type="button"
              aria-expanded={showAllHistory}
              onClick={() => setShowAllHistory((prev) => !prev)}
              className="mt-1 self-start text-[12px] font-medium text-sky-300 transition hover:text-sky-200"
            >
              {showAllHistory ? 'Show fewer' : `Show ${savedHistory.length - INITIAL_VISIBLE_HANDOFFS} more`}
            </button>
          )}
        </Card>
      )}

      {handoffSuccess && shouldShowSupportPrompt(supportDismissedAt) && (
        <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
          <span className="text-white/80">
            Saved you time?{' '}
            <button
              type="button"
              onClick={async () => {
                await setSupportDismissedAt(Date.now());
                await browser.tabs.create({ url: getActiveSupportUrl() });
              }}
              className="text-emerald-300 hover:text-emerald-200 font-semibold underline cursor-pointer"
            >
              Support free development ↗
            </button>
          </span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setSupportDismissedAt(Date.now())}
            className="text-white/35 hover:text-white/70 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      <div className="flex items-center justify-center gap-1.5 py-1 text-[11px] text-white/40">
        <span>⚡ Shortcut:</span>
        <kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 text-[10px] text-white/70">
          Alt+H
        </kbd>
        <span>(or Cmd+Shift+H) to capture anytime</span>
      </div>
        </>
      )}
    </div>
  );
}
