import { useEffect, useMemo, useState, type FormEvent, type MouseEvent } from 'react';
import { AccountSelect, useIntegrationAccounts } from '../accounts';
import { PageHeader } from '../components';
import { MarkdownPreview } from '../lib/markdown';
import { readQueryCache, writeQueryCache } from '../lib/queryCache';
import {
  api,
  formatAge,
  type JiraIssue,
  type JiraIssueDetail,
  type JiraOverview,
  type JiraStatus,
  type JiraTransition,
} from '../lib/api';

type Tab = 'assigned' | 'reported';

const HIGH_PRIORITIES = new Set(['Highest', 'High', 'Blocker', 'Critical']);

function jiraCacheKey(kind: 'status' | 'overview', account: number | null): string {
  return `jira:${kind}:${account ?? 'default'}`;
}

function statusTone(issue: JiraIssue): string {
  if (issue.statusCategory === 'done') return 'ok';
  if (issue.statusCategory === 'indeterminate') return 'warn';
  return 'neutral';
}

function priorityTone(priority: string): string {
  if (HIGH_PRIORITIES.has(priority)) return 'bad';
  if (priority === 'Medium') return 'warn';
  return 'neutral';
}

function categoryTone(category: string): string {
  if (category === 'done') return 'ok';
  if (category === 'indeterminate') return 'warn';
  return 'neutral';
}

function isOverdue(issue: JiraIssue): boolean {
  if (!issue.due || issue.statusCategory === 'done') return false;
  return new Date(`${issue.due}T23:59:59`).getTime() < Date.now();
}

function timeAgo(value: string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - timestamp) / 1000)));
}

function ticketMarkdown(detail: JiraIssueDetail): string {
  const title = `# ${detail.key}: ${detail.summary}`;
  const description = detail.description?.trim();
  return description ? `${title}\n\n${description}\n` : `${title}\n`;
}

export function IssueDetailPanel({
  issueKey,
  accountId,
  onClose,
  onUpdated,
}: {
  issueKey: string;
  accountId: number | null;
  onClose: () => void;
  onUpdated: (detail: JiraIssueDetail) => void;
}) {
  const [detail, setDetail] = useState<JiraIssueDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [assigneeId, setAssigneeId] = useState('');
  const [estimate, setEstimate] = useState('');
  const [sprintId, setSprintId] = useState('');
  const [editingDescription, setEditingDescription] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [savingDescription, setSavingDescription] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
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
        setError(err instanceof Error ? err.message : 'Could not load the ticket');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [issueKey, accountId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !moveOpen &&
        !saving &&
        !savingDescription &&
        !sendingComment
      ) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moveOpen, saving, savingDescription, sendingComment, onClose]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const estimateValue = detail?.estimate === null || detail?.estimate === undefined ? '' : String(detail.estimate);
  const changed = Boolean(
    detail &&
      ((detail.editable.assignee && assigneeId !== (detail.assigneeId ?? '')) ||
        (detail.editable.estimate && estimate.trim() !== estimateValue) ||
        (detail.editable.sprint && sprintId !== (detail.sprint?.id ?? ''))),
  );

  const copyMarkdown = async () => {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(ticketMarkdown(detail));
      setNotice('Copied as Markdown');
    } catch {
      setNotice('Could not copy to clipboard');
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
          setError('Estimate must be a number.');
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
      setNotice('Saved');
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the ticket');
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
      setNotice('Description saved');
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the description');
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
      setNotice('Comment added');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the comment');
    } finally {
      setSendingComment(false);
    }
  };

  return (
    <div
      className="drawer-backdrop"
      onClick={() => {
        if (!saving && !savingDescription && !sendingComment) onClose();
      }}
    >
      <aside
        className="drawer jira-detail-drawer"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="drawer-head">
          <div>
            <h2 className="mono">{issueKey}</h2>
            {detail && <p className="muted">{detail.summary}</p>}
          </div>
          <div className="jira-detail-head-actions">
            {notice && <span className="scratchpad-status">{notice}</span>}
            {detail && (
              <button
                className={`badge badge-${statusTone(detail)} status-button`}
                type="button"
                onClick={() => setMoveOpen(true)}
                title="Change ticket status"
              >
                {detail.status} <span aria-hidden="true">▾</span>
              </button>
            )}
            {detail && (
              <button
                className="icon-btn"
                type="button"
                title="Copy the ticket as Markdown"
                aria-label="Copy the ticket as Markdown"
                onClick={() => void copyMarkdown()}
              >
                ⧉
              </button>
            )}
            {detail && (
              <a className="icon-link" href={detail.url} target="_blank" rel="noreferrer" aria-label="Open in Jira">
                ↗
              </a>
            )}
            <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
        </header>

        <div className="jira-detail-body">
          {error && <div className="alert">{error}</div>}
          {loading ? (
            <p className="connection-empty">Loading ticket…</p>
          ) : detail ? (
            <>
              <div className="jira-detail-meta">
                <div><span className="muted">Type</span><strong>{detail.type}</strong></div>
                <div><span className="muted">Priority</span><strong>{detail.priority}</strong></div>
                <div><span className="muted">Project</span><strong>{detail.project}</strong></div>
                <div><span className="muted">Reporter</span><strong>{detail.reporter}</strong></div>
                <div><span className="muted">Created</span><strong>{detail.created ? timeAgo(detail.created) : '—'}</strong></div>
                <div><span className="muted">Updated</span><strong>{detail.updated ? timeAgo(detail.updated) : '—'}</strong></div>
              </div>

              <section className="jira-detail-section">
                <div className="jira-detail-section-head">
                  <h3>Planning</h3>
                  <button
                    className="btn btn-primary btn-sm"
                    type="button"
                    disabled={!changed || saving}
                    onClick={() => void save()}
                  >
                    {saving ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
                <div className="jira-detail-form">
                  <label className="field">
                    <span>Assignee</span>
                    <select
                      value={assigneeId}
                      disabled={!detail.editable.assignee || saving}
                      onChange={(event) => setAssigneeId(event.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {detail.assignees.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.name}
                          {user.email ? ` · ${user.email}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Sprint</span>
                    <select
                      value={sprintId}
                      disabled={!detail.editable.sprint || saving}
                      onChange={(event) => setSprintId(event.target.value)}
                    >
                      <option value="">No sprint</option>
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
                        ? 'Story points'
                        : detail.estimateKind === 'time'
                          ? 'Original estimate'
                          : 'Estimate'}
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
                      <p className="muted">No estimate field configured.</p>
                    )}
                  </label>
                </div>
              </section>

              <section className="jira-detail-section">
                <div className="jira-detail-section-head">
                  <h3>Description</h3>
                  {!editingDescription && (
                    <button className="link-btn" type="button" onClick={startDescriptionEdit}>
                      Edit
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
                      placeholder="Ticket description (Markdown)"
                      onChange={(event) => setDescriptionDraft(event.target.value)}
                    />
                    <div className="jira-detail-actions">
                      <button
                        className="btn btn-sm"
                        type="button"
                        disabled={savingDescription}
                        onClick={() => setEditingDescription(false)}
                      >
                        Cancel
                      </button>
                      <button
                        className="btn btn-sm btn-primary"
                        type="button"
                        disabled={savingDescription}
                        onClick={() => void saveDescription()}
                      >
                        {savingDescription ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </>
                ) : detail.description ? (
                  <MarkdownPreview content={detail.description} />
                ) : (
                  <p className="muted">No description.</p>
                )}
              </section>

              <section className="jira-detail-section">
                <h3>Comments ({detail.comments.length})</h3>
                {detail.comments.length === 0 ? (
                  <p className="muted">No comments.</p>
                ) : (
                  <div className="jira-comments">
                    {detail.comments.map((comment) => (
                      <article className="jira-comment" key={comment.id}>
                        <header>
                          <strong>{comment.author}</strong>
                          <span className="muted mono" title={comment.created}>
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
                    placeholder="Write a comment… (Markdown)"
                    onChange={(event) => setCommentDraft(event.target.value)}
                  />
                  <div className="jira-detail-actions">
                    <button
                      className="btn btn-sm btn-primary"
                      type="button"
                      disabled={sendingComment || !commentDraft.trim()}
                      onClick={() => void sendComment()}
                    >
                      {sendingComment ? 'Sending…' : 'Comment'}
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
              setNotice(`Moved to ${transition.to.name}`);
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
                      : 'Could not refresh the ticket',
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
        setError(err instanceof Error ? err.message : 'Could not load transitions');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [issue.key, accountId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !moving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moving, onClose]);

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
      setError(err instanceof Error ? err.message : 'Could not move the issue');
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
        aria-label={`Move ${issue.key}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="move-dialog-head">
          <div className="move-dialog-title">
            <span className="mono strong">{issue.key}</span>
            <span className="muted">{issue.summary}</span>
          </div>
          <span className={`badge badge-${statusTone(issue)}`}>{issue.status}</span>
        </header>

        <div className="move-dialog-body">
          {error && <div className="alert alert-tight">{error}</div>}
          {loading ? (
            <p className="muted">Loading transitions…</p>
          ) : selected ? (
            <form className="move-form" onSubmit={submit}>
              <p className="muted">
                Move to <strong>{selected.to.name}</strong>
              </p>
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
                      <option value="">Select…</option>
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
                  Back
                </button>
                <button className="btn btn-primary" type="submit" disabled={Boolean(moving)}>
                  {moving ? 'Moving…' : `Move to ${selected.to.name}`}
                </button>
              </div>
            </form>
          ) : transitions && transitions.length > 0 ? (
            <div className="move-list">
              {transitions.map((transition) => (
                <button
                  key={transition.id}
                  className="move-option"
                  type="button"
                  onClick={() => choose(transition)}
                  disabled={Boolean(moving)}
                >
                  <span className="move-option-text">
                    <strong>{transition.name}</strong>
                    <small>{transition.to.name}</small>
                  </span>
                  <span className={`badge badge-${categoryTone(transition.to.category)}`}>
                    {transition.to.name}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            !error && <p className="muted">No transitions available.</p>
          )}
        </div>

        {!selected && (
          <footer className="move-dialog-footer">
            <span className="muted">Transitions come from the Jira workflow.</span>
            <button className="btn" type="button" onClick={onClose} disabled={Boolean(moving)}>
              Cancel
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}

function SetupHelp({ error }: { error?: string }) {
  return (
    <>
      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Jira is not configured</h2>
          <p>Read-only except for moving issues between states. Credentials stay in the backend.</p>
        </div>
        <p className="muted-block">
          Open <strong>Settings → Integrations</strong>, add a Jira account, and fill
          the base URL, email, token, API version, and optional project/JQL/field IDs there.
        </p>
        <p className="muted-block">
          Generate the token at Atlassian Account → Security → API tokens. After saving it,
          reload this page.
        </p>
      </section>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

export default function Jira() {
  const { accounts, accountId, setAccountId } = useIntegrationAccounts('jira', 'xj-jira-account');
  const initialStatus = readQueryCache<JiraStatus>(
    jiraCacheKey('status', accountId),
  );
  const initialOverview = readQueryCache<JiraOverview>(
    jiraCacheKey('overview', accountId),
  );
  const [status, setStatus] = useState<JiraStatus | null>(
    initialStatus?.data ?? null,
  );
  const [statusLoading, setStatusLoading] = useState(!initialStatus);
  const [overview, setOverview] = useState<JiraOverview | null>(
    initialOverview?.data ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('assigned');
  const [project, setProject] = useState('');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(
    initialOverview ? new Date(initialOverview.updatedAt) : null,
  );
  const [moveIssue, setMoveIssue] = useState<JiraIssue | null>(null);
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!moveNotice) return;
    const timer = window.setTimeout(() => setMoveNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [moveNotice]);

  const loadStatus = async (silent = false) => {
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
        error: err instanceof Error ? err.message : 'Could not query Jira',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  };

  const loadOverview = async (force = false) => {
    if (!status?.reachable) return;
    const key = jiraCacheKey('overview', accountId);
    const cached = readQueryCache<JiraOverview>(key);
    if (!force && cached && Date.now() - cached.updatedAt < 10_000) {
      setOverview(cached.data);
      setLastUpdated(new Date(cached.updatedAt));
      return;
    }
    setLoading(true);
    try {
      const data = await api.jira.overview(accountId ?? undefined);
      setOverview(data);
      writeQueryCache(key, data);
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read Jira');
      void loadStatus(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const cached = readQueryCache<JiraStatus>(
      jiraCacheKey('status', accountId),
    );
    void loadStatus(Boolean(cached));
  }, [accountId]);

  useEffect(() => {
    setProject('');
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
  }, [status?.reachable, accountId]);

  useEffect(() => {
    if (!status?.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadOverview();
    }, 60_000);
    return () => clearInterval(timer);
  }, [status?.reachable, status?.name, accountId]);

  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [status?.configured, status?.reachable, accountId]);

  const issues = tab === 'assigned' ? (overview?.assigned ?? []) : (overview?.reported ?? []);
  const allIssues = [...(overview?.assigned ?? []), ...(overview?.reported ?? [])];
  const projects = useMemo(
    () => [...new Set(allIssues.map((issue) => issue.project))].sort(),
    [overview],
  );

  const term = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      issues.filter(
        (issue) =>
          (!project || issue.project === project) &&
          (!term ||
            issue.key.toLowerCase().includes(term) ||
            issue.summary.toLowerCase().includes(term) ||
            issue.status.toLowerCase().includes(term) ||
            issue.type.toLowerCase().includes(term) ||
            issue.assignee.toLowerCase().includes(term)),
      ),
    [issues, project, term],
  );

  const openDetail = (event: MouseEvent<HTMLAnchorElement>, issue: JiraIssue) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setDetailKey(issue.key);
  };

  const handleMoved = (key: string, transition: JiraTransition) => {
    setMoveIssue(null);
    setMoveNotice(`${key} moved to ${transition.to.name}`);
    void loadOverview(true);
  };

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="jira"
          title="Jira"
          subtitle="Your assigned and reported issues."
          actions={
            <>
              <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />
              <span className="pill pill-bad">no credentials</span>
            </>
          }
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        icon="jira"
        title="Jira"
        subtitle={
          status?.reachable
            ? `${status.name ?? '—'} · ${status.baseUrl ?? ''}`
            : 'Connecting to Jira…'
        }
        actions={
          <>
            <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />
            {moveNotice && <span className="scratchpad-status">{moveNotice}</span>}
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading ? 'updating…' : `updated ${lastUpdated.toLocaleTimeString('en-US')}`}
              </span>
            )}
            <button
              className="btn"
              type="button"
              onClick={() => {
                void loadStatus(true);
                void loadOverview(true);
              }}
              disabled={loading}
            >
              Refresh
            </button>
            <span className={`pill ${status?.reachable ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading ? 'connecting' : status?.reachable ? 'connected' : 'disconnected'}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? 'Could not authenticate with Jira.'}
          <span className="alert-hint">
            Check the URL, email, and token. Retrying automatically every 30 seconds.
          </span>
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      <div className="toolbar">
        <div className="toolbar-group">
          {projects.length > 0 && (
            <label className="field">
              <span>Project</span>
              <select value={project} onChange={(event) => setProject(event.target.value)}>
                <option value="">all</option>
                {projects.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field grow">
            <span>Search</span>
            <input
              type="search"
              placeholder="key, title, status, assignee…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="tabs">
        {(['assigned', 'reported'] as Tab[]).map((item) => (
          <button
            key={item}
            className={`tab${tab === item ? ' is-active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'assigned' ? 'Assigned' : 'Reported'}
            <span className="tab-count">
              {item === 'assigned'
                ? (overview?.assigned.length ?? 0)
                : (overview?.reported.length ?? 0)}
            </span>
          </button>
        ))}
      </div>

      <div className="table-wrap">
        {overview?.errors[tab] && <div className="alert alert-tight">{overview.errors[tab]}</div>}
        <table className="table">
          <thead>
            <tr>
              <th>Ticket</th>
              <th>Type</th>
              <th>Status</th>
              <th>Priority</th>
              <th>Project</th>
              {tab === 'reported' && <th>Assignee</th>}
              <th className="num">Updated</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((issue) => (
              <tr key={issue.key}>
                <td>
                  <div className="cell-stack">
                    <span>
                      <a
                        className="row-link mono strong jira-title"
                        href={issue.url}
                        onClick={(event) => openDetail(event, issue)}
                      >
                        {issue.key}
                      </a>
                      {isOverdue(issue) && <span className="badge badge-bad draft-badge">overdue</span>}
                    </span>
                    <a
                      className="sub jira-title"
                      href={issue.url}
                      title={issue.summary}
                      onClick={(event) => openDetail(event, issue)}
                    >
                      {issue.summary}
                    </a>
                  </div>
                </td>
                <td className="dim">{issue.type}</td>
                <td>
                  <button
                    className={`badge badge-${statusTone(issue)} status-button`}
                    type="button"
                    title="Move issue"
                    onClick={() => setMoveIssue(issue)}
                  >
                    {issue.status} <span aria-hidden="true">▾</span>
                  </button>
                </td>
                <td>
                  <span className={`badge badge-${priorityTone(issue.priority)}`}>{issue.priority}</span>
                </td>
                <td className="mono dim">{issue.project}</td>
                {tab === 'reported' && <td className="dim">{issue.assignee}</td>}
                <td className="num mono dim">
                  {formatAge(Math.max(0, (Date.now() - new Date(issue.updated).getTime()) / 1000))}
                </td>
                <td className="actions-cell">
                  <div className="jira-row-actions">
                    <button
                      className="link-btn"
                      type="button"
                      onClick={() => setDetailKey(issue.key)}
                    >
                      Open
                    </button>
                    <a className="icon-link" href={issue.url} target="_blank" rel="noreferrer" aria-label="Open in Jira">
                      ↗
                    </a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <p className="table-empty">
            {loading
              ? 'Loading issues…'
              : tab === 'assigned'
                ? 'You have no open assigned issues. 🎉'
                : 'No open reported issues.'}
          </p>
        )}
      </div>

      {detailKey && (
        <IssueDetailPanel
          issueKey={detailKey}
          accountId={accountId}
          onClose={() => setDetailKey(null)}
          onUpdated={(detail) => {
            setMoveNotice(`${detail.key} updated`);
            void loadOverview(true);
          }}
        />
      )}

      <p className="terminal-hint">
        Read-only except for status transitions, estimate, sprint, and assignee.
        {status?.projects.length ? ` Configured projects: ${status.projects.join(', ')}.` : ''}
      </p>

      {moveIssue && (
        <MoveDialog
          issue={moveIssue}
          accountId={accountId}
          onClose={() => setMoveIssue(null)}
          onMoved={handleMoved}
        />
      )}
    </>
  );
}
