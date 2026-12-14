import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import { CopyLinkButton, EmptyState, Skeleton } from '../components';
import { Icon } from '../icons';
import {
  api,
  pullRequestLabel,
  type GithubPullRequest,
  type GithubPullRequestFile,
  type GithubPullRequestReview,
  type GithubReviewBasic,
  type GithubReviewComment,
  type GithubReviewCommentInput,
  type GithubReviewDocument,
  type GithubReviewDocumentKind,
  type GithubReviewJob,
  type ServiceCatalogItem,
} from '../lib/api';
import { highlightedCode } from '../lib/highlight';
import { MarkdownPreview } from '../lib/markdown';
import { profileStorageKey } from '../lib/profile';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { useSetViewContext } from '../lib/viewContext';
import { useTheme } from '../theme';
import {
  buildSplitDiffRows,
  diffStatBlocks,
  extractMarkdownHeadings,
  findNoiseLines,
  isGeneratedFile,
  isMarkdownFile,
  isTestFile,
  languageFromFilename,
  parsePatch,
  splitPatchHunks,
  type DiffLine,
  type LineNoiseReason,
} from '../lib/review';
import { TerminalSession } from './Terminal';

type Tab = 'basic' | 'guide' | 'ai';
type DiffMode = 'unified' | 'split';

const REVIEW_CACHE_TTL_MS = 5 * 60_000;

type CachedReview = {
  at: number;
  data: GithubPullRequestReview;
};

const reviewCache = new Map<string, CachedReview>();

function reviewCacheKey(
  repo: string,
  number: number,
  accountId: number | undefined,
): string {
  return profileStorageKey(
    `xj-review:${accountId ?? 'default'}:${repo.toLowerCase()}#${number}`,
  );
}

function readCachedReview(key: string): GithubPullRequestReview | null {
  const cached = reviewCache.get(key);
  if (!cached) return null;
  if (Date.now() - cached.at > REVIEW_CACHE_TTL_MS) {
    reviewCache.delete(key);
    return null;
  }
  return cached.data;
}

function writeCachedReview(key: string, data: GithubPullRequestReview): void {
  reviewCache.set(key, { at: Date.now(), data });
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function normalizeRepoTarget(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^(?:ssh:\/\/)?git@[^/:]+[:/]/, '')
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
}

function pathBase(value: string): string {
  const parts = value.trim().replace(/[\\/]+$/, '').split(/[\\/]/);
  return (parts[parts.length - 1] ?? '').toLowerCase();
}

function findCatalogService(
  services: ServiceCatalogItem[],
  repo: string,
): ServiceCatalogItem | null {
  const target = normalizeRepoTarget(repo);
  const repoName = target.split('/').pop() ?? target;
  return (
    services.find(
      (service) =>
        Boolean(service.repoUrl) &&
        normalizeRepoTarget(service.repoUrl) === target,
    ) ??
    services.find(
      (service) =>
        Boolean(service.localPath) && pathBase(service.localPath) === repoName,
    ) ??
    services.find(
      (service) => service.name.trim().toLowerCase() === repoName,
    ) ??
    null
  );
}

function formatWhen(value: string | null, locale = 'en-US'): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(locale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

function shortSha(
  value: string | null | undefined,
  t: I18nContextValue['t'],
): string {
  return value ? value.slice(0, 7) : t('unknown', 'desconocido');
}

function parseVerdict(
  content: string,
): { score: number; approved: boolean } | null {
  const section = content.split(/^##\s+Verdict\s*$/im).pop() ?? content;
  const match = section.match(/\bScore\s*:\s*([1-5])\s*\/\s*5\b/i);
  if (!match) return null;
  const score = Number(match[1]);
  return { score, approved: score >= 4 };
}

function stripVerdict(content: string): string {
  const lines = content.split('\n');
  let inFence = false;
  let cut = -1;
  lines.forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (!inFence && /^##\s+Verdict\s*$/i.test(line.trim())) cut = index;
  });
  return cut >= 0 ? lines.slice(0, cut).join('\n').trimEnd() : content;
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(profileStorageKey(key)) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(profileStorageKey(key), value ? '1' : '0');
  } catch {
    // no localStorage
  }
}

function readMarkdownFlag(): boolean {
  try {
    return localStorage.getItem(profileStorageKey('xj-review-hide-markdown')) !== '0';
  } catch {
    return true;
  }
}

function writeMarkdownFlag(value: boolean): void {
  try {
    localStorage.setItem(
      profileStorageKey('xj-review-hide-markdown'),
      value ? '1' : '0',
    );
  } catch {
    // no localStorage
  }
}

function readDiffMode(): DiffMode {
  try {
    return localStorage.getItem(profileStorageKey('xj-review-diff-mode')) === 'split'
      ? 'split'
      : 'unified';
  } catch {
    return 'unified';
  }
}

function writeDiffMode(mode: DiffMode): void {
  try {
    localStorage.setItem(profileStorageKey('xj-review-diff-mode'), mode);
  } catch {
    // ignore
  }
}

function viewedStorageKey(repo: string, number: number, headSha: string): string {
  return profileStorageKey(
    `xj-review-viewed:${repo.toLowerCase()}#${number}:${headSha.slice(0, 12)}`,
  );
}

function readViewedFiles(repo: string, number: number, headSha: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(viewedStorageKey(repo, number, headSha));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return {};
    const result: Record<string, boolean> = {};
    for (const item of parsed) {
      if (typeof item === 'string') result[item] = true;
    }
    return result;
  } catch {
    return {};
  }
}

function writeViewedFiles(
  repo: string,
  number: number,
  headSha: string,
  viewed: Record<string, boolean>,
): void {
  try {
    const list = Object.entries(viewed)
      .filter(([, value]) => value)
      .map(([path]) => path);
    localStorage.setItem(viewedStorageKey(repo, number, headSha), JSON.stringify(list));
  } catch {
    // ignore
  }
}

const REVIEW_TAB_KEY = profileStorageKey('xj-github-review-tab');
const REVIEW_LAST_TAB_KEY = profileStorageKey('xj-github-review-last-tab');

function tabStorageKey(repo: string, number: number): string {
  return `${REVIEW_TAB_KEY}:${repo.toLowerCase()}#${number}`;
}

function readTab(repo: string, number: number): Tab {
  try {
    const value =
      localStorage.getItem(tabStorageKey(repo, number)) ??
      localStorage.getItem(REVIEW_LAST_TAB_KEY);
    return value === 'guide' || value === 'ai' ? value : 'basic';
  } catch {
    return 'basic';
  }
}

function writeTab(repo: string, number: number, tab: Tab): void {
  try {
    localStorage.setItem(tabStorageKey(repo, number), tab);
    localStorage.setItem(REVIEW_LAST_TAB_KEY, tab);
  } catch {
    // ignore storage failures
  }
}

function statusLetter(status: string): string {
  switch (status) {
    case 'added':
      return 'A';
    case 'removed':
      return 'D';
    case 'renamed':
      return 'R';
    case 'copied':
      return 'C';
    case 'modified':
    case 'changed':
      return 'M';
    default:
      return '·';
  }
}

function splitPathParts(filename: string): { dir: string; base: string } {
  const idx = filename.lastIndexOf('/');
  if (idx < 0) return { dir: '', base: filename };
  return { dir: filename.slice(0, idx + 1), base: filename.slice(idx + 1) };
}

function DiffStatBar({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  const blocks = useMemo(
    () => diffStatBlocks(additions, deletions, 5),
    [additions, deletions],
  );
  return (
    <span className="pr-diffstat-bar" aria-hidden="true">
      {blocks.map((kind, index) => (
        <span key={index} className={`pr-diffstat-block is-${kind}`} />
      ))}
    </span>
  );
}

type FileTreeNode = {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  file?: GithubPullRequestFile;
  children: FileTreeNode[];
};

function compactTree(nodes: FileTreeNode[]): FileTreeNode[] {
  return nodes.map((node) => {
    if (node.kind !== 'dir') return node;
    let current: FileTreeNode = {
      ...node,
      children: compactTree(node.children),
    };
    while (current.children.length === 1 && current.children[0].kind === 'dir') {
      const only = current.children[0];
      current = {
        ...only,
        name: `${current.name}/${only.name}`,
      };
    }
    return current;
  });
}

function buildFileTree(files: GithubPullRequestFile[]): FileTreeNode[] {
  const root: FileTreeNode = { name: '', path: '', kind: 'dir', children: [] };

  for (const file of files) {
    const parts = file.filename.split('/');
    let current = root;
    parts.forEach((part, index) => {
      const path = parts.slice(0, index + 1).join('/');
      if (index === parts.length - 1) {
        current.children.push({ name: part, path, kind: 'file', file, children: [] });
        return;
      }
      let dir = current.children.find(
        (node) => node.kind === 'dir' && node.name === part,
      );
      if (!dir) {
        dir = { name: part, path, kind: 'dir', children: [] };
        current.children.push(dir);
      }
      current = dir;
    });
  }

  const sort = (nodes: FileTreeNode[]) => {
    nodes.sort((a, b) =>
      a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1,
    );
    nodes.forEach((node) => sort(node.children));
  };
  sort(root.children);

  return compactTree(root.children);
}

function FileTreeNodes({
  nodes,
  depth,
  collapsedDirs,
  selectedPath,
  viewedFiles,
  onToggleDir,
  onSelect,
}: {
  nodes: FileTreeNode[];
  depth: number;
  collapsedDirs: Record<string, boolean>;
  selectedPath: string | null;
  viewedFiles: Record<string, boolean>;
  onToggleDir: (path: string) => void;
  onSelect: (path: string) => void;
}) {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === 'dir') {
          const collapsed = Boolean(collapsedDirs[node.path]);
          return (
            <li key={node.path} className="review-tree-item">
              <button
                className="review-tree-dir"
                type="button"
                style={{ paddingLeft: `${8 + depth * 12}px` }}
                onClick={() => onToggleDir(node.path)}
                aria-expanded={!collapsed}
                title={node.path}
              >
                <span className="review-tree-chevron">{collapsed ? '▸' : '▾'}</span>
                <Icon name="folder" width={12} height={12} className="review-tree-folder-icon" />
                <span className="review-tree-name mono">{node.name}</span>
              </button>
              {!collapsed && (
                <ul className="review-tree-children">
                  <FileTreeNodes
                    nodes={node.children}
                    depth={depth + 1}
                    collapsedDirs={collapsedDirs}
                    selectedPath={selectedPath}
                    viewedFiles={viewedFiles}
                    onToggleDir={onToggleDir}
                    onSelect={onSelect}
                  />
                </ul>
              )}
            </li>
          );
        }

        const file = node.file;
        if (!file) return null;
        const isViewed = Boolean(viewedFiles[file.filename]);

        return (
          <li key={node.path} className="review-tree-item">
            <button
              className={`review-tree-file${selectedPath === node.path ? ' is-selected' : ''}${
                isViewed ? ' is-viewed' : ''
              }`}
              type="button"
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              onClick={() => onSelect(node.path)}
              title={file.filename}
            >
              <span className={`review-file-status status-${file.status}`}>
                {statusLetter(file.status)}
              </span>
              <span className="review-tree-name mono">{node.name}</span>
              {isViewed ? (
                <span className="review-tree-viewed" aria-label="Viewed">
                  <Icon name="check-circle" width={12} height={12} />
                </span>
              ) : (
                <span className="review-tree-stats">
                  {file.additions > 0 && (
                    <span className="review-file-add">+{file.additions}</span>
                  )}
                  {file.deletions > 0 && (
                    <span className="review-file-del">−{file.deletions}</span>
                  )}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </>
  );
}

function HighlightedCodeCell({
  text,
  language,
  className = 'diff-code',
}: {
  text: string;
  language?: string;
  className?: string;
}) {
  const html = useMemo(() => {
    if (!language || !text.trim()) return null;
    return highlightedCode(text, language);
  }, [text, language]);

  if (html) {
    return (
      <span
        className={`${className} hljs-inline`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return <span className={className}>{text || ' '}</span>;
}

function noiseGroupMessage(
  count: number,
  reasons: LineNoiseReason[],
  t: I18nContextValue['t'],
): string {
  const unique = new Set(reasons);
  const kind =
    unique.size === 1
      ? unique.has('import')
        ? t('import', 'importación')
        : unique.has('formatting')
          ? t('formatting', 'formato')
          : t('noise', 'ruido')
      : t('noise', 'ruido');
  return count === 1
    ? t('{count} {kind} line hidden by AI', '{count} línea de {kind} oculta por la IA', {
        count,
        kind,
      })
    : t('{count} {kind} lines hidden by AI', '{count} líneas de {kind} ocultas por la IA', {
        count,
        kind,
      });
}

type InlineCommentTarget = {
  lineNumber: number;
  side: 'new' | 'old';
  lineText: string;
};

function groupInlineComments(
  comments: GithubReviewComment[],
): Map<string, GithubReviewComment[]> {
  const grouped = new Map<string, GithubReviewComment[]>();
  for (const comment of comments) {
    if (!comment.filePath || !comment.lineNumber || !comment.side) continue;
    const key = `${comment.side}:${comment.lineNumber}`;
    const list = grouped.get(key);
    if (list) list.push(comment);
    else grouped.set(key, [comment]);
  }
  return grouped;
}

function InlineCommentThread({
  comments,
  busy,
  onDelete,
}: {
  comments: GithubReviewComment[];
  busy: string | null;
  onDelete: (id: number) => void;
}) {
  const { t, locale } = useI18n();
  if (comments.length === 0) return null;
  return (
    <div className="diff-inline-comments">
      {comments.map((comment) => (
        <article className="diff-inline-comment" key={comment.id}>
          <header className="diff-inline-comment-head">
            <span className="diff-inline-comment-context mono">
              {comment.filePath}:{comment.lineNumber}
              {comment.side === 'old' ? ' (old)' : ''}
            </span>
            <span className="diff-inline-comment-time">
              {formatWhen(comment.createdAt, locale)}
            </span>
            <button
              className="icon-link diff-inline-comment-delete"
              type="button"
              onClick={() => onDelete(comment.id)}
              disabled={busy === `delete-${comment.id}`}
              title={t('Delete comment', 'Eliminar comentario')}
              aria-label={t('Delete comment', 'Eliminar comentario')}
            >
              <Icon name="trash" width={12} height={12} />
            </button>
          </header>
          <p className="diff-inline-comment-body">{comment.body}</p>
          {comment.answer ? (
            <div className="diff-inline-comment-answer">
              <div className="diff-inline-comment-answer-head">
                <Icon name="sparkles" width={11} height={11} />
                <strong>{t('AI answer', 'Respuesta de la IA')}</strong>
              </div>
              <MarkdownPreview content={comment.answer} />
            </div>
          ) : (
            <span className="diff-inline-comment-pending">
              {t('awaiting AI answer', 'esperando respuesta de la IA')}
            </span>
          )}
        </article>
      ))}
    </div>
  );
}

function InlineCommentComposer({
  filePath,
  target,
  diffHunk,
  onSave,
  onCancel,
}: {
  filePath: string;
  target: InlineCommentTarget;
  diffHunk: string;
  onSave: (input: GithubReviewCommentInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const save = async () => {
    const text = body.trim();
    if (!text || saving) return;
    setSaving(true);
    setError(null);
    const saved = await onSave({
      body: text,
      filePath,
      lineNumber: target.lineNumber,
      side: target.side,
      lineText: target.lineText,
      diffHunk,
    });
    setSaving(false);
    if (saved) onCancel();
    else {
      setError(
        t('Could not save the comment.', 'No se pudo guardar el comentario.'),
      );
    }
  };

  return (
    <div className="diff-inline-composer">
      <div className="diff-inline-composer-head">
        <span className="diff-inline-comment-context mono">
          {filePath}:{target.lineNumber}
        </span>
        <span className={`diff-inline-side is-${target.side}`}>
          {target.side === 'new' ? '+' : '−'}
        </span>
      </div>
      <pre className="diff-inline-context">{target.lineText || ' '}</pre>
      <textarea
        ref={inputRef}
        className="diff-inline-input"
        rows={3}
        value={body}
        placeholder={t(
          'Leave a comment on this line…',
          'Dejá un comentario en esta línea…',
        )}
        disabled={saving}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            void save();
          }
        }}
      />
      {error && <div className="alert alert-tight">{error}</div>}
      <div className="diff-inline-composer-actions">
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          onClick={onCancel}
          disabled={saving}
        >
          {t('Cancel', 'Cancelar')}
        </button>
        <button
          className="btn btn-primary btn-sm"
          type="button"
          onClick={() => void save()}
          disabled={!body.trim() || saving}
        >
          {saving
            ? t('Saving…', 'Guardando…')
            : t('Comment', 'Comentar')}
        </button>
      </div>
    </div>
  );
}

function diffLineTarget(line: DiffLine): InlineCommentTarget | null {
  if (line.kind === 'del' && line.oldLine) {
    return { lineNumber: line.oldLine, side: 'old', lineText: line.text };
  }
  if ((line.kind === 'add' || line.kind === 'context') && line.newLine) {
    return { lineNumber: line.newLine, side: 'new', lineText: line.text };
  }
  return null;
}

function splitCellTarget(
  line: DiffLine,
  side: 'new' | 'old',
): InlineCommentTarget | null {
  const lineNumber = side === 'old' ? line.oldLine : line.newLine;
  return lineNumber
    ? { lineNumber, side, lineText: line.text }
    : null;
}

function DiffLinesUnified({
  patch,
  filename,
  language,
  comments,
  busy,
  applyNoise,
  showHidden,
  onAddComment,
  onDeleteComment,
}: {
  patch: string;
  filename: string;
  language?: string;
  comments: GithubReviewComment[];
  busy: string | null;
  applyNoise?: boolean;
  showHidden?: boolean;
  onAddComment: (input: GithubReviewCommentInput) => Promise<boolean>;
  onDeleteComment: (id: number) => void;
}) {
  const { t } = useI18n();
  const [revealedRuns, setRevealedRuns] = useState<Record<number, boolean>>({});
  const [active, setActive] = useState<InlineCommentTarget | null>(null);
  const lines = useMemo(() => parsePatch(patch), [patch]);
  const commentsByLine = useMemo(() => groupInlineComments(comments), [comments]);
  const noise = useMemo(
    () => (applyNoise ? findNoiseLines(patch) : new Map<number, LineNoiseReason>()),
    [patch, applyNoise],
  );

  const nodes = useMemo(() => {
    const result: ReactNode[] = [];
    let hiddenBuffer: { line: DiffLine; index: number; reason: LineNoiseReason }[] = [];
    let runId = 0;

    const pushLine = (line: DiffLine, index: number, extraClass = '') => {
      const target = diffLineTarget(line);
      const commentMap = new Map<number, GithubReviewComment>();
      if (target) {
        for (const comment of commentsByLine.get(`${target.side}:${target.lineNumber}`) ?? []) {
          commentMap.set(comment.id, comment);
        }
        if (line.kind === 'context' && line.oldLine) {
          for (const comment of commentsByLine.get(`old:${line.oldLine}`) ?? []) {
            commentMap.set(comment.id, comment);
          }
        }
      }
      const lineComments = [...commentMap.values()];
      const isComposer =
        Boolean(target) &&
        active?.side === target?.side &&
        active?.lineNumber === target?.lineNumber;
      result.push(
        <Fragment key={index}>
          <div className={`diff-line diff-${line.kind}${extraClass}`}>
            <span className="diff-num">{line.oldLine ?? ''}</span>
            <span className="diff-num">{line.newLine ?? ''}</span>
            <span className="diff-sign">
              {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
            </span>
            {target && (
              <button
                type="button"
                className={`diff-comment-btn${lineComments.length > 0 ? ' has-comments' : ''}`}
                onClick={() => setActive(target)}
                title={t('Comment on this line', 'Comentar en esta línea')}
                aria-label={t('Comment on this line', 'Comentar en esta línea')}
              >
                <Icon name="message" width={11} height={11} />
                {lineComments.length > 0 && (
                  <span className="diff-comment-btn-count">{lineComments.length}</span>
                )}
              </button>
            )}
            <HighlightedCodeCell text={line.text} language={language} />
          </div>
          {lineComments.length > 0 && (
            <InlineCommentThread
              comments={lineComments}
              busy={busy}
              onDelete={onDeleteComment}
            />
          )}
          {isComposer && target && (
            <InlineCommentComposer
              filePath={filename}
              target={target}
              diffHunk={patch}
              onSave={onAddComment}
              onCancel={() => setActive(null)}
            />
          )}
        </Fragment>,
      );
    };

    const flush = () => {
      if (hiddenBuffer.length === 0) return;
      const currentRun = runId++;
      if (revealedRuns[currentRun]) {
        for (const item of hiddenBuffer) {
          pushLine(item.line, item.index, ' is-revealed-noise');
        }
      } else {
        const message = noiseGroupMessage(
          hiddenBuffer.length,
          hiddenBuffer.map((item) => item.reason),
          t,
        );
        result.push(
          <button
            type="button"
            className="diff-hidden-lines"
            key={`hidden-${currentRun}`}
            onClick={() =>
              setRevealedRuns((current) => ({ ...current, [currentRun]: true }))
            }
          >
            <Icon name="eye" width={12} height={12} />
            <span>{message}</span>
            <span className="diff-hidden-reveal">{t('Show', 'Mostrar')}</span>
          </button>,
        );
      }
      hiddenBuffer = [];
    };

    lines.forEach((line, index) => {
      const reason = noise.get(index);
      if (reason && !showHidden) {
        hiddenBuffer.push({ line, index, reason });
        return;
      }
      flush();
      if (line.kind === 'hunk' || line.kind === 'meta') {
        result.push(
          <div key={index} className={`diff-line diff-${line.kind}`}>
            <span className="diff-hunk-text">{line.text}</span>
          </div>,
        );
        return;
      }
      pushLine(line, index);
    });
    flush();
    return result;
  }, [
    lines,
    noise,
    showHidden,
    revealedRuns,
    language,
    t,
    commentsByLine,
    active,
    busy,
    filename,
    patch,
    onAddComment,
    onDeleteComment,
  ]);

  return <>{nodes}</>;
}

function DiffLinesSplit({
  patch,
  filename,
  language,
  comments,
  busy,
  applyNoise,
  showHidden,
  onAddComment,
  onDeleteComment,
}: {
  patch: string;
  filename: string;
  language?: string;
  comments: GithubReviewComment[];
  busy: string | null;
  applyNoise?: boolean;
  showHidden?: boolean;
  onAddComment: (input: GithubReviewCommentInput) => Promise<boolean>;
  onDeleteComment: (id: number) => void;
}) {
  const { t } = useI18n();
  const [forceShow, setForceShow] = useState(false);
  const [active, setActive] = useState<InlineCommentTarget | null>(null);
  const lines = useMemo(() => parsePatch(patch), [patch]);
  const commentsByLine = useMemo(() => groupInlineComments(comments), [comments]);
  const noise = useMemo(
    () => (applyNoise ? findNoiseLines(patch) : new Map<number, LineNoiseReason>()),
    [patch, applyNoise],
  );
  const rows = useMemo(
    () => buildSplitDiffRows(lines, noise, Boolean(showHidden || forceShow)),
    [lines, noise, showHidden, forceShow],
  );

  return (
    <>
      {rows.map((row, index) => {
        if (row.kind === 'hidden') {
          return (
            <button
              key={index}
              type="button"
              className="diff-hidden-lines"
              onClick={() => setForceShow(true)}
            >
              <Icon name="eye" width={12} height={12} />
              <span>{noiseGroupMessage(row.count, row.reasons, t)}</span>
              <span className="diff-hidden-reveal">{t('Show', 'Mostrar')}</span>
            </button>
          );
        }

        if (row.kind !== 'pair') {
          return (
            <div key={index} className={`diff-line diff-${row.kind}`}>
              <span className="diff-hunk-text">{row.text}</span>
            </div>
          );
        }

        const left = row.left;
        const right = row.right;
        const leftClass = left
          ? left.kind === 'del'
            ? 'diff-del'
            : 'diff-context'
          : 'diff-empty-cell';
        const rightClass = right
          ? right.kind === 'add'
            ? 'diff-add'
            : 'diff-context'
          : 'diff-empty-cell';
        const leftTarget = left ? splitCellTarget(left, 'old') : null;
        const rightTarget = right ? splitCellTarget(right, 'new') : null;
        const leftComments = leftTarget
          ? commentsByLine.get(`old:${leftTarget.lineNumber}`) ?? []
          : [];
        const rightComments = rightTarget
          ? commentsByLine.get(`new:${rightTarget.lineNumber}`) ?? []
          : [];
        const leftComposer =
          Boolean(leftTarget) &&
          active?.side === 'old' &&
          active.lineNumber === leftTarget?.lineNumber;
        const rightComposer =
          Boolean(rightTarget) &&
          active?.side === 'new' &&
          active.lineNumber === rightTarget?.lineNumber;

        return (
          <Fragment key={index}>
            <div className="diff-split-row">
              <div className={`diff-split-cell ${leftClass}`}>
                <span className="diff-num">{left?.oldLine ?? ''}</span>
                <span className="diff-sign">
                  {left?.kind === 'del' ? '−' : ' '}
                </span>
                {leftTarget && (
                  <button
                    type="button"
                    className={`diff-comment-btn${
                      leftComments.length > 0 ? ' has-comments' : ''
                    }`}
                    onClick={() => setActive(leftTarget)}
                    title={t('Comment on this line', 'Comentar en esta línea')}
                    aria-label={t('Comment on this line', 'Comentar en esta línea')}
                  >
                    <Icon name="message" width={11} height={11} />
                    {leftComments.length > 0 && (
                      <span className="diff-comment-btn-count">
                        {leftComments.length}
                      </span>
                    )}
                  </button>
                )}
                {left ? (
                  <HighlightedCodeCell text={left.text} language={language} />
                ) : (
                  <span className="diff-code"> </span>
                )}
              </div>
              <div className={`diff-split-cell ${rightClass}`}>
                <span className="diff-num">{right?.newLine ?? ''}</span>
                <span className="diff-sign">
                  {right?.kind === 'add' ? '+' : ' '}
                </span>
                {rightTarget && (
                  <button
                    type="button"
                    className={`diff-comment-btn${
                      rightComments.length > 0 ? ' has-comments' : ''
                    }`}
                    onClick={() => setActive(rightTarget)}
                    title={t('Comment on this line', 'Comentar en esta línea')}
                    aria-label={t('Comment on this line', 'Comentar en esta línea')}
                  >
                    <Icon name="message" width={11} height={11} />
                    {rightComments.length > 0 && (
                      <span className="diff-comment-btn-count">
                        {rightComments.length}
                      </span>
                    )}
                  </button>
                )}
                {right ? (
                  <HighlightedCodeCell text={right.text} language={language} />
                ) : (
                  <span className="diff-code"> </span>
                )}
              </div>
            </div>
            {leftComments.length > 0 && (
              <InlineCommentThread
                comments={leftComments}
                busy={busy}
                onDelete={onDeleteComment}
              />
            )}
            {rightComments.length > 0 && (
              <InlineCommentThread
                comments={rightComments}
                busy={busy}
                onDelete={onDeleteComment}
              />
            )}
            {leftComposer && leftTarget && (
              <InlineCommentComposer
                filePath={filename}
                target={leftTarget}
                diffHunk={patch}
                onSave={onAddComment}
                onCancel={() => setActive(null)}
              />
            )}
            {rightComposer && rightTarget && (
              <InlineCommentComposer
                filePath={filename}
                target={rightTarget}
                diffHunk={patch}
                onSave={onAddComment}
                onCancel={() => setActive(null)}
              />
            )}
          </Fragment>
        );
      })}
    </>
  );
}

function DiffView({
  patch,
  filename,
  diffMode,
  wrapLines,
  hiddenHunks,
  showHidden,
  applyNoise,
  comments,
  busy,
  onAddComment,
  onDeleteComment,
}: {
  patch: string;
  filename: string;
  diffMode: DiffMode;
  wrapLines: boolean;
  hiddenHunks?: Map<number, string>;
  showHidden?: boolean;
  applyNoise?: boolean;
  comments: GithubReviewComment[];
  busy: string | null;
  onAddComment: (input: GithubReviewCommentInput) => Promise<boolean>;
  onDeleteComment: (id: number) => void;
}) {
  const { t } = useI18n();
  const [revealedHunks, setRevealedHunks] = useState<Record<number, boolean>>({});
  const hunks = useMemo(() => splitPatchHunks(patch), [patch]);
  const language = useMemo(() => languageFromFilename(filename), [filename]);

  return (
    <div
      className={`diff-view${diffMode === 'split' ? ' is-split' : ''}${
        wrapLines ? ' is-wrapped' : ''
      }`}
    >
      {hunks.map((hunk, index) => {
        const reason = hiddenHunks?.get(index);
        if (reason !== undefined && !showHidden && !revealedHunks[index]) {
          return (
            <div className="diff-hidden-hunk" key={index}>
              <Icon name="sparkles" width={12} height={12} />
              <span>
                {t('Hunk {count} hidden by AI', 'Fragmento {count} oculto por la IA', {
                  count: index + 1,
                })}
              </span>
              {reason && <span className="diff-hidden-reason">— {reason}</span>}
              <button
                type="button"
                className="diff-hidden-reveal-btn"
                onClick={() =>
                  setRevealedHunks((current) => ({ ...current, [index]: true }))
                }
              >
                {t('Reveal hunk', 'Mostrar fragmento')}
              </button>
            </div>
          );
        }
        return diffMode === 'split' ? (
          <DiffLinesSplit
            key={index}
            patch={hunk}
            filename={filename}
            language={language}
            comments={comments}
            busy={busy}
            applyNoise={applyNoise}
            showHidden={showHidden}
            onAddComment={onAddComment}
            onDeleteComment={onDeleteComment}
          />
        ) : (
          <DiffLinesUnified
            key={index}
            patch={hunk}
            filename={filename}
            language={language}
            comments={comments}
            busy={busy}
            applyNoise={applyNoise}
            showHidden={showHidden}
            onAddComment={onAddComment}
            onDeleteComment={onDeleteComment}
          />
        );
      })}
    </div>
  );
}

function BasicTab({
  review,
  basic,
  basicGenerating,
  analysisRunning,
  showHidden,
  onShowHidden,
  hideTests,
  hideGenerated,
  hideMarkdown,
  onToggleTests,
  onToggleGenerated,
  onToggleMarkdown,
  diffMode,
  onDiffMode,
  wrapLines,
  onWrapLines,
  viewedFiles,
  onToggleViewed,
  onAnalyze,
  comments,
  busy,
  onAddComment,
  onDeleteComment,
}: {
  review: GithubPullRequestReview;
  basic: GithubReviewBasic | null;
  basicGenerating: boolean;
  analysisRunning: boolean;
  showHidden: boolean;
  onShowHidden: (value: boolean) => void;
  hideTests: boolean;
  hideGenerated: boolean;
  hideMarkdown: boolean;
  onToggleTests: (value: boolean) => void;
  onToggleGenerated: (value: boolean) => void;
  onToggleMarkdown: (value: boolean) => void;
  diffMode: DiffMode;
  onDiffMode: (mode: DiffMode) => void;
  wrapLines: boolean;
  onWrapLines: (value: boolean) => void;
  viewedFiles: Record<string, boolean>;
  onToggleViewed: (path: string) => void;
  onAnalyze: () => void;
  comments: GithubReviewComment[];
  busy: string | null;
  onAddComment: (input: GithubReviewCommentInput) => Promise<boolean>;
  onDeleteComment: (id: number) => void;
}) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileQuery, setFileQuery] = useState('');
  const [summaryCollapsed, setSummaryCollapsed] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const fileRefs = useRef<Record<string, HTMLElement | null>>({});

  const testCount = useMemo(
    () => review.files.filter((file) => isTestFile(file.filename)).length,
    [review.files],
  );
  const generatedCount = useMemo(
    () => review.files.filter((file) => isGeneratedFile(file.filename)).length,
    [review.files],
  );
  const markdownCount = useMemo(
    () => review.files.filter((file) => isMarkdownFile(file.filename)).length,
    [review.files],
  );
  const hiddenFiles = useMemo(
    () => new Set(basic?.hidden.files ?? []),
    [basic],
  );
  const hiddenHunks = useMemo(() => {
    const map = new Map<string, Map<number, string>>();
    for (const item of basic?.hidden.hunks ?? []) {
      const fileMap = map.get(item.file) ?? new Map<number, string>();
      fileMap.set(item.hunk, item.reason);
      map.set(item.file, fileMap);
    }
    return map;
  }, [basic]);
  const commentsByFile = useMemo(() => {
    const map = new Map<string, GithubReviewComment[]>();
    for (const comment of comments) {
      if (!comment.filePath) continue;
      const list = map.get(comment.filePath);
      if (list) list.push(comment);
      else map.set(comment.filePath, [comment]);
    }
    return map;
  }, [comments]);
  const fullyHidden = useMemo(() => {
    const paths = new Set<string>();
    for (const file of review.files) {
      if (!file.patch) continue;
      const hidden = hiddenHunks.get(file.filename);
      if (!hidden || hidden.size === 0) continue;
      const hunks = splitPatchHunks(file.patch);
      if (hunks.every((_, index) => hidden.has(index))) paths.add(file.filename);
    }
    return paths;
  }, [review.files, hiddenHunks]);
  const effectiveHiddenFiles = useMemo(
    () => new Set([...hiddenFiles, ...fullyHidden]),
    [hiddenFiles, fullyHidden],
  );
  const lineNoiseCount = useMemo(() => {
    if (!basic) return 0;
    let count = 0;
    for (const file of review.files) {
      if (!file.patch) continue;
      for (const hunk of splitPatchHunks(file.patch)) {
        count += findNoiseLines(hunk).size;
      }
    }
    return count;
  }, [review.files, basic]);

  const hiddenFileCount = effectiveHiddenFiles.size;
  const hiddenHunkCount = basic?.hidden.hunks.length ?? 0;
  const totalHiddenCount = hiddenFileCount + hiddenHunkCount + lineNoiseCount;
  const summary = basic?.summary?.trim() ?? '';
  const outdated = Boolean(basic?.headSha && basic.headSha !== review.headSha);

  const normalizedQuery = fileQuery.trim().toLowerCase();

  const visibleFiles = useMemo(
    () =>
      review.files.filter(
        (file) =>
          (!hideTests || !isTestFile(file.filename)) &&
          (!hideGenerated || !isGeneratedFile(file.filename)) &&
          (!hideMarkdown || !isMarkdownFile(file.filename)) &&
          (showHidden || !effectiveHiddenFiles.has(file.filename)) &&
          (!normalizedQuery ||
            file.filename.toLowerCase().includes(normalizedQuery)),
      ),
    [
      review.files,
      hideTests,
      hideGenerated,
      hideMarkdown,
      effectiveHiddenFiles,
      showHidden,
      normalizedQuery,
    ],
  );

  const fileTree = useMemo(() => buildFileTree(visibleFiles), [visibleFiles]);

  useEffect(() => {
    if (selectedPath && !visibleFiles.some((file) => file.filename === selectedPath)) {
      setSelectedPath(null);
    }
  }, [visibleFiles, selectedPath]);

  const allCollapsed = useMemo(
    () =>
      visibleFiles.length > 0 &&
      visibleFiles.every((file) => Boolean(collapsed[file.filename])),
    [visibleFiles, collapsed],
  );

  const toggleAllCollapsed = () => {
    const nextState = !allCollapsed;
    setCollapsed((current) => {
      const next = { ...current };
      for (const file of visibleFiles) {
        next[file.filename] = nextState;
      }
      return next;
    });
  };

  const selectFile = (path: string) => {
    setSelectedPath(path);
    setCollapsed((current) => (current[path] ? { ...current, [path]: false } : current));
    window.requestAnimationFrame(() => {
      fileRefs.current[path]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const toggleDir = (path: string) => {
    setCollapsedDirs((current) => ({ ...current, [path]: !current[path] }));
  };

  const handleToggleViewed = (filename: string) => {
    const willBeViewed = !viewedFiles[filename];
    onToggleViewed(filename);
    setCollapsed((current) => ({ ...current, [filename]: willBeViewed }));
  };

  const copyFilePath = async (filename: string) => {
    try {
      await navigator.clipboard.writeText(filename);
      setCopiedPath(filename);
      window.setTimeout(() => {
        setCopiedPath((current) => (current === filename ? null : current));
      }, 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="pr-basic-tab">
      {outdated && (
        <div className="alert alert-warn">
          {t(
            'This AI review was generated for commit',
            'Esta revisión de IA se generó para el commit',
          )}{' '}
          <code>{shortSha(basic?.headSha, t)}</code>
          {t(', but the PR is now at', ', pero el PR ahora está en')}{' '}
          <code>{shortSha(review.headSha, t)}</code>.
          <span className="alert-hint">
            {t(
              'Run Analyze PR to include the latest changes.',
              'Ejecuta «Analizar PR» para incluir los últimos cambios.',
            )}
          </span>
        </div>
      )}

      {summary || basicGenerating ? (
        <section className="pr-ai-summary-card">
          <div className="pr-ai-summary-head">
            <button
              type="button"
              className="pr-ai-summary-toggle"
              onClick={() => setSummaryCollapsed((value) => !value)}
              aria-expanded={!summaryCollapsed}
            >
              <span className="pr-ai-summary-icon">
                <Icon name="sparkles" width={13} height={13} />
              </span>
              <strong>{t('AI diff summary', 'Resumen IA del diff')}</strong>
              {basicGenerating && (
                <span className="pr-running-pill">
                  <span className="git-status-dot tone-warn is-pulse" />
                  {t('Analyzing…', 'Analizando…')}
                </span>
              )}
              {outdated && !basicGenerating && (
                <span className="badge badge-warn">{t('outdated', 'desactualizada')}</span>
              )}
              <span className="pr-ai-summary-chevron">
                {summaryCollapsed ? '▸' : '▾'}
              </span>
            </button>

            {totalHiddenCount > 0 && (
              <button
                type="button"
                className={`git-pill-btn${showHidden ? ' is-active' : ''}`}
                onClick={() => onShowHidden(!showHidden)}
                title={t(
                  '{files} files, {hunks} hunks, {lines} lines filtered as noise',
                  '{files} archivos, {hunks} fragmentos, {lines} líneas filtradas como ruido',
                  {
                    files: hiddenFileCount,
                    hunks: hiddenHunkCount,
                    lines: lineNoiseCount,
                  },
                )}
              >
                <Icon name="eye" width={12} height={12} />
                <span>
                  {showHidden
                    ? t('Showing AI-hidden', 'Mostrando ocultos por IA')
                    : t('AI hid noise', 'IA ocultó ruido')}
                </span>
                <span className="git-pill-count">
                  {hiddenFileCount}f · {hiddenHunkCount}h · {lineNoiseCount}l
                </span>
              </button>
            )}
          </div>

          {!summaryCollapsed && (
            <div className="pr-ai-summary-body">
              {summary ? (
                <div className="review-ai-summary">
                  <MarkdownPreview content={summary} />
                </div>
              ) : (
                <Skeleton lines={2} height={14} />
              )}
            </div>
          )}
        </section>
      ) : (
        <div className="pr-ai-banner-empty">
          <div className="pr-ai-banner-left">
            <span className="pr-ai-summary-icon">
              <Icon name="sparkles" width={13} height={13} />
            </span>
            <span>
              {t(
                'Generate an AI summary, guided walkthrough, risk review, and automatic noise filtering.',
                'Genera un resumen de IA, explicación guiada, revisión de riesgos y filtrado automático de ruido.',
              )}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary pr-ai-banner-btn"
            onClick={onAnalyze}
            disabled={analysisRunning}
          >
            <Icon name="sparkles" width={13} height={13} />
            {analysisRunning
              ? t('Analyzing…', 'Analizando…')
              : t('Analyze PR', 'Analizar PR')}
          </button>
        </div>
      )}

      <div className="pr-diff-toolbar">
        <div className="pr-diff-filters">
          <button
            type="button"
            className={`git-pill-btn${hideTests ? ' is-active' : ''}`}
            onClick={() => onToggleTests(!hideTests)}
            aria-pressed={hideTests}
          >
            <span>{t('Hide tests', 'Ocultar tests')}</span>
            <span className="git-pill-count">{testCount}</span>
          </button>
          <button
            type="button"
            className={`git-pill-btn${hideGenerated ? ' is-active' : ''}`}
            onClick={() => onToggleGenerated(!hideGenerated)}
            aria-pressed={hideGenerated}
          >
            <span>{t('Hide generated', 'Ocultar generados')}</span>
            <span className="git-pill-count">{generatedCount}</span>
          </button>
          <button
            type="button"
            className={`git-pill-btn${hideMarkdown ? ' is-active' : ''}`}
            onClick={() => onToggleMarkdown(!hideMarkdown)}
            aria-pressed={hideMarkdown}
          >
            <span>{t('Hide markdown', 'Ocultar markdown')}</span>
            <span className="git-pill-count">{markdownCount}</span>
          </button>

          {review.truncated && (
            <span className="badge badge-warn">
              {t('First 1000 files shown', 'Solo primeros 1000 archivos')}
            </span>
          )}
        </div>

        <div className="pr-diff-view-controls">
          <span className="pr-diff-file-count mono">
            {visibleFiles.length}/{review.files.length}
          </span>

          <div
            className="pr-mode-switch"
            role="group"
            aria-label={t('Diff view mode', 'Modo de vista del diff')}
          >
            <button
              type="button"
              className={`pr-mode-btn${diffMode === 'unified' ? ' is-active' : ''}`}
              onClick={() => onDiffMode('unified')}
            >
              {t('Unified', 'Unificado')}
            </button>
            <button
              type="button"
              className={`pr-mode-btn${diffMode === 'split' ? ' is-active' : ''}`}
              onClick={() => onDiffMode('split')}
            >
              <Icon name="split" width={12} height={12} />
              {t('Split', 'Dividido')}
            </button>
          </div>

          <button
            type="button"
            className={`pr-ctrl-btn${wrapLines ? ' is-active' : ''}`}
            onClick={() => onWrapLines(!wrapLines)}
            title={t('Toggle word wrap', 'Alternar ajuste de línea')}
            aria-pressed={wrapLines}
          >
            <Icon name="wrap" width={13} height={13} />
          </button>

          <button
            type="button"
            className="pr-ctrl-btn"
            onClick={toggleAllCollapsed}
            title={
              allCollapsed
                ? t('Expand all files', 'Expandir todos los archivos')
                : t('Collapse all files', 'Contraer todos los archivos')
            }
          >
            <Icon name={allCollapsed ? 'maximize' : 'minimize'} width={13} height={13} />
          </button>
        </div>
      </div>

      <div className="review-basic-layout">
        <aside
          className="review-files-panel"
          aria-label={t('Changed files', 'Archivos modificados')}
        >
          <div className="review-files-head">
            <span>{t('Files', 'Archivos')}</span>
            <span className="mono">{visibleFiles.length}</span>
          </div>
          <div className="review-files-search">
            <Icon name="search" width={12} height={12} />
            <input
              type="search"
              placeholder={t('Filter files…', 'Filtrar archivos…')}
              value={fileQuery}
              onChange={(event) => setFileQuery(event.target.value)}
            />
            {fileQuery && (
              <button
                type="button"
                className="review-files-search-clear"
                onClick={() => setFileQuery('')}
                aria-label={t('Clear file filter', 'Limpiar filtro de archivos')}
              >
                <Icon name="x" width={11} height={11} />
              </button>
            )}
          </div>
          {fileTree.length > 0 ? (
            <ul className="review-tree">
              <FileTreeNodes
                nodes={fileTree}
                depth={0}
                collapsedDirs={collapsedDirs}
                selectedPath={selectedPath}
                viewedFiles={viewedFiles}
                onToggleDir={toggleDir}
                onSelect={selectFile}
              />
            </ul>
          ) : (
            <p className="review-tree-empty">
              {t('No matching files', 'Sin archivos coincidentes')}
            </p>
          )}
        </aside>

        <div className="review-diffs">
          {visibleFiles.map((file) => {
            const isCollapsed = Boolean(collapsed[file.filename]);
            const isViewed = Boolean(viewedFiles[file.filename]);
            const { dir, base } = splitPathParts(file.filename);
            return (
              <article
                className={`review-file${selectedPath === file.filename ? ' is-selected' : ''}${
                  isViewed ? ' is-viewed' : ''
                }`}
                key={file.filename}
                ref={(element) => {
                  fileRefs.current[file.filename] = element;
                }}
              >
                <div className="review-file-head">
                  <button
                    className="review-file-toggle"
                    type="button"
                    onClick={() =>
                      setCollapsed((current) => ({
                        ...current,
                        [file.filename]: !current[file.filename],
                      }))
                    }
                    aria-expanded={!isCollapsed}
                  >
                    <span className="review-file-chevron">
                      {isCollapsed ? '▸' : '▾'}
                    </span>
                    <span className={`review-file-status status-${file.status}`}>
                      {statusLetter(file.status)}
                    </span>
                    <span className="review-file-path mono" title={file.filename}>
                      {dir && <span className="review-file-dir">{dir}</span>}
                      <span className="review-file-base">{base}</span>
                    </span>
                    {file.previousFilename && (
                      <span className="review-file-renamed mono">
                        ← {file.previousFilename}
                      </span>
                    )}
                    {effectiveHiddenFiles.has(file.filename) && (
                      <span className="badge badge-neutral">
                        {t('AI hidden', 'Oculto por IA')}
                      </span>
                    )}
                  </button>

                  <div className="review-file-right">
                    <span className="review-file-stats">
                      <span className="review-file-add">+{file.additions}</span>{' '}
                      <span className="review-file-del">−{file.deletions}</span>
                    </span>
                    <DiffStatBar
                      additions={file.additions}
                      deletions={file.deletions}
                    />
                    <button
                      type="button"
                      className="icon-link review-file-action"
                      onClick={() => void copyFilePath(file.filename)}
                      title={
                        copiedPath === file.filename
                          ? t('Copied path', 'Ruta copiada')
                          : t('Copy file path', 'Copiar ruta del archivo')
                      }
                      aria-label={t('Copy file path', 'Copiar ruta del archivo')}
                    >
                      <Icon
                        name={copiedPath === file.filename ? 'check' : 'copy'}
                        width={13}
                        height={13}
                      />
                    </button>
                    {file.blobUrl && (
                      <a
                        className="icon-link review-file-action"
                        href={file.blobUrl}
                        target="_blank"
                        rel="noreferrer"
                        title={t('View file on GitHub', 'Ver archivo en GitHub')}
                        aria-label={t('View file on GitHub', 'Ver archivo en GitHub')}
                      >
                        <Icon name="external" width={13} height={13} />
                      </a>
                    )}
                    <button
                      type="button"
                      className={`pr-viewed-btn${isViewed ? ' is-viewed' : ''}`}
                      onClick={() => handleToggleViewed(file.filename)}
                      aria-pressed={isViewed}
                    >
                      <Icon name="check-circle" width={12} height={12} />
                      <span>{t('Viewed', 'Visto')}</span>
                    </button>
                  </div>
                </div>

                {!isCollapsed &&
                  (file.patch ? (
                    <DiffView
                      patch={file.patch}
                      filename={file.filename}
                      diffMode={diffMode}
                      wrapLines={wrapLines}
                      hiddenHunks={hiddenHunks.get(file.filename)}
                      showHidden={showHidden}
                      applyNoise={Boolean(basic)}
                      comments={commentsByFile.get(file.filename) ?? []}
                      busy={busy}
                      onAddComment={onAddComment}
                      onDeleteComment={onDeleteComment}
                    />
                  ) : (
                    <p className="review-file-empty">
                      {t(
                        'Binary file, renamed without content changes, or diff too large to display.',
                        'Archivo binario, renombrado sin cambios de contenido, o diff demasiado grande para mostrarlo.',
                      )}
                    </p>
                  ))}
              </article>
            );
          })}

          {visibleFiles.length === 0 && (
            <EmptyState
              icon="git"
              title={
                hiddenFileCount > 0 && !showHidden && !normalizedQuery
                  ? t('No relevant changes', 'Sin cambios relevantes')
                  : t('No files to show', 'No hay archivos que mostrar')
              }
              description={t(
                'Every changed file is hidden by the current filters.',
                'Todos los archivos modificados están ocultos por los filtros actuales.',
              )}
              action={
                normalizedQuery ? (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setFileQuery('')}
                  >
                    {t('Clear file filter', 'Limpiar filtro de archivos')}
                  </button>
                ) : hiddenFileCount > 0 && !showHidden ? (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => onShowHidden(true)}
                  >
                    {t('Show AI-hidden files', 'Mostrar archivos ocultos por IA')}
                  </button>
                ) : undefined
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}

function CommentsDrawer({
  open,
  comments,
  busy,
  askDisabled,
  onClose,
  onAsk,
  onDelete,
}: {
  open: boolean;
  comments: GithubReviewComment[];
  busy: string | null;
  askDisabled?: boolean;
  onClose: () => void;
  onAsk: () => void;
  onDelete: (id: number) => void;
}) {
  const { t, locale } = useI18n();
  const hasUnanswered = comments.some((comment) => !comment.answer);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="pr-qa-backdrop" onMouseDown={onClose}>
      <aside
        className="pr-qa-drawer"
        role="dialog"
        aria-modal="false"
        aria-label={t('Questions & review notes', 'Preguntas y notas de revisión')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="pr-qa-head">
          <div className="pr-qa-head-title">
            <Icon name="message" width={15} height={15} />
            <strong>{t('Questions & notes', 'Preguntas y notas')}</strong>
            <span className="git-segmented-count">{comments.length}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t('Close notes panel', 'Cerrar panel de notas')}
          >
            <Icon name="x" width={14} height={14} />
          </button>
        </div>

        <div className="pr-qa-list">
          {comments.length === 0 ? (
            <div className="pr-qa-empty">
              <span className="pr-qa-empty-icon">
                <Icon name="sparkles" width={18} height={18} />
              </span>
              <strong>{t('Comment directly in the diff', 'Comentá directamente en el diff')}</strong>
              <p>
                {t(
                  'Hover a line in the Basic tab to leave an inline comment with its file, line, and surrounding context. Comments and AI answers appear here too.',
                  'Pasá el mouse por una línea en la pestaña Basic para dejar un comentario inline con su archivo, línea y contexto. Los comentarios y respuestas de la IA también aparecen acá.',
                )}
              </p>
            </div>
          ) : (
            <ul className="review-comments">
              {comments.map((comment) => (
                <li className="review-comment" key={comment.id}>
                  <div className="review-comment-body">
                    <span className="review-comment-text">{comment.body}</span>
                    <button
                      className="icon-link review-comment-del"
                      type="button"
                      onClick={() => onDelete(comment.id)}
                      disabled={busy === `delete-${comment.id}`}
                      title={t('Delete note', 'Eliminar nota')}
                      aria-label={t('Delete note', 'Eliminar nota')}
                    >
                      <Icon name="trash" width={13} height={13} />
                    </button>
                  </div>
                  {comment.answer && (
                    <div className="review-comment-answer">
                      <div className="review-comment-answer-head">
                        <Icon name="sparkles" width={12} height={12} />
                        <strong>{t('AI answer', 'Respuesta de la IA')}</strong>
                      </div>
                      <MarkdownPreview content={comment.answer} />
                    </div>
                  )}
                  <span className="review-comment-meta mono">
                    {comment.filePath
                      ? `${comment.filePath}:${comment.lineNumber ?? '?'}`
                      : t('general note', 'nota general')}
                    {' · '}
                    {formatWhen(comment.createdAt, locale)}
                    {!comment.answer && (
                      <span className="review-comment-pending">
                        · {t('awaiting answer', 'esperando respuesta')}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="pr-qa-composer">
          <p className="pr-qa-hint">
            {hasUnanswered
              ? t(
                  'Ask the AI to answer the comments that are still waiting.',
                  'Pedile a la IA que responda los comentarios que siguen esperando.',
                )
              : t(
                  'All comments have an AI answer.',
                  'Todos los comentarios tienen respuesta de la IA.',
                )}
          </p>
          <div className="review-comment-actions">
            <button
              className="btn btn-primary"
              type="button"
              onClick={onAsk}
              disabled={!hasUnanswered || busy === 'ask' || askDisabled}
            >
              <Icon name="sparkles" width={13} height={13} />
              {busy === 'ask'
                ? t('Asking AI…', 'Preguntando…')
                : t('Ask AI', 'Preguntar a IA')}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}

export default function GithubReview({
  pr,
  accountId,
  onBack,
}: {
  pr: GithubPullRequest;
  accountId?: number;
  onBack: () => void;
}) {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<Tab>(() => readTab(pr.repo, pr.number));
  const cacheKey = reviewCacheKey(pr.repo, pr.number, accountId);
  const initialReview = readCachedReview(cacheKey);
  const [review, setReview] = useState<GithubPullRequestReview | null>(
    initialReview,
  );
  const [loading, setLoading] = useState(initialReview === null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [hideTests, setHideTests] = useState(() => readFlag('xj-review-hide-tests'));
  const [hideGenerated, setHideGenerated] = useState(() =>
    readFlag('xj-review-hide-generated'),
  );
  const [hideMarkdown, setHideMarkdown] = useState(readMarkdownFlag);
  const [diffMode, setDiffMode] = useState<DiffMode>(readDiffMode);
  const [wrapLines, setWrapLines] = useState(() => readFlag('xj-review-wrap-lines'));
  const [documents, setDocuments] = useState<
    Record<GithubReviewDocumentKind, GithubReviewDocument | null>
  >({ guide: null, ai: null });
  const [documentsLoaded, setDocumentsLoaded] = useState<
    Record<GithubReviewDocumentKind, boolean>
  >({ guide: false, ai: false });
  const [jobs, setJobs] = useState<
    Record<GithubReviewDocumentKind, GithubReviewJob | null>
  >({ guide: null, ai: null });
  const [basic, setBasic] = useState<GithubReviewBasic | null>(null);
  const [basicJob, setBasicJob] = useState<GithubReviewJob | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [comments, setComments] = useState<GithubReviewComment[]>([]);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [copiedBranch, setCopiedBranch] = useState(false);
  const [copiedDoc, setCopiedDoc] = useState(false);
  const [viewedFiles, setViewedFiles] = useState<Record<string, boolean>>({});
  const docArticleRef = useRef<HTMLElement | null>(null);

  useSetViewContext({
    page: 'GitHub',
    route: `/github?pr=${encodeURIComponent(pr.repo)}#${pr.number}`,
    summary: `${pr.repo}#${pr.number} · ${pr.title}`,
    details: {
      Repo: pr.repo,
      PullRequest: `#${pr.number}`,
      Author: pr.author,
      State: review?.state ?? pr.state,
      Draft: pr.isDraft ? 'yes' : 'no',
      Review: pr.reviewDecision ?? undefined,
      Checks: pr.checks ?? undefined,
      Branch: review ? `${review.headRef} → ${review.baseRef}` : undefined,
      Changes: review
        ? `+${review.additions} / -${review.deletions} across ${review.changedFiles} files`
        : undefined,
      'Local path':
        review?.workspace?.checkoutPath ?? review?.workspace?.localPath,
      Tab: tab,
      Description: review?.body.replace(/\s+/g, ' ').trim().slice(0, 2_000),
    },
  });

  useEffect(() => {
    if (!review?.headSha) return;
    setViewedFiles(readViewedFiles(pr.repo, pr.number, review.headSha));
  }, [pr.repo, pr.number, review?.headSha]);

  const toggleViewedFile = useCallback(
    (filename: string) => {
      if (!review?.headSha) return;
      setViewedFiles((current) => {
        const next = { ...current, [filename]: !current[filename] };
        writeViewedFiles(pr.repo, pr.number, review.headSha, next);
        return next;
      });
    },
    [pr.repo, pr.number, review?.headSha],
  );

  const selectTab = (next: Tab) => {
    setTab(next);
    writeTab(pr.repo, pr.number, next);
  };

  useEffect(() => {
    setTab(readTab(pr.repo, pr.number));
  }, [pr.repo, pr.number]);

  const { resolved } = useTheme();
  const [services, setServices] = useState<ServiceCatalogItem[]>([]);
  const [servicesLoaded, setServicesLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    api.services
      .list()
      .then((list) => {
        if (alive) setServices(list);
      })
      .catch(() => {
        // the catalog is optional
      })
      .finally(() => {
        if (alive) setServicesLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const catalogService = useMemo(
    () => findCatalogService(services, pr.repo),
    [services, pr.repo],
  );
  const workspace = review?.workspace ?? null;
  const tmuxWindowName = (
    workspace?.worktree && workspace.checkoutPath
      ? workspace.checkoutPath.split(/[\\/]/).filter(Boolean).pop()
      : review?.headRef ||
        catalogService?.localPath.split(/[\\/]/).filter(Boolean).pop() ||
        `${pr.repo.split('/').pop() ?? 'pr'}-${pr.number}`
  )?.trim();
  const tmuxCwd =
    workspace?.checkoutPath ??
    workspace?.localPath ??
    catalogService?.localPath ??
    undefined;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.code === 'Backquote'
      ) {
        event.preventDefault();
        event.stopPropagation();
        setTerminalOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    let alive = true;
    const key = reviewCacheKey(pr.repo, pr.number, accountId);
    const cached = readCachedReview(key);
    if (cached) {
      setReview(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);
    api.github
      .review(pr.repo, pr.number, accountId)
      .then((data) => {
        if (alive) {
          setReview(data);
          writeCachedReview(key, data);
        }
      })
      .catch((err: unknown) => {
        if (alive && !cached) {
          setError(
            errorMessage(
              err,
              t('Could not load the pull request.', 'No se pudo cargar el pull request.'),
            ),
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [pr.repo, pr.number, accountId, t]);

  const loadBasic = useCallback(async () => {
    try {
      const result = await api.github.reviewBasic(pr.repo, pr.number, accountId);
      setBasic(result.basic);
      setBasicJob(result.job);
      if (result.job?.status === 'error' && result.job.error) {
        setActionError(result.job.error);
      }
    } catch (err) {
      setActionError(
        errorMessage(
          err,
          t('Could not load the AI review.', 'No se pudo cargar la revisión de IA.'),
        ),
      );
    }
  }, [pr.repo, pr.number, accountId, t]);

  useEffect(() => {
    void loadBasic();
  }, [loadBasic]);

  useEffect(() => {
    if (basicJob?.status !== 'running') return;
    const timer = window.setInterval(() => {
      void loadBasic();
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [basicJob, loadBasic]);

  const loadDocument = useCallback(
    async (kind: GithubReviewDocumentKind, silent = false) => {
      try {
        const result = await api.github.reviewDocument(
          pr.repo,
          pr.number,
          kind,
          accountId,
        );
        setDocuments((current) => ({ ...current, [kind]: result.document }));
        setJobs((current) => ({ ...current, [kind]: result.job }));
        setDocumentsLoaded((current) => ({ ...current, [kind]: true }));
        if (!silent && result.job?.status === 'error' && result.job.error) {
          setActionError(result.job.error);
        }
      } catch (err) {
        if (!silent) {
          setActionError(
            errorMessage(
              err,
              t(
                'Could not load the review document.',
                'No se pudo cargar el documento de revisión.',
              ),
            ),
          );
        }
        setDocumentsLoaded((current) => ({ ...current, [kind]: true }));
      }
    },
    [pr.repo, pr.number, accountId, t],
  );

  // Preload guide & AI review metadata in background so tabs show readiness and score
  useEffect(() => {
    void loadDocument('guide', true);
    void loadDocument('ai', true);
  }, [loadDocument]);

  // Poll any running document jobs
  useEffect(() => {
    const runningKinds: GithubReviewDocumentKind[] = [];
    if (jobs.guide?.status === 'running') runningKinds.push('guide');
    if (jobs.ai?.status === 'running') runningKinds.push('ai');
    if (runningKinds.length === 0) return;
    const timer = window.setInterval(() => {
      for (const kind of runningKinds) {
        void loadDocument(kind);
      }
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [jobs.guide?.status, jobs.ai?.status, loadDocument]);

  useEffect(() => {
    if (commentsLoaded) return;
    let alive = true;
    api.github
      .reviewComments(pr.repo, pr.number, accountId)
      .then((result) => {
        if (!alive) return;
        setComments(result.comments);
        setCommentsLoaded(true);
      })
      .catch((err: unknown) => {
        if (alive) {
          setActionError(
            errorMessage(
              err,
              t(
                'Could not load the review comments.',
                'No se pudieron cargar los comentarios de la revisión.',
              ),
            ),
          );
        }
      });
    return () => {
      alive = false;
    };
  }, [commentsLoaded, pr.repo, pr.number, accountId, t]);

  const analyzeAll = useCallback(async () => {
    setBusy('analyze-all');
    setActionError(null);
    const [basicResult, guideResult, aiResult] = await Promise.allSettled([
      api.github.generateReviewBasic(pr.repo, pr.number, accountId),
      api.github.generateReviewDocument(pr.repo, pr.number, 'guide', accountId),
      api.github.generateReviewDocument(pr.repo, pr.number, 'ai', accountId),
    ]);
    const errors: string[] = [];

    if (basicResult.status === 'fulfilled') {
      setBasicJob(basicResult.value.job);
      if (basicResult.value.job.status === 'error' && basicResult.value.job.error) {
        errors.push(basicResult.value.job.error);
      }
    } else {
      errors.push(
        basicResult.reason instanceof Error
          ? basicResult.reason.message
          : t('Could not analyze the Basic tab.', 'No se pudo analizar la pestaña Básica.'),
      );
    }

    const docResults = [
      ['guide', guideResult],
      ['ai', aiResult],
    ] as const;
    for (const [kind, result] of docResults) {
      if (result.status === 'fulfilled') {
        setJobs((current) => ({ ...current, [kind]: result.value.job }));
        setDocumentsLoaded((current) => ({ ...current, [kind]: true }));
        if (result.value.job.status === 'error' && result.value.job.error) {
          errors.push(result.value.job.error);
        }
      } else {
        errors.push(
          result.reason instanceof Error
            ? result.reason.message
            : t(
                'Could not analyze the {tab} tab.',
                'No se pudo analizar la pestaña {tab}.',
                { tab: kind === 'guide' ? t('Guided', 'Guiada') : t('AI', 'IA') },
              ),
        );
      }
    }

    if (errors.length > 0) setActionError(errors.join(' · '));
    setBusy(null);
  }, [pr.repo, pr.number, accountId, t]);

  const generateSingleDocument = useCallback(
    async (kind: GithubReviewDocumentKind) => {
      setBusy(`gen-${kind}`);
      setActionError(null);
      try {
        const result = await api.github.generateReviewDocument(
          pr.repo,
          pr.number,
          kind,
          accountId,
        );
        setJobs((current) => ({ ...current, [kind]: result.job }));
        setDocumentsLoaded((current) => ({ ...current, [kind]: true }));
        if (result.job.status === 'error' && result.job.error) {
          setActionError(result.job.error);
        }
      } catch (err) {
        setActionError(
          errorMessage(
            err,
            t('Could not start generation.', 'No se pudo iniciar la generación.'),
          ),
        );
      } finally {
        setBusy(null);
      }
    },
    [pr.repo, pr.number, accountId, t],
  );

  const addInlineComment = useCallback(
    async (input: GithubReviewCommentInput) => {
      const body = input.body.trim();
      if (!body) return false;
      setBusy('comment');
      setActionError(null);
      try {
        const result = await api.github.addReviewComment(
          pr.repo,
          pr.number,
          { ...input, body },
          accountId,
        );
        setComments((current) => [...current, result.comment]);
        return true;
      } catch (err) {
        setActionError(
          errorMessage(
            err,
            t('Could not save the comment.', 'No se pudo guardar el comentario.'),
          ),
        );
        return false;
      } finally {
        setBusy(null);
      }
    },
    [pr.repo, pr.number, accountId, t],
  );

  const askAi = useCallback(async () => {
    setBusy('ask');
    setActionError(null);
    try {
      const result = await api.github.askReviewAi(
        pr.repo,
        pr.number,
        tab,
        accountId,
      );
      setComments(result.comments);
      if (result.error) setActionError(result.error);
    } catch (err) {
      setActionError(
        errorMessage(err, t('Could not ask the AI.', 'No se pudo preguntar a la IA.')),
      );
    } finally {
      setBusy(null);
    }
  }, [pr.repo, pr.number, tab, accountId, t]);

  const deleteComment = useCallback(
    async (id: number) => {
      setBusy(`delete-${id}`);
      setActionError(null);
      try {
        await api.github.deleteReviewComment(id);
        setComments((current) => current.filter((comment) => comment.id !== id));
      } catch (err) {
        setActionError(
          errorMessage(
            err,
            t('Could not delete the comment.', 'No se pudo eliminar el comentario.'),
          ),
        );
      } finally {
        setBusy(null);
      }
    },
    [t],
  );

  const document = tab === 'basic' ? null : documents[tab];
  const job = tab === 'basic' ? null : jobs[tab];
  const generating = job?.status === 'running';
  const documentLoading = tab !== 'basic' && !documentsLoaded[tab];
  const basicGenerating = basicJob?.status === 'running';
  const analysisRunning =
    basicJob?.status === 'running' ||
    jobs.guide?.status === 'running' ||
    jobs.ai?.status === 'running' ||
    busy === 'analyze-all';

  const aiVerdict = useMemo(
    () => (documents.ai?.content ? parseVerdict(documents.ai.content) : null),
    [documents.ai],
  );
  const verdict = tab === 'ai' ? aiVerdict : null;
  const documentContent =
    tab === 'ai' && document
      ? stripVerdict(document.content)
      : document?.content ?? '';
  const headings = useMemo(
    () => (documentContent ? extractMarkdownHeadings(documentContent) : []),
    [documentContent],
  );

  const viewedCount = useMemo(() => {
    if (!review) return 0;
    return review.files.filter((file) => Boolean(viewedFiles[file.filename])).length;
  }, [review, viewedFiles]);
  const viewedPercent =
    review && review.files.length > 0
      ? Math.round((viewedCount / review.files.length) * 100)
      : 0;

  const unansweredCount = useMemo(
    () => comments.filter((comment) => !comment.answer).length,
    [comments],
  );

  const toggleTests = (value: boolean) => {
    setHideTests(value);
    writeFlag('xj-review-hide-tests', value);
  };
  const toggleGenerated = (value: boolean) => {
    setHideGenerated(value);
    writeFlag('xj-review-hide-generated', value);
  };
  const toggleMarkdown = (value: boolean) => {
    setHideMarkdown(value);
    writeMarkdownFlag(value);
  };
  const handleDiffMode = (mode: DiffMode) => {
    setDiffMode(mode);
    writeDiffMode(mode);
  };
  const handleWrapLines = (value: boolean) => {
    setWrapLines(value);
    writeFlag('xj-review-wrap-lines', value);
  };

  const copyHeadBranch = async () => {
    if (!review?.headRef) return;
    try {
      await navigator.clipboard.writeText(review.headRef);
      setCopiedBranch(true);
      window.setTimeout(() => setCopiedBranch(false), 1400);
    } catch {
      // ignore
    }
  };

  const copyDocumentMarkdown = async () => {
    if (!document?.content) return;
    try {
      await navigator.clipboard.writeText(document.content);
      setCopiedDoc(true);
      window.setTimeout(() => setCopiedDoc(false), 1400);
    } catch {
      // ignore
    }
  };

  const scrollToHeading = (index: number) => {
    const container = docArticleRef.current;
    if (!container) return;
    const nodes = container.querySelectorAll('h2, h3');
    const target = nodes[index];
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const prStateLabel = (() => {
    const rawState = (review?.state ?? pr.state ?? 'open').toLowerCase();
    if (pr.merged || rawState === 'merged') return t('Merged', 'Fusionado');
    if (review?.draft || pr.isDraft) return t('Draft', 'Borrador');
    if (rawState === 'closed') return t('Closed', 'Cerrado');
    return t('Open', 'Abierto');
  })();

  const prStateTone = (() => {
    const rawState = (review?.state ?? pr.state ?? 'open').toLowerCase();
    if (pr.merged || rawState === 'merged') return 'merged';
    if (review?.draft || pr.isDraft) return 'draft';
    if (rawState === 'closed') return 'closed';
    return 'open';
  })();

  const docOutdated = Boolean(
    document?.headSha && review?.headSha && document.headSha !== review.headSha,
  );
  const hasDescription = Boolean(review?.body?.trim());

  return (
    <div className="pr-workbench">
      <header className="pr-header">
        <div className="pr-header-top">
          <div className="pr-header-nav">
            <button
              type="button"
              className="pr-back-btn"
              onClick={onBack}
              title={t('Back to pull requests', 'Volver a los pull requests')}
            >
              <Icon name="chevron-left" width={14} height={14} />
              <span>{t('Pull requests', 'Pull requests')}</span>
            </button>

            <span className="pr-crumb-sep" aria-hidden="true">/</span>

            <span className="pr-crumb-id mono">
              {pullRequestLabel(pr.repo, pr.number)}
            </span>

            <CopyLinkButton
              url={pr.url}
              label={t('Copy link to {pr}', 'Copiar enlace a {pr}', {
                pr: pullRequestLabel(pr.repo, pr.number),
              })}
            />

            <span className={`pr-state-pill is-${prStateTone}`}>
              <Icon
                name={prStateTone === 'merged' ? 'git-merge' : 'pull-request'}
                width={12}
                height={12}
              />
              {prStateLabel}
            </span>

            {servicesLoaded &&
              (catalogService ? (
                <Link
                  className="review-service"
                  to={`/services?id=${catalogService.id}`}
                  title={t(
                    'Open {name} in the service catalog',
                    'Abrir {name} en el catálogo de servicios',
                    { name: catalogService.name },
                  )}
                >
                  <Icon name="catalog" width={12} height={12} />
                  {catalogService.name}
                </Link>
              ) : (
                <Link
                  className="review-service is-missing"
                  to="/services"
                  title={t(
                    'No service in the catalog matches this repository — click to add one',
                    'Ningún servicio del catálogo coincide con este repositorio — clic para añadir uno',
                  )}
                >
                  <Icon name="catalog" width={12} height={12} />
                  {t('Not in catalog', 'Sin catálogo')}
                </Link>
              ))}
          </div>

          <div className="pr-header-actions">
            <button
              type="button"
              className={`btn btn-primary pr-analyze-btn${analysisRunning ? ' is-running' : ''}`}
              onClick={() => void analyzeAll()}
              disabled={analysisRunning}
              title={t(
                'Generate or regenerate Basic, Guided and AI analyses',
                'Generar o regenerar los análisis Básica, Guiada e IA',
              )}
            >
              <Icon name="sparkles" width={13} height={13} />
              <span>
                {analysisRunning
                  ? t('Analyzing…', 'Analizando…')
                  : t('Analyze PR', 'Analizar PR')}
              </span>
            </button>

            <button
              type="button"
              className={`btn pr-action-btn${qaOpen ? ' is-active' : ''}`}
              onClick={() => setQaOpen((open) => !open)}
              title={t('Open questions & AI notes', 'Abrir preguntas y notas de IA')}
            >
              <Icon name="message" width={13} height={13} />
              <span>{t('Q&A', 'Preguntas')}</span>
              {comments.length > 0 && (
                <span className={`pr-action-count${unansweredCount > 0 ? ' is-attention' : ''}`}>
                  {comments.length}
                </span>
              )}
            </button>

            <button
              type="button"
              className={`btn pr-action-btn${terminalOpen ? ' is-active' : ''}`}
              onClick={() => setTerminalOpen((open) => !open)}
              title={t('Toggle embedded tmux terminal (Ctrl+`)', 'Abrir/cerrar terminal tmux integrada (Ctrl+`)')}
            >
              <Icon name="terminal" width={13} height={13} />
              <span className="pr-action-label">{t('Terminal', 'Terminal')}</span>
            </button>

            <a
              className="btn pr-action-btn"
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              title={t('Open pull request on GitHub', 'Abrir pull request en GitHub')}
            >
              <Icon name="external" width={13} height={13} />
              <span className="pr-action-label">GitHub</span>
            </a>
          </div>
        </div>

        <h1 className="pr-header-title">{review?.title ?? pr.title}</h1>

        {review && (
          <div className="pr-meta-ribbon">
            <span className="pr-meta-item mono">@{review.author}</span>

            <button
              type="button"
              className="pr-branch-chip mono"
              onClick={() => void copyHeadBranch()}
              title={
                copiedBranch
                  ? t('Copied branch name', 'Nombre de rama copiado')
                  : t('Copy branch "{branch}"', 'Copiar rama «{branch}»', {
                      branch: review.headRef,
                    })
              }
            >
              <Icon name="branch" width={12} height={12} />
              <span className="pr-branch-head">{review.headRef}</span>
              <span className="pr-branch-arrow">→</span>
              <span className="pr-branch-base">{review.baseRef}</span>
              <Icon
                name={copiedBranch ? 'check' : 'copy'}
                width={11}
                height={11}
                className="pr-branch-copy"
              />
            </button>

            <span className="pr-meta-item mono">
              <Icon name="git-commit" width={13} height={13} />
              {review.commits}{' '}
              {review.commits === 1 ? t('commit', 'commit') : t('commits', 'commits')}
            </span>

            <span className="pr-meta-item mono">
              <Icon name="file" width={12} height={12} />
              {review.changedFiles}{' '}
              {review.changedFiles === 1 ? t('file', 'archivo') : t('files', 'archivos')}
            </span>

            <span className="pr-meta-diffstat">
              <span className="review-file-add">+{review.additions}</span>
              <span className="review-file-del">−{review.deletions}</span>
              <DiffStatBar additions={review.additions} deletions={review.deletions} />
            </span>

            {hasDescription && (
              <button
                type="button"
                className={`pr-desc-toggle${descOpen ? ' is-open' : ''}`}
                onClick={() => setDescOpen((open) => !open)}
                aria-expanded={descOpen}
              >
                <Icon name="note" width={12} height={12} />
                <span>{t('Description', 'Descripción')}</span>
                <span>{descOpen ? '▾' : '▸'}</span>
              </button>
            )}
          </div>
        )}

        {review && hasDescription && descOpen && (
          <div className="pr-description-panel">
            <MarkdownPreview content={review.body} />
          </div>
        )}
      </header>

      {loading && (
        <div className="git-surface git-skeleton-surface mt">
          <Skeleton lines={5} height={18} />
        </div>
      )}
      {error && <div className="alert mt">{error}</div>}

      {review && (
        <>
          {servicesLoaded && (!catalogService || !catalogService.localPath.trim()) && (
            <div className="alert alert-warn pr-catalog-alert">
              {catalogService ? (
                <>
                  {t('The catalog service', 'El servicio del catálogo')}{' '}
                  <strong>{catalogService.name}</strong>{' '}
                  {t(
                    'has no local path. AI answers will use only the PR diff; add its local path so OpenCode can inspect the code.',
                    'no tiene ruta local. Las respuestas de la IA usarán solo el diff del PR; añade su ruta local para que OpenCode pueda inspeccionar el código.',
                  )}{' '}
                  <Link className="inline-link" to={`/services?id=${catalogService.id}`}>
                    {t('Edit service', 'Editar servicio')}
                  </Link>
                </>
              ) : (
                <>
                  {t(
                    'No service in the catalog matches this repository. AI answers will use only the PR diff; add a service with a local path so OpenCode can inspect the code.',
                    'Ningún servicio del catálogo coincide con este repositorio. Las respuestas de la IA usarán solo el diff del PR; añade un servicio con ruta local para que OpenCode pueda inspeccionar el código.',
                  )}{' '}
                  <Link className="inline-link" to="/services">
                    {t('Open service catalog', 'Abrir catálogo de servicios')}
                  </Link>
                </>
              )}
            </div>
          )}

          <div className="pr-tabs-bar">
            <div className="pr-tabs-list" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'basic'}
                className={`pr-tab-btn${tab === 'basic' ? ' is-active' : ''}`}
                onClick={() => {
                  selectTab('basic');
                  setActionError(null);
                }}
              >
                <Icon name="code" width={14} height={14} />
                <span>{t('Files & Diff', 'Archivos y Diff')}</span>
                <span className="git-segmented-count">{review.files.length}</span>
                {basicGenerating ? (
                  <span className="git-status-dot tone-warn is-pulse" />
                ) : basic?.summary ? (
                  <span
                    className={`git-status-dot ${
                      basic.headSha && basic.headSha !== review.headSha
                        ? 'tone-warn'
                        : 'tone-ok'
                    }`}
                  />
                ) : null}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={tab === 'guide'}
                className={`pr-tab-btn${tab === 'guide' ? ' is-active' : ''}`}
                onClick={() => {
                  selectTab('guide');
                  setActionError(null);
                }}
              >
                <Icon name="note" width={14} height={14} />
                <span>{t('Guided Review', 'Revisión guiada')}</span>
                {jobs.guide?.status === 'running' ? (
                  <span className="git-status-dot tone-warn is-pulse" />
                ) : documents.guide?.content ? (
                  <span
                    className={`git-status-dot ${
                      documents.guide.headSha &&
                      documents.guide.headSha !== review.headSha
                        ? 'tone-warn'
                        : 'tone-ok'
                    }`}
                  />
                ) : null}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={tab === 'ai'}
                className={`pr-tab-btn${tab === 'ai' ? ' is-active' : ''}`}
                onClick={() => {
                  selectTab('ai');
                  setActionError(null);
                }}
              >
                <Icon name="sparkles" width={14} height={14} />
                <span>{t('AI Review', 'Revisión IA')}</span>
                {jobs.ai?.status === 'running' ? (
                  <span className="git-status-dot tone-warn is-pulse" />
                ) : aiVerdict ? (
                  <span
                    className={`pr-tab-score ${
                      aiVerdict.approved ? 'is-ok' : 'is-bad'
                    }`}
                  >
                    {aiVerdict.score}/5
                  </span>
                ) : documents.ai?.content ? (
                  <span className="git-status-dot tone-ok" />
                ) : null}
              </button>
            </div>

            <div className="pr-tabs-right">
              {tab === 'basic' && review.files.length > 0 && (
                <div
                  className="pr-viewed-progress"
                  title={t(
                    '{viewed} of {total} files marked as viewed',
                    '{viewed} de {total} archivos marcados como vistos',
                    { viewed: viewedCount, total: review.files.length },
                  )}
                >
                  <span className="mono">
                    {viewedCount}/{review.files.length} {t('viewed', 'vistos')}
                  </span>
                  <span className="pr-viewed-track" aria-hidden="true">
                    <span
                      className="pr-viewed-fill"
                      style={{ width: `${viewedPercent}%` }}
                    />
                  </span>
                </div>
              )}

              {tab !== 'basic' && document && (
                <div className="pr-doc-actions">
                  <button
                    type="button"
                    className="pr-ctrl-btn"
                    onClick={() => void copyDocumentMarkdown()}
                    title={
                      copiedDoc
                        ? t('Copied Markdown', 'Markdown copiado')
                        : t('Copy document as Markdown', 'Copiar documento como Markdown')
                    }
                  >
                    <Icon name={copiedDoc ? 'check' : 'copy'} width={13} height={13} />
                  </button>
                  <button
                    type="button"
                    className="btn pr-regen-btn"
                    onClick={() => void generateSingleDocument(tab)}
                    disabled={generating || busy === `gen-${tab}`}
                  >
                    <Icon name="refresh" width={12} height={12} />
                    <span>
                      {generating
                        ? t('Generating…', 'Generando…')
                        : t('Regenerate', 'Regenerar')}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {actionError && <div className="alert alert-tight mt">{actionError}</div>}

          {tab === 'basic' && (
            <BasicTab
              review={review}
              basic={basic}
              basicGenerating={basicGenerating}
              analysisRunning={analysisRunning}
              showHidden={showHidden}
              onShowHidden={setShowHidden}
              hideTests={hideTests}
              hideGenerated={hideGenerated}
              hideMarkdown={hideMarkdown}
              onToggleTests={toggleTests}
              onToggleGenerated={toggleGenerated}
              onToggleMarkdown={toggleMarkdown}
              diffMode={diffMode}
              onDiffMode={handleDiffMode}
              wrapLines={wrapLines}
              onWrapLines={handleWrapLines}
              viewedFiles={viewedFiles}
              onToggleViewed={toggleViewedFile}
              onAnalyze={() => void analyzeAll()}
              comments={comments}
              busy={busy}
              onAddComment={addInlineComment}
              onDeleteComment={(id) => void deleteComment(id)}
            />
          )}

          {tab !== 'basic' && documentLoading && !document && (
            <div className="git-surface git-skeleton-surface mt">
              <Skeleton lines={5} height={16} />
            </div>
          )}

          {tab !== 'basic' && generating && !document && (
            <div className="pr-generating-card">
              <div className="pr-generating-head">
                <span className="git-status-dot tone-warn is-pulse" />
                <strong>
                  {tab === 'guide'
                    ? t('Generating guided walkthrough…', 'Generando explicación guiada…')
                    : t('Generating AI risk review…', 'Generando informe de riesgos IA…')}
                </strong>
              </div>
              <p className="muted">
                {t(
                  'OpenCode is inspecting the pull request changes. You can switch tabs or inspect diffs while it finishes.',
                  'OpenCode está inspeccionando los cambios del pull request. Puedes cambiar de pestaña o revisar los diffs mientras termina.',
                )}
              </p>
              <Skeleton lines={4} height={14} />
            </div>
          )}

          {tab !== 'basic' && !documentLoading && !generating && !document && (
            <EmptyState
              icon={tab === 'guide' ? 'note' : 'sparkles'}
              title={
                tab === 'guide'
                  ? t('No guided review yet', 'Aún no hay revisión guiada')
                  : t('No AI review report yet', 'Aún no hay informe de IA')
              }
              description={
                tab === 'guide'
                  ? t(
                      'Generate a structured walkthrough explaining what this PR does and the key changes, with focused before/after diffs.',
                      'Genera una guía estructurada explicando qué hace este PR y los cambios clave, con diffs antes/después.',
                    )
                  : t(
                      'Run an AI review to inspect what this PR changes, flag new risks and edge cases, and score it from 1 to 5.',
                      'Ejecuta una revisión de IA para inspeccionar qué cambia este PR, señalar nuevos riesgos y puntuarlo del 1 al 5.',
                    )
              }
              action={
                <div className="pr-empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void analyzeAll()}
                    disabled={analysisRunning}
                  >
                    <Icon name="sparkles" width={13} height={13} />
                    {t('Analyze full PR', 'Analizar PR completo')}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void generateSingleDocument(tab)}
                    disabled={busy === `gen-${tab}`}
                  >
                    {tab === 'guide'
                      ? t('Generate guided only', 'Generar solo guiada')
                      : t('Generate AI report only', 'Generar solo informe IA')}
                  </button>
                </div>
              }
            />
          )}

          {tab !== 'basic' && document && (
            <div className="pr-doc-section">
              {docOutdated && (
                <div className="alert alert-warn">
                  {t(
                    'This {kind} was generated for commit',
                    '{kind} se generó para el commit',
                    {
                      kind:
                        tab === 'guide'
                          ? t('guided review', 'La revisión guiada')
                          : t('AI report', 'El informe de IA'),
                    },
                  )}{' '}
                  <code>{shortSha(document.headSha, t)}</code>
                  {t(', but the PR is now at', ', pero el PR ahora está en')}{' '}
                  <code>{shortSha(review.headSha, t)}</code>.
                </div>
              )}

              {generating && (
                <div className="pr-running-banner">
                  <span className="git-status-dot tone-warn is-pulse" />
                  <span>
                    {t(
                      'OpenCode is refreshing this document with the latest changes…',
                      'OpenCode está actualizando este documento con los últimos cambios…',
                    )}
                  </span>
                </div>
              )}

              {tab === 'ai' && verdict && (
                <div
                  className={`pr-verdict-banner ${
                    verdict.approved ? 'is-approved' : 'is-blocked'
                  }`}
                >
                  <div className="pr-verdict-left">
                    <div className="pr-verdict-score mono">{verdict.score}/5</div>
                    <div className="pr-verdict-meter" aria-hidden="true">
                      {[1, 2, 3, 4, 5].map((step) => (
                        <span
                          key={step}
                          className={`pr-verdict-bar${
                            step <= verdict.score ? ' is-filled' : ''
                          }`}
                        />
                      ))}
                    </div>
                    <div className="pr-verdict-copy">
                      <strong>
                        {verdict.approved
                          ? t('Approved by AI review', 'Aprobado por revisión IA')
                          : t('Changes requested by AI review', 'Cambios solicitados por IA')}
                      </strong>
                      <span className="mono">
                        {t('commit {sha} · updated {when}', 'commit {sha} · actualizado {when}', {
                          sha: shortSha(document.headSha, t),
                          when: formatWhen(document.updatedAt, locale),
                        })}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {!(tab === 'ai' && verdict) && (
                <div className="review-doc-toolbar">
                  <span className="muted mono">
                    {document.content
                      ? t('commit {sha} · updated {when}', 'commit {sha} · actualizado {when}', {
                          sha: shortSha(document.headSha, t),
                          when: formatWhen(document.updatedAt, locale),
                        })
                      : t('empty document', 'documento vacío')}
                  </span>
                  {docOutdated && !generating && (
                    <span className="badge badge-warn">{t('outdated', 'desactualizado')}</span>
                  )}
                </div>
              )}

              <div
                className={`pr-doc-layout${headings.length >= 2 ? ' has-toc' : ''}`}
              >
                <article className="review-document" ref={docArticleRef}>
                  <MarkdownPreview content={documentContent} />
                </article>

                {headings.length >= 2 && (
                  <aside
                    className="pr-doc-toc"
                    aria-label={t('Document outline', 'Índice del documento')}
                  >
                    <div className="pr-doc-toc-title">
                      {t('On this review', 'En esta revisión')}
                    </div>
                    <ul className="pr-doc-toc-list">
                      {headings.map((heading, index) => (
                        <li
                          key={heading.id}
                          className={`pr-doc-toc-item level-${heading.level}`}
                        >
                          <button
                            type="button"
                            onClick={() => scrollToHeading(index)}
                          >
                            {heading.text}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </aside>
                )}
              </div>
            </div>
          )}
        </>
      )}

      <CommentsDrawer
        open={qaOpen}
        comments={comments}
        busy={busy}
        askDisabled={generating || basicGenerating}
        onClose={() => setQaOpen(false)}
        onAsk={() => void askAi()}
        onDelete={(id) => void deleteComment(id)}
      />

      {terminalOpen && (
        <div className="pr-terminal-drawer">
          <div className="pr-terminal-bar">
            <span className="mono pr-terminal-title">
              tmux · xj · {tmuxWindowName}
            </span>
            <div className="pr-terminal-actions">
              <span className="muted mono">Ctrl+`</span>
              <button
                className="link-btn"
                type="button"
                onClick={() => setTerminalOpen(false)}
              >
                {t('Close', 'Cerrar')}
              </button>
            </div>
          </div>
          {review ? (
            <TerminalSession
              resolved={resolved}
              tmuxWindow={tmuxWindowName}
              tmuxCwd={tmuxCwd}
              sessionKey={`xj-github-review:${pr.repo}:${pr.number}`}
            />
          ) : (
            <p className="connection-empty pr-terminal-loading">
              {t('Loading review…', 'Cargando revisión…')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
