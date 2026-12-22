import { useEffect, useMemo, useState } from 'react';
import { BrandIcon, type BrandIconName } from '../brandIcons';
import { Icon } from '../icons';
import {
  api,
  type OrcaAgent,
  type OrcaAgentDiffStats,
  type OrcaAgentEntry,
  type OrcaAgentQuestionPrompt,
  type OrcaAgentRunningCommand,
} from '../lib/api';
import { useI18n } from '../lib/i18n';

export type GroupedEntry =
  | {
      kind: 'message';
      entry: OrcaAgentEntry;
      key: string;
      cancelledWithoutReply?: boolean;
    }
  | { kind: 'interrupted'; key: string }
  | { kind: 'prompt'; entry: OrcaAgentEntry; key: string }
  | { kind: 'other'; entry: OrcaAgentEntry; key: string }
  | { kind: 'tool-group'; items: OrcaAgentEntry[]; key: string };

export function providerMeta(agent: string): {
  label: string;
  brand: BrandIconName | null;
  tone: string;
} {
  const key = agent.trim().toLowerCase();
  if (key.includes('antigravity')) {
    return { label: 'Antigravity', brand: 'antigravity', tone: 'provider-antigravity' };
  }
  if (key.includes('opencode')) {
    return { label: 'OpenCode', brand: 'opencode', tone: 'provider-opencode' };
  }
  if (key.includes('copilot')) {
    return { label: 'Copilot', brand: 'copilot', tone: 'provider-copilot' };
  }
  if (key.includes('codex')) {
    return { label: 'Codex', brand: 'codex', tone: 'provider-codex' };
  }
  if (key.includes('claude')) {
    return { label: 'Claude', brand: 'claude', tone: 'provider-claude' };
  }
  if (key.includes('hermes')) {
    return { label: 'Hermes', brand: 'hermes', tone: 'provider-hermes' };
  }
  if (key === 'dsh' || key.includes('deepseek')) {
    return { label: 'DSH', brand: 'deepseek', tone: 'provider-deepseek' };
  }
  return { label: agent || 'agent', brand: null, tone: 'provider-default' };
}

export function ProviderBadge({
  agent,
  size = 'sm',
}: {
  agent: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}) {
  const meta = providerMeta(agent);
  const iconPx =
    size === 'xs' ? 12 : size === 'md' ? 16 : size === 'lg' ? 20 : 14;
  return (
    <span
      className={`orca-provider-tag is-${size} ${meta.tone}`}
      title={meta.label}
      aria-label={meta.label}
    >
      {meta.brand ? (
        <BrandIcon name={meta.brand} width={iconPx} height={iconPx} />
      ) : (
        <Icon name="bot" width={iconPx - 1} height={iconPx - 1} />
      )}
    </span>
  );
}

export function stateTone(state: string): 'is-working' | 'is-error' | 'is-done' {
  const value = state.toLowerCase();
  if (value === 'working' || value === 'running') return 'is-working';
  if (value.includes('error') || value.includes('fail') || value.includes('block')) {
    return 'is-error';
  }
  return 'is-done';
}

export function agentTitle(agent: OrcaAgent): string {
  return agent.title || agent.workspace || agent.repo || agent.agent;
}

export function compactPath(fullPath: string): string {
  return fullPath.replace(/^\/Users\/[^/]+/, '~');
}

export function groupConversationEntries(
  entries: OrcaAgentEntry[],
  showToolCalls = true,
): GroupedEntry[] {
  const out: GroupedEntry[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    if (entry.kind === 'tool') {
      if (!showToolCalls) continue;
      const last = out[out.length - 1];
      if (last && last.kind === 'tool-group') {
        last.items.push(entry);
      } else {
        out.push({ kind: 'tool-group', items: [entry], key: `tools-${i}` });
      }
      continue;
    }
    if (entry.kind === 'message') {
      out.push({ kind: 'message', entry, key: `msg-${i}` });
      continue;
    }
    if (entry.kind === 'question' || entry.kind === 'approval') {
      out.push({ kind: 'prompt', entry, key: `prompt-${i}` });
      continue;
    }
    if (entry.kind === 'interrupted') {
      const last = out[out.length - 1];
      if (last && last.kind === 'message' && last.entry.role === 'user') {
        last.cancelledWithoutReply = true;
      } else if (last?.kind !== 'interrupted') {
        out.push({ kind: 'interrupted', key: `interrupted-${i}` });
      }
      continue;
    }
    if (entry.text) {
      out.push({ kind: 'other', entry, key: `other-${i}` });
    }
  }
  return out;
}

export function ToolCallGroup({
  items,
  defaultExpanded,
}: {
  items: OrcaAgentEntry[];
  defaultExpanded: boolean;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  const toolSummaryChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const name = item.name || t('tool', 'herramienta');
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()];
  }, [items, t]);

  const hasRunning = items.some((item) =>
    ['running', 'pending', 'working', 'in_progress'].includes(
      item.state.toLowerCase(),
    ),
  );
  const hasError = items.some((item) =>
    ['error', 'failed'].includes(item.state.toLowerCase()),
  );

  const visibleChips = toolSummaryChips.slice(0, 3);
  const overflowCount = Math.max(0, toolSummaryChips.length - visibleChips.length);

  return (
    <div
      className={`orca-tool-group${expanded ? ' is-open' : ''}${
        hasRunning ? ' is-running' : hasError ? ' is-error' : ''
      }`}
    >
      <button
        type="button"
        className="orca-tool-group-toggle"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
      >
        <span
          className={`orca-tool-group-indicator${
            hasRunning ? ' is-working' : hasError ? ' is-error' : ' is-done'
          }`}
          aria-hidden="true"
        >
          {hasRunning ? (
            <span className="orca-status-dot sm is-working" />
          ) : hasError ? (
            <Icon name="x" width={10} height={10} />
          ) : (
            <Icon name="terminal" width={11} height={11} />
          )}
        </span>
        <span className="orca-tool-group-count">
          {items.length === 1
            ? t('1 tool call', '1 herramienta')
            : t('{count} tool calls', '{count} herramientas', {
                count: items.length,
              })}
        </span>
        <span className="orca-tool-group-chips">
          {visibleChips.map(([name, count]) => (
            <span className="orca-tool-chip" key={name}>
              <span>{name}</span>
              {count > 1 && <span className="orca-tool-chip-mult">×{count}</span>}
            </span>
          ))}
          {overflowCount > 0 && (
            <span className="orca-tool-chip is-more">+{overflowCount}</span>
          )}
        </span>
        <span className="orca-tool-group-right">
          {hasRunning ? (
            <span className="orca-pill-mini is-working">
              {t('running', 'en curso')}
            </span>
          ) : hasError ? (
            <span className="orca-pill-mini is-error">{t('error', 'error')}</span>
          ) : null}
          <Icon
            name={expanded ? 'chevron-down' : 'chevron-right'}
            width={12}
            height={12}
            className="orca-tool-group-chevron"
          />
        </span>
      </button>

      {expanded && (
        <div className="orca-tool-group-list">
          {items.map((item, idx) => {
            const tone = stateTone(item.state || '');
            return (
              <div className="orca-tool-item" key={`${item.name}-${idx}`}>
                <span className={`orca-tool-timeline-dot ${tone}`} aria-hidden="true" />
                <Icon name="code" width={11} height={11} />
                <span className="orca-tool-item-name">
                  {item.name || t('Tool call', 'Herramienta')}
                </span>
                {item.state && (
                  <span className={`orca-tool-item-state ${tone}`}>
                    {item.state}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function promptQuestionBody(question: OrcaAgentQuestionPrompt): string {
  const text = question.question.trim();
  const header = question.header.trim();
  const parts = text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts[0]?.toLowerCase() === 'questions') parts.shift();
  if (header && parts[0] === header) parts.shift();
  return parts.join('\n\n') || text;
}

function promptResolutionLabels(entry: OrcaAgentEntry): string[] {
  const resolution = entry.question?.resolution ?? entry.approval?.resolution;
  if (!resolution) return [];
  if (entry.kind === 'approval') {
    const optionId = resolution.selectedOptionId;
    if (!optionId) return [];
    const option = entry.approval?.options.find((item) => item.id === optionId);
    return [option?.label ?? optionId];
  }
  const labels: string[] = [];
  for (const answer of resolution.answers) {
    const question = entry.question?.questions.find(
      (item) => item.id === answer.questionId,
    );
    for (const optionId of answer.optionIds) {
      labels.push(
        question?.options.find((item) => item.id === optionId)?.label ??
          optionId,
      );
    }
    if (answer.other) labels.push(answer.other);
  }
  if (labels.length === 0 && resolution.selectedOptionId) {
    const optionId = resolution.selectedOptionId;
    labels.push(
      entry.question?.options.find((item) => item.id === optionId)?.label ??
        optionId,
    );
  }
  return labels;
}

export function AgentPromptCard({
  entry,
  agentId,
  environment,
  onResponded,
}: {
  entry: OrcaAgentEntry;
  agentId: string;
  environment: string | null;
  onResponded: () => void;
}) {
  const { t } = useI18n();
  const questions = entry.question?.questions ?? [];
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelected({});
    setOther({});
    setBusy(false);
    setError(null);
  }, [entry.itemId, entry.revision]);

  const resolution = entry.question?.resolution ?? entry.approval?.resolution;
  const pending = !resolution || resolution.state === 'pending';
  const labels = promptResolutionLabels(entry);
  const skippedPrompt =
    entry.kind === 'question' &&
    !pending &&
    resolution?.state !== 'cancelled' &&
    labels.length === 0;
  const title =
    entry.kind === 'approval'
      ? entry.approval?.title ?? entry.text
      : questions.length === 1
        ? questions[0]?.header || t('Question', 'Pregunta')
        : t('Orca has questions', 'Orca tiene preguntas');
  const subtitle =
    entry.kind === 'approval'
      ? [entry.approval?.toolName, entry.approval?.description]
          .filter(Boolean)
          .join(' · ')
      : '';
  const hasAnswer = (question: OrcaAgentQuestionPrompt) =>
    (selected[question.id]?.length ?? 0) > 0 ||
    (other[question.id]?.trim().length ?? 0) > 0;
  const hasSkippableQuestion = questions.some(
    (question) => question.skippable === true,
  );
  const requiredAnswered = questions.every(
    (question) => question.skippable === true || hasAnswer(question),
  );
  const answered = requiredAnswered && questions.some(hasAnswer);
  const canSkip = hasSkippableQuestion && requiredAnswered;

  const toggleOption = (question: OrcaAgentQuestionPrompt, optionId: string) => {
    setSelected((current) => {
      const active = current[question.id] ?? [];
      if (question.multiSelect) {
        return {
          ...current,
          [question.id]: active.includes(optionId)
            ? active.filter((id) => id !== optionId)
            : [...active, optionId],
        };
      }
      return {
        ...current,
        [question.id]: active[0] === optionId ? [] : [optionId],
      };
    });
  };

  const write = async (payload: {
    optionId?: string;
    answers?: { questionId: string; optionIds: string[]; other?: string }[];
  }) => {
    if (!entry.itemId || !entry.revision) {
      setError(
        t(
          'This prompt is no longer actionable. Refresh the chat.',
          'Este prompt ya no se puede responder. Recargá el chat.',
        ),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.agents.respondPrompt(agentId, {
        kind: entry.kind === 'approval' ? 'approval' : 'question',
        itemId: entry.itemId,
        expectedRevision: entry.revision,
        ...payload,
        ...(environment ? { environment } : {}),
      });
      if (!result.ok) {
        setError(
          result.error ||
            t('Could not send the answer.', 'No se pudo enviar la respuesta.'),
        );
        return;
      }
      onResponded();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not send the answer.', 'No se pudo enviar la respuesta.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const submitQuestion = (skipOptional = false) => {
    if (busy) return;
    if (skipOptional ? !canSkip : !answered) return;
    void write({
      answers: questions.map((question) => {
        const optionIds = selected[question.id] ?? [];
        const text = (other[question.id] ?? '').trim();
        if (optionIds.length === 0 && !text) {
          return { questionId: question.id, optionIds: [] };
        }
        return {
          questionId: question.id,
          optionIds,
          ...(text ? { other: text } : {}),
        };
      }),
    });
  };

  return (
    <section
      className={`orca-prompt-card is-${entry.kind}${
        pending ? '' : ' is-resolved'
      }`}
    >
      <header className="orca-prompt-head">
        <span className="orca-prompt-icon" aria-hidden="true">
          <Icon
            name={entry.kind === 'approval' ? 'check' : 'sparkles'}
            width={14}
            height={14}
          />
        </span>
        <div className="orca-prompt-heading">
          <span className="orca-prompt-kicker">
            {entry.kind === 'approval'
              ? t('Permission', 'Permiso')
              : t('Question', 'Pregunta')}
          </span>
          <strong>{title}</strong>
          {subtitle && <span className="orca-prompt-subtitle">{subtitle}</span>}
        </div>
        <span
          className={`orca-prompt-status${pending ? ' is-pending' : ' is-done'}`}
        >
          {pending
            ? t('Needs you', 'Te necesita')
            : resolution?.state === 'cancelled'
              ? t('Cancelled', 'Cancelada')
              : skippedPrompt
                ? t('Skipped', 'Saltada')
                : t('Answered', 'Respondida')}
        </span>
      </header>

      {entry.kind === 'approval' && entry.approval?.detail && (
        <pre className="orca-prompt-detail">{entry.approval.detail}</pre>
      )}

      {pending ? (
        entry.kind === 'approval' ? (
          <div className="orca-prompt-options">
            {entry.approval?.options.map((option) => {
              const danger = /reject|deny|decline|cancel/i.test(
                `${option.intent ?? ''} ${option.label}`,
              );
              const positive = /accept|allow|approve/i.test(
                `${option.intent ?? ''} ${option.label}`,
              );
              return (
                <button
                  key={option.id}
                  type="button"
                  className={`orca-prompt-option${
                    danger ? ' is-danger' : positive ? ' is-positive' : ''
                  }`}
                  disabled={busy}
                  onClick={() => void write({ optionId: option.id })}
                >
                  <span className="orca-prompt-option-copy">
                    <strong>{option.label}</strong>
                    {option.description && (
                      <small>{option.description}</small>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="orca-prompt-questions">
            {questions.map((question) => {
              const body = promptQuestionBody(question);
              const active = selected[question.id] ?? [];
              const needsText =
                question.options.length === 0 || Boolean(question.freeTextQuestionId);
              return (
                <div className="orca-prompt-question" key={question.id}>
                  <div className="orca-prompt-question-head">
                    <strong>{question.header}</strong>
                    {question.multiSelect && (
                      <span>
                        {t('Select all that apply', 'Podés elegir varias')}
                      </span>
                    )}
                  </div>
                  {body && <p>{body}</p>}
                  {question.options.length > 0 && (
                    <div className="orca-prompt-options">
                      {question.options.map((option) => {
                        const isActive = active.includes(option.id);
                        return (
                          <button
                            key={option.id}
                            type="button"
                            className={`orca-prompt-option${
                              isActive ? ' is-selected' : ''
                            }`}
                            aria-pressed={isActive}
                            onClick={() => toggleOption(question, option.id)}
                          >
                            <span
                              className={`orca-prompt-option-mark${
                                question.multiSelect ? ' is-check' : ' is-radio'
                              }`}
                              aria-hidden="true"
                            >
                              {isActive && (
                                <Icon name="check" width={9} height={9} />
                              )}
                            </span>
                            <span className="orca-prompt-option-copy">
                              <strong>{option.label}</strong>
                              {option.description && (
                                <small>{option.description}</small>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {needsText && (
                    <textarea
                      className="orca-prompt-input"
                      rows={2}
                      value={other[question.id] ?? ''}
                      placeholder={t('Type an answer…', 'Escribí una respuesta…')}
                      disabled={busy}
                      onChange={(event) =>
                        setOther((current) => ({
                          ...current,
                          [question.id]: event.target.value,
                        }))
                      }
                    />
                  )}
                </div>
              );
            })}
            <div className="orca-prompt-actions">
              <span className="orca-prompt-hint">
                {answered
                  ? t(
                      'Your answer continues the agent’s turn.',
                      'Tu respuesta continúa el turno del agente.',
                    )
                  : canSkip
                    ? t(
                        'Pick an option, write an answer, or skip.',
                        'Elegí una opción, escribí una respuesta o saltá.',
                      )
                    : t(
                        'Pick an option or write an answer.',
                        'Elegí una opción o escribí una respuesta.',
                      )}
              </span>
              <div className="orca-prompt-action-buttons">
                {hasSkippableQuestion && (
                  <button
                    type="button"
                    className="btn orca-prompt-skip-btn"
                    disabled={busy || !canSkip}
                    onClick={() => submitQuestion(true)}
                  >
                    {t('Skip', 'Saltar')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !answered}
                  onClick={() => submitQuestion()}
                >
                  {busy ? t('Sending…', 'Enviando…') : t('Answer', 'Responder')}
                </button>
              </div>
            </div>
          </div>
        )
      ) : (
        <div className="orca-prompt-resolution">
          <Icon
            name={resolution?.state === 'cancelled' || skippedPrompt ? 'x' : 'check'}
            width={12}
            height={12}
          />
          <span>
            {labels.length > 0
              ? labels.join(' · ')
              : resolution?.state === 'cancelled'
                ? t('Cancelled', 'Cancelada')
                : skippedPrompt
                  ? t('Skipped', 'Saltada')
                  : t('Answered', 'Respondida')}
          </span>
        </div>
      )}

      {error && <div className="alert orca-prompt-error">{error}</div>}
    </section>
  );
}

export function LiveDiffSummary({ stats }: { stats: OrcaAgentDiffStats }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (stats.added === 0 && stats.removed === 0) return null;
  const visible = open ? stats.files.slice(0, 20) : [];
  return (
    <div className={`orca-live-diff${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="orca-live-diff-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={t('Files edited in this turn', 'Archivos editados en este turno')}
      >
        <Icon name="code" width={11} height={11} />
        <span className="orca-live-diff-files">
          {stats.files.length === 1
            ? t('1 file', '1 archivo')
            : t('{count} files', '{count} archivos', {
                count: stats.files.length,
              })}
        </span>
        <span className="orca-live-diff-added">
          +{stats.added.toLocaleString()}
        </span>
        <span className="orca-live-diff-removed">
          −{stats.removed.toLocaleString()}
        </span>
        <Icon
          name={open ? 'chevron-down' : 'chevron-right'}
          width={11}
          height={11}
        />
      </button>
      {open && (
        <div className="orca-live-diff-list">
          {visible.map((file) => (
            <div className="orca-live-diff-file" key={file.path} title={file.path}>
              <span className="orca-live-diff-path">
                {compactPath(file.path)}
              </span>
              <span className="orca-live-diff-added">+{file.added}</span>
              <span className="orca-live-diff-removed">−{file.removed}</span>
            </div>
          ))}
          {stats.files.length > visible.length && (
            <div className="orca-live-diff-more">
              +{stats.files.length - visible.length} {t('more', 'más')}
            </div>
          )}
          {stats.truncated && (
            <div className="orca-live-diff-more">
              {t('Partial diff', 'Diff parcial')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function RunningCommands({
  commands,
}: {
  commands: OrcaAgentRunningCommand[];
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (commands.length === 0) return null;
  return (
    <div className={`orca-running-commands${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="orca-running-commands-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={commands.map((command) => command.label).join('\n')}
      >
        <span className="orca-running-commands-dot" aria-hidden="true" />
        <Icon name="terminal" width={11} height={11} />
        <span className="orca-running-commands-label">
          {commands.length === 1
            ? t('1 command running', '1 comando corriendo')
            : t('{count} commands running', '{count} comandos corriendo', {
                count: commands.length,
              })}
        </span>
        <Icon
          name={open ? 'chevron-down' : 'chevron-right'}
          width={11}
          height={11}
        />
      </button>
      {open && (
        <div className="orca-running-commands-list">
          {commands.map((command) => (
            <div
              className="orca-running-commands-item"
              key={command.id}
              title={command.label}
            >
              <span
                className={`orca-running-commands-state${
                  command.source === 'background' ? ' is-background' : ''
                }`}
              >
                {command.source === 'background'
                  ? t('background', 'segundo plano')
                  : t('running', 'corriendo')}
              </span>
              <span className="orca-running-commands-command">
                {command.label}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
