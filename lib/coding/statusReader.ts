import { extractHandoffSections } from '../handoff';
import type { Conversation } from '../types';
import type { ProgressState } from './types';

const CHECKPOINT_RE = /<<<HANDOFF_STATUS>>>([\s\S]*?)<<<END_HANDOFF_STATUS>>>/;
const STALE_MESSAGE_GAP = 4;

const splitList = (val: string): string[] =>
  val
    .split(/\s*[;|]\s*|\n\s*[-*]\s*/)
    .map((s) => s.replace(/^[-*]\s*/, '').trim())
    .filter(Boolean);

export function parseCheckpointReply(
  messages: Conversation['messages'],
  now: number = Date.now(),
): ProgressState | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== 'assistant') continue;
    const match = msg.text.match(CHECKPOINT_RE);
    if (!match) continue;

    const body = match[1];
    const fields: Record<string, string> = {};
    let currentKey = '';
    for (const rawLine of body.split('\n')) {
      const kv = rawLine.match(/^([a-z_]+)\s*:\s*(.*)$/i);
      if (kv) {
        currentKey = kv[1].toLowerCase();
        fields[currentKey] = kv[2].trim();
      } else if (currentKey && rawLine.trim()) {
        fields[currentKey] = `${fields[currentKey]}\n${rawLine.trim()}`.trim();
      }
    }

    const parsedCount = Object.values(fields).filter(Boolean).length;
    const messagesSince = messages.length - 1 - i;

    return {
      goal: fields.goal || 'Continue coding session',
      stack: splitList(fields.stack || ''),
      done: splitList(fields.done || ''),
      inProgress: splitList(fields.in_progress || ''),
      remaining: splitList(fields.remaining || ''),
      errors: splitList(fields.known_errors || '').map((summary) => ({ summary })),
      decisions: splitList(fields.decisions || ''),
      runInstructions: splitList(fields.how_to_run || ''),
      source: 'checkpoint-reply',
      confidence: parsedCount >= 4 ? 'high' : 'medium',
      capturedAt: now,
      messagesSinceCheckpoint: messagesSince,
      isStale: messagesSince > STALE_MESSAGE_GAP,
    };
  }
  return null;
}

const EXEC_RE = /\b(npm|pnpm|yarn|bun|npx|pytest|python|cargo|go)\b/g;
const PROSE_STOP_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'before', 'after', 'but', 'by', 'for', 'from',
  'if', 'in', 'into', 'is', 'it', 'of', 'on', 'or', 'so', 'than', 'that', 'the',
  'then', 'this', 'to', 'until', 'when', 'where', 'while', 'with',
]);
const CHAIN_STOP_RE = /^(?:&&|\|\||;|#|\)|\])$/;

function isPathLikeToken(token: string): boolean {
  return token.includes('/') || token.startsWith('./') || token.startsWith('../');
}

function extractCommandsFromText(text: string): string[] {
  const commands: string[] = [];

  for (const rawLine of text.split('\n')) {
    let cursor = 0;
    EXEC_RE.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = EXEC_RE.exec(rawLine)) !== null) {
      if (match.index < cursor) continue;
      const execName = match[1];
      const before = rawLine.slice(0, match.index);
      const openTicks = (before.match(/`/g) ?? []).length;

      // If inside backticks, capture up to the closing backtick (or chain operator)
      if (openTicks % 2 === 1) {
        const rest = rawLine.slice(match.index);
        const endTick = rest.indexOf('`');
        const span = (endTick >= 0 ? rest.slice(0, endTick) : rest)
          .split(/\s*(?:&&|\|\||;)\s*/)[0]
          .trim();
        if (span.includes(' ')) {
          commands.push(span);
          cursor = match.index + span.length;
          continue;
        }
      }

      const rest = rawLine.slice(match.index + execName.length);
      const tokens = rest.match(/\S+/g) ?? [];
      const parts: string[] = [execName];
      let positionalCount = 0;
      let expectFlagValue = false;

      for (const rawToken of tokens) {
        if (CHAIN_STOP_RE.test(rawToken) || rawToken.startsWith('`')) break;

        let token = rawToken;
        let endedWithStopPunct = false;
        if (!isPathLikeToken(token)) {
          const stripped = token.replace(/[`.,;:!?)\]]+$/, '');
          if (stripped !== token) {
            endedWithStopPunct = true;
            token = stripped;
          }
        }
        if (!token) break;

        const isFlag = token === '--' || /^-{1,2}[a-zA-Z0-9][a-zA-Z0-9_-]*(?:=.*)?$/.test(token);
        if (isFlag) {
          parts.push(token);
          expectFlagValue = token !== '--' && !token.includes('=');
          if (endedWithStopPunct) break;
          continue;
        }

        if (expectFlagValue) {
          if (PROSE_STOP_WORDS.has(token.toLowerCase())) break;
          parts.push(token);
          expectFlagValue = false;
          if (endedWithStopPunct) break;
          continue;
        }

        if (PROSE_STOP_WORDS.has(token.toLowerCase())) break;

        if (isPathLikeToken(token)) {
          parts.push(token);
          if (endedWithStopPunct) break;
          continue;
        }

        if (positionalCount < 2) {
          parts.push(token);
          positionalCount++;
          if (endedWithStopPunct) break;
          continue;
        }

        break;
      }

      if (parts.length > 1) {
        const cmd = parts.join(' ');
        commands.push(cmd);
        cursor = match.index + cmd.length;
      }
    }
  }

  return commands;
}

export function extractHeuristicProgress(
  conv: Conversation,
  now: number = Date.now(),
): ProgressState {
  const sec = extractHandoffSections(conv);
  const errors: Array<{ summary: string; lastCommand?: string }> = [];
  const runInstructions: string[] = [];

  for (const m of conv.messages.slice(-8)) {
    const errLine = m.text.match(/(?:Error|TypeError|SyntaxError|ReferenceError|Failed):\s*([^\n]{5,160})/);
    if (errLine) errors.push({ summary: errLine[0].trim() });
    for (const cmd of extractCommandsFromText(m.text)) {
      if (!runInstructions.includes(cmd)) runInstructions.push(cmd);
    }
  }

  return {
    goal: sec.problem,
    stack: [],
    done: sec.tried.slice(0, 4),
    inProgress: sec.latest ? [sec.latest.slice(0, 180)] : [],
    remaining: sec.next,
    errors: errors.slice(-4),
    decisions: sec.decisions,
    runInstructions: runInstructions.slice(-4),
    source: 'heuristic',
    confidence: 'low',
    capturedAt: now,
  };
}

/**
 * Merge checkpoint reply, Claude TurnStatus UI reader, and heuristic fallback.
 * Precedence: checkpoint-reply (high/medium) > ui-reader (medium) > heuristic (low).
 */
export function readProgressState(
  conv: Conversation,
  now: number = Date.now(),
  uiTasks: string[] = [],
): ProgressState {
  const heuristic = extractHeuristicProgress(conv, now);
  const checkpoint = parseCheckpointReply(conv.messages, now);
  if (checkpoint) {
    return {
      ...checkpoint,
      goal: checkpoint.goal || heuristic.goal,
      done: checkpoint.done.length ? checkpoint.done : uiTasks.length ? uiTasks : heuristic.done,
      remaining: checkpoint.remaining.length ? checkpoint.remaining : heuristic.remaining,
      errors: checkpoint.errors.length ? checkpoint.errors : heuristic.errors,
      decisions: checkpoint.decisions.length ? checkpoint.decisions : heuristic.decisions,
      runInstructions: checkpoint.runInstructions.length ? checkpoint.runInstructions : heuristic.runInstructions,
    };
  }

  if (uiTasks.length > 0) {
    return {
      ...heuristic,
      done: uiTasks,
      source: 'ui-reader',
      confidence: 'medium',
    };
  }

  return heuristic;
}
