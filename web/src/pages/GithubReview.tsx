import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import { Card, CopyLinkButton, EmptyState, PageHeader } from '../components';
import { Icon } from '../icons';
import {
  api,
  pullRequestLabel,
  type GithubPullRequest,
  type GithubPullRequestFile,
  type GithubPullRequestReview,
  type GithubReviewBasic,
  type GithubReviewComment,
  type GithubReviewDocument,
  type GithubReviewDocumentKind,
  type GithubReviewJob,
  type ServiceCatalogItem,
} from '../lib/api';
import { MarkdownPreview } from '../lib/markdown';
import { profileStorageKey } from '../lib/profile';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { useTheme } from '../theme';
import {
  findNoiseLines,
  isGeneratedFile,
  isMarkdownFile,
  isTestFile,
  parsePatch,
  splitPatchHunks,
} from '../lib/review';
import { TerminalSession } from './Terminal';

type Tab = 'basic' | 'guide' | 'ai';

const TABS: { id: Tab }[] = [{ id: 'basic' }, { id: 'guide' }, { id: 'ai' }];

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

function formatWhen(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('en-US');
}

function shortSha(
  value: string | null | undefined,
  t: I18nContextValue['t'],
): string {
  return value ? value.slice(0, 12) : t('unknown', 'desconocido');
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

type FileTreeNode = {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  file?: GithubPullRequestFile;
  children: FileTreeNode[];
};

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
      let dir = current.children.find((node) => node.kind === 'dir' && node.name === part);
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

  return root.children;
}

function FileTreeNodes({
  nodes,
  depth,
  collapsedDirs,
  selectedPath,
  onToggleDir,
  onSelect,
}: {
  nodes: FileTreeNode[];
  depth: number;
  collapsedDirs: Record<string, boolean>;
  selectedPath: string | null;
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
                style={{ paddingLeft: `${6 + depth * 14}px` }}
                onClick={() => onToggleDir(node.path)}
                aria-expanded={!collapsed}
              >
                <span className="review-tree-chevron">{collapsed ? '▸' : '▾'}</span>
                <span className="review-tree-name">{node.name}</span>
              </button>
              {!collapsed && (
                <ul className="review-tree-children">
                  <FileTreeNodes
                    nodes={node.children}
                    depth={depth + 1}
                    collapsedDirs={collapsedDirs}
                    selectedPath={selectedPath}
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

        return (
          <li key={node.path} className="review-tree-item">
            <button
              className={`review-tree-file${selectedPath === node.path ? ' is-selected' : ''}`}
              type="button"
              style={{ paddingLeft: `${6 + depth * 14}px` }}
              onClick={() => onSelect(node.path)}
              title={file.filename}
            >
              <span className={`review-file-status status-${file.status}`}>
                {statusLetter(file.status)}
              </span>
              <span className="review-tree-name mono">{node.name}</span>
              <span className="review-tree-stats">
                <span className="review-file-add">+{file.additions}</span>{' '}
                <span className="review-file-del">−{file.deletions}</span>
              </span>
            </button>
          </li>
        );
      })}
    </>
  );
}

function DiffLines({
  patch,
  applyNoise,
  showHidden,
}: {
  patch: string;
  applyNoise?: boolean;
  showHidden?: boolean;
}) {
  const { t } = useI18n();
  const lines = useMemo(() => parsePatch(patch), [patch]);
  const noise = useMemo(
    () => (applyNoise ? findNoiseLines(patch) : new Map<number, string>()),
    [patch, applyNoise],
  );
  const nodes = useMemo(() => {
    const result: ReactNode[] = [];
    let hiddenRun = 0;
    const hiddenReasons = new Set<string>();

    const flush = () => {
      if (hiddenRun === 0) return;
      const kind =
        hiddenReasons.size === 1
          ? hiddenReasons.has('import')
            ? t('import', 'importación')
            : hiddenReasons.has('formatting')
              ? t('formatting', 'formato')
              : t('noise', 'ruido')
          : t('noise', 'ruido');
      const message =
        hiddenRun === 1
          ? t(
              '{count} {kind} line hidden by AI',
              '{count} línea de {kind} oculta por la IA',
              { count: hiddenRun, kind },
            )
          : t(
              '{count} {kind} lines hidden by AI',
              '{count} líneas de {kind} ocultas por la IA',
              { count: hiddenRun, kind },
            );
      result.push(
        <div className="diff-hidden-lines" key={`hidden-${result.length}`}>
          {message}
        </div>,
      );
      hiddenRun = 0;
      hiddenReasons.clear();
    };

    lines.forEach((line, index) => {
      const reason = noise.get(index);
      if (reason && !showHidden) {
        hiddenRun += 1;
        hiddenReasons.add(reason);
        return;
      }
      flush();
      result.push(
        line.kind === 'hunk' || line.kind === 'meta' ? (
          <div key={index} className={`diff-line diff-${line.kind}`}>
            <span className="diff-hunk-text">{line.text}</span>
          </div>
        ) : (
          <div key={index} className={`diff-line diff-${line.kind}`}>
            <span className="diff-num">{line.oldLine ?? ''}</span>
            <span className="diff-num">{line.newLine ?? ''}</span>
            <span className="diff-sign">
              {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
            </span>
            <span className="diff-code">{line.text || ' '}</span>
          </div>
        ),
      );
    });
    flush();
    return result;
  }, [lines, noise, showHidden, t]);

  return <>{nodes}</>;
}

function DiffView({
  patch,
  hiddenHunks,
  showHidden,
  applyNoise,
}: {
  patch: string;
  hiddenHunks?: Map<number, string>;
  showHidden?: boolean;
  applyNoise?: boolean;
}) {
  const { t } = useI18n();
  const hunks = useMemo(() => splitPatchHunks(patch), [patch]);
  return (
    <div className="diff-view">
      {hunks.map((hunk, index) => {
        const reason = hiddenHunks?.get(index);
        if (reason !== undefined && !showHidden) {
          return (
            <div className="diff-hidden-hunk" key={index}>
              <span>
                {t('Hunk {count} hidden by AI', 'Fragmento {count} oculto por la IA', {
                  count: index + 1,
                })}
              </span>
              {reason && <span className="diff-hidden-reason">{reason}</span>}
            </div>
          );
        }
        return (
          <DiffLines
            key={index}
            patch={hunk}
            applyNoise={applyNoise}
            showHidden={showHidden}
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
  showHidden,
  onShowHidden,
  hideTests,
  hideGenerated,
  onToggleTests,
  onToggleGenerated,
  hideMarkdown,
  onToggleMarkdown,
}: {
  review: GithubPullRequestReview;
  basic: GithubReviewBasic | null;
  basicGenerating: boolean;
  showHidden: boolean;
  onShowHidden: (value: boolean) => void;
  hideTests: boolean;
  hideGenerated: boolean;
  hideMarkdown: boolean;
  onToggleTests: (value: boolean) => void;
  onToggleGenerated: (value: boolean) => void;
  onToggleMarkdown: (value: boolean) => void;
}) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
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
  const summary = basic?.summary?.trim() ?? '';
  const outdated = Boolean(basic?.headSha && basic.headSha !== review.headSha);

  const visibleFiles = useMemo(
    () =>
      review.files.filter(
        (file) =>
          (!hideTests || !isTestFile(file.filename)) &&
          (!hideGenerated || !isGeneratedFile(file.filename)) &&
          (!hideMarkdown || !isMarkdownFile(file.filename)) &&
          (showHidden || !effectiveHiddenFiles.has(file.filename)),
      ),
    [
      review.files,
      hideTests,
      hideGenerated,
      hideMarkdown,
      effectiveHiddenFiles,
      showHidden,
    ],
  );
  const fileTree = useMemo(() => buildFileTree(visibleFiles), [visibleFiles]);

  useEffect(() => {
    if (selectedPath && !visibleFiles.some((file) => file.filename === selectedPath)) {
      setSelectedPath(null);
    }
  }, [visibleFiles, selectedPath]);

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

  return (
    <>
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

      <Card
        title={t('AI review', 'Revisión de IA')}
        hint={
          outdated ? (
            <span className="badge badge-warn">{t('outdated', 'desactualizada')}</span>
          ) : undefined
        }
      >
        {summary ? (
          <div className="review-ai-summary">
            <MarkdownPreview content={summary} />
          </div>
        ) : (
          <p className="muted-block">
            {t(
              'Generate a short summary and hide irrelevant noise.',
              'Genera un resumen breve y oculta el ruido irrelevante.',
            )}
          </p>
        )}
        {basicGenerating && (
          <p className="settings-field-hint">
            {t('OpenCode is analyzing the diff…', 'OpenCode está analizando el diff…')}
          </p>
        )}
        <div className="review-ai-actions">
          {(hiddenFileCount > 0 ||
            hiddenHunkCount > 0 ||
            lineNoiseCount > 0) && (
            <label className="review-toggle">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(event) => onShowHidden(event.target.checked)}
              />
              {t('Show hidden', 'Mostrar ocultos')}{' '}
              <span className="muted">
                ({hiddenFileCount}{' '}
                {hiddenFileCount === 1 ? t('file', 'archivo') : t('files', 'archivos')},{' '}
                {hiddenHunkCount}{' '}
                {hiddenHunkCount === 1 ? t('hunk', 'fragmento') : t('hunks', 'fragmentos')},{' '}
                {lineNoiseCount}{' '}
                {lineNoiseCount === 1 ? t('line', 'línea') : t('lines', 'líneas')})
              </span>
            </label>
          )}
        </div>
      </Card>

      <div className="review-toolbar">
        <label className="review-toggle">
          <input
            type="checkbox"
            checked={hideTests}
            onChange={(event) => onToggleTests(event.target.checked)}
          />
          {t('Hide tests', 'Ocultar tests')} <span className="muted">({testCount})</span>
        </label>
        <label className="review-toggle">
          <input
            type="checkbox"
            checked={hideGenerated}
            onChange={(event) => onToggleGenerated(event.target.checked)}
          />
          {t('Hide generated', 'Ocultar generados')}{' '}
          <span className="muted">({generatedCount})</span>
        </label>
        <label className="review-toggle">
          <input
            type="checkbox"
            checked={hideMarkdown}
            onChange={(event) => onToggleMarkdown(event.target.checked)}
          />
          {t('Hide markdown', 'Ocultar markdown')}{' '}
          <span className="muted">({markdownCount})</span>
        </label>
        <span className="review-toolbar-count muted">
          {review.files.length === 1
            ? t('{visible} of {total} file', '{visible} de {total} archivo', {
                visible: visibleFiles.length,
                total: review.files.length,
              })
            : t('{visible} of {total} files', '{visible} de {total} archivos', {
                visible: visibleFiles.length,
                total: review.files.length,
              })}
        </span>
        {review.truncated && (
          <span className="badge badge-warn">
            {t('only the first 1000 files are shown', 'solo se muestran los primeros 1000 archivos')}
          </span>
        )}
      </div>

      <div className="review-basic-layout">
        <aside
          className="review-files-panel"
          aria-label={t('Changed files', 'Archivos modificados')}
        >
          <div className="review-files-head">
            <span>{t('Files', 'Archivos')}</span>
            <span className="muted">{visibleFiles.length}</span>
          </div>
          {fileTree.length > 0 && (
            <ul className="review-tree">
              <FileTreeNodes
                nodes={fileTree}
                depth={0}
                collapsedDirs={collapsedDirs}
                selectedPath={selectedPath}
                onToggleDir={toggleDir}
                onSelect={selectFile}
              />
            </ul>
          )}
        </aside>

        <div className="review-diffs">
          {visibleFiles.map((file) => {
            const isCollapsed = Boolean(collapsed[file.filename]);
            return (
              <article
                className={`review-file${selectedPath === file.filename ? ' is-selected' : ''}`}
                key={file.filename}
                ref={(element) => {
                  fileRefs.current[file.filename] = element;
                }}
              >
                <button
                  className="review-file-head"
                  type="button"
                  onClick={() =>
                    setCollapsed((current) => ({
                      ...current,
                      [file.filename]: !current[file.filename],
                    }))
                  }
                  aria-expanded={!isCollapsed}
                >
                  <span className={`review-file-status status-${file.status}`}>
                    {statusLetter(file.status)}
                  </span>
                  <span className="review-file-path mono">{file.filename}</span>
                  {file.previousFilename && (
                    <span className="review-file-renamed">
                      {t('from {file}', 'desde {file}', { file: file.previousFilename })}
                    </span>
                  )}
                  {effectiveHiddenFiles.has(file.filename) && (
                    <span className="badge badge-neutral">{t('AI hidden', 'Oculto por IA')}</span>
                  )}
                  <span className="review-file-stats">
                    <span className="review-file-add">+{file.additions}</span>{' '}
                    <span className="review-file-del">−{file.deletions}</span>
                  </span>
                  <span className="review-file-chevron">{isCollapsed ? '▸' : '▾'}</span>
                </button>
                {!isCollapsed &&
                  (file.patch ? (
                    <DiffView
                      patch={file.patch}
                      hiddenHunks={hiddenHunks.get(file.filename)}
                      showHidden={showHidden}
                      applyNoise={Boolean(basic)}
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
                hiddenFileCount > 0 && !showHidden
                  ? t('No relevant changes', 'Sin cambios relevantes')
                  : t('No files to show', 'No hay archivos que mostrar')
              }
              description={t(
                'Every changed file is hidden by the current filters.',
                'Todos los archivos modificados están ocultos por los filtros actuales.',
              )}
              action={
                hiddenFileCount > 0 && !showHidden ? (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => onShowHidden(true)}
                  >
                    {t('Show hidden', 'Mostrar ocultos')}
                  </button>
                ) : undefined
              }
            />
          )}
        </div>
      </div>
    </>
  );
}

function CommentsPanel({
  comments,
  draft,
  busy,
  askDisabled,
  onDraft,
  onAdd,
  onAsk,
  onDelete,
}: {
  comments: GithubReviewComment[];
  draft: string;
  busy: string | null;
  askDisabled?: boolean;
  onDraft: (value: string) => void;
  onAdd: () => void;
  onAsk: () => void;
  onDelete: (id: number) => void;
}) {
  const { t } = useI18n();
  const hasUnanswered = comments.some((comment) => !comment.answer);
  return (
    <Card
      title={t('Questions & comments', 'Preguntas y comentarios')}
      hint={
        comments.length === 1
          ? t('{count} note', '{count} nota', { count: comments.length })
          : t('{count} notes', '{count} notas', { count: comments.length })
      }
    >
      {comments.length === 0 ? (
        <p className="muted-block">
          {t(
            'Leave a question or comment about this guided review. Ask the AI to answer them with the PR context and the guided review.',
            'Deja una pregunta o comentario sobre esta revisión guiada. Pide a la IA que los responda con el contexto del PR y la revisión guiada.',
          )}
        </p>
      ) : (
        <ul className="review-comments">
          {comments.map((comment) => (
            <li className="review-comment" key={comment.id}>
              <div className="review-comment-body">
                <span className="review-comment-text">{comment.body}</span>
                <button
                  className="link-btn"
                  type="button"
                  onClick={() => onDelete(comment.id)}
                  disabled={busy === `delete-${comment.id}`}
                >
                  {t('delete', 'eliminar')}
                </button>
              </div>
              {comment.answer && (
                <div className="review-comment-answer">
                  <strong>{t('AI answer', 'Respuesta de la IA')}</strong>
                  <MarkdownPreview content={comment.answer} />
                </div>
              )}
              <span className="review-comment-meta mono">
                {formatWhen(comment.createdAt)}
                {!comment.answer && t(' · awaiting answer', ' · esperando respuesta')}
              </span>
            </li>
          ))}
        </ul>
      )}

      <textarea
        className="review-comment-input"
        rows={3}
        placeholder={t(
          'Ask something about this PR or leave a note for the AI…',
          'Pregunta algo sobre este PR o deja una nota para la IA…',
        )}
        value={draft}
        onChange={(event) => onDraft(event.target.value)}
      />
      <div className="review-comment-actions">
        <button
          className="btn"
          type="button"
          onClick={onAdd}
          disabled={!draft.trim() || busy === 'comment'}
        >
          {busy === 'comment' ? t('Adding…', 'Añadiendo…') : t('Add comment', 'Añadir comentario')}
        </button>
        <button
          className="btn"
          type="button"
          onClick={onAsk}
          disabled={(!hasUnanswered && !draft.trim()) || busy === 'ask' || askDisabled}
        >
          {busy === 'ask' ? t('Asking…', 'Preguntando…') : t('Ask AI to answer', 'Pedir a la IA que responda')}
        </button>
      </div>
    </Card>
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
  const { t } = useI18n();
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
  const [draft, setDraft] = useState('');
  const [terminalOpen, setTerminalOpen] = useState(false);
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
        // the catalog is optional; the review still works without it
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
        errorMessage(err, t('Could not load the AI review.', 'No se pudo cargar la revisión de IA.')),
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
    async (kind: GithubReviewDocumentKind) => {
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
        if (result.job?.status === 'error' && result.job.error) {
          setActionError(result.job.error);
        }
      } catch (err) {
        setActionError(
          errorMessage(
            err,
            t('Could not load the review document.', 'No se pudo cargar el documento de revisión.'),
          ),
        );
        setDocumentsLoaded((current) => ({ ...current, [kind]: true }));
      }
    },
    [pr.repo, pr.number, accountId, t],
  );

  useEffect(() => {
    if (tab === 'basic' || documentsLoaded[tab]) return;
    void loadDocument(tab);
  }, [tab, documentsLoaded, loadDocument]);

  // While OpenCode works, poll for the job state and the finished document.
  useEffect(() => {
    if (tab === 'basic' || jobs[tab]?.status !== 'running') return;
    const timer = window.setInterval(() => {
      void loadDocument(tab);
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [tab, jobs, loadDocument]);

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
              t('Could not load the review comments.', 'No se pudieron cargar los comentarios de la revisión.'),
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
      if (
        basicResult.value.job.status === 'error' &&
        basicResult.value.job.error
      ) {
        errors.push(basicResult.value.job.error);
      }
    } else {
      errors.push(
        basicResult.reason instanceof Error
          ? basicResult.reason.message
          : t('Could not analyze the Basic tab.', 'No se pudo analizar la pestaña Básica.'),
      );
    }

    const documents = [
      ['guide', guideResult],
      ['ai', aiResult],
    ] as const;
    for (const [kind, result] of documents) {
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

  const addComment = useCallback(async () => {
    const body = draft.trim();
    if (!body) return;
    setBusy('comment');
    setActionError(null);
    try {
      const result = await api.github.addReviewComment(
        pr.repo,
        pr.number,
        body,
        accountId,
      );
      setComments((current) => [...current, result.comment]);
      setDraft('');
    } catch (err) {
      setActionError(
        errorMessage(err, t('Could not save the comment.', 'No se pudo guardar el comentario.')),
      );
    } finally {
      setBusy(null);
    }
  }, [draft, pr.repo, pr.number, accountId, t]);

  const askAi = useCallback(async () => {
    setBusy('ask');
    setActionError(null);
    try {
      const body = draft.trim();
      if (body) {
        const added = await api.github.addReviewComment(
          pr.repo,
          pr.number,
          body,
          accountId,
        );
        setComments((current) => [...current, added.comment]);
        setDraft('');
      }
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
  }, [draft, pr.repo, pr.number, tab, accountId, t]);

  const deleteComment = useCallback(
    async (id: number) => {
      setBusy(`delete-${id}`);
      setActionError(null);
      try {
        await api.github.deleteReviewComment(id);
        setComments((current) => current.filter((comment) => comment.id !== id));
      } catch (err) {
        setActionError(
          errorMessage(err, t('Could not delete the comment.', 'No se pudo eliminar el comentario.')),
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
  const verdict =
    tab === 'ai' && document ? parseVerdict(document.content) : null;
  const documentContent =
    tab === 'ai' && document ? stripVerdict(document.content) : document?.content ?? '';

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

  return (
    <>
      <PageHeader
        icon="git"
        title={pullRequestLabel(pr.repo, pr.number)}
        subtitle={review?.title ?? pr.title}
        titleAction={
          <CopyLinkButton
            url={pr.url}
            label={t('Copy link to {pr}', 'Copiar enlace a {pr}', {
              pr: pullRequestLabel(pr.repo, pr.number),
            })}
          />
        }
        actions={
          <>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => void analyzeAll()}
              disabled={analysisRunning}
              title={t(
                'Generate or regenerate the Basic, Guided and AI analyses',
                'Generar o regenerar los análisis Básica, Guiada e IA',
              )}
            >
              {analysisRunning ? t('Analyzing…', 'Analizando…') : t('Analyze PR', 'Analizar PR')}
            </button>
            <button className="btn" type="button" onClick={onBack}>
              {t('Back to PRs', 'Volver a los PRs')}
            </button>
            <a className="btn" href={pr.url} target="_blank" rel="noreferrer">
              {t('Open in GitHub ↗', 'Abrir en GitHub ↗')}
            </a>
          </>
        }
      />

      {loading && (
        <p className="connection-empty">
          {t('Loading pull request…', 'Cargando pull request…')}
        </p>
      )}
      {error && <div className="alert">{error}</div>}

      {review && (
        <>
          <div className="review-meta">
            <span className="badge badge-neutral">
              {review.state}
              {review.draft ? t(' · draft', ' · borrador') : ''}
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
                  <Icon name="catalog" width={14} height={14} />
                  {t('Service: {name}', 'Servicio: {name}', {
                    name: catalogService.name,
                  })}
                </Link>
              ) : (
                <span
                  className="review-service is-missing"
                  title={t(
                    'No service in the catalog matches this repository',
                    'Ningún servicio del catálogo coincide con este repositorio',
                  )}
                >
                  <Icon name="catalog" width={14} height={14} />
                  {t('Service: not in catalog', 'Servicio: no está en el catálogo')}
                </span>
              ))}
            <span className="mono dim">@{review.author}</span>
            <span className="mono dim">
              {review.baseRef} ← {review.headRef}
            </span>
            <span className="mono dim">
              {t('{count} commits', '{count} commits', { count: review.commits })}
            </span>
            <span className="mono dim">
              {review.changedFiles === 1
                ? t('{count} file', '{count} archivo', { count: review.changedFiles })
                : t('{count} files', '{count} archivos', { count: review.changedFiles })}
            </span>
            <span className="review-file-add">+{review.additions}</span>
            <span className="review-file-del">−{review.deletions}</span>
          </div>

          {servicesLoaded && (!catalogService || !catalogService.localPath.trim()) && (
            <div className="alert alert-warn mt">
              {catalogService ? (
                <>
                  {t('The catalog service', 'El servicio del catálogo')}{' '}
                  <strong>{catalogService.name}</strong>{' '}
                  {t(
                    'has no local path. AI answers will use only the PR diff; add its local path so OpenCode can inspect the code.',
                    'no tiene ruta local. Las respuestas de la IA usarán solo el diff del PR; añade su ruta local para que OpenCode pueda inspeccionar el código.',
                  )}{' '}
                  <Link to={`/services?id=${catalogService.id}`}>
                    {t('Edit service', 'Editar servicio')}
                  </Link>
                </>
              ) : (
                <>
                  {t(
                    'No service in the catalog matches this repository. AI answers will use only the PR diff; add a service with a local path so OpenCode can inspect the code.',
                    'Ningún servicio del catálogo coincide con este repositorio. Las respuestas de la IA usarán solo el diff del PR; añade un servicio con ruta local para que OpenCode pueda inspeccionar el código.',
                  )}{' '}
                  <Link to="/services">{t('Open service catalog', 'Abrir catálogo de servicios')}</Link>
                </>
              )}
            </div>
          )}

          <div className="tabs review-tabs">
            {TABS.map((item) => (
              <button
                key={item.id}
                className={`tab${tab === item.id ? ' is-active' : ''}`}
                type="button"
                onClick={() => {
                  selectTab(item.id);
                  setActionError(null);
                }}
              >
                {item.id === 'basic'
                  ? t('Basic', 'Básica')
                  : item.id === 'guide'
                    ? t('Guided', 'Guiada')
                    : t('AI', 'IA')}
                {item.id === 'basic' && (
                  <span className="tab-count">{review.files.length}</span>
                )}
              </button>
            ))}
          </div>

          {actionError && <div className="alert alert-tight mt">{actionError}</div>}

          {tab === 'basic' && (
            <BasicTab
              review={review}
              basic={basic}
              basicGenerating={basicGenerating}
              showHidden={showHidden}
              onShowHidden={setShowHidden}
              hideTests={hideTests}
              hideGenerated={hideGenerated}
              hideMarkdown={hideMarkdown}
              onToggleTests={toggleTests}
              onToggleGenerated={toggleGenerated}
              onToggleMarkdown={toggleMarkdown}
            />
          )}

          {tab !== 'basic' && documentLoading && !document && (
            <p className="connection-empty">
              {t('Loading document…', 'Cargando documento…')}
            </p>
          )}

          {tab !== 'basic' && !documentLoading && !generating && !document && (
            <EmptyState
              icon={tab === 'guide' ? 'note' : 'code'}
              title={
                tab === 'guide'
                  ? t('No guided review yet', 'Aún no hay revisión guiada')
                  : t('No AI notes yet', 'Aún no hay notas de IA')
              }
              description={
                tab === 'guide'
                  ? t(
                      'Run Analyze PR to generate a compact explanation of what this PR does and the important changes, with before/after diffs.',
                      'Ejecuta «Analizar PR» para generar una explicación compacta de qué hace este PR y los cambios importantes, con diffs antes/después.',
                    )
                  : t(
                      'Run Analyze PR to review what this PR changes and flag only new risks, with a score from 1 to 5.',
                      'Ejecuta «Analizar PR» para revisar qué cambia este PR y señalar solo los riesgos nuevos, con una puntuación de 1 a 5.',
                    )
              }
            />
          )}

          {tab !== 'basic' && document && (
            <>
              {document.headSha &&
                review.headSha &&
                document.headSha !== review.headSha && (
                  <div className="alert alert-warn">
                    {t(
                      'This {kind} was generated for commit',
                      '{kind} se generó para el commit',
                      {
                        kind:
                          tab === 'guide'
                            ? t('guided review', 'revisión guiada')
                            : t('AI report', 'informe de IA'),
                      },
                    )}{' '}
                    <code>{shortSha(document.headSha, t)}</code>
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
              {tab === 'ai' && verdict && (
                <div
                  className={`review-verdict ${
                    verdict.approved ? 'is-approved' : 'is-blocked'
                  }`}
                >
                  <span className="review-verdict-score">{verdict.score}/5</span>
                  <span>
                    {verdict.approved
                      ? t('Approved', 'Aprobado')
                      : t('Changes requested', 'Cambios solicitados')}
                  </span>
                </div>
              )}
              <div className="review-doc-toolbar">
                <span className="muted mono">
                  {document.content
                    ? t('updated {when}', 'actualizado {when}', {
                        when: formatWhen(document.updatedAt),
                      })
                    : t('empty document', 'documento vacío')}
                  {!generating &&
                    document.headSha &&
                    review.headSha &&
                    document.headSha !== review.headSha && (
                      <span className="badge badge-warn doc-stale-badge">
                        {t('outdated', 'desactualizado')}
                      </span>
                    )}
                </span>
              </div>
              <article className="review-document">
                <MarkdownPreview content={documentContent} />
              </article>
            </>
          )}

          <div className="review-comments-wrap">
            <CommentsPanel
              comments={comments}
              draft={draft}
              busy={busy}
              askDisabled={generating || basicGenerating}
              onDraft={setDraft}
              onAdd={() => void addComment()}
              onAsk={() => void askAi()}
              onDelete={(id) => void deleteComment(id)}
            />
          </div>
        </>
      )}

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
    </>
  );
}
