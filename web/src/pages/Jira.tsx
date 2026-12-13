import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { EmptyState, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import { storeReview } from './Github';
import { MarkdownPreview } from '../lib/markdown';
import { readQueryCache, writeQueryCache } from '../lib/queryCache';
import { useSetViewContext } from '../lib/viewContext';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { useUI } from '../ui';
import {
  api,
  formatAge,
  pullRequestLabel,
  type GithubOverview,
  type GithubPullRequest,
  type JiraIssue,
  type JiraIssueDetail,
  type JiraOverview,
  type JiraPullRequest,
  type JiraStatus,
  type JiraTransition,
  type OrcaWorkspaceSummary,
  type Task,
} from '../lib/api';

type Tab = 'assigned' | 'reported';

export type LinkedPr = {
  key: string;
  label: string;
  url: string;
  title?: string;
  state?: string;
  isDraft?: boolean;
  githubPr?: GithubPullRequest;
};

const HIGH_PRIORITIES = new Set([
  'highest',
  'high',
  'blocker',
  'critical',
  'p0',
  'p1',
  'urgent',
]);

function jiraCacheKey(
  kind: 'status' | 'overview',
  account: number | null,
  includeClosed = false,
): string {
  const suffix = kind === 'overview' && includeClosed ? ':closed' : '';
  return `jira:${kind}${suffix}:${account ?? 'default'}`;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isHighPriority(priority: string): boolean {
  return HIGH_PRIORITIES.has(priority.trim().toLowerCase());
}

function statusTone(issue: Pick<JiraIssue, 'statusCategory'>): 'ok' | 'warn' | 'neutral' {
  if (issue.statusCategory === 'done') return 'ok';
  if (issue.statusCategory === 'indeterminate') return 'warn';
  return 'neutral';
}

function priorityTone(priority: string): 'bad' | 'warn' | 'neutral' {
  if (isHighPriority(priority)) return 'bad';
  const key = priority.trim().toLowerCase();
  if (key === 'medium' || key === 'normal' || key === 'p2') return 'warn';
  return 'neutral';
}

function categoryTone(category: string): 'ok' | 'warn' | 'neutral' {
  if (category === 'done') return 'ok';
  if (category === 'indeterminate') return 'warn';
  return 'neutral';
}

function issueTypeVisual(type: string): { icon: IconName; className: string } {
  const lower = type.trim().toLowerCase();
  if (/bug|defect|incident|error|problem/.test(lower)) {
    return { icon: 'bug', className: 'is-bug' };
  }
  if (/epic/.test(lower)) {
    return { icon: 'layers', className: 'is-epic' };
  }
  if (/story|feature|enhancement|improvement/.test(lower)) {
    return { icon: 'sparkles', className: 'is-story' };
  }
  if (/sub-?task/.test(lower)) {
    return { icon: 'branch', className: 'is-subtask' };
  }
  return { icon: 'check', className: 'is-task' };
}

function dueDaysDelta(due: string | null): number | null {
  if (!due) return null;
  const parts = due.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [year, month, day] = parts;
  const dueMidnight = new Date(year, month - 1, day).getTime();
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((dueMidnight - todayMidnight) / 86_400_000);
}

function isOverdue(issue: Pick<JiraIssue, 'due' | 'statusCategory'>): boolean {
  if (!issue.due || issue.statusCategory === 'done') return false;
  const delta = dueDaysDelta(issue.due);
  return delta !== null && delta < 0;
}

function formatDueInfo(
  issue: Pick<JiraIssue, 'due' | 'statusCategory'>,
  t: I18nContextValue['t'],
  locale: string,
): { kind: 'overdue' | 'soon' | 'upcoming'; label: string; formattedDate: string } | null {
  if (!issue.due) return null;
  const parts = issue.due.split('-').map(Number);
  const formattedDate =
    parts.length === 3 && parts.every(Number.isFinite)
      ? new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString(locale, {
          month: 'short',
          day: 'numeric',
        })
      : issue.due;

  if (issue.statusCategory === 'done') {
    return { kind: 'upcoming', label: formattedDate, formattedDate };
  }

  const delta = dueDaysDelta(issue.due);
  if (delta === null) {
    return { kind: 'upcoming', label: formattedDate, formattedDate };
  }
  if (delta < 0) {
    const overdueDays = Math.abs(delta);
    return {
      kind: 'overdue',
      label:
        overdueDays === 1
          ? t('1d overdue', 'Vencida hace 1d')
          : t('{days}d overdue', 'Vencida hace {days}d', { days: overdueDays }),
      formattedDate,
    };
  }
  if (delta === 0) {
    return { kind: 'soon', label: t('Due today', 'Vence hoy'), formattedDate };
  }
  if (delta === 1) {
    return { kind: 'soon', label: t('Due tomorrow', 'Vence mañana'), formattedDate };
  }
  if (delta <= 7) {
    return {
      kind: 'soon',
      label: t('Due in {days}d', 'Vence en {days}d', { days: delta }),
      formattedDate,
    };
  }
  return { kind: 'upcoming', label: formattedDate, formattedDate };
}

function timeAgo(value: string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - timestamp) / 1000)));
}

function personInitials(name: string): string {
  const clean = name.trim();
  if (!clean || clean === '—' || clean.toLowerCase() === 'unassigned') return '?';
  const parts = clean.split(/[-_.\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function ticketMarkdown(detail: JiraIssueDetail): string {
  const title = `# ${detail.key}: ${detail.summary}`;
  const description = detail.description?.trim();
  return description ? `${title}\n\n${description}\n` : `${title}\n`;
}

function normalizePrUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

function parseGithubPrUrl(url: string): { repo: string; number: number; url: string } | null {
  const match = /https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i.exec(url);
  if (!match) return null;
  const repo = `${match[1]}/${match[2]}`;
  const number = Number(match[3]);
  return {
    repo,
    number,
    url: `https://github.com/${repo}/pull/${number}`,
  };
}

function extractPrUrlsFromText(text: string): LinkedPr[] {
  const regex = /https?:\/\/github\.com\/([^/\s)]+)\/([^/\s)]+)\/pull\/(\d+)/gi;
  const result: LinkedPr[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(regex)) {
    const repo = `${match[1]}/${match[2]}`;
    const number = Number(match[3]);
    const url = `https://github.com/${repo}/pull/${number}`;
    const key = normalizePrUrl(url);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      key,
      label: pullRequestLabel(repo, number),
      url,
    });
  }
  return result;
}

function textMentionsTicket(text: string | null | undefined, ticketKey: string): boolean {
  if (!text) return false;
  const escaped = ticketKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}(?![0-9])`, 'i').test(text);
}

function prStateClass(pr: LinkedPr): string {
  if (pr.state === 'MERGED') return 'is-merged';
  if (pr.state === 'CLOSED') return 'is-closed';
  if (pr.isDraft) return 'is-draft';
  return 'is-open';
}

function prStateLabel(pr: LinkedPr, t: I18nContextValue['t']): string | null {
  if (pr.state === 'MERGED') return t('Merged', 'Fusionado');
  if (pr.state === 'CLOSED') return t('Closed', 'Cerrado');
  if (pr.isDraft) return t('Draft', 'Borrador');
  if (pr.state === 'OPEN') return t('Open', 'Abierto');
  return null;
}

function jiraPrToLinkedPr(pr: JiraPullRequest): LinkedPr {
  const parsed = parseGithubPrUrl(pr.url);
  const label =
    pr.repo && pr.number
      ? pullRequestLabel(pr.repo, pr.number)
      : parsed
        ? pullRequestLabel(parsed.repo, parsed.number)
        : pr.id || pr.name;
  return {
    key: normalizePrUrl(pr.url),
    label,
    url: pr.url,
    title: pr.name && pr.name !== label ? pr.name : undefined,
    state: pr.status,
  };
}

function toReviewTarget(pr: LinkedPr): GithubPullRequest | null {
  if (pr.githubPr) return pr.githubPr;
  const parsed = parseGithubPrUrl(pr.url);
  if (!parsed) return null;
  const state = pr.state ?? 'OPEN';
  return {
    id: `${parsed.repo}#${parsed.number}`,
    number: parsed.number,
    title: pr.title ?? pullRequestLabel(parsed.repo, parsed.number),
    url: parsed.url,
    repo: parsed.repo,
    author: '—',
    isDraft: Boolean(pr.isDraft),
    reviewDecision: null,
    approvedBy: [],
    checks: null,
    state,
    merged: state === 'MERGED',
    updatedAt: new Date().toISOString(),
  };
}

export function IssueDetailPanel({
  issueKey,
  accountId,
  linkedPrs,
  onClose,
  onUpdated,
}: {
  issueKey: string;
  accountId: number | null;
  linkedPrs?: LinkedPr[];
  onClose: () => void;
  onUpdated: (detail: JiraIssueDetail) => void;
}) {
  const { t, locale } = useI18n();
  const ui = useUI();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<JiraIssueDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [assigneeId, setAssigneeId] = useState('');
  const [estimate, setEstimate] = useState('');
  const [sprintId, setSprintId] = useState('');
  const [editingDescription, setEditingDescription] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [savingDescription, setSavingDescription] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);

  useSetViewContext(
    detail
      ? {
          page: 'Jira',
          route: `/jira?issue=${encodeURIComponent(detail.key)}`,
          summary: `${detail.key} · ${detail.summary}`,
          details: {
            Status: detail.status,
            Type: detail.type,
            Priority: detail.priority,
            Project: detail.project,
            Assignee: detail.assignee || undefined,
            Reporter: detail.reporter || undefined,
            Sprint: detail.sprint?.name,
            Estimate:
              detail.estimate === null ? undefined : String(detail.estimate),
            Description: detail.description
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 2_000),
          },
          recent: detail.comments
            .filter((comment) => comment.body.trim())
            .slice(-3)
            .map(
              (comment) =>
                `${comment.author}: ${comment.body.trim().slice(0, 700)}`,
            ),
        }
      : null,
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setEditingDescription(false);
    api.jira
      .detail(issueKey, accountId ?? undefined)
      .then((data) => {
        if (!alive) return;
        setDetail(data);
        setAssigneeId(data.assigneeId ?? '');
        setEstimate(data.estimate === null ? '' : String(data.estimate));
        setSprintId(data.sprint?.id ?? '');
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(
          err instanceof Error
            ? err.message
            : t('Could not load the ticket', 'No se pudo cargar el ticket'),
        );
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [issueKey, accountId, t]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !moveOpen &&
        !saving &&
        !savingDescription &&
        !sendingComment
      ) {
        if (editingDescription) {
          setEditingDescription(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moveOpen, saving, savingDescription, sendingComment, editingDescription, onClose]);

  const estimateValue =
    detail?.estimate === null || detail?.estimate === undefined
      ? ''
      : String(detail.estimate);
  const changed = Boolean(
    detail &&
      ((detail.editable.assignee && assigneeId !== (detail.assigneeId ?? '')) ||
        (detail.editable.estimate && estimate.trim() !== estimateValue) ||
        (detail.editable.sprint && sprintId !== (detail.sprint?.id ?? ''))),
  );

  const resetPlanning = () => {
    if (!detail) return;
    setAssigneeId(detail.assigneeId ?? '');
    setEstimate(detail.estimate === null ? '' : String(detail.estimate));
    setSprintId(detail.sprint?.id ?? '');
  };

  const copyMarkdown = async () => {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(ticketMarkdown(detail));
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1600);
      ui.toast(t('Copied as Markdown', 'Copiado como Markdown'), 'ok');
    } catch {
      ui.toast(
        t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'),
        'danger',
      );
    }
  };

  const save = async () => {
    if (!detail || !changed || saving) return;
    setSaving(true);
    setError(null);
    const input: {
      assigneeId?: string | null;
      estimate?: number | string | null;
      sprintId?: string | null;
    } = {};

    if (detail.editable.assignee && assigneeId !== (detail.assigneeId ?? '')) {
      input.assigneeId = assigneeId || null;
    }
    if (detail.editable.estimate && estimate.trim() !== estimateValue) {
      if (!estimate.trim()) input.estimate = null;
      else if (detail.estimateKind === 'points') {
        const parsed = Number(estimate);
        if (!Number.isFinite(parsed)) {
          setError(t('Estimate must be a number.', 'La estimación debe ser un número.'));
          setSaving(false);
          return;
        }
        input.estimate = parsed;
      } else {
        input.estimate = estimate.trim();
      }
    }
    if (detail.editable.sprint && sprintId !== (detail.sprint?.id ?? '')) {
      input.sprintId = sprintId || null;
    }

    try {
      const updated = await api.jira.update(
        detail.key,
        input,
        accountId ?? undefined,
      );
      setDetail(updated);
      setAssigneeId(updated.assigneeId ?? '');
      setEstimate(updated.estimate === null ? '' : String(updated.estimate));
      setSprintId(updated.sprint?.id ?? '');
      ui.toast(
        t('{key} planning saved', 'Planificación de {key} guardada', {
          key: updated.key,
        }),
        'ok',
      );
      onUpdated(updated);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not update the ticket', 'No se pudo actualizar el ticket'),
      );
    } finally {
      setSaving(false);
    }
  };

  const startDescriptionEdit = () => {
    setDescriptionDraft(detail?.description ?? '');
    setEditingDescription(true);
  };

  const saveDescription = async () => {
    if (!detail || savingDescription) return;
    if (descriptionDraft.trim() === detail.description.trim()) {
      setEditingDescription(false);
      return;
    }
    setSavingDescription(true);
    setError(null);
    try {
      const updated = await api.jira.update(
        issueKey,
        { description: descriptionDraft },
        accountId ?? undefined,
      );
      setDetail(updated);
      setEditingDescription(false);
      ui.toast(t('Description saved', 'Descripción guardada'), 'ok');
      onUpdated(updated);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not save the description', 'No se pudo guardar la descripción'),
      );
    } finally {
      setSavingDescription(false);
    }
  };

  const sendComment = async () => {
    if (!detail || sendingComment) return;
    const body = commentDraft.trim();
    if (!body) return;
    setSendingComment(true);
    setError(null);
    try {
      await api.jira.comment(issueKey, body, accountId ?? undefined);
      setCommentDraft('');
      setDetail(await api.jira.detail(issueKey, accountId ?? undefined));
      ui.toast(t('Comment added', 'Comentario añadido'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not add the comment', 'No se pudo añadir el comentario'),
      );
    } finally {
      setSendingComment(false);
    }
  };

  const onDescriptionKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void saveDescription();
    }
  };

  const onCommentKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void sendComment();
    }
  };

  const typeVisual = detail ? issueTypeVisual(detail.type) : null;
  const due = detail ? formatDueInfo(detail, t, locale) : null;
  const detailPrs = useMemo(() => {
    const byUrl = new Map<string, LinkedPr>();
    for (const pr of linkedPrs ?? []) {
      byUrl.set(pr.key, pr);
    }
    if (detail) {
      for (const jiraPr of detail.pullRequests ?? []) {
        const mapped = jiraPrToLinkedPr(jiraPr);
        const existing = byUrl.get(mapped.key);
        if (!existing || (!existing.title && mapped.title)) {
          byUrl.set(mapped.key, mapped);
        }
      }
      const texts = [
        detail.description,
        ...detail.comments.map((comment) => comment.body),
      ];
      for (const text of texts) {
        for (const pr of extractPrUrlsFromText(text)) {
          if (!byUrl.has(pr.key)) byUrl.set(pr.key, pr);
        }
      }
    }
    return [...byUrl.values()];
  }, [linkedPrs, detail]);

  return (
    <div
      className="drawer-backdrop"
      onClick={() => {
        if (!saving && !savingDescription && !sendingComment) onClose();
      }}
    >
      <aside
        className="drawer jira-detail-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={detail ? `${detail.key}: ${detail.summary}` : issueKey}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="jira-drawer-head">
          <div className="jira-drawer-head-top">
            <div className="jira-drawer-crumb">
              {typeVisual && (
                <span
                  className={`jira-type-icon jira-type-icon-sm ${typeVisual.className}`}
                  title={detail?.type}
                >
                  <Icon name={typeVisual.icon} width={13} height={13} />
                </span>
              )}
              <span className="jira-drawer-key mono">{issueKey}</span>
              {detail && (
                <>
                  <span className="git-meta-sep" aria-hidden="true">·</span>
                  <span className="mono muted jira-drawer-project">{detail.project}</span>
                </>
              )}
              {due && (due.kind === 'overdue' || due.kind === 'soon') && (
                <span
                  className={`jira-due-tag ${due.kind === 'overdue' ? 'is-overdue' : 'is-soon'}`}
                  title={due.formattedDate}
                >
                  <Icon name="calendar" width={11} height={11} />
                  {due.label}
                </span>
              )}
            </div>

            <div className="jira-detail-head-actions">
              {detail && (
                <button
                  className={`jira-status-pill tone-${statusTone(detail)}`}
                  type="button"
                  onClick={() => setMoveOpen(true)}
                  title={t('Change ticket status', 'Cambiar el estado del ticket')}
                >
                  <span className={`git-status-dot tone-${statusTone(detail)}`} />
                  <span>{detail.status}</span>
                  <Icon name="chevron-down" width={12} height={12} />
                </button>
              )}
              {detail && (
                <button
                  className="icon-link"
                  type="button"
                  title={t('Copy ticket as Markdown', 'Copiar ticket como Markdown')}
                  aria-label={t('Copy ticket as Markdown', 'Copiar ticket como Markdown')}
                  onClick={() => void copyMarkdown()}
                >
                  <Icon name={copiedMd ? 'check' : 'file'} width={14} height={14} />
                </button>
              )}
              {detail && (
                <a
                  className="icon-link"
                  href={detail.url}
                  target="_blank"
                  rel="noreferrer"
                  title={t('Open in Jira', 'Abrir en Jira')}
                  aria-label={t('Open in Jira', 'Abrir en Jira')}
                >
                  <Icon name="external" width={14} height={14} />
                </a>
              )}
              <button
                className="icon-btn"
                type="button"
                onClick={onClose}
                title={t('Close (Esc)', 'Cerrar (Esc)')}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={15} height={15} />
              </button>
            </div>
          </div>

          {detail && <h2 className="jira-drawer-title">{detail.summary}</h2>}
        </header>

        <div className="jira-detail-body">
          {error && <div className="alert alert-tight">{error}</div>}
          {loading ? (
            <div className="jira-drawer-skeleton">
              <Skeleton lines={5} height={20} />
            </div>
          ) : detail ? (
            <>
              <div className="jira-detail-meta">
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Priority', 'Prioridad')}</span>
                  <span className={`git-signal-pill tone-${priorityTone(detail.priority)}`}>
                    <span className={`git-status-dot tone-${priorityTone(detail.priority)}`} />
                    {detail.priority}
                  </span>
                </div>
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Type', 'Tipo')}</span>
                  <strong>{detail.type}</strong>
                </div>
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Reporter', 'Informador')}</span>
                  <span className="git-author-chip">
                    <span className="git-author-avatar" aria-hidden="true">
                      {personInitials(detail.reporter)}
                    </span>
                    <strong>{detail.reporter}</strong>
                  </span>
                </div>
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Due date', 'Vencimiento')}</span>
                  {due ? (
                    <strong className={due.kind === 'overdue' ? 'jira-text-danger' : ''}>
                      {due.formattedDate}
                    </strong>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </div>
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Created', 'Creado')}</span>
                  <strong className="mono" title={detail.created ? new Date(detail.created).toLocaleString(locale) : undefined}>
                    {detail.created ? timeAgo(detail.created) : '—'}
                  </strong>
                </div>
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Updated', 'Actualizado')}</span>
                  <strong className="mono" title={detail.updated ? new Date(detail.updated).toLocaleString(locale) : undefined}>
                    {detail.updated ? timeAgo(detail.updated) : '—'}
                  </strong>
                </div>
              </div>

              {detailPrs.length > 0 && (
                <section className="jira-detail-card">
                  <div className="jira-detail-section-head">
                    <div className="jira-detail-section-title">
                      <h3>{t('Pull requests', 'Pull requests')}</h3>
                      <span className="git-section-count mono">{detailPrs.length}</span>
                    </div>
                  </div>
                  <div className="jira-detail-pr-list">
                    {detailPrs.map((pr) => {
                      const stateClass = prStateClass(pr);
                      const stateText = prStateLabel(pr, t);
                      const reviewTarget = toReviewTarget(pr);
                      return (
                        <a
                          key={pr.key}
                          className="jira-detail-pr-item"
                          href={pr.url}
                          target="_blank"
                          rel="noreferrer"
                          title={
                            reviewTarget
                              ? t('Open {pr} in Git', 'Abrir {pr} en Git', {
                                  pr: pr.label,
                                })
                              : pr.title ?? pr.label
                          }
                          onClick={(event) => {
                            if (
                              !reviewTarget ||
                              event.metaKey ||
                              event.ctrlKey ||
                              event.shiftKey ||
                              event.altKey
                            ) {
                              return;
                            }
                            event.preventDefault();
                            storeReview(reviewTarget);
                            onClose();
                            navigate('/github');
                          }}
                        >
                          <span className={`jira-detail-pr-icon ${stateClass}`} aria-hidden="true">
                            <Icon
                              name={pr.state === 'MERGED' ? 'git-merge' : 'pull-request'}
                              width={13}
                              height={13}
                            />
                          </span>
                          <span className="jira-detail-pr-label mono">{pr.label}</span>
                          {pr.title && (
                            <span className="jira-detail-pr-title" title={pr.title}>
                              {pr.title}
                            </span>
                          )}
                          <span className="jira-detail-pr-right">
                            {stateText && (
                              <span className={`jira-pr-state-tag ${stateClass}`}>
                                {stateText}
                              </span>
                            )}
                            <Icon
                              name={reviewTarget ? 'chevron-right' : 'external'}
                              width={12}
                              height={12}
                            />
                          </span>
                        </a>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="jira-detail-card">
                <div className="jira-detail-section-head">
                  <div className="jira-detail-section-title">
                    <h3>{t('Planning', 'Planificación')}</h3>
                    {changed && (
                      <span className="git-tag git-tag-accent">
                        {t('Unsaved', 'Sin guardar')}
                      </span>
                    )}
                  </div>
                  <div className="jira-detail-head-buttons">
                    {changed && (
                      <button
                        className="btn btn-sm"
                        type="button"
                        disabled={saving}
                        onClick={resetPlanning}
                      >
                        {t('Reset', 'Descartar')}
                      </button>
                    )}
                    <button
                      className="btn btn-primary btn-sm"
                      type="button"
                      disabled={!changed || saving}
                      onClick={() => void save()}
                    >
                      {saving ? t('Saving…', 'Guardando…') : t('Save changes', 'Guardar cambios')}
                    </button>
                  </div>
                </div>
                <div className="jira-detail-form">
                  <label className="field">
                    <span>{t('Assignee', 'Asignado')}</span>
                    <select
                      value={assigneeId}
                      disabled={!detail.editable.assignee || saving}
                      onChange={(event) => setAssigneeId(event.target.value)}
                    >
                      <option value="">{t('Unassigned', 'Sin asignar')}</option>
                      {detail.assignees.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.name}
                          {user.email ? ` · ${user.email}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>{t('Sprint', 'Sprint')}</span>
                    <select
                      value={sprintId}
                      disabled={!detail.editable.sprint || saving}
                      onChange={(event) => setSprintId(event.target.value)}
                    >
                      <option value="">{t('No sprint', 'Sin sprint')}</option>
                      {detail.sprints.map((sprint) => (
                        <option key={sprint.id} value={sprint.id}>
                          {sprint.name}
                          {sprint.state ? ` · ${sprint.state}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>
                      {detail.estimateKind === 'points'
                        ? t('Story points', 'Puntos de historia')
                        : detail.estimateKind === 'time'
                          ? t('Original estimate', 'Estimación original')
                          : t('Estimate', 'Estimación')}
                    </span>
                    {detail.estimateKind ? (
                      <input
                        type={detail.estimateKind === 'points' ? 'number' : 'text'}
                        value={estimate}
                        disabled={!detail.editable.estimate || saving}
                        placeholder={detail.estimateKind === 'time' ? '3h' : '—'}
                        onChange={(event) => setEstimate(event.target.value)}
                      />
                    ) : (
                      <p className="muted jira-no-estimate">
                        {t('No estimate field configured.', 'No hay un campo de estimación configurado.')}
                      </p>
                    )}
                  </label>
                </div>
              </section>

              <section className="jira-detail-card">
                <div className="jira-detail-section-head">
                  <h3>{t('Description', 'Descripción')}</h3>
                  {!editingDescription && (
                    <button
                      className="btn btn-sm jira-inline-edit-btn"
                      type="button"
                      onClick={startDescriptionEdit}
                    >
                      <Icon name="edit" width={12} height={12} />
                      {t('Edit', 'Editar')}
                    </button>
                  )}
                </div>
                {editingDescription ? (
                  <>
                    <textarea
                      className="jira-textarea"
                      rows={8}
                      autoFocus
                      value={descriptionDraft}
                      placeholder={t('Ticket description (Markdown)', 'Descripción del ticket (Markdown)')}
                      onChange={(event) => setDescriptionDraft(event.target.value)}
                      onKeyDown={onDescriptionKeyDown}
                    />
                    <div className="jira-detail-actions">
                      <span className="jira-shortcut-hint">
                        <kbd className="kbd">⌘</kbd>+<kbd className="kbd">Enter</kbd>{' '}
                        {t('to save', 'para guardar')}
                      </span>
                      <button
                        className="btn btn-sm"
                        type="button"
                        disabled={savingDescription}
                        onClick={() => setEditingDescription(false)}
                      >
                        {t('Cancel', 'Cancelar')}
                      </button>
                      <button
                        className="btn btn-sm btn-primary"
                        type="button"
                        disabled={savingDescription}
                        onClick={() => void saveDescription()}
                      >
                        {savingDescription ? t('Saving…', 'Guardando…') : t('Save', 'Guardar')}
                      </button>
                    </div>
                  </>
                ) : detail.description ? (
                  <MarkdownPreview content={detail.description} />
                ) : (
                  <p className="muted jira-empty-copy">
                    {t('No description yet.', 'Sin descripción todavía.')}
                  </p>
                )}
              </section>

              <section className="jira-detail-card">
                <div className="jira-detail-section-head">
                  <div className="jira-detail-section-title">
                    <h3>{t('Comments', 'Comentarios')}</h3>
                    <span className="git-section-count mono">{detail.comments.length}</span>
                  </div>
                </div>
                {detail.comments.length === 0 ? (
                  <p className="muted jira-empty-copy">
                    {t('No comments yet.', 'Sin comentarios todavía.')}
                  </p>
                ) : (
                  <div className="jira-comments">
                    {detail.comments.map((comment) => (
                      <article className="jira-comment" key={comment.id}>
                        <header>
                          <span className="git-author-chip">
                            <span className="git-author-avatar" aria-hidden="true">
                              {personInitials(comment.author)}
                            </span>
                            <strong>{comment.author}</strong>
                          </span>
                          <span
                            className="muted mono jira-comment-time"
                            title={new Date(comment.created).toLocaleString(locale)}
                          >
                            {timeAgo(comment.created)}
                          </span>
                        </header>
                        <MarkdownPreview content={comment.body} />
                      </article>
                    ))}
                  </div>
                )}
                <div className="jira-comment-compose">
                  <textarea
                    className="jira-textarea"
                    rows={3}
                    value={commentDraft}
                    placeholder={t(
                      'Write a comment… (Markdown supported)',
                      'Escribe un comentario… (admite Markdown)',
                    )}
                    onChange={(event) => setCommentDraft(event.target.value)}
                    onKeyDown={onCommentKeyDown}
                  />
                  <div className="jira-detail-actions">
                    <span className="jira-shortcut-hint">
                      <kbd className="kbd">⌘</kbd>+<kbd className="kbd">Enter</kbd>{' '}
                      {t('to post', 'para publicar')}
                    </span>
                    <button
                      className="btn btn-sm btn-primary"
                      type="button"
                      disabled={sendingComment || !commentDraft.trim()}
                      onClick={() => void sendComment()}
                    >
                      {sendingComment ? t('Sending…', 'Enviando…') : t('Comment', 'Comentar')}
                    </button>
                  </div>
                </div>
              </section>
            </>
          ) : null}
        </div>

        {moveOpen && detail && (
          <MoveDialog
            issue={detail}
            accountId={accountId}
            onClose={() => setMoveOpen(false)}
            onMoved={(key, transition) => {
              setMoveOpen(false);
              ui.toast(
                t('{key} moved to {target}', '{key} movido a {target}', {
                  key,
                  target: transition.to.name,
                }),
                'ok',
              );
              void api.jira
                .detail(key, accountId ?? undefined)
                .then((updated) => {
                  setDetail(updated);
                  setAssigneeId(updated.assigneeId ?? '');
                  setEstimate(
                    updated.estimate === null ? '' : String(updated.estimate),
                  );
                  setSprintId(updated.sprint?.id ?? '');
                  onUpdated(updated);
                })
                .catch((err: unknown) => {
                  setError(
                    err instanceof Error
                      ? err.message
                      : t('Could not refresh the ticket', 'No se pudo actualizar el ticket'),
                  );
                });
            }}
          />
        )}
      </aside>
    </div>
  );
}

function MoveDialog({
  issue,
  accountId,
  onClose,
  onMoved,
}: {
  issue: JiraIssue;
  accountId: number | null;
  onClose: () => void;
  onMoved: (key: string, transition: JiraTransition) => void;
}) {
  const { t } = useI18n();
  const [transitions, setTransitions] = useState<JiraTransition[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<JiraTransition | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [moving, setMoving] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api.jira
      .transitions(issue.key, accountId ?? undefined)
      .then((data) => {
        if (!alive) return;
        setTransitions(data.transitions);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(
          err instanceof Error
            ? err.message
            : t('Could not load transitions', 'No se pudieron cargar las transiciones'),
        );
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [issue.key, accountId, t]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !moving) {
        event.stopPropagation();
        if (selected) {
          setSelected(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moving, selected, onClose]);

  const run = async (transition: JiraTransition, fields?: Record<string, unknown>) => {
    setMoving(transition.id);
    setError(null);
    try {
      const data = await api.jira.transition(
        issue.key,
        transition.id,
        fields,
        accountId ?? undefined,
      );
      onMoved(data.key, data.transition);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not move the issue', 'No se pudo mover la incidencia'),
      );
      setMoving(null);
    }
  };

  const choose = (transition: JiraTransition) => {
    if (transition.fields.length > 0) {
      setSelected(transition);
      setValues({});
      return;
    }
    void run(transition);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    const fields: Record<string, unknown> = {};
    for (const field of selected.fields) {
      const value = values[field.id]?.trim() ?? '';
      if (!value) continue;
      if (field.allowedValues?.length) fields[field.id] = { id: value };
      else if (field.type === 'number') fields[field.id] = Number(value);
      else fields[field.id] = value;
    }
    void run(selected, fields);
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={() => {
        if (!moving) onClose();
      }}
    >
      <div
        className="move-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('Move {key}', 'Mover {key}', { key: issue.key })}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="move-dialog-head">
          <div className="move-dialog-title">
            <span className="mono strong">{issue.key}</span>
            <span className="muted" title={issue.summary}>
              {issue.summary}
            </span>
          </div>
          <span className={`git-signal-pill tone-${statusTone(issue)}`}>
            <span className={`git-status-dot tone-${statusTone(issue)}`} />
            {issue.status}
          </span>
        </header>

        <div className="move-dialog-body">
          {error && <div className="alert alert-tight">{error}</div>}
          {loading ? (
            <Skeleton lines={3} height={36} />
          ) : selected ? (
            <form className="move-form" onSubmit={submit}>
              <div className="jira-move-target-banner">
                <span className="muted">{t('Moving to', 'Moviendo a')}</span>
                <Icon name="arrow-right" width={13} height={13} />
                <span className={`git-signal-pill tone-${categoryTone(selected.to.category)}`}>
                  <span className={`git-status-dot tone-${categoryTone(selected.to.category)}`} />
                  {selected.to.name}
                </span>
              </div>
              {selected.fields.map((field) => (
                <label className="field" key={field.id}>
                  <span>{field.name}</span>
                  {field.allowedValues?.length ? (
                    <select
                      required
                      value={values[field.id] ?? ''}
                      onChange={(event) =>
                        setValues((current) => ({ ...current, [field.id]: event.target.value }))
                      }
                    >
                      <option value="">{t('Select…', 'Selecciona…')}</option>
                      {field.allowedValues.map((value) => (
                        <option key={value.id} value={value.id}>
                          {value.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      required
                      value={values[field.id] ?? ''}
                      placeholder={field.name}
                      onChange={(event) =>
                        setValues((current) => ({ ...current, [field.id]: event.target.value }))
                      }
                    />
                  )}
                </label>
              ))}
              <div className="move-dialog-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => setSelected(null)}
                  disabled={Boolean(moving)}
                >
                  {t('Back', 'Atrás')}
                </button>
                <button className="btn btn-primary" type="submit" disabled={Boolean(moving)}>
                  {moving
                    ? t('Moving…', 'Moviendo…')
                    : t('Move to {target}', 'Mover a {target}', { target: selected.to.name })}
                </button>
              </div>
            </form>
          ) : transitions && transitions.length > 0 ? (
            <div className="move-list">
              {transitions.map((transition) => {
                const tone = categoryTone(transition.to.category);
                const isRunning = moving === transition.id;
                return (
                  <button
                    key={transition.id}
                    className={`move-option${isRunning ? ' is-loading' : ''}`}
                    type="button"
                    onClick={() => choose(transition)}
                    disabled={Boolean(moving)}
                  >
                    <span className="move-option-text">
                      <strong>{transition.name}</strong>
                      <small>
                        {transition.fields.length > 0
                          ? t('{count} required field(s)', '{count} campo(s) requerido(s)', {
                              count: transition.fields.length,
                            })
                          : transition.to.name}
                      </small>
                    </span>
                    <span className={`git-signal-pill tone-${tone}`}>
                      <span className={`git-status-dot tone-${tone}${isRunning ? ' is-pulse' : ''}`} />
                      {isRunning ? t('Moving…', 'Moviendo…') : transition.to.name}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            !error && (
              <p className="muted">
                {t('No transitions available.', 'No hay transiciones disponibles.')}
              </p>
            )
          )}
        </div>

        {!selected && (
          <footer className="move-dialog-footer">
            <span className="muted">
              {t('Workflow transitions from Jira', 'Transiciones del flujo de Jira')}
            </span>
            <button className="btn btn-sm" type="button" onClick={onClose} disabled={Boolean(moving)}>
              {t('Cancel', 'Cancelar')}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}

function SetupHelp({ error }: { error?: string }) {
  const { t } = useI18n();
  return (
    <div className="git-setup-wrap">
      <div className="git-setup-card">
        <div className="git-setup-icon">
          <Icon name="jira" width={22} height={22} />
        </div>
        <div className="git-setup-body">
          <h2>
            {t(
              'Connect Jira to track & update tickets',
              'Conecta Jira para gestionar y actualizar tickets',
            )}
          </h2>
          <p className="muted-block">
            {t(
              'Track assigned and reported issues, transition workflow states, edit planning fields, and comment — credentials stay strictly on the backend.',
              'Consulta incidencias asignadas e informadas, cambia estados del flujo, edita la planificación y comenta; las credenciales permanecen solo en el backend.',
            )}
          </p>
          <ol className="git-setup-steps">
            <li>
              {t('Create an', 'Crea un')}{' '}
              <a
                className="inline-link"
                href="https://id.atlassian.com/manage-profile/security/api-tokens"
                target="_blank"
                rel="noreferrer"
              >
                {t('Atlassian API token', 'API token de Atlassian')}
              </a>{' '}
              {t(
                '(or a Personal Access Token for Jira Server / Data Center).',
                '(o un Personal Access Token para Jira Server / Data Center).',
              )}
            </li>
            <li>
              {t(
                'Add a Jira account in Settings → Integrations with your base URL, email, token, and optional projects.',
                'Añade una cuenta de Jira en Ajustes → Integraciones con tu URL base, correo, token y proyectos opcionales.',
              )}
            </li>
          </ol>
          <div className="git-setup-actions">
            <Link className="btn btn-primary" to="/settings">
              <Icon name="settings" width={14} height={14} />
              {t('Open Settings', 'Abrir Ajustes')}
            </Link>
            <a
              className="btn"
              href="https://id.atlassian.com/manage-profile/security/api-tokens"
              target="_blank"
              rel="noreferrer"
            >
              {t('Create API token', 'Crear API token')}
              <Icon name="external" width={13} height={13} />
            </a>
          </div>
        </div>
      </div>
      {error && <div className="alert mt">{error}</div>}
    </div>
  );
}

function JiraIssueCard({
  issue,
  tab,
  linkedPrs,
  focused,
  onFocus,
  onOpen,
  onMove,
  onOpenPr,
}: {
  issue: JiraIssue;
  tab: Tab;
  linkedPrs: LinkedPr[];
  focused: boolean;
  onFocus: () => void;
  onOpen: () => void;
  onMove: () => void;
  onOpenPr: (pr: LinkedPr) => void;
}) {
  const { t, locale } = useI18n();
  const overdue = isOverdue(issue);
  const high = isHighPriority(issue.priority);
  const inProgress = issue.statusCategory === 'indeterminate';
  const done = issue.statusCategory === 'done';
  const sTone = statusTone(issue);
  const pTone = priorityTone(issue.priority);
  const typeVisual = issueTypeVisual(issue.type);
  const due = formatDueInfo(issue, t, locale);

  const rowClasses = [
    'jira-issue-row',
    done ? 'is-done' : '',
    overdue ? 'is-overdue' : '',
    !overdue && high && !done ? 'is-high' : '',
    !overdue && !high && inProgress ? 'is-active-work' : '',
    focused ? 'is-focused' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleRowClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey) {
      window.open(issue.url, '_blank', 'noopener,noreferrer');
      return;
    }
    onOpen();
  };

  const handleTitleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    onOpen();
  };

  const personLabel =
    tab === 'reported'
      ? issue.assignee || t('Unassigned', 'Sin asignar')
      : issue.reporter;
  const personTitle =
    tab === 'reported'
      ? t('Assignee: {name}', 'Asignado: {name}', {
          name: issue.assignee || t('Unassigned', 'Sin asignar'),
        })
      : t('Reporter: {name}', 'Informador: {name}', { name: issue.reporter });

  return (
    <div
      className={rowClasses}
      role="listitem"
      data-issue-key={issue.key}
      onMouseEnter={onFocus}
      onClick={handleRowClick}
    >
      <div
        className={`jira-type-icon ${typeVisual.className}`}
        title={issue.type}
        aria-hidden="true"
      >
        <Icon name={typeVisual.icon} width={15} height={15} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <span className="jira-key-pill mono">{issue.key}</span>
          <a
            href={issue.url}
            className="git-pr-title git-pr-title-btn jira-issue-title-link"
            title={issue.summary}
            onClick={handleTitleClick}
          >
            {issue.summary}
          </a>
          {due && (due.kind === 'overdue' || due.kind === 'soon') && (
            <div className="git-pr-inline-tags">
              <span
                className={`jira-due-tag ${due.kind === 'overdue' ? 'is-overdue' : 'is-soon'}`}
                title={due.formattedDate}
              >
                <Icon name="calendar" width={10} height={10} />
                {due.label}
              </span>
            </div>
          )}
        </div>

        <div className="git-pr-meta-line">
          <span className="git-pr-id mono">{issue.project}</span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span className="jira-meta-type">{issue.type}</span>
          {personLabel && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span className="git-author-chip" title={personTitle}>
                <span className="git-author-avatar" aria-hidden="true">
                  {personInitials(personLabel)}
                </span>
                <span>{personLabel}</span>
              </span>
            </>
          )}
          {due && due.kind === 'upcoming' && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span
                className="jira-meta-due mono"
                title={t('Due {date}', 'Vence {date}', { date: due.formattedDate })}
              >
                <Icon name="calendar" width={11} height={11} />
                {due.formattedDate}
              </span>
            </>
          )}
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span
            className="git-meta-time mono"
            title={
              issue.updated
                ? new Date(issue.updated).toLocaleString(locale)
                : undefined
            }
          >
            {timeAgo(issue.updated)}
          </span>
        </div>
      </div>

      <div
        className="git-pr-signals"
        onClick={(event) => event.stopPropagation()}
      >
        {linkedPrs.length > 0 && (
          <span className="jira-pr-links">
            {linkedPrs.map((pr) => {
              const canOpenInGit = Boolean(toReviewTarget(pr));
              return (
                <a
                  key={pr.key}
                  className={`jira-pr-link mono ${prStateClass(pr)}`}
                  href={pr.url}
                  target="_blank"
                  rel="noreferrer"
                  title={
                    pr.title
                      ? `${pr.label} · ${pr.title}`
                      : canOpenInGit
                        ? t('Open {pr} in Git', 'Abrir {pr} en Git', { pr: pr.label })
                        : pr.label
                  }
                  onClick={(event) => {
                    if (
                      !canOpenInGit ||
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey
                    ) {
                      return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    onOpenPr(pr);
                  }}
                >
                  <Icon
                    name={pr.state === 'MERGED' ? 'git-merge' : 'pull-request'}
                    width={11}
                    height={11}
                  />
                  <span>{pr.label}</span>
                  <Icon
                    name={canOpenInGit ? 'chevron-right' : 'external'}
                    width={10}
                    height={10}
                  />
                </a>
              );
            })}
          </span>
        )}

        <span
          className={`git-signal-pill tone-${pTone}`}
          title={t('Priority: {priority}', 'Prioridad: {priority}', {
            priority: issue.priority,
          })}
        >
          <span className={`git-status-dot tone-${pTone}`} />
          <span>{issue.priority}</span>
        </span>

        <button
          type="button"
          className={`jira-status-pill tone-${sTone}`}
          onClick={onMove}
          title={t('Move ticket status (M)', 'Cambiar estado del ticket (M)')}
        >
          <span className={`git-status-dot tone-${sTone}`} />
          <span>{issue.status}</span>
          <Icon name="chevron-down" width={12} height={12} />
        </button>
      </div>

      <div
        className="git-pr-actions"
        onClick={(event) => event.stopPropagation()}
      >
        <a
          className="icon-link"
          href={issue.url}
          target="_blank"
          rel="noreferrer"
          title={t('Open in Jira', 'Abrir en Jira')}
          aria-label={t('Open in Jira', 'Abrir en Jira')}
        >
          <Icon name="external" width={14} height={14} />
        </a>
        <button
          type="button"
          className="git-pr-open-btn"
          onClick={onOpen}
          title={t('Open ticket details', 'Abrir detalles del ticket')}
        >
          <span>{t('Open', 'Abrir')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

export default function Jira() {
  const { t, locale } = useI18n();
  const ui = useUI();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { accountId } = useIntegrationAccounts('jira', 'xj-jira-account');
  const { accountId: githubAccountId } = useIntegrationAccounts(
    'github',
    'xj-github-account',
  );
  const initialStatus = readQueryCache<JiraStatus>(
    jiraCacheKey('status', accountId),
  );
  const initialOverview = readQueryCache<JiraOverview>(
    jiraCacheKey('overview', accountId),
  );
  const initialGithubOverview = readQueryCache<GithubOverview>(
    `github:overview:${githubAccountId ?? 'default'}`,
  );
  const [status, setStatus] = useState<JiraStatus | null>(
    initialStatus?.data ?? null,
  );
  const [statusLoading, setStatusLoading] = useState(!initialStatus);
  const [overview, setOverview] = useState<JiraOverview | null>(
    initialOverview?.data ?? null,
  );
  const [githubPrs, setGithubPrs] = useState<GithubPullRequest[]>(
    initialGithubOverview?.data.pullRequests ?? [],
  );
  const [searchedPrsByKey, setSearchedPrsByKey] = useState<
    Record<string, GithubPullRequest[]>
  >({});
  const [orcaWorkspaces, setOrcaWorkspaces] = useState<OrcaWorkspaceSummary[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('assigned');
  const [showClosed, setShowClosed] = useState(false);
  const [project, setProject] = useState('');
  const [issueType, setIssueType] = useState('');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(
    initialOverview ? new Date(initialOverview.updatedAt) : null,
  );
  const [moveIssue, setMoveIssue] = useState<JiraIssue | null>(null);
  const [detailKey, setDetailKey] = useState<string | null>(() =>
    searchParams.get('issue'),
  );
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const paramKey = searchParams.get('issue');
    if (paramKey && paramKey !== detailKey) {
      setDetailKey(paramKey);
    }
  }, [searchParams, detailKey]);

  const closeDetail = useCallback(() => {
    setDetailKey(null);
    if (searchParams.has('issue')) {
      const next = new URLSearchParams(searchParams);
      next.delete('issue');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadStatus = useCallback(
    async (silent = false) => {
      if (!silent) setStatusLoading(true);
      try {
        const data = await api.jira.status(accountId ?? undefined);
        setStatus(data);
        writeQueryCache(jiraCacheKey('status', accountId), data);
      } catch (err) {
        setStatus({
          configured: true,
          reachable: false,
          name: null,
          email: null,
          accountId: null,
          baseUrl: null,
          auth: null,
          projects: [],
          error:
            err instanceof Error
              ? err.message
              : t('Could not query Jira', 'No se pudo consultar Jira'),
        });
      } finally {
        if (!silent) setStatusLoading(false);
      }
    },
    [accountId, t],
  );

  const reachable = status?.reachable ?? false;

  const loadOverview = useCallback(
    async (force = false) => {
      if (!reachable) return;
      const key = jiraCacheKey('overview', accountId, showClosed);
      const cached = readQueryCache<JiraOverview>(key);
      if (!force && cached && Date.now() - cached.updatedAt < 10_000) {
        setOverview(cached.data);
        setLastUpdated(new Date(cached.updatedAt));
        return;
      }
      setLoading(true);
      try {
        const data = await api.jira.overview(accountId ?? undefined, {
          includeClosed: showClosed,
        });
        setOverview(data);
        writeQueryCache(key, data);
        setError(null);
        setLastUpdated(new Date());
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Could not read Jira', 'No se pudo leer Jira'),
        );
        void loadStatus(true);
      } finally {
        setLoading(false);
      }
    },
    [accountId, reachable, showClosed, loadStatus, t],
  );

  useEffect(() => {
    const cached = readQueryCache<JiraStatus>(
      jiraCacheKey('status', accountId),
    );
    void loadStatus(Boolean(cached));
  }, [loadStatus, accountId]);

  useEffect(() => {
    setProject('');
    setIssueType('');
    setShowClosed(false);
    const cachedStatus = readQueryCache<JiraStatus>(
      jiraCacheKey('status', accountId),
    );
    setStatus(cachedStatus?.data ?? null);
    setStatusLoading(!cachedStatus);
    const cachedOverview = readQueryCache<JiraOverview>(
      jiraCacheKey('overview', accountId),
    );
    setOverview(cachedOverview?.data ?? null);
    setLastUpdated(
      cachedOverview ? new Date(cachedOverview.updatedAt) : null,
    );
    setError(null);
  }, [accountId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadOverview();
    }, 60_000);
    return () => clearInterval(timer);
  }, [reachable, loadOverview]);

  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [status?.configured, status?.reachable, loadStatus]);

  const loadLinkedPrSources = useCallback(async () => {
    const [githubResult, orcaResult, tasksResult] = await Promise.allSettled([
      api.github.overview(githubAccountId ?? undefined),
      api.orca.projects(),
      api.tasks.list(),
    ]);
    if (githubResult.status === 'fulfilled') {
      setGithubPrs(githubResult.value.pullRequests ?? []);
    }
    if (orcaResult.status === 'fulfilled') {
      const workspaces = (orcaResult.value.projects ?? []).flatMap(
        (proj) => proj.workspaces ?? [],
      );
      setOrcaWorkspaces(workspaces);
    }
    if (tasksResult.status === 'fulfilled') {
      setTasks(tasksResult.value ?? []);
    }
  }, [githubAccountId]);

  useEffect(() => {
    void loadLinkedPrSources();
  }, [loadLinkedPrSources]);

  const assigned = useMemo(
    () =>
      showClosed
        ? (overview?.assigned ?? [])
        : (overview?.assigned ?? []).filter((issue) => issue.statusCategory !== 'done'),
    [overview?.assigned, showClosed],
  );
  const reported = useMemo(
    () =>
      showClosed
        ? (overview?.reported ?? [])
        : (overview?.reported ?? []).filter((issue) => issue.statusCategory !== 'done'),
    [overview?.reported, showClosed],
  );
  const currentTabIssues = tab === 'assigned' ? assigned : reported;

  const allIssueKeys = useMemo(
    () => [...new Set([...assigned, ...reported].map((issue) => issue.key))],
    [assigned, reported],
  );
  const allIssueKeysParam = allIssueKeys.join(',');

  const loadGithubKeyPrs = useCallback(async () => {
    if (!allIssueKeysParam) return;
    try {
      const data = await api.github.searchPrsByKeys(
        allIssueKeysParam.split(','),
        githubAccountId ?? undefined,
      );
      setSearchedPrsByKey(data ?? {});
    } catch {
      // GitHub integration may not be configured
    }
  }, [allIssueKeysParam, githubAccountId]);

  useEffect(() => {
    void loadGithubKeyPrs();
  }, [loadGithubKeyPrs]);

  const prsByIssueKey = useMemo(() => {
    const allIssues = [...assigned, ...reported];
    const map = new Map<string, LinkedPr[]>();
    if (allIssueKeys.length === 0) return map;

    const issuesByKey = new Map<string, JiraIssue>();
    for (const issue of allIssues) {
      if (!issuesByKey.has(issue.key)) issuesByKey.set(issue.key, issue);
    }

    const githubByUrl = new Map<string, GithubPullRequest>();
    for (const pr of githubPrs) {
      githubByUrl.set(normalizePrUrl(pr.url), pr);
    }
    for (const prs of Object.values(searchedPrsByKey)) {
      for (const pr of prs) {
        githubByUrl.set(normalizePrUrl(pr.url), pr);
      }
    }

    for (const key of allIssueKeys) {
      const byUrl = new Map<string, LinkedPr>();
      const addPr = (pr: LinkedPr) => {
        const existing = byUrl.get(pr.key);
        if (!existing) {
          byUrl.set(pr.key, pr);
          return;
        }
        if ((!existing.title && pr.title) || (!existing.state && pr.state)) {
          byUrl.set(pr.key, { ...existing, ...pr });
        }
      };

      const addFromUrl = (rawUrl: string, fallbackRepo?: string, fallbackNumber?: number) => {
        const normalized = normalizePrUrl(rawUrl);
        const gh = githubByUrl.get(normalized);
        if (gh) {
          addPr({
            key: normalized,
            label: pullRequestLabel(gh.repo, gh.number),
            url: gh.url,
            title: gh.title,
            state: gh.state,
            isDraft: gh.isDraft,
            githubPr: gh,
          });
          return;
        }
        const parsed = parseGithubPrUrl(rawUrl);
        if (parsed) {
          addPr({
            key: normalizePrUrl(parsed.url),
            label: pullRequestLabel(parsed.repo, parsed.number),
            url: parsed.url,
          });
        } else if (fallbackRepo && fallbackNumber) {
          addPr({
            key: normalized,
            label: pullRequestLabel(fallbackRepo, fallbackNumber),
            url: rawUrl,
          });
        }
      };

      for (const jiraPr of issuesByKey.get(key)?.pullRequests ?? []) {
        const mapped = jiraPrToLinkedPr(jiraPr);
        const gh = githubByUrl.get(mapped.key);
        if (gh) {
          addPr({
            key: mapped.key,
            label: pullRequestLabel(gh.repo, gh.number),
            url: gh.url,
            title: gh.title,
            state: gh.state,
            isDraft: gh.isDraft,
            githubPr: gh,
          });
        } else {
          addPr(mapped);
        }
      }

      for (const pr of searchedPrsByKey[key] ?? []) {
        const normalized = normalizePrUrl(pr.url);
        addPr({
          key: normalized,
          label: pullRequestLabel(pr.repo, pr.number),
          url: pr.url,
          title: pr.title,
          state: pr.state,
          isDraft: pr.isDraft,
          githubPr: pr,
        });
      }

      for (const pr of githubPrs) {
        if (textMentionsTicket(pr.title, key) || textMentionsTicket(pr.headRefName, key)) {
          const normalized = normalizePrUrl(pr.url);
          addPr({
            key: normalized,
            label: pullRequestLabel(pr.repo, pr.number),
            url: pr.url,
            title: pr.title,
            state: pr.state,
            isDraft: pr.isDraft,
            githubPr: pr,
          });
        }
      }

      for (const workspace of orcaWorkspaces) {
        if (
          textMentionsTicket(workspace.displayName, key) ||
          textMentionsTicket(workspace.branch, key) ||
          textMentionsTicket(workspace.path, key)
        ) {
          for (const linked of workspace.linkedPrs ?? []) {
            addFromUrl(linked.url, linked.repo, linked.number);
          }
        }
      }

      for (const task of tasks) {
        if (
          task.jiraTickets.some(
            (ticket) => ticket.trim().toLowerCase() === key.toLowerCase(),
          )
        ) {
          for (const url of task.prs) {
            addFromUrl(url);
          }
        }
      }

      if (byUrl.size > 0) {
        map.set(key, [...byUrl.values()]);
      }
    }

    return map;
  }, [assigned, reported, allIssueKeys, githubPrs, searchedPrsByKey, orcaWorkspaces, tasks]);

  const projects = useMemo(
    () =>
      [...new Set([...assigned, ...reported].map((issue) => issue.project))]
        .filter(Boolean)
        .sort(),
    [assigned, reported],
  );

  const issueTypes = useMemo(
    () =>
      [...new Set(currentTabIssues.map((issue) => issue.type))]
        .filter(Boolean)
        .sort(),
    [currentTabIssues],
  );

  const term = search.trim().toLowerCase();

  const filteredIssues = useMemo(() => {
    const list = currentTabIssues.filter((issue) => {
      if (project && issue.project !== project) return false;
      if (issueType && issue.type !== issueType) return false;
      if (!term) return true;
      return (
        issue.key.toLowerCase().includes(term) ||
        issue.summary.toLowerCase().includes(term) ||
        issue.status.toLowerCase().includes(term) ||
        issue.type.toLowerCase().includes(term) ||
        issue.priority.toLowerCase().includes(term) ||
        issue.project.toLowerCase().includes(term) ||
        issue.assignee.toLowerCase().includes(term) ||
        issue.reporter.toLowerCase().includes(term)
      );
    });

    return [...list].sort((a, b) => {
      const doneDiff =
        Number(a.statusCategory === 'done') - Number(b.statusCategory === 'done');
      return doneDiff !== 0 ? doneDiff : b.updated.localeCompare(a.updated);
    });
  }, [currentTabIssues, project, issueType, term]);

  const shouldGroupIssues = !term && !issueType;

  const groupedIssues = useMemo(() => {
    if (!shouldGroupIssues) return null;
    const inProgress = filteredIssues.filter(
      (issue) => issue.statusCategory === 'indeterminate',
    );
    const todo = filteredIssues.filter(
      (issue) =>
        issue.statusCategory !== 'indeterminate' && issue.statusCategory !== 'done',
    );
    const done = filteredIssues.filter((issue) => issue.statusCategory === 'done');
    const sections: {
      id: string;
      title: string;
      tone?: 'accent' | 'muted';
      items: JiraIssue[];
    }[] = [];
    if (inProgress.length > 0) {
      sections.push({
        id: 'in_progress',
        title: t('In progress', 'En progreso'),
        tone: 'accent',
        items: inProgress,
      });
    }
    if (todo.length > 0) {
      sections.push({
        id: 'todo',
        title: t('To do', 'Por hacer'),
        items: todo,
      });
    }
    if (done.length > 0) {
      sections.push({
        id: 'done',
        title: t('Closed', 'Cerrados'),
        tone: 'muted',
        items: done,
      });
    }
    return sections;
  }, [shouldGroupIssues, filteredIssues, t]);

  const orderedVisibleIssues = useMemo(() => {
    if (!groupedIssues) return filteredIssues;
    return groupedIssues.flatMap((section) => section.items);
  }, [groupedIssues, filteredIssues]);

  // Keyboard navigation in Jira hub (when no drawer or modal is open)
  useEffect(() => {
    if (detailKey || moveIssue) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) {
        if (event.key === 'Escape' && document.activeElement === searchRef.current) {
          if (search) setSearch('');
          searchRef.current?.blur();
        }
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        void loadStatus(true);
        void loadOverview(true);
        void loadLinkedPrSources();
        void loadGithubKeyPrs();
        return;
      }
      if (orderedVisibleIssues.length === 0) return;

      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        setFocusedKey((current) => {
          const idx = orderedVisibleIssues.findIndex((item) => item.key === current);
          const next = idx < 0 ? 0 : Math.min(orderedVisibleIssues.length - 1, idx + 1);
          const key = orderedVisibleIssues[next]?.key ?? null;
          if (key) {
            document
              .querySelector(`[data-issue-key="${CSS.escape(key)}"]`)
              ?.scrollIntoView({ block: 'nearest' });
          }
          return key;
        });
      } else if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        setFocusedKey((current) => {
          const idx = orderedVisibleIssues.findIndex((item) => item.key === current);
          const next = idx <= 0 ? 0 : idx - 1;
          const key = orderedVisibleIssues[next]?.key ?? null;
          if (key) {
            document
              .querySelector(`[data-issue-key="${CSS.escape(key)}"]`)
              ?.scrollIntoView({ block: 'nearest' });
          }
          return key;
        });
      } else if (event.key === 'Enter' && focusedKey) {
        const match = orderedVisibleIssues.find((item) => item.key === focusedKey);
        if (match) {
          event.preventDefault();
          setDetailKey(match.key);
        }
      } else if ((event.key === 'm' || event.key === 'M') && focusedKey) {
        const match = orderedVisibleIssues.find((item) => item.key === focusedKey);
        if (match) {
          event.preventDefault();
          setMoveIssue(match);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    detailKey,
    moveIssue,
    orderedVisibleIssues,
    focusedKey,
    search,
    loadStatus,
    loadOverview,
    loadLinkedPrSources,
    loadGithubKeyPrs,
  ]);

  const handleMoved = (key: string, transition: JiraTransition) => {
    setMoveIssue(null);
    ui.toast(
      t('{key} moved to {target}', '{key} movido a {target}', {
        key,
        target: transition.to.name,
      }),
      'ok',
    );
    void loadOverview(true);
  };

  if (!statusLoading && status && !status.configured) {
    return <SetupHelp error={status.error} />;
  }

  const switchTab = (nextTab: Tab) => {
    setTab(nextTab);
    setIssueType('');
    setFocusedKey(null);
  };

  const hasActiveFilters = Boolean(term) || Boolean(project) || Boolean(issueType);

  const clearAllFilters = () => {
    setSearch('');
    setProject('');
    setIssueType('');
  };

  const openPrInGit = useCallback(
    (pr: LinkedPr) => {
      const target = toReviewTarget(pr);
      if (!target) {
        window.open(pr.url, '_blank', 'noopener,noreferrer');
        return;
      }
      storeReview(target);
      navigate('/github');
    },
    [navigate],
  );

  const toggleShowClosed = () => {
    const next = !showClosed;
    setShowClosed(next);
    const cached = readQueryCache<JiraOverview>(
      jiraCacheKey('overview', accountId, next),
    );
    if (cached) {
      setOverview(cached.data);
      setLastUpdated(new Date(cached.updatedAt));
    }
  };

  return (
    <div className="git-hub jira-hub">
      <div className="jira-toolbar">
        <div className="jira-toolbar-main">
          <div
            className="git-segmented"
            role="tablist"
            aria-label={t('Jira views', 'Vistas de Jira')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'assigned'}
              className={`git-segmented-btn${tab === 'assigned' ? ' is-active' : ''}`}
              onClick={() => switchTab('assigned')}
            >
              <Icon name="user" width={14} height={14} />
              <span>{t('Assigned', 'Asignadas')}</span>
              <span className="git-segmented-count">{assigned.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'reported'}
              className={`git-segmented-btn${tab === 'reported' ? ' is-active' : ''}`}
              onClick={() => switchTab('reported')}
            >
              <Icon name="file" width={13} height={13} />
              <span>{t('Reported', 'Informadas')}</span>
              <span className="git-segmented-count">{reported.length}</span>
            </button>
          </div>

          <div className="git-search-wrap jira-search-wrap">
            <Icon name="search" width={14} height={14} />
            <input
              ref={searchRef}
              type="search"
              placeholder={t(
                'Filter tickets by key, summary, status, type, person…',
                'Filtrar tickets por clave, título, estado, tipo, persona…',
              )}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search ? (
              <button
                type="button"
                className="git-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear search', 'Limpiar búsqueda')}
              >
                <Icon name="x" width={12} height={12} />
              </button>
            ) : (
              <kbd className="git-search-kbd">/</kbd>
            )}
          </div>

          {projects.length > 1 && (
            <select
              className="git-select jira-toolbar-select"
              value={project}
              onChange={(event) => setProject(event.target.value)}
              aria-label={t('Filter by project', 'Filtrar por proyecto')}
            >
              <option value="">{t('All projects', 'Todos los proyectos')}</option>
              {projects.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          )}

          {issueTypes.length > 1 && (
            <select
              className="git-select jira-toolbar-select"
              value={issueType}
              onChange={(event) => setIssueType(event.target.value)}
              aria-label={t('Filter by type', 'Filtrar por tipo')}
            >
              <option value="">{t('All types', 'Todos los tipos')}</option>
              {issueTypes.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            className={`jira-closed-toggle${showClosed ? ' is-active' : ''}`}
            aria-pressed={showClosed}
            onClick={toggleShowClosed}
            title={
              showClosed
                ? t('Hide closed tickets', 'Ocultar tickets cerrados')
                : t('Show closed tickets', 'Mostrar tickets cerrados')
            }
          >
            <Icon name="check-circle" width={13} height={13} />
            <span>{t('Closed', 'Cerrados')}</span>
          </button>

          <div className="git-topbar-right">
            {lastUpdated && (
              <span className="git-updated-at mono">
                {loading
                  ? t('syncing…', 'sincronizando…')
                  : lastUpdated.toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
              </span>
            )}

            <button
              type="button"
              className={`btn git-refresh-btn${loading ? ' is-spinning' : ''}`}
              onClick={() => {
                void loadStatus(true);
                void loadOverview(true);
                void loadLinkedPrSources();
                void loadGithubKeyPrs();
              }}
              disabled={loading}
              title={t('Refresh Jira data (R)', 'Actualizar datos de Jira (R)')}
            >
              <Icon name="refresh" width={13} height={13} />
              <span>{t('Refresh', 'Actualizar')}</span>
            </button>
          </div>
        </div>
      </div>

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ??
            t('Could not authenticate with Jira.', 'No se pudo autenticar con Jira.')}
          <span className="alert-hint">
            {t(
              'Check the URL, email, and token. Retrying automatically every 30 seconds.',
              'Comprueba la URL, el correo y el token. Se reintentará automáticamente cada 30 segundos.',
            )}
          </span>
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      <div className="git-content-area">
        {overview?.errors[tab] && (
          <div className="alert alert-tight">{overview.errors[tab]}</div>
        )}

        {loading && currentTabIssues.length === 0 ? (
          <div className="git-surface git-skeleton-surface">
            <Skeleton lines={4} height={22} />
          </div>
        ) : orderedVisibleIssues.length === 0 ? (
          <EmptyState
            icon="jira"
            title={
              hasActiveFilters
                ? t('No matching tickets', 'No hay tickets coincidentes')
                : tab === 'assigned'
                  ? t('All caught up', 'Todo al día')
                  : t('No open reported tickets', 'No tienes tickets informados abiertos')
            }
            description={
              hasActiveFilters
                ? t(
                    'Try clearing your search or switching to another filter.',
                    'Prueba limpiar la búsqueda o cambiar a otro filtro.',
                  )
                : tab === 'assigned'
                  ? t(
                      'You have no open assigned issues right now.',
                      'No tienes incidencias asignadas abiertas en este momento.',
                    )
                  : t(
                      'Issues you report that are still open will appear here.',
                      'Las incidencias que informes y sigan abiertas aparecerán aquí.',
                    )
            }
            action={
              hasActiveFilters ? (
                <button type="button" className="btn" onClick={clearAllFilters}>
                  {t('Reset filters', 'Restablecer filtros')}
                </button>
              ) : undefined
            }
          />
        ) : groupedIssues ? (
          <div className="git-pr-sections">
            {groupedIssues.map((section) => (
              <section key={section.id} className="git-pr-section">
                <div className="git-section-head">
                  <span
                    className={`git-section-title${section.tone ? ` tone-${section.tone}` : ''}`}
                  >
                    {section.title}
                  </span>
                  <span className="git-section-count mono">{section.items.length}</span>
                </div>
                <div className="git-surface" role="list">
                  {section.items.map((issue) => (
                    <JiraIssueCard
                      key={issue.key}
                      issue={issue}
                      tab={tab}
                      linkedPrs={prsByIssueKey.get(issue.key) ?? []}
                      focused={focusedKey === issue.key}
                      onFocus={() => setFocusedKey(issue.key)}
                      onOpen={() => setDetailKey(issue.key)}
                      onMove={() => setMoveIssue(issue)}
                      onOpenPr={openPrInGit}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="git-surface" role="list">
            {filteredIssues.map((issue) => (
              <JiraIssueCard
                key={issue.key}
                issue={issue}
                tab={tab}
                linkedPrs={prsByIssueKey.get(issue.key) ?? []}
                focused={focusedKey === issue.key}
                onFocus={() => setFocusedKey(issue.key)}
                onOpen={() => setDetailKey(issue.key)}
                onMove={() => setMoveIssue(issue)}
                onOpenPr={openPrInGit}
              />
            ))}
          </div>
        )}

        {orderedVisibleIssues.length > 0 && (
          <div className="jira-footer-bar">
            <div className="git-footer-hints">
              <span>
                <kbd className="kbd">J</kbd> / <kbd className="kbd">K</kbd>{' '}
                {t('navigate', 'navegar')}
              </span>
              <span>
                <kbd className="kbd">Enter</kbd> {t('open ticket', 'abrir ticket')}
              </span>
              <span>
                <kbd className="kbd">M</kbd> {t('move status', 'cambiar estado')}
              </span>
              <span>
                <kbd className="kbd">/</kbd> {t('search', 'buscar')}
              </span>
              <span>
                <kbd className="kbd">R</kbd> {t('refresh', 'actualizar')}
              </span>
            </div>
            {status?.projects.length ? (
              <span className="jira-footer-projects mono">
                {t('Projects:', 'Proyectos:')} {status.projects.join(', ')}
              </span>
            ) : null}
          </div>
        )}
      </div>

      {detailKey && (
        <IssueDetailPanel
          issueKey={detailKey}
          accountId={accountId}
          linkedPrs={prsByIssueKey.get(detailKey)}
          onClose={closeDetail}
          onUpdated={() => {
            void loadOverview(true);
          }}
        />
      )}

      {moveIssue && (
        <MoveDialog
          issue={moveIssue}
          accountId={accountId}
          onClose={() => setMoveIssue(null)}
          onMoved={handleMoved}
        />
      )}
    </div>
  );
}
