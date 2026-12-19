import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { SkillSummary } from '../lib/api';
import {
  buildSkillLookup,
  formatSkillToken,
  skillTokenRegex,
} from './skillTokens';

export type SkillComposerHandle = {
  focus: () => void;
  getValue: () => string;
  getSelection: () => { start: number; end: number };
  getSelectionStart: () => number;
  setSelectionRange: (start: number, end?: number) => void;
};

type SkillComposerProps = {
  value: string;
  onChange: (value: string, caret: number) => void;
  onSelect?: () => void;
  onBlur?: () => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  skills: SkillSummary[];
  placeholder?: string;
  disabled?: boolean;
  ariaExpanded?: boolean;
  minHeight: number;
  maxHeight: number;
};

function applyChipSkill(
  chip: HTMLElement,
  slug: string,
  skill: SkillSummary | undefined,
): void {
  const name = skill?.name ?? slug;
  const label = chip.querySelector<HTMLElement>('.orca-skill-chip-label');
  if (label) label.textContent = name;
  chip.setAttribute('aria-label', name);
  if (skill?.displayFilePath) {
    chip.title = skill.displayFilePath;
  } else {
    chip.removeAttribute('title');
  }
}

function createChipElement(
  slug: string,
  skill: SkillSummary | undefined,
): HTMLElement {
  const chip = document.createElement('span');
  chip.className = 'orca-skill-chip';
  chip.contentEditable = 'false';
  chip.dataset.skillSlug = slug;
  chip.setAttribute('role', 'img');

  const icon = document.createElement('span');
  icon.className = 'orca-skill-chip-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '✦';

  const label = document.createElement('span');
  label.className = 'orca-skill-chip-label';

  chip.append(icon, label);
  applyChipSkill(chip, slug, skill);
  return chip;
}

function rebuildSkillDom(
  root: HTMLElement,
  value: string,
  lookup: Map<string, SkillSummary>,
): void {
  const fragment = document.createDocumentFragment();
  let cursor = 0;
  for (const match of value.matchAll(skillTokenRegex())) {
    const index = match.index ?? 0;
    if (index > cursor) {
      fragment.append(document.createTextNode(value.slice(cursor, index)));
    }
    const slug = match[1] ?? '';
    fragment.append(createChipElement(slug, lookup.get(slug.toLowerCase())));
    cursor = index + match[0].length;
  }
  if (cursor < value.length) {
    fragment.append(document.createTextNode(value.slice(cursor)));
  }
  root.replaceChildren(fragment);
}

function updateChipSkills(
  root: HTMLElement,
  lookup: Map<string, SkillSummary>,
): void {
  root
    .querySelectorAll<HTMLElement>('.orca-skill-chip[data-skill-slug]')
    .forEach((chip) => {
      const slug = chip.dataset.skillSlug ?? '';
      applyChipSkill(chip, slug, lookup.get(slug.toLowerCase()));
    });
}

function isBlockElement(el: HTMLElement): boolean {
  return (
    !el.dataset.skillSlug &&
    el.tagName !== 'BR' &&
    (el.tagName === 'DIV' || el.tagName === 'P')
  );
}

function serializeSkillChildren(parent: Node): string {
  let output = '';
  parent.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      output += child.textContent ?? '';
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const el = child as HTMLElement;
    if (isBlockElement(el)) {
      if (output.length > 0 && !output.endsWith('\n')) output += '\n';
      output += serializeSkillChildren(el);
      return;
    }
    if (el.tagName === 'BR') {
      output += '\n';
      return;
    }
    const slug = el.dataset.skillSlug;
    if (slug) {
      output += formatSkillToken(slug);
      return;
    }
    output += serializeSkillChildren(el);
  });
  return output;
}

function serializeSkillDom(root: Node): string {
  return serializeSkillChildren(root);
}

function nodeSerializedLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').length;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return 0;
  const el = node as HTMLElement;
  const slug = el.dataset.skillSlug;
  if (slug) return formatSkillToken(slug).length;
  if (el.tagName === 'BR') return 1;
  let length = 0;
  el.childNodes.forEach((child) => {
    length += nodeSerializedLength(child);
  });
  return length;
}

function serializedOffsetForPoint(
  root: HTMLElement,
  targetNode: Node,
  targetOffset: number,
): number | null {
  let offset = 0;
  let found = false;

  const visit = (node: Node): void => {
    if (found) return;
    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        offset += Math.max(
          0,
          Math.min(targetOffset, (node.textContent ?? '').length),
        );
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const slug = el.dataset.skillSlug;
        if (slug) {
          if (targetOffset > 0) offset += formatSkillToken(slug).length;
        } else {
          const children = node.childNodes;
          const count = Math.max(0, Math.min(targetOffset, children.length));
          for (let index = 0; index < count; index += 1) {
            offset += nodeSerializedLength(children[index]!);
          }
        }
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      offset += (node.textContent ?? '').length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const slug = el.dataset.skillSlug;
    if (slug) {
      offset += formatSkillToken(slug).length;
      return;
    }
    if (el.tagName === 'BR') {
      offset += 1;
      return;
    }
    const children = node.childNodes;
    for (let index = 0; index < children.length; index += 1) {
      visit(children[index]!);
      if (found) return;
    }
  };

  visit(root);
  return found ? offset : null;
}

function getSelectionOffsets(root: HTMLElement): { start: number; end: number } {
  const selection = window.getSelection();
  const total = serializeSkillDom(root).length;
  if (!selection || selection.rangeCount === 0) {
    return { start: total, end: total };
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return { start: total, end: total };
  }
  const start =
    serializedOffsetForPoint(root, range.startContainer, range.startOffset) ??
    0;
  const end =
    serializedOffsetForPoint(root, range.endContainer, range.endOffset) ??
    start;
  return { start, end: Math.max(start, end) };
}

function locateSerializedPoint(
  root: HTMLElement,
  target: number,
): { node: Node; offset: number } {
  let remaining = Math.max(0, target);

  const visitChildren = (parent: Node): { node: Node; offset: number } | null => {
    const children = parent.childNodes;
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]!;
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent ?? '';
        if (remaining <= text.length) {
          return { node: child, offset: remaining };
        }
        remaining -= text.length;
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as HTMLElement;
      const slug = el.dataset.skillSlug;
      if (slug) {
        const length = formatSkillToken(slug).length;
        if (remaining <= 0) return { node: parent, offset: index };
        if (remaining <= length) return { node: parent, offset: index + 1 };
        remaining -= length;
        continue;
      }
      if (el.tagName === 'BR') {
        if (remaining <= 0) return { node: parent, offset: index };
        remaining -= 1;
        if (remaining <= 0) return { node: parent, offset: index + 1 };
        continue;
      }
      const found = visitChildren(child);
      if (found) return found;
    }
    return null;
  };

  return visitChildren(root) ?? { node: root, offset: root.childNodes.length };
}

function insertTextAtSelection(root: HTMLElement, text: string): boolean {
  const selection = window.getSelection();
  let range: Range | null = null;
  if (selection && selection.rangeCount > 0) {
    const candidate = selection.getRangeAt(0);
    if (root.contains(candidate.commonAncestorContainer)) {
      range = candidate;
    }
  }
  if (!range) {
    range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
  }
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  const caret = document.createRange();
  caret.setStart(node, node.textContent?.length ?? 0);
  caret.collapse(true);
  if (selection) {
    selection.removeAllRanges();
    selection.addRange(caret);
  }
  return true;
}

function findAdjacentChip(
  root: HTMLElement,
  direction: 'before' | 'after',
): HTMLElement | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const container = range.startContainer;
  const offset = range.startOffset;
  if (!root.contains(container)) return null;

  if (container.nodeType === Node.TEXT_NODE) {
    const text = container.textContent ?? '';
    if (direction === 'before') {
      if (offset > 0) return null;
      let sibling = container.previousSibling;
      while (
        sibling &&
        sibling.nodeType === Node.TEXT_NODE &&
        !(sibling.textContent ?? '').length
      ) {
        sibling = sibling.previousSibling;
      }
      return sibling?.nodeType === Node.ELEMENT_NODE &&
        (sibling as HTMLElement).dataset.skillSlug
        ? (sibling as HTMLElement)
        : null;
    }
    if (offset < text.length) return null;
    let sibling = container.nextSibling;
    while (
      sibling &&
      sibling.nodeType === Node.TEXT_NODE &&
      !(sibling.textContent ?? '').length
    ) {
      sibling = sibling.nextSibling;
    }
    return sibling?.nodeType === Node.ELEMENT_NODE &&
      (sibling as HTMLElement).dataset.skillSlug
      ? (sibling as HTMLElement)
      : null;
  }

  if (container.nodeType === Node.ELEMENT_NODE) {
    const children = container.childNodes;
    if (direction === 'before') {
      let index = offset - 1;
      while (index >= 0) {
        const node = children[index];
        if (
          node &&
          node.nodeType === Node.TEXT_NODE &&
          !(node.textContent ?? '').length
        ) {
          index -= 1;
          continue;
        }
        if (
          node?.nodeType === Node.ELEMENT_NODE &&
          (node as HTMLElement).dataset.skillSlug
        ) {
          return node as HTMLElement;
        }
        return null;
      }
    } else {
      let index = offset;
      while (index < children.length) {
        const node = children[index];
        if (
          node &&
          node.nodeType === Node.TEXT_NODE &&
          !(node.textContent ?? '').length
        ) {
          index += 1;
          continue;
        }
        if (
          node?.nodeType === Node.ELEMENT_NODE &&
          (node as HTMLElement).dataset.skillSlug
        ) {
          return node as HTMLElement;
        }
        return null;
      }
    }
  }
  return null;
}

export const SkillComposer = forwardRef<SkillComposerHandle, SkillComposerProps>(
  function SkillComposer(
    {
      value,
      onChange,
      onSelect,
      onBlur,
      onKeyDown,
      skills,
      placeholder,
      disabled = false,
      ariaExpanded,
      minHeight,
      maxHeight,
    },
    ref,
  ) {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const composingRef = useRef(false);
    const onSelectRef = useRef(onSelect);
    onSelectRef.current = onSelect;

    const skillLookup = useMemo(() => buildSkillLookup(skills), [skills]);

    const resize = useCallback(() => {
      const el = rootRef.current;
      if (!el) return;
      el.style.height = '0px';
      const next = Math.min(maxHeight, Math.max(minHeight, el.scrollHeight));
      el.style.height = `${next}px`;
    }, [maxHeight, minHeight]);

    const emitChange = useCallback(() => {
      const el = rootRef.current;
      if (!el) return;
      const next = serializeSkillDom(el);
      el.dataset.empty = next.length === 0 ? 'true' : 'false';
      resize();
      const { start } = getSelectionOffsets(el);
      onChange(next, start);
    }, [onChange, resize]);

    useLayoutEffect(() => {
      const el = rootRef.current;
      if (!el) return;
      const serialized = serializeSkillDom(el);
      if (serialized !== value) {
        rebuildSkillDom(el, value, skillLookup);
      } else {
        updateChipSkills(el, skillLookup);
      }
      el.dataset.empty = value.length === 0 ? 'true' : 'false';
      resize();
    }, [resize, skillLookup, value]);

    useEffect(() => {
      const handleSelection = () => {
        const el = rootRef.current;
        if (!el) return;
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0) return;
        const range = selection.getRangeAt(0);
        if (
          !el.contains(range.startContainer) &&
          !el.contains(range.endContainer)
        ) {
          return;
        }
        onSelectRef.current?.();
      };
      document.addEventListener('selectionchange', handleSelection);
      return () =>
        document.removeEventListener('selectionchange', handleSelection);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => rootRef.current?.focus({ preventScroll: true }),
        getValue: () => {
          const el = rootRef.current;
          return el ? serializeSkillDom(el) : '';
        },
        getSelection: () => {
          const el = rootRef.current;
          return el ? getSelectionOffsets(el) : { start: 0, end: 0 };
        },
        getSelectionStart: () => {
          const el = rootRef.current;
          return el ? getSelectionOffsets(el).start : 0;
        },
        setSelectionRange: (start: number, end = start) => {
          const el = rootRef.current;
          if (!el) return;
          el.focus({ preventScroll: true });
          const selection = window.getSelection();
          if (!selection) return;
          const startPoint = locateSerializedPoint(el, start);
          const endPoint = locateSerializedPoint(el, Math.max(start, end));
          const range = document.createRange();
          try {
            range.setStart(startPoint.node, startPoint.offset);
            try {
              range.setEnd(endPoint.node, endPoint.offset);
            } catch {
              range.collapse(true);
            }
          } catch {
            range.selectNodeContents(el);
            range.collapse(false);
          }
          selection.removeAllRanges();
          selection.addRange(range);
        },
      }),
      [],
    );

    const handleInput = () => {
      if (disabled) return;
      emitChange();
    };

    const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (composingRef.current || event.nativeEvent.isComposing) return;
      onKeyDown?.(event);
      if (event.defaultPrevented || disabled) return;

      if (event.key === 'Enter' && event.shiftKey) {
        event.preventDefault();
        if (!document.execCommand('insertLineBreak')) {
          const el = rootRef.current;
          if (el && insertTextAtSelection(el, '\n')) emitChange();
        }
        return;
      }

      if (event.key === 'Backspace' || event.key === 'Delete') {
        const el = rootRef.current;
        if (!el) return;
        const chip = findAdjacentChip(
          el,
          event.key === 'Backspace' ? 'before' : 'after',
        );
        if (!chip) return;
        event.preventDefault();
        const parent = chip.parentNode;
        if (!parent) return;
        const index = Array.from(parent.childNodes).indexOf(chip);
        chip.remove();
        const selection = window.getSelection();
        if (selection && parent === el) {
          const range = document.createRange();
          range.setStart(parent, Math.min(index, parent.childNodes.length));
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        emitChange();
      }
    };

    const handlePaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      event.preventDefault();
      const text = event.clipboardData
        .getData('text/plain')
        .replace(/\r\n?/g, '\n')
        .slice(0, 20_000);
      if (!text) return;
      const el = rootRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const selection = window.getSelection();
      if (
        !selection ||
        selection.rangeCount === 0 ||
        !el.contains(selection.getRangeAt(0).commonAncestorContainer)
      ) {
        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
      const lines = text.split('\n');
      let inserted = false;
      for (let index = 0; index < lines.length; index += 1) {
        if (index > 0) {
          inserted = document.execCommand('insertLineBreak') || inserted;
        }
        const line = lines[index] ?? '';
        if (line) {
          inserted = document.execCommand('insertText', false, line) || inserted;
        }
      }
      if (!inserted) {
        insertTextAtSelection(el, text);
      }
      emitChange();
    };

    return (
      <div
        ref={rootRef}
        className="orca-composer-input"
        role="textbox"
        aria-multiline="true"
        aria-autocomplete="list"
        aria-expanded={ariaExpanded}
        aria-placeholder={placeholder}
        aria-disabled={disabled || undefined}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck
        data-empty={value.length === 0 ? 'true' : 'false'}
        data-placeholder={placeholder}
        style={{ minHeight, maxHeight }}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onDrop={(event) => event.preventDefault()}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
          emitChange();
        }}
        onBlur={onBlur}
      />
    );
  },
);
