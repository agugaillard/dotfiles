import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../icons';
import {
  api,
  type Task,
  type TaskBlock,
  type TaskBlockKind,
} from '../lib/api';
import { highlightedCode } from '../lib/highlight';
import { MarkdownPreview } from '../lib/markdown';
import { useUI } from '../ui';

const BLOCK_META: Record<
  TaskBlockKind,
  { label: string; icon: IconName }
> = {
  sql: { label: 'SQL', icon: 'database' },
  k8s: { label: 'K8s logs', icon: 'kubernetes' },
  aws: { label: 'AWS', icon: 'aws' },
  http: { label: 'HTTP', icon: 'http' },
  snippet: { label: 'Snippet', icon: 'code' },
  markdown: { label: 'Note', icon: 'note' },
};

function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id,
  );
}

function CodeBlock({
  code,
  language,
  className = '',
}: {
  code: string;
  language?: string;
  className?: string;
}) {
  const highlighted = language ? highlightedCode(code, language) : null;
  return (
    <pre className={`task-code ${className}`.trim()}>
      {highlighted ? (
        <code
          className={`hljs language-${language}`}
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      ) : (
        <code>{code}</code>
      )}
    </pre>
  );
}

function DataTable({
  columns,
  rows,
}: {
  columns: string[];
  rows: string[][];
}) {
  return (
    <div className="table-wrap task-table">
      <table className="table">
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={`${column}-${index}`}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column, cellIndex) => (
                <td
                  key={`${column}-${cellIndex}`}
                  className={cellIndex === 0 ? 'mono strong' : 'mono'}
                >
                  {row[cellIndex] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LogBlock({ content }: { content: string }) {
  return (
    <pre className="task-logs">
      {content.split('\n').map((line, index) => {
        const tone = line.includes('ERROR')
          ? ' is-error'
          : line.includes('WARN')
            ? ' is-warn'
            : line.includes('INFO')
              ? ' is-info'
              : '';
        return (
          <span key={index} className={`task-log-line${tone}`}>
            {line || ' '}
          </span>
        );
      })}
    </pre>
  );
}

function TaskBlockView({ block }: { block: TaskBlock }) {
  const meta = BLOCK_META[block.kind];
  let body: ReactNode = null;

  if (block.kind === 'sql') {
    body = (
      <>
        {block.query ? <CodeBlock code={block.query} language="sql" /> : null}
        {block.columns && block.rows ? (
          <DataTable columns={block.columns} rows={block.rows} />
        ) : null}
      </>
    );
  } else if (block.kind === 'k8s') {
    body = <LogBlock content={block.content ?? ''} />;
  } else if (block.kind === 'aws') {
    body =
      block.columns && block.rows ? (
        <DataTable columns={block.columns} rows={block.rows} />
      ) : null;
  } else if (block.kind === 'http') {
    body = (
      <>
        <div className="task-http-meta">
          {block.status ? (
            <span className="badge badge-ok">{block.status}</span>
          ) : null}
          {block.method || block.url ? (
            <span className="mono dim">
              {block.method ?? 'GET'} {block.url ?? ''}
            </span>
          ) : null}
        </div>
        {block.content ? <CodeBlock code={block.content} language="json" /> : null}
      </>
    );
  } else if (block.kind === 'snippet') {
    body = (
      <CodeBlock
        code={block.content ?? ''}
        language={block.language || 'text'}
      />
    );
  } else {
    body = <MarkdownPreview content={block.content ?? ''} />;
  }

  return (
    <section className={`task-block task-block-${block.kind}`}>
      <div className="task-block-head">
        <span className="task-block-kind">
          <Icon name={meta.icon} width={15} height={15} />
          {meta.label}
        </span>
        <div className="task-block-title">
          <h2>{block.title}</h2>
          {block.subtitle ? <p>{block.subtitle}</p> : null}
        </div>
      </div>
      <div className="task-block-body">{body}</div>
    </section>
  );
}

function TaskDashboard({
  task,
  onBack,
  onDelete,
}: {
  task: Task;
  onBack: () => void;
  onDelete: () => void;
}) {
  const kinds = [...new Set(task.blocks.map((block) => block.kind))];
  return (
    <div className="task-dashboard">
      <div className="task-dashboard-head">
        <div className="task-dashboard-heading">
          <button className="btn" type="button" onClick={onBack}>
            ← Tareas
          </button>
          <div>
            <h1>{task.title}</h1>
            {task.description ? <p>{task.description}</p> : null}
            <span className="task-dashboard-meta mono">
              {task.blocks.length}{' '}
              {task.blocks.length === 1 ? 'bloque' : 'bloques'}
              {kinds.length > 0
                ? ` · ${kinds
                    .map((kind) => BLOCK_META[kind].label)
                    .join(' · ')}`
                : ''}
            </span>
          </div>
        </div>
        <button
          className="link-btn link-btn-danger task-dashboard-delete"
          type="button"
          onClick={onDelete}
        >
          Eliminar tarea
        </button>
      </div>

      {task.blocks.length === 0 ? (
        <p className="connection-empty">
          Esta tarea todavía no tiene bloques. La idea es que puedas sumar
          consultas SQL, logs, recursos de AWS, requests HTTP y snippets.
        </p>
      ) : (
        <div className="task-blocks">
          {task.blocks.map((block) => (
            <TaskBlockView key={block.id} block={block} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function Tasks() {
  const ui = useUI();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setTasks(sortTasks(await api.tasks.list()));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar las tareas');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = tasks.find((task) => task.id === selectedId) ?? null;

  const createTask = async () => {
    const title = await ui.prompt({
      title: 'Nueva tarea',
      label: 'Título',
      placeholder: 'Ej: investigar checkout v2',
      confirmLabel: 'Crear',
    });
    if (!title?.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api.tasks.create({ title: title.trim() });
      setTasks((current) => sortTasks([created, ...current]));
      setSelectedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la tarea');
    } finally {
      setCreating(false);
    }
  };

  const removeTask = async (task: Task) => {
    const ok = await ui.confirm({
      title: 'Eliminar tarea',
      message: `¿Eliminar "${task.title}" y todos sus bloques?`,
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (!ok) return;
    setBusyId(task.id);
    setError(null);
    try {
      await api.tasks.delete(task.id);
      setTasks((current) => current.filter((item) => item.id !== task.id));
      if (selectedId === task.id) setSelectedId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo borrar la tarea');
    } finally {
      setBusyId(null);
    }
  };

  if (selected) {
    return (
      <TaskDashboard
        task={selected}
        onBack={() => setSelectedId(null)}
        onDelete={() => void removeTask(selected)}
      />
    );
  }

  return (
    <div className="tasks-page">
      <div className="tasks-toolbar">
        <button
          className="btn tasks-add"
          type="button"
          onClick={() => void createTask()}
          disabled={creating}
          title="Nueva tarea"
          aria-label="Nueva tarea"
        >
          <Icon name="plus" width={16} height={16} />
        </button>
      </div>

      {error && <div className="alert">{error}</div>}

      {loading ? (
        <p className="connection-empty">Cargando…</p>
      ) : tasks.length === 0 ? (
        <p className="connection-empty">No hay tareas todavía.</p>
      ) : (
        <ul className="tasks-list">
          {tasks.map((task) => {
            const kinds = [...new Set(task.blocks.map((block) => block.kind))];
            return (
              <li key={task.id} className="task-row">
                <button
                  className="task-open"
                  type="button"
                  onClick={() => setSelectedId(task.id)}
                >
                  <span className="task-title">{task.title}</span>
                  <span className="task-desc">
                    {task.description || 'Sin descripción'}
                  </span>
                  <span className="task-meta">
                    <span className="mono">
                      {task.blocks.length}{' '}
                      {task.blocks.length === 1 ? 'bloque' : 'bloques'}
                    </span>
                    {kinds.length > 0 && (
                      <span className="task-kind-list">
                        {kinds.map((kind) => (
                          <span key={kind} className="task-kind">
                            <Icon
                              name={BLOCK_META[kind].icon}
                              width={13}
                              height={13}
                            />
                            {BLOCK_META[kind].label}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
                <button
                  className="link-btn task-delete"
                  type="button"
                  onClick={() => void removeTask(task)}
                  disabled={busyId === task.id}
                >
                  Eliminar
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
