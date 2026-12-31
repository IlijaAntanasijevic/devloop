// Building blocks of the screens. Every state also has its own sign or word, so the screens work without colors.
import { Box, Text, useBoxMetrics, useInput, usePaste } from 'ink';
import type { DOMElement } from 'ink';
import { useEffect, useReducer, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { clean } from '../debate/events.ts';
import type { TextLine } from './pages.ts';
import type { Prompt } from './view.ts';

// Cream marks the owner's turn, on one line only so the screen stays dark: the title of a question, a problem, the start button.
const COLORS = { page: '#010736', selected: '#22396F', rule: '#2E4A87', text: '#FCF1D0', dim: '#ADA89E', turn: '#FCF1D0', onTurn: '#010736' };
// https://no-color.org; Ink's color library does not read it.
export const C: Partial<typeof COLORS> = process.env.NO_COLOR ? {} : COLORS;

export const Dim = ({ children }: { children: ReactNode }) => <Text color={C.dim} wrap="truncate-end">{children}</Text>;

export const Rule = () => <Box flexShrink={0} height={1} borderStyle="single" borderTop borderBottom={false} borderLeft={false} borderRight={false} borderColor={C.rule} borderBackgroundColor={C.page} />;

export function Screen({ title, right, keys, children }: { title: string; right?: string; keys: string; children: ReactNode }) {
  return (
    <>
      <Box flexShrink={0} height={1} justifyContent="space-between" gap={2}>
        <Text color={C.text} wrap="truncate-end"><Text bold>devloop</Text>  {title}</Text>
        {right && <Box flexShrink={0}><Text color={C.text}>{right}</Text></Box>}
      </Box>
      <Rule />
      <Box flexDirection="column" flexGrow={1} flexBasis={0} overflow="hidden">{children}</Box>
      <Rule />
      <Box flexShrink={0} height={1}><Dim>{keys}</Dim></Box>
    </>
  );
}

type ScrollProps = {
  children: ReactNode;
  // Stays at the end while new text comes.
  follow?: boolean;
  // Keeps this part in view; then the arrows belong to the caller.
  show?: RefObject<DOMElement | null>;
};

export function Scroll({ children, follow = false, show }: ScrollProps) {
  const box = useRef<DOMElement>(null);
  const content = useRef<DOMElement>(null);
  const none = useRef<DOMElement>(null);
  const { clientHeight } = useBoxMetrics(box);
  const { height } = useBoxMetrics(content);
  const part = useBoxMetrics(show ?? none);
  // Null until the owner scrolls.
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => setTop(null), [part.top]);
  const max = Math.max(0, height - clientHeight);
  const start = follow ? max : show ? part.top + part.height - clientHeight : 0;
  const at = Math.max(0, Math.min(max, top ?? start));
  const to = (y: number) => setTop(follow && y >= max ? null : Math.max(0, Math.min(max, y)));
  useInput((_, key) => {
    if (key.pageUp) to(at - clientHeight + 1);
    if (key.pageDown) to(at + clientHeight - 1);
    if (show) return;
    if (key.upArrow) to(at - 1);
    if (key.downArrow) to(at + 1);
    if (key.home) to(0);
    if (key.end) to(max);
  });
  return (
    <Box ref={box} flexDirection="column" flexGrow={1} flexBasis={0} overflow="hidden" contentOffsetY={at}>
      <Box ref={content} flexDirection="column" flexShrink={0}>{children}</Box>
    </Box>
  );
}

export const Lines = ({ lines }: { lines: TextLine[] }) => lines.map((l, i) => <Text key={i} color={C.text} bold={l.bold}>{l.text || ' '}</Text>);

export function Menu<T extends string>({ items, onPick, children }: { items: { id: T; label: string; detail?: string }[]; onPick(id: T): void; children?: ReactNode }) {
  const [now, setNow] = useState(0);
  const chosen = useRef<DOMElement>(null);
  const at = Math.min(now, items.length - 1);
  useInput((_, key) => {
    if (key.upArrow) setNow((at + items.length - 1) % items.length);
    if (key.downArrow) setNow((at + 1) % items.length);
    if (key.return) onPick(items[at].id);
  });
  return (
    <Scroll show={chosen}>
      {children}
      {items.map((it, i) => (
        <Box key={it.id} ref={i === at ? chosen : undefined} flexShrink={0} backgroundColor={i === at ? C.selected : undefined}>
          <Text color={C.text} wrap="truncate-end">{i === at ? '› ' : '  '}<Text bold={i === at}>{it.label}</Text>{it.detail && <Text color={C.dim}>  {it.detail}</Text>}</Text>
        </Box>
      ))}
    </Scroll>
  );
}

function TextInput({ onDone, onCancel }: { onDone(text: string): void; onCancel(): void }) {
  // A ref, because several keys can come before the next render.
  const v = useRef({ chars: [] as string[], at: 0 }).current;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const insert = (text: string) => {
    const add = [...clean(text).replace(/\n+/g, ' ')];
    v.chars.splice(v.at, 0, ...add);
    v.at += add.length;
  };
  useInput((input, key) => {
    if (key.escape) return onCancel();
    if (key.leftArrow) v.at = Math.max(0, v.at - 1);
    else if (key.rightArrow) v.at = Math.min(v.chars.length, v.at + 1);
    else if (key.home) v.at = 0;
    else if (key.end) v.at = v.chars.length;
    else if (key.backspace || key.delete) {
      if (v.at) v.chars.splice(--v.at, 1);
    } else if (!key.ctrl && !key.meta && !key.return) insert(input.replace(/[\r\n]+$/, ''));
    // Fast typing can bring the text and its enter as one input.
    if (key.return || /[\r\n]$/.test(input)) {
      const text = v.chars.join('').trim();
      if (text) return onDone(text);
    }
    redraw();
  });
  usePaste((text) => {
    insert(text.trimEnd());
    redraw();
  });
  return <Text color={C.text}>› {v.chars.slice(0, v.at).join('')}▌{v.chars.slice(v.at).join('')}</Text>;
}

// A letter only moves the choice and enter sends it, and nothing is chosen at first: one wrong key must not answer or end a debate.
export function Question({ prompt }: { prompt: Prompt }) {
  const own = (key: string) => !!prompt.own?.includes(key);
  // Without offered answers there is only the owner's own text.
  const onlyOwn = own(prompt.options[0].key);
  const [at, setAt] = useState(onlyOwn ? 0 : -1);
  const [writing, setWriting] = useState(onlyOwn);
  const chosen = useRef<DOMElement>(null);
  const { options } = prompt;
  useInput(
    (input, key) => {
      const named = options.findIndex((o) => o.key === input.toLowerCase());
      if (named >= 0) setAt(named);
      if (key.upArrow) setAt(at <= 0 ? options.length - 1 : at - 1);
      if (key.downArrow) setAt((at + 1) % options.length);
      if (!key.return || at < 0) return;
      if (own(options[at].key)) setWriting(true);
      else prompt.done(options[at].key);
    },
    { isActive: !writing },
  );
  return (
    <Box flexDirection="column" flexGrow={1} flexBasis={0}>
      <Scroll show={chosen}>
        <Text><Text color={C.onTurn} backgroundColor={C.turn} bold> {prompt.title} </Text></Text>
        <Text> </Text>
        {prompt.text ? <Lines lines={prompt.text} /> : <Text color={C.text}>{prompt.question}</Text>}
        <Text> </Text>
        {prompt.about?.map((text, i) => <Box key={i} marginBottom={1}><Text color={C.dim}>{text}</Text></Box>)}
        {options.map((o, i) => (
          <Box key={o.key} ref={i === at ? chosen : undefined} flexDirection="column" backgroundColor={i === at ? C.selected : undefined}>
            <Text color={C.text} bold={i === at}>{i === at ? '›' : ' '} [{o.key}] {o.label}</Text>
            {o.detail && <Box paddingLeft={6}><Text color={i === at ? C.text : C.dim}>{o.detail}</Text></Box>}
            {i === at && writing && <Box paddingLeft={4}><TextInput onDone={(text) => prompt.done(o.key, text)} onCancel={() => setWriting(false)} /></Box>}
          </Box>
        ))}
      </Scroll>
    </Box>
  );
}
