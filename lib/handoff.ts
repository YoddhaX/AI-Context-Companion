import type { CapsuleOptions, Conversation, Handoff, Message, Settings } from './types';
import { DEFAULT_CAPSULE_OPTIONS } from './types';
import { PROVIDERS } from './providers';
import { completeWithSettings } from './llm';

export const SAVED_HANDOFFS_LIMIT = 50;
export const SAVED_HANDOFFS_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * What stays saved: a handoff older than a year is dropped, and the 50-entry cap
 * applies to what remains. Both rules live here so the read path and the save
 * path cannot disagree about which entries exist.
 */
export function retainHandoffs(history: Handoff[], now: number = Date.now()): Handoff[] {
  const cutoff = now - SAVED_HANDOFFS_MAX_AGE_MS;
  // `>=`, because a handoff exactly a year old is not yet older than a year.
  return history.filter((h) => h.createdAt >= cutoff).slice(0, SAVED_HANDOFFS_LIMIT);
}

const SENT = /(?<=[.!?])\s+|\n+/;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n).trimEnd() + '…' : s);

function sentences(text: string): string[] {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .split(SENT)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);
}

function codeBlocks(msgs: Message[]): string[] {
  const out: string[] = [];
  for (const m of msgs) {
    for (const b of m.text.match(/```[\s\S]*?```/g) ?? []) {
      out.push(b);
    }
  }
  return out;
}

function pick(msgs: Message[], re: RegExp, max: number): string[] {
  const seen = new Set<string>();
  for (const m of msgs) {
    for (const s of sentences(m.text)) {
      if (re.test(s) && !seen.has(s)) seen.add(clip(s, 240));
    }
  }
  return [...seen].slice(-max);
}

const list = (items: string[], empty: string) =>
  items.length ? items.map((i) => `- ${i}`).join('\n') : `- ${empty}`;

// ---------------- Secret & Credential Sanitizer ----------------
export function sanitizeSecrets(text: string): { cleanText: string; count: number } {
  let count = 0;
  // Cap pathological inputs to guarantee linear-time completion in the browser
  let cleanText = text.length > 500_000 ? text.slice(0, 500_000) : text;

  const patterns: [RegExp, string][] = [
    [/-----BEGIN [A-Z ]{1,32} PRIVATE KEY-----[\s\S]{1,16384}?-----END [A-Z ]{1,32} PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
    [/sk-ant-[a-zA-Z0-9_-]{20,256}/g, '[REDACTED_ANTHROPIC_KEY]'],
    [/sk-(?:proj-)?[a-zA-Z0-9_-]{20,256}/g, '[REDACTED_OPENAI_KEY]'],
    [/gsk_[a-zA-Z0-9]{20,256}/g, '[REDACTED_GROQ_KEY]'],
    [/AIza[0-9A-Za-z-_]{35,64}/g, '[REDACTED_GOOGLE_KEY]'],
    [/gh[pousr]_[a-zA-Z0-9]{36,256}/g, '[REDACTED_GITHUB_TOKEN]'],
    [/glpat-[a-zA-Z0-9_-]{20,256}/g, '[REDACTED_GITLAB_TOKEN]'],
    [/AKIA[0-9A-Z]{16}/g, '[REDACTED_AWS_KEY]'],
    [/xox[baprs]-[0-9a-zA-Z]{10,48}/g, '[REDACTED_SLACK_TOKEN]'],
    [/(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{24,128}/g, '[REDACTED_STRIPE_KEY]'],
    [/ey[A-Za-z0-9_-]{10,512}\.[A-Za-z0-9_-]{10,512}(?:\.[A-Za-z0-9_.+/=-]{0,512})?/g, '[REDACTED_JWT]'],
    [/Bearer\s+[a-zA-Z0-9_.-]{24,512}/gi, 'Bearer [REDACTED_TOKEN]'],
    [/(postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/([^:\s]{1,128}):([^@\s]{1,256})@/gi, '$1://$2:[REDACTED_PASSWORD]@'],
    [/(?<=(?:[A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD)|password|passwd|secret|api_key|access_token|private_key)\s*[:=]\s*['"]?)(?!\[REDACTED_)[^\s'"]{6,256}(?=['"]?)/gi, '[REDACTED_SECRET]'],
    [/[a-zA-Z0-9_.+-]{1,64}@[a-zA-Z0-9-]{1,63}(?:\.[a-zA-Z0-9-]{1,63})+/g, '[REDACTED_EMAIL]'],
  ];

  for (const [re, rep] of patterns) {
    const matches = cleanText.match(re);
    if (matches) {
      count += matches.length;
      cleanText = cleanText.replace(re, rep);
    }
  }

  return { cleanText, count };
}

// ---------------- Structured Sections Extraction ----------------
export interface HandoffSections {
  title: string;
  providerName: string;
  problem: string;
  tried: string[];
  decisions: string[];
  code: string[];
  next: string[];
  latest: string;
  transcript: string;
}

export function extractHandoffSections(c: Conversation): HandoffSections {
  const users = c.messages.filter((m) => m.role === 'user');
  const bots = c.messages.filter((m) => m.role === 'assistant');

  const tried = bots
    .slice(-6)
    .map((m) => clip(sentences(m.text)[0] ?? m.text.split('\n')[0], 220))
    .filter(Boolean);

  const decisions = pick(
    c.messages,
    /\b(decided|let's go with|we'll use|we will use|going with|chose|settled on|agreed|the plan is|recommend|using)\b/i,
    6,
  );

  const next = pick(
    c.messages.slice(-6),
    /\b(next|todo|to do|still need|remaining|should also|follow[- ]up|then we|step)\b/i,
    5,
  );

  const code = codeBlocks(c.messages.slice(-8)).slice(-3);
  const lastUser = users.at(-1)?.text;

  const transcript = c.messages
    .map((m) => `**${m.role.toUpperCase()}**:\n${m.text}`)
    .join('\n\n---\n\n')
    .slice(-40000);

  return {
    title: c.title,
    providerName: PROVIDERS[c.provider]?.name || 'Unknown Provider',
    problem: clip(users[0]?.text ?? 'Not detected.', 1200),
    tried,
    decisions,
    code,
    next,
    latest: clip(lastUser ?? '', 800) || '_None._',
    transcript,
  };
}

export function renderCapsule(
  sec: HandoffSections,
  opts: CapsuleOptions = DEFAULT_CAPSULE_OPTIONS,
): { text: string; sanitizedCount: number } {
  const parts: string[] = [
    `# Context handoff: ${sec.title}`,
    `Continuing from ${sec.providerName} (${new Date().toLocaleDateString()}). Read this fully, then continue from "Next steps".`,
  ];

  if (opts.includeProblem) {
    parts.push(`## Problem / Goal\n${sec.problem}`);
  }
  if (opts.includeTried) {
    parts.push(`## What has been tried & outcomes\n${list(sec.tried, 'Nothing captured.')}`);
  }
  if (opts.includeDecisions) {
    parts.push(`## Decisions made & constraints\n${list(sec.decisions, 'No explicit decisions detected.')}`);
  }
  if (opts.includeCode) {
    parts.push(`## Relevant code\n${sec.code.length ? sec.code.join('\n\n') : '_No code captured._'}`);
  }
  if (opts.includeNext) {
    parts.push(`## Next steps\n${list(sec.next, 'Continue from the latest request below.')}`);
  }
  if (opts.includeLatest) {
    parts.push(`## Latest request\n${sec.latest}`);
  }
  if (opts.includeTranscript && sec.transcript) {
    parts.push(`## Full conversation transcript\n${sec.transcript}`);
  }

  const raw = parts.join('\n\n');
  const { cleanText, count } = sanitizeSecrets(raw);
  return { text: cleanText, sanitizedCount: count };
}

const SYSTEM = `You write context handoff notes so another AI assistant can continue a conversation seamlessly.
From the transcript produce markdown with exactly these sections: "# Context handoff: <short title>", "## Problem / Goal", "## What has been tried & outcomes", "## Decisions made & constraints", "## Relevant code" (keep only code that matters, in fenced blocks), "## Next steps", "## Latest request".
Be concise, factual, and dense. Do not invent anything not in the transcript. Address the next assistant directly in one opening line.`;

export async function buildHandoff(
  c: Conversation,
  settings: Settings,
  opts: CapsuleOptions = DEFAULT_CAPSULE_OPTIONS,
): Promise<{ text: string; mode: 'ai' | 'local'; sanitizedCount: number; sections: HandoffSections; providerUsed: string; error?: string }> {
  const sections = extractHandoffSections(c);
  let apiError: string | undefined;

  if (settings.llmProvider !== 'local') {
    const rawTranscript = c.messages
      .map((m) => `${m.role.toUpperCase()}:\n${m.text}`)
      .join('\n\n---\n\n')
      .slice(-60000);

    // CRITICAL: Sanitize secrets from input transcript BEFORE sending to external LLM
    const { cleanText: sanitizedTranscript, count: inputSanitizedCount } = sanitizeSecrets(rawTranscript);

    try {
      const res = await completeWithSettings(
        settings,
        SYSTEM,
        `Source: ${PROVIDERS[c.provider].name}\n\n${sanitizedTranscript}`,
        2500,
      );
      if (res.text) {
        // Double-layer defense: sanitize model output as well
        const { cleanText, count: outputSanitizedCount } = sanitizeSecrets(res.text);
        return {
          text: cleanText,
          mode: 'ai',
          sanitizedCount: inputSanitizedCount + outputSanitizedCount,
          sections,
          providerUsed: res.providerUsed,
        };
      }
    } catch (e: any) {
      apiError = e.message || 'API request failed';
    }
  }

  const { text, sanitizedCount } = renderCapsule(sections, opts);
  return {
    text,
    mode: 'local',
    sanitizedCount,
    sections,
    providerUsed: apiError ? `Local Heuristics (API Fallback)` : 'Local Heuristics',
    error: apiError,
  };
}
