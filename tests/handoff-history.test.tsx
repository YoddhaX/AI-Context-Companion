import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Handoff from '@/entrypoints/popup/tabs/Handoff';
import { handoffsItem } from '@/lib/storage';
import type { Handoff as HandoffEntry } from '@/lib/types';

function makeSyntheticHandoffs(count: number): HandoffEntry[] {
  return Array.from({ length: count }, (_, idx) => {
    const num = count - idx;
    return {
      id: `handoff-${num}`,
      title: `Demo ${num}`,
      provider: 'chatgpt',
      content: `# Context handoff: Demo ${num}\n\nSample content for Demo ${num}.`,
      // Relative to now: a fixed 2023 date is older than the one-year retention
      // window, so these fixtures would expire instead of testing the list.
      createdAt: Date.now() - idx * 1000,
    };
  });
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('Handoff saved history list', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  async function renderWithHandoffs(entries: HandoffEntry[]) {
    await handoffsItem.setValue(entries);
    const getSpy = vi.spyOn(handoffsItem, 'getValue').mockResolvedValue(entries);
    await act(async () => {
      root.render(<Handoff />);
    });
    await flushMicrotasks();
    return getSpy;
  }

  function getVisibleTitles(): string[] {
    return Array.from(container.querySelectorAll('p.truncate')).map((p) => p.textContent ?? '');
  }

  function findButton(title: string): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll('button')).find((b) => b.querySelector('p')?.textContent === title);
  }

  it('does not render Saved handoffs when 0 entries exist', async () => {
    await renderWithHandoffs([]);
    expect(container.textContent).not.toContain('Saved handoffs');
  });

  it('renders all 6 entries without a reveal control when 6 entries exist', async () => {
    await renderWithHandoffs(makeSyntheticHandoffs(6));

    expect(container.textContent).toContain('Saved handoffs');
    for (let i = 6; i >= 1; i--) {
      expect(container.textContent).toContain(`Demo ${i}`);
    }
    expect(container.querySelector('button[aria-expanded]')).toBeNull();
  });

  it('keeps initial list compact at 6 for 7 entries and lets user reveal and reopen Demo 1 without removing entries', async () => {
    const entries = makeSyntheticHandoffs(7);
    await renderWithHandoffs(entries);

    for (let i = 7; i >= 2; i--) {
      expect(container.textContent).toContain(`Demo ${i}`);
    }
    expect(container.textContent).not.toContain('Demo 1');

    const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement | null;
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle?.textContent).toContain('Show 1 more');

    await act(async () => {
      toggle?.click();
    });

    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle?.textContent).toContain('Show fewer');
    expect(container.textContent).toContain('Demo 1');

    const demo1Btn = findButton('Demo 1');
    expect(demo1Btn).toBeDefined();
    await act(async () => {
      demo1Btn?.click();
    });

    const editor = container.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(editor).not.toBeNull();
    expect(editor?.value).toBe(entries[6].content);
    expect(await handoffsItem.getValue()).toHaveLength(7);
    expect(container.textContent).toContain('Demo 7');
    expect(container.textContent).toContain('Demo 1');
  });

  it('supports revealing and collapsing 50 retained entries and opening the oldest', async () => {
    const entries = makeSyntheticHandoffs(50);
    await renderWithHandoffs(entries);

    expect(container.textContent).toContain('50 saved');
    expect(getVisibleTitles()).toEqual(['Demo 50', 'Demo 49', 'Demo 48', 'Demo 47', 'Demo 46', 'Demo 45']);

    const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement | null;
    expect(toggle?.textContent).toContain('Show 44 more');

    await act(async () => {
      toggle?.click();
    });

    expect(getVisibleTitles()).toHaveLength(50);
    expect(getVisibleTitles().at(-1)).toBe('Demo 1');

    await act(async () => {
      findButton('Demo 1')?.click();
    });
    const editor = container.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(editor?.value).toBe(entries[49].content);

    await act(async () => {
      toggle?.click();
    });
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(getVisibleTitles()).toEqual(['Demo 50', 'Demo 49', 'Demo 48', 'Demo 47', 'Demo 46', 'Demo 45']);
  });

  it('keeps remaining entries reachable after deleting an older entry', async () => {
    const entries = makeSyntheticHandoffs(8);
    await renderWithHandoffs(entries);

    const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement | null;
    await act(async () => {
      toggle?.click();
    });

    const deleteDemo1 = container.querySelector('button[aria-label="Delete Demo 1"]') as HTMLButtonElement | null;
    expect(deleteDemo1).not.toBeNull();
    await act(async () => {
      deleteDemo1?.click();
    });

    expect(getVisibleTitles()).not.toContain('Demo 1');
    expect(getVisibleTitles()).toContain('Demo 2');
    expect(getVisibleTitles()).toContain('Demo 8');

    await act(async () => {
      findButton('Demo 2')?.click();
    });
    const editor = container.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(editor?.value).toBe(entries[6].content);
  });

  it('keeps remaining 6 entries accessible and removes the toggle after deleting from 7 entries', async () => {
    const entries = makeSyntheticHandoffs(7);
    await renderWithHandoffs(entries);

    const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement | null;
    await act(async () => {
      toggle?.click();
    });

    const deleteDemo2 = container.querySelector('button[aria-label="Delete Demo 2"]') as HTMLButtonElement | null;
    await act(async () => {
      deleteDemo2?.click();
    });

    expect(getVisibleTitles()).toEqual(['Demo 7', 'Demo 6', 'Demo 5', 'Demo 4', 'Demo 3', 'Demo 1']);
    expect(container.querySelector('button[aria-expanded]')).toBeNull();

    await act(async () => {
      findButton('Demo 1')?.click();
    });
    const editor = container.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(editor?.value).toBe(entries[6].content);
  });
});
