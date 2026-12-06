import { useEffect, useMemo, useState, type FormEvent, type MouseEvent } from 'react';
import { useIntegrationAccounts } from '../accounts';
import { PageHeader } from '../components';
import { MarkdownPreview } from '../lib/markdown';
import { readQueryCache, writeQueryCache } from '../lib/queryCache';
import { useI18n, type I18nContextValue } from '../lib/i18n';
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
  const { t } = useI18n();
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
        setError(err instanceof Error ? err.message : t('Could not load the ticket', 'No se pudo cargar el ticket'));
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
      setNotice(t('Copied as Markdown', 'Copiado como Markdown'));
    } catch {
      setNotice(t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'));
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
      setNotice(t('Saved', 'Guardado'));
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not update the ticket', 'No se pudo actualizar el ticket'));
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
      setNotice(t('Description saved', 'Descripción guardada'));
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not save the description', 'No se pudo guardar la descripción'));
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
      setNotice(t('Comment added', 'Comentario añadido'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not add the comment', 'No se pudo añadir el comentario'));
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
                title={t('Change ticket status', 'Cambiar el estado del ticket')}
              >
                {detail.status} <span aria-hidden="true">▾</span>
              </button>
            )}
            {detail && (
              <button
                className="icon-btn"
                type="button"
                title={t('Copy the ticket as Markdown', 'Copiar el ticket como Markdown')}
                aria-label={t('Copy the ticket as Markdown', 'Copiar el ticket como Markdown')}
                onClick={() => void copyMarkdown()}
              >
                ⧉
              </button>
            )}
            {detail && (
              <a className="icon-link" href={detail.url} target="_blank" rel="noreferrer" aria-label={t('Open in Jira', 'Abrir en Jira')}>
                ↗
              </a>
            )}
            <button className="icon-btn" type="button" onClick={onClose} aria-label={t('Close', 'Cerrar')}>
              ✕
            </button>
          </div>
        </header>

        <div className="jira-detail-body">
          {error && <div className="alert">{error}</div>}
          {loading ? (
            <p className="connection-empty">{t('Loading ticket…', 'Cargando ticket…')}</p>
          ) : detail ? (
            <>
              <div className="jira-detail-meta">
                <div><span className="muted">{t('Type', 'Tipo')}</span><strong>{detail.type}</strong></div>
                <div><span className="muted">{t('Priority', 'Prioridad')}</span><strong>{detail.priority}</strong></div>
                <div><span className="muted">{t('Project', 'Proyecto')}</span><strong>{detail.project}</strong></div>
                <div><span className="muted">{t('Reporter', 'Informador')}</span><strong>{detail.reporter}</strong></div>
                <div><span className="muted">{t('Created', 'Creado')}</span><strong>{detail.created ? timeAgo(detail.created) : '—'}</strong></div>
                <div><span className="muted">{t('Updated', 'Actualizado')}</span><strong>{detail.updated ? timeAgo(detail.updated) : '—'}</strong></div>
              </div>

              <section className="jira-detail-section">
                <div className="jira-detail-section-head">
                  <h3>{t('Planning', 'Planificación')}</h3>
                  <button
                    className="btn btn-primary btn-sm"
                    type="button"
                    disabled={!changed || saving}
                    onClick={() => void save()}
                  >
                    {saving ? t('Saving…', 'Guardando…') : t('Save changes', 'Guardar cambios')}
                  </button>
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
                      <p className="muted">{t('No estimate field configured.', 'No hay un campo de estimación configurado.')}</p>
                    )}
                  </label>
                </div>
              </section>

              <section className="jira-detail-section">
                <div className="jira-detail-section-head">
                  <h3>{t('Description', 'Descripción')}</h3>
                  {!editingDescription && (
                    <button className="link-btn" type="button" onClick={startDescriptionEdit}>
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
                    />
                    <div className="jira-detail-actions">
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
                  <p className="muted">{t('No description.', 'Sin descripción.')}</p>
                )}
              </section>

              <section className="jira-detail-section">
                <h3>{t('Comments ({count})', 'Comentarios ({count})', { count: detail.comments.length })}</h3>
                {detail.comments.length === 0 ? (
                  <p className="muted">{t('No comments.', 'Sin comentarios.')}</p>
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
                    placeholder={t('Write a comment… (Markdown)', 'Escribe un comentario… (Markdown)')}
                    onChange={(event) => setCommentDraft(event.target.value)}
                  />
                  <div className="jira-detail-actions">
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
              setNotice(
                t('Moved to {target}', 'Movido a {target}', { target: transition.to.name }),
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
        setError(err instanceof Error ? err.message : t('Could not load transitions', 'No se pudieron cargar las transiciones'));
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
      setError(err instanceof Error ? err.message : t('Could not move the issue', 'No se pudo mover la incidencia'));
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
            <span className="muted">{issue.summary}</span>
          </div>
          <span className={`badge badge-${statusTone(issue)}`}>{issue.status}</span>
        </header>

        <div className="move-dialog-body">
          {error && <div className="alert alert-tight">{error}</div>}
          {loading ? (
            <p className="muted">{t('Loading transitions…', 'Cargando transiciones…')}</p>
          ) : selected ? (
            <form className="move-form" onSubmit={submit}>
              <p className="muted">
                {t('Move to', 'Mover a')} <strong>{selected.to.name}</strong>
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
            !error && <p className="muted">{t('No transitions available.', 'No hay transiciones disponibles.')}</p>
          )}
        </div>

        {!selected && (
          <footer className="move-dialog-footer">
            <span className="muted">{t('Transitions come from the Jira workflow.', 'Las transiciones provienen del flujo de trabajo de Jira.')}</span>
            <button className="btn" type="button" onClick={onClose} disabled={Boolean(moving)}>
              {t('Cancel', 'Cancelar')}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}

function SetupHelp({
  error,
  t,
}: {
  error?: string;
  t: I18nContextValue['t'];
}) {
  return (
    <>
      <section className="settings-block">
        <div className="settings-block-head">
          <h2>{t('Jira is not configured', 'Jira no está configurado')}</h2>
          <p>
            {t(
              'Read-only except for moving issues between states. Credentials stay in the backend.',
              'Solo lectura excepto para mover incidencias entre estados. Las credenciales permanecen en el backend.',
            )}
          </p>
        </div>
        <p className="muted-block">
          {t('Open ', 'Abre ')}
          <strong>{t('Settings → Integrations', 'Ajustes → Integraciones')}</strong>
          {t(
            ', add a Jira account, and fill the base URL, email, token, API version, and optional project/JQL/field IDs there.',
            ', añade una cuenta de Jira y completa allí la URL base, el correo, el token, la versión de la API y los IDs opcionales de proyecto/JQL/campos.',
          )}
        </p>
        <p className="muted-block">
          {t(
            'Generate the token at Atlassian Account → Security → API tokens. After saving it, reload this page.',
            'Genera el token en Atlassian Account → Security → API tokens. Después de guardarlo, recarga esta página.',
          )}
        </p>
      </section>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

export default function Jira() {
  const { t, locale } = useI18n();
  const { accountId } = useIntegrationAccounts('jira', 'xj-jira-account');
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
        error: err instanceof Error ? err.message : t('Could not query Jira', 'No se pudo consultar Jira'),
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
      setError(err instanceof Error ? err.message : t('Could not read Jira', 'No se pudo leer Jira'));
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
    setMoveNotice(
      t('{key} moved to {target}', '{key} movido a {target}', {
        key,
        target: transition.to.name,
      }),
    );
    void loadOverview(true);
  };

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="jira"
          title="Jira"
          subtitle={t('Your assigned and reported issues.', 'Tus incidencias asignadas e informadas.')}
          actions={
            <>
              <span className="pill pill-bad">{t('no credentials', 'sin credenciales')}</span>
            </>
          }
        />
        <SetupHelp error={status.error} t={t} />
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
            : t('Connecting to Jira…', 'Conectando con Jira…')
        }
        actions={
          <>
            {moveNotice && <span className="scratchpad-status">{moveNotice}</span>}
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading
                  ? t('updating…', 'actualizando…')
                  : t('updated {time}', 'actualizado {time}', {
                      time: lastUpdated.toLocaleTimeString(locale),
                    })}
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
              {t('Refresh', 'Actualizar')}
            </button>
            <span className={`pill ${status?.reachable ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading
                ? t('connecting', 'conectando')
                : status?.reachable
                  ? t('connected', 'conectado')
                  : t('disconnected', 'desconectado')}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? t('Could not authenticate with Jira.', 'No se pudo autenticar con Jira.')}
          <span className="alert-hint">
            {t(
              'Check the URL, email, and token. Retrying automatically every 30 seconds.',
              'Comprueba la URL, el correo y el token. Se reintentará automáticamente cada 30 segundos.',
            )}
          </span>
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      <div className="toolbar">
        <div className="toolbar-group">
          {projects.length > 0 && (
            <label className="field">
              <span>{t('Project', 'Proyecto')}</span>
              <select value={project} onChange={(event) => setProject(event.target.value)}>
                <option value="">{t('all', 'todos')}</option>
                {projects.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field grow">
            <span>{t('Search', 'Buscar')}</span>
            <input
              type="search"
              placeholder={t('key, title, status, assignee…', 'clave, título, estado, asignado…')}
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
            {item === 'assigned' ? t('Assigned', 'Asignadas') : t('Reported', 'Informadas')}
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
              <th>{t('Ticket', 'Ticket')}</th>
              <th>{t('Type', 'Tipo')}</th>
              <th>{t('Status', 'Estado')}</th>
              <th>{t('Priority', 'Prioridad')}</th>
              <th>{t('Project', 'Proyecto')}</th>
              {tab === 'reported' && <th>{t('Assignee', 'Asignado')}</th>}
              <th className="num">{t('Updated', 'Actualizado')}</th>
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
                      {isOverdue(issue) && <span className="badge badge-bad draft-badge">{t('overdue', 'vencida')}</span>}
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
                    title={t('Move issue', 'Mover incidencia')}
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
                      {t('Open', 'Abrir')}
                    </button>
                    <a className="icon-link" href={issue.url} target="_blank" rel="noreferrer" aria-label={t('Open in Jira', 'Abrir en Jira')}>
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
              ? t('Loading issues…', 'Cargando incidencias…')
              : tab === 'assigned'
                ? t('You have no open assigned issues. 🎉', 'No tienes incidencias asignadas abiertas. 🎉')
                : t('No open reported issues.', 'No tienes incidencias informadas abiertas.')}
          </p>
        )}
      </div>

      {detailKey && (
        <IssueDetailPanel
          issueKey={detailKey}
          accountId={accountId}
          onClose={() => setDetailKey(null)}
          onUpdated={(detail) => {
            setMoveNotice(t('{key} updated', '{key} actualizado', { key: detail.key }));
            void loadOverview(true);
          }}
        />
      )}

      <p className="terminal-hint">
        {t(
          'Read-only except for status transitions, estimate, sprint, and assignee.',
          'Solo lectura excepto para las transiciones de estado, la estimación, el sprint y el asignado.',
        )}
        {status?.projects.length
          ? t(' Configured projects: {projects}.', ' Proyectos configurados: {projects}.', {
              projects: status.projects.join(', '),
            })
          : ''}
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
