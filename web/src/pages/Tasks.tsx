import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Icon, type IconName } from '../icons';
import {
  api,
  type Task,
  type TaskBlock,
  type TaskBlockKind,
  type TaskRunResult,
} from '../lib/api';
import { highlightedCode } from '../lib/highlight';
import { MarkdownPreview } from '../lib/markdown';
import { useUI } from '../ui';

const BLOCK_META: Record<
  TaskBlockKind,
  { label: string; icon: IconName }
> = {
  sql: { label: 'SQL', icon: 'database' },
  aws: { label: 'AWS', icon: 'aws' },
  http: { label: 'HTTP', icon: 'http' },
  snippet: { label: 'Snippet', icon: 'code' },
  markdown: { label: 'Markdown', icon: 'note' },
};

const BLOCK_ORDER: TaskBlockKind[] = [
  'sql',
  'aws',
  'http',
  'snippet',
  'markdown',
];

function createBlock(kind: TaskBlockKind): TaskBlock {
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `block-${Date.now()}`;
  if (kind === 'sql') {
    return {
      id,
      kind,
      title: 'Nueva consulta SQL',
      subtitle: 'SQLite local · data/xj.sqlite',
      query: 'SELECT 1 AS ok;',
      columns: ['ok'],
      rows: [['1']],
    };
  }
  if (kind === 'aws') {
    return {
      id,
      kind,
      title: 'Recursos AWS',
      subtitle: 'us-east-1',
      columns: ['Resource', 'Type', 'State'],
      rows: [],
    };
  }
  if (kind === 'http') {
    return {
      id,
      kind,
      title: 'Nuevo request HTTP',
      subtitle: 'GET https://httpbin.org/get',
      method: 'GET',
      url: 'https://httpbin.org/get',
    };
  }
  if (kind === 'snippet') {
    return {
      id,
      kind,
      title: 'Nuevo snippet',
      subtitle: 'bash',
      language: 'bash',
      content: 'echo "hola desde xj-dashboard"',
    };
  }
  return {
    id,
    kind,
    title: 'Nuevo Markdown',
    content: '## Título\n\nEscribí el contenido acá.',
  };
}

const HEIGHT_STEP = 40;
type DropSide = 'before' | 'after';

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

function SnippetBlockBody({
  taskId,
  block,
}: {
  taskId: number;
  block: TaskBlock;
}) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TaskRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const snippetResult = result?.kind === 'snippet' ? result : null;

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const next = await api.tasks.runBlock(taskId, block.id);
      if (next.kind !== 'snippet') {
        throw new Error('Unexpected snippet result.');
      }
      setResult(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ejecutar el snippet');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="task-snippet">
      <div className="task-snippet-actions">
        <button
          className="btn"
          type="button"
          onClick={() => void run()}
          disabled={running || !block.content?.trim()}
        >
          {running ? 'Running…' : 'Run'}
        </button>
        {snippetResult && (
          <span
            className={`task-run-status mono ${
              snippetResult.ok ? 'is-ok' : 'is-error'
            }`}
          >
            exit {snippetResult.code ?? '—'}
            {snippetResult.timedOut ? ' · timeout' : ''}
          </span>
        )}
      </div>
      <CodeBlock code={block.content ?? ''} language={block.language || 'bash'} />
      {error && <div className="alert alert-tight mt">{error}</div>}
      {snippetResult && (snippetResult.stdout || snippetResult.stderr) && (
        <pre
          className={`task-snippet-output ${
            snippetResult.ok ? 'is-ok' : 'is-error'
          }`}
        >
          {snippetResult.stdout}
          {snippetResult.stderr
            ? `${snippetResult.stdout ? '\n' : ''}${snippetResult.stderr}`
            : ''}
        </pre>
      )}
    </div>
  );
}

function SqlBlockBody({
  taskId,
  block,
  onChangeBlock,
}: {
  taskId: number;
  block: TaskBlock;
  onChangeBlock: (block: TaskBlock) => void;
}) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TaskRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sqlResult = result?.kind === 'sql' ? result : null;

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const next = await api.tasks.runBlock(taskId, block.id);
      if (next.kind !== 'sql') throw new Error('Unexpected SQL result.');
      setResult(next);
      onChangeBlock({
        ...block,
        columns: next.columns,
        rows: next.rows.map((row) =>
          next.columns.map((column) => {
            const value = row[column];
            return value === null || value === undefined ? '' : String(value);
          }),
        ),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ejecutar la query');
    } finally {
      setRunning(false);
    }
  };

  const columns = sqlResult?.columns ?? block.columns ?? [];
  const rows = sqlResult
    ? sqlResult.rows.map((row) =>
        sqlResult.columns.map((column) => {
          const value = row[column];
          return value === null || value === undefined ? '' : String(value);
        }),
      )
    : block.rows ?? [];

  return (
    <div className="task-sql">
      <div className="task-snippet-actions">
        <button
          className="btn"
          type="button"
          onClick={() => void run()}
          disabled={running || !block.query?.trim()}
        >
          {running ? 'Running…' : 'Run'}
        </button>
        {sqlResult && (
          <span className="task-run-status mono is-ok">
            {rows.length} rows · {sqlResult.elapsedMs} ms
            {sqlResult.truncated ? ' · truncated' : ''}
          </span>
        )}
      </div>
      {block.query ? <CodeBlock code={block.query} language="sql" /> : null}
      {error && <div className="alert alert-tight mt">{error}</div>}
      {columns.length > 0 && <DataTable columns={columns} rows={rows} />}
    </div>
  );
}

function TaskBlockBody({
  block,
  taskId,
  onChangeBlock,
}: {
  block: TaskBlock;
  taskId: number;
  onChangeBlock: (block: TaskBlock) => void;
}) {
  if (block.kind === 'sql') {
    return (
      <SqlBlockBody
        taskId={taskId}
        block={block}
        onChangeBlock={onChangeBlock}
      />
    );
  }
  if (block.kind === 'aws') {
    return block.columns && block.rows ? (
      <DataTable columns={block.columns} rows={block.rows} />
    ) : null;
  }
  if (block.kind === 'http') {
    return (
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
  }
  if (block.kind === 'snippet') {
    return <SnippetBlockBody taskId={taskId} block={block} />;
  }
  return <MarkdownPreview content={block.content ?? ''} />;
}

function DropPreview({
  width,
  height,
  col,
}: {
  width: number;
  height?: number;
  col?: number;
}) {
  return (
    <div
      className="task-drop-preview"
      style={{
        gridColumn: col ? `${col} / span ${width}` : `span ${width}`,
        ...(height ? { minHeight: `${height}px` } : {}),
      }}
    >
      Soltar acá
    </div>
  );
}

function TaskDashboard({
  task,
  onBack,
  onDelete,
  onChange,
}: {
  task: Task;
  onBack: () => void;
  onDelete: () => void;
  onChange: (task: Task) => void;
}) {
  const ui = useUI();
  const [blocks, setBlocks] = useState<TaskBlock[]>(task.blocks);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    side: DropSide;
  } | null>(null);
  const [freeDrop, setFreeDrop] = useState<{
    col: number;
    width: number;
  } | null>(null);
  const [resize, setResize] = useState<{
    id: string;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    columnWidth: number;
    width: number;
    height: number;
  } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const blockRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    setBlocks(task.blocks);
    setDragId(null);
    setDropTarget(null);
    setFreeDrop(null);
    setResize(null);
    setAddOpen(false);
  }, [task.id]);

  const persist = useCallback(
    async (next: TaskBlock[]) => {
      setBlocks(next);
      try {
        const updated = await api.tasks.update(task.id, { blocks: next });
        onChange(updated);
      } catch (err) {
        ui.toast(
          err instanceof Error ? err.message : 'No se pudo guardar el layout',
          'danger',
        );
      }
    },
    [task.id, onChange, ui],
  );

  const beginDrag = (event: DragEvent<HTMLElement>, id: string) => {
    event.dataTransfer.setData('text/plain', id);
    event.dataTransfer.effectAllowed = 'move';
    setDragId(id);
    setDropTarget(null);
    setFreeDrop(null);
  };

  const columnAt = (clientX: number): number => {
    const grid = gridRef.current;
    if (!grid) return 1;
    const style = getComputedStyle(grid);
    const gap = Number.parseFloat(style.columnGap) || 0;
    const widths = style.gridTemplateColumns
      .split(/\s+/)
      .map((value) => Number.parseFloat(value))
      .filter((value) => Number.isFinite(value));
    if (widths.length === 0) return 1;
    const starts: number[] = [];
    let x = 0;
    for (const width of widths) {
      starts.push(x);
      x += width + gap;
    }
    const relative = clientX - grid.getBoundingClientRect().left;
    let column = 1;
    for (let i = 0; i < starts.length; i += 1) {
      if (relative >= starts[i] - 2) column = i + 1;
    }
    return Math.min(12, Math.max(1, column));
  };

  const measureColumns = (): Map<string, number> => {
    const map = new Map<string, number>();
    for (const block of blocks) {
      const element = blockRefs.current[block.id];
      if (!element) continue;
      map.set(block.id, columnAt(element.getBoundingClientRect().left + 2));
    }
    return map;
  };

  const dropBlock = (
    event: DragEvent<HTMLElement>,
    targetId: string,
    side: DropSide,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const sourceId = dragId ?? event.dataTransfer.getData('text/plain');
    setDragId(null);
    setDropTarget(null);
    setFreeDrop(null);
    if (!sourceId || sourceId === targetId) return;
    const from = blocks.findIndex((block) => block.id === sourceId);
    const to = blocks.findIndex((block) => block.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...blocks];
    const [moved] = next.splice(from, 1);
    let insertAt = to + (side === 'after' ? 1 : 0);
    if (from < insertAt) insertAt -= 1;
    next.splice(insertAt, 0, moved);
    void persist(next.map((block) => ({ ...block, col: undefined })));
  };

  const dropFree = (event: DragEvent<HTMLDivElement>) => {
    const sourceId = dragId ?? event.dataTransfer.getData('text/plain');
    if (!sourceId) return;
    if ((event.target as HTMLElement).closest('.task-block')) return;
    event.preventDefault();
    const source = blocks.find((block) => block.id === sourceId);
    if (!source) return;
    const width = source.width ?? 4;
    const col = Math.min(13 - width, Math.max(1, columnAt(event.clientX)));
    const measured = measureColumns();
    const next = blocks.map((block) =>
      block.id === source.id
        ? { ...block, col }
        : { ...block, col: measured.get(block.id) ?? block.col },
    );
    setDragId(null);
    setDropTarget(null);
    setFreeDrop(null);
    void persist(next);
  };

  const addBlock = (kind: TaskBlockKind) => {
    setAddOpen(false);
    void persist([...blocks, createBlock(kind)]);
  };

  const changeBlock = (next: TaskBlock) => {
    void persist(
      blocks.map((block) => (block.id === next.id ? next : block)),
    );
  };

  const removeBlock = async (block: TaskBlock) => {
    const ok = await ui.confirm({
      title: 'Eliminar card',
      message: `¿Eliminar "${block.title}"?`,
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (!ok) return;
    void persist(blocks.filter((item) => item.id !== block.id));
  };

  const beginResize = (
    event: ReactPointerEvent<HTMLSpanElement>,
    block: TaskBlock,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const grid = gridRef.current;
    const card = event.currentTarget.closest('.task-block') as HTMLElement | null;
    if (!grid || !card) return;
    const gridRect = grid.getBoundingClientRect();
    const columnWidth = Math.max(1, gridRect.width / 12);
    const startWidth = block.width ?? 4;
    const startHeight = block.height ?? card.getBoundingClientRect().height;
    setResize({
      id: block.id,
      startX: event.clientX,
      startY: event.clientY,
      startWidth,
      startHeight,
      columnWidth,
      width: startWidth,
      height: startHeight,
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.buttons !== 1) return;
    setResize((current) => {
      if (!current) return current;
      const width = Math.min(
        12,
        Math.max(
          3,
          current.startWidth +
            Math.round((event.clientX - current.startX) / current.columnWidth),
        ),
      );
      const height = Math.min(
        1_200,
        Math.max(
          120,
          Math.round(
            (current.startHeight + (event.clientY - current.startY)) /
              HEIGHT_STEP,
          ) * HEIGHT_STEP,
        ),
      );
      return { ...current, width, height };
    });
  };

  const endResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!resize) return;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // meh
    }
    const next = blocks.map((block) =>
      block.id === resize.id
        ? { ...block, width: resize.width, height: resize.height }
        : block,
    );
    setResize(null);
    void persist(next);
  };

  const kinds = [...new Set(blocks.map((block) => block.kind))];
  const draggedBlock = dragId
    ? blocks.find((block) => block.id === dragId) ?? null
    : null;
  const draggedIndex = draggedBlock
    ? blocks.findIndex((block) => block.id === draggedBlock.id)
    : -1;
  let previewIndex: number | null = null;
  if (draggedBlock) {
    if (dropTarget) {
      const targetIndex = blocks.findIndex(
        (block) => block.id === dropTarget.id,
      );
      if (targetIndex >= 0) {
        const insertAt = targetIndex + (dropTarget.side === 'after' ? 1 : 0);
        if (draggedIndex !== insertAt && draggedIndex !== insertAt - 1) {
          previewIndex = insertAt;
        }
      }
    } else if (freeDrop) {
      previewIndex = blocks.length;
    }
  }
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
              {blocks.length} {blocks.length === 1 ? 'bloque' : 'bloques'}
              {kinds.length > 0
                ? ` · ${kinds
                    .map((kind) => BLOCK_META[kind].label)
                    .join(' · ')}`
                : ''}
            </span>
          </div>
        </div>
        <div className="task-actions">
          <div className="task-add-wrap">
            <button
              className="btn"
              type="button"
              onClick={() => setAddOpen((open) => !open)}
            >
              + Card
            </button>
            {addOpen && (
              <div className="task-add-menu">
                {BLOCK_ORDER.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => addBlock(kind)}
                  >
                    <Icon name={BLOCK_META[kind].icon} width={14} height={14} />
                    {BLOCK_META[kind].label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            className="link-btn link-btn-danger task-dashboard-delete"
            type="button"
            onClick={onDelete}
          >
            Eliminar tarea
          </button>
        </div>
      </div>

      {blocks.length === 0 ? (
        <p className="connection-empty">
          Esta tarea todavía no tiene bloques. La idea es que puedas sumar
          consultas SQL, logs, recursos de AWS, requests HTTP y snippets.
        </p>
      ) : (
        <div
          className="task-blocks"
          ref={gridRef}
          onDragOver={(event) => {
            const sourceId = dragId ?? event.dataTransfer.getData('text/plain');
            if (!sourceId) return;
            if ((event.target as HTMLElement).closest('.task-block')) {
              setFreeDrop(null);
              return;
            }
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            const source = blocks.find((block) => block.id === sourceId);
            if (!source) return;
            const width = source.width ?? 4;
            const col = Math.min(13 - width, Math.max(1, columnAt(event.clientX)));
            setDropTarget(null);
            setFreeDrop({ col, width });
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node)) return;
            setFreeDrop(null);
          }}
          onDrop={(event) => dropFree(event)}
        >
          {blocks.map((block, index) => {
            const meta = BLOCK_META[block.kind];
            const live = resize?.id === block.id ? resize : null;
            const width = live?.width ?? block.width ?? 4;
            const height = live?.height ?? block.height;
            return (
              <Fragment key={block.id}>
                {previewIndex === index && draggedBlock && (
                  <DropPreview
                    width={draggedBlock.width ?? 4}
                    height={draggedBlock.height}
                    col={freeDrop?.col}
                  />
                )}
                <section
                key={block.id}
                ref={(element) => {
                  blockRefs.current[block.id] = element;
                }}
                className={`task-block task-block-${block.kind}${
                  dragId === block.id ? ' is-dragging' : ''
                }${
                  dropTarget?.id === block.id
                    ? ` is-drop-${dropTarget.side}`
                    : ''
                }`}
                style={{
                  gridColumn: block.col
                    ? `${block.col} / span ${width}`
                    : `span ${width}`,
                  ...(height ? { minHeight: `${height}px` } : {}),
                }}
                onDragOver={(event) => {
                  if (!dragId || dragId === block.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  const rect = event.currentTarget.getBoundingClientRect();
                  const side: DropSide =
                    event.clientX < rect.left + rect.width / 2
                      ? 'before'
                      : 'after';
                  setDropTarget({ id: block.id, side });
                }}
                onDragLeave={() =>
                  setDropTarget((current) =>
                    current?.id === block.id ? null : current,
                  )
                }
                onDrop={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  const side: DropSide =
                    event.clientX < rect.left + rect.width / 2
                      ? 'before'
                      : 'after';
                  dropBlock(event, block.id, side);
                }}
              >
                <div
                  className="task-block-head"
                  draggable
                  onDragStart={(event) => beginDrag(event, block.id)}
                  onDragEnd={() => {
                    setDragId(null);
                    setDropTarget(null);
                    setFreeDrop(null);
                  }}
                >
                  <span className="task-block-kind">
                    <Icon name={meta.icon} width={15} height={15} />
                    {meta.label}
                  </span>
                  <div className="task-block-title">
                    <h2>{block.title}</h2>
                    {block.subtitle ? <p>{block.subtitle}</p> : null}
                  </div>
                  <span
                    className="task-drag-handle"
                    role="button"
                    tabIndex={0}
                    title="Arrastrar bloque"
                    aria-label="Arrastrar bloque"
                  >
                    ⠿
                  </span>
                  <button
                    className="task-block-delete"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      void removeBlock(block);
                    }}
                    title="Eliminar card"
                    aria-label={`Eliminar ${block.title}`}
                  >
                    ×
                  </button>
                </div>
                <div className="task-block-body">
                  <TaskBlockBody
                    block={block}
                    taskId={task.id}
                    onChangeBlock={changeBlock}
                  />
                </div>
                <span
                  className="task-resize-handle"
                  role="button"
                  tabIndex={-1}
                  onPointerDown={(event) => beginResize(event, block)}
                  onPointerMove={moveResize}
                  onPointerUp={endResize}
                  onPointerCancel={endResize}
                  title="Estirar bloque"
                  aria-label="Estirar bloque"
                />
              </section>
              </Fragment>
            );
          })}
          {previewIndex === blocks.length && draggedBlock && (
            <DropPreview
              width={draggedBlock.width ?? 4}
              height={draggedBlock.height}
              col={freeDrop?.col}
            />
          )}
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

  const replaceTask = (updated: Task) => {
    setTasks((current) =>
      sortTasks(current.map((task) => (task.id === updated.id ? updated : task))),
    );
  };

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
        onChange={replaceTask}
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
