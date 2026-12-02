import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../icons';
import { api, type Task } from '../lib/api';
import { useUI } from '../ui';

function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      b.createdAt.localeCompare(a.createdAt) ||
      b.id - a.id,
  );
}

export default function Tasks() {
  const ui = useUI();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setTasks(await api.tasks.list());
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

  const createTask = async () => {
    const title = await ui.prompt({
      title: 'Nueva tarea',
      label: 'Título',
      placeholder: '¿Qué hay que hacer?',
      confirmLabel: 'Crear',
    });
    if (!title?.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api.tasks.create(title.trim());
      setTasks((current) => sortTasks([created, ...current]));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la tarea');
    } finally {
      setCreating(false);
    }
  };

  const toggleTask = async (task: Task, done: boolean) => {
    setBusyId(task.id);
    setError(null);
    setTasks((current) =>
      sortTasks(
        current.map((item) => (item.id === task.id ? { ...item, done } : item)),
      ),
    );
    try {
      const updated = await api.tasks.update(task.id, { done });
      setTasks((current) =>
        sortTasks(
          current.map((item) => (item.id === task.id ? updated : item)),
        ),
      );
    } catch (err) {
      setTasks((current) =>
        sortTasks(
          current.map((item) =>
            item.id === task.id ? { ...item, done: task.done } : item,
          ),
        ),
      );
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la tarea');
    } finally {
      setBusyId(null);
    }
  };

  const removeTask = async (task: Task) => {
    setBusyId(task.id);
    setError(null);
    try {
      await api.tasks.delete(task.id);
      setTasks((current) => current.filter((item) => item.id !== task.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo borrar la tarea');
    } finally {
      setBusyId(null);
    }
  };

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
          {tasks.map((task) => (
            <li
              key={task.id}
              className={`task-row${task.done ? ' is-done' : ''}`}
            >
              <input
                type="checkbox"
                checked={task.done}
                onChange={(event) => void toggleTask(task, event.target.checked)}
                disabled={busyId === task.id}
                aria-label={`Marcar ${task.title}`}
              />
              <span className="task-title">{task.title}</span>
              <button
                className="link-btn task-delete"
                type="button"
                onClick={() => void removeTask(task)}
                disabled={busyId === task.id}
              >
                Eliminar
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
