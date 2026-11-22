import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '../components';
import {
  api,
  type ScratchpadNote,
  type ScratchpadNoteDetail,
} from '../lib/api';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

function wordsIn(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function noteLabel(note: ScratchpadNote): string {
  return note.title.trim() || 'Sin título';
}

function noteTime(iso: string): string {
  return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
}

export default function Scratchpad() {
  const [notes, setNotes] = useState<ScratchpadNote[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const latestTitle = useRef('');
  const latestContent = useRef('');
  const selectedRef = useRef<number | null>(null);
  const dirty = useRef(false);
  const skipNext = useRef(true);
  const saveTimer = useRef<number | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const applyDetail = (detail: ScratchpadNoteDetail) => {
    setTitle(detail.title);
    setContent(detail.content);
    latestTitle.current = detail.title;
    latestContent.current = detail.content;
    selectedRef.current = detail.id;
    setSelectedId(detail.id);
    setSavedAt(detail.updatedAt);
    setStatus('saved');
    dirty.current = false;
    skipNext.current = true;
    setLoaded(true);
  };

  const clearTimer = () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  };

  const saveNote = async (id: number, nextTitle: string, nextContent: string) => {
    setStatus('saving');
    try {
      const data = await api.scratchpad.update(id, nextTitle, nextContent);
      setSavedAt(data.updatedAt);
      setStatus('saved');
      setError(null);
      setNotes((current) =>
        current.map((note) =>
          note.id === id
            ? {
                ...note,
                title: data.title,
                preview: data.preview,
                updatedAt: data.updatedAt,
              }
            : note,
        ),
      );
      if (
        id === selectedRef.current &&
        nextTitle === latestTitle.current &&
        nextContent === latestContent.current
      ) {
        dirty.current = false;
      }
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : 'No pude guardar la nota');
    }
  };

  const flushCurrent = async () => {
    const id = selectedRef.current;
    if (!id || !dirty.current) return;
    clearTimer();
    await saveNote(id, latestTitle.current, latestContent.current);
  };

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        let list = await api.scratchpad.list();
        if (list.length === 0) {
          const created = await api.scratchpad.create();
          list = [created];
        }
        if (!alive) return;
        setNotes(list);
        const first = list[0];
        const detail = await api.scratchpad.get(first.id);
        if (!alive) return;
        applyDetail(detail);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'No pude cargar las notas');
        setStatus('error');
      }
    };

    void load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    latestTitle.current = title;
  }, [title]);

  useEffect(() => {
    latestContent.current = content;
  }, [content]);

  useEffect(() => {
    if (!loaded || !selectedId) return;
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }

    dirty.current = true;
    setStatus('saving');
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      void saveNote(selectedId, title, content);
    }, 700);

    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, loaded, selectedId]);

  useEffect(() => {
    return () => {
      const id = selectedRef.current;
      if (id && dirty.current) {
        void api.scratchpad
          .update(id, latestTitle.current, latestContent.current)
          .catch(() => {});
      }
    };
  }, []);

  const selectNote = async (id: number) => {
    if (id === selectedRef.current) return;
    clearTimer();
    await flushCurrent();
    setLoaded(false);
    try {
      const detail = await api.scratchpad.get(id);
      applyDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude abrir la nota');
      setStatus('error');
    }
  };

  const createNote = async () => {
    clearTimer();
    await flushCurrent();
    try {
      const detail = await api.scratchpad.create();
      setNotes((current) => [detail, ...current]);
      applyDetail(detail);
      window.setTimeout(() => titleRef.current?.focus(), 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude crear la nota');
      setStatus('error');
    }
  };

  const deleteNote = async () => {
    const id = selectedRef.current;
    if (!id) return;
    if (!window.confirm('¿Eliminar esta nota?')) return;

    clearTimer();
    dirty.current = false;
    setLoaded(false);
    try {
      await api.scratchpad.remove(id);
      const remaining = notes.filter((note) => note.id !== id);
      if (remaining.length > 0) {
        setNotes(remaining);
        const detail = await api.scratchpad.get(remaining[0].id);
        applyDetail(detail);
      } else {
        const detail = await api.scratchpad.create();
        setNotes([detail]);
        applyDetail(detail);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar la nota');
      setStatus('error');
    }
  };

  const statusText =
    status === 'saving'
      ? 'Guardando…'
      : status === 'error'
        ? 'No se pudo guardar'
        : savedAt
          ? `Guardado ${new Date(savedAt).toLocaleTimeString('es-AR', {
              hour: '2-digit',
              minute: '2-digit',
            })}`
          : 'Sin guardar';

  return (
    <div className="scratchpad-page">
      <PageHeader
        icon="note"
        title="Scratchpad"
        subtitle="Tus notas, guardadas localmente."
        actions={
          <span className={`scratchpad-status${status === 'error' ? ' is-error' : ''}`}>
            {statusText}
          </span>
        }
      />

      {error && <div className="alert">{error}</div>}

      <div className="scratchpad-layout">
        <aside className="scratchpad-list">
          <div className="scratchpad-list-head">
            <button className="btn btn-sm" type="button" onClick={() => void createNote()}>
              + Nueva nota
            </button>
          </div>
          <div className="scratchpad-notes">
            {notes.map((note) => (
              <button
                key={note.id}
                type="button"
                className={`scratchpad-note${note.id === selectedId ? ' is-active' : ''}`}
                onClick={() => void selectNote(note.id)}
              >
                <strong>{noteLabel(note)}</strong>
                <small>{note.preview || 'Vacío'}</small>
                <time>{noteTime(note.updatedAt)}</time>
              </button>
            ))}
          </div>
        </aside>

        <div className="scratchpad-card">
          <input
            ref={titleRef}
            className="scratchpad-title"
            value={title}
            disabled={!loaded}
            maxLength={200}
            placeholder="Sin título"
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => void flushCurrent()}
          />
          <textarea
            className="scratchpad-editor"
            value={content}
            disabled={!loaded}
            spellCheck
            placeholder={loaded ? 'Escribí acá…' : 'Cargando…'}
            onChange={(event) => setContent(event.target.value)}
            onBlur={() => void flushCurrent()}
          />
        </div>
      </div>

      <div className="scratchpad-footer">
        <span>
          {wordsIn(content)} palabra(s) · {content.length} caracteres
        </span>
        <button
          className="btn btn-sm btn-danger"
          type="button"
          onClick={() => void deleteNote()}
          disabled={!loaded}
        >
          Eliminar nota
        </button>
      </div>
    </div>
  );
}
