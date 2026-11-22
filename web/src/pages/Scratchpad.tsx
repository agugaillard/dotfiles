import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '../components';
import CodeEditor, { type CodeLanguage } from '../CodeEditor';
import {
  api,
  type ScratchpadFolder,
  type ScratchpadNote,
  type ScratchpadNoteDetail,
} from '../lib/api';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const LANGUAGES: { value: CodeLanguage; label: string }[] = [
  { value: 'markdown', label: 'Markdown' },
  { value: 'text', label: 'Texto' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'python', label: 'Python' },
  { value: 'sql', label: 'SQL' },
  { value: 'json', label: 'JSON' },
  { value: 'html', label: 'HTML' },
  { value: 'css', label: 'CSS' },
  { value: 'yaml', label: 'YAML' },
  { value: 'bash', label: 'Bash' },
];

function wordsIn(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function noteLabel(note: ScratchpadNote): string {
  return note.title.trim() || 'Sin título';
}

export default function Scratchpad() {
  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem('xj-scratchpad-panel-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [folders, setFolders] = useState<ScratchpadFolder[]>([]);
  const [notes, setNotes] = useState<ScratchpadNote[]>([]);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [activeFolderId, setActiveFolderId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [folderId, setFolderId] = useState<number | null>(null);
  const [language, setLanguage] = useState<CodeLanguage>('markdown');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const latestTitle = useRef('');
  const latestContent = useRef('');
  const latestFolder = useRef<number | null>(null);
  const latestLanguage = useRef<CodeLanguage>('markdown');
  const selectedRef = useRef<number | null>(null);
  const dirty = useRef(false);
  const skipNext = useRef(true);
  const saveTimer = useRef<number | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const clearTimer = () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  };

  const applyDetail = (detail: ScratchpadNoteDetail) => {
    setTitle(detail.title);
    setContent(detail.content);
    setFolderId(detail.folderId);
    setActiveFolderId(detail.folderId);
    setLanguage((detail.language as CodeLanguage) || 'markdown');
    latestTitle.current = detail.title;
    latestContent.current = detail.content;
    latestFolder.current = detail.folderId;
    latestLanguage.current = (detail.language as CodeLanguage) || 'markdown';
    selectedRef.current = detail.id;
    setSelectedId(detail.id);
    setSavedAt(detail.updatedAt);
    setStatus('saved');
    dirty.current = false;
    skipNext.current = true;
    setLoaded(true);
  };

  const saveNote = async (
    id: number,
    nextTitle: string,
    nextContent: string,
    nextFolderId: number | null,
    nextLanguage: CodeLanguage,
  ) => {
    setStatus('saving');
    try {
      const data = await api.scratchpad.update(
        id,
        nextTitle,
        nextContent,
        nextFolderId,
        nextLanguage,
      );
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
                folderId: data.folderId,
                language: data.language,
                updatedAt: data.updatedAt,
              }
            : note,
        ),
      );
      if (
        id === selectedRef.current &&
        nextTitle === latestTitle.current &&
        nextContent === latestContent.current &&
        nextFolderId === latestFolder.current &&
        nextLanguage === latestLanguage.current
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
    await saveNote(
      id,
      latestTitle.current,
      latestContent.current,
      latestFolder.current,
      latestLanguage.current,
    );
  };

  const refreshLists = async () => {
    const [list, folderList] = await Promise.all([
      api.scratchpad.list(),
      api.scratchpad.folders.list(),
    ]);
    setNotes(list);
    setFolders(folderList);
    setExpanded((current) => {
      const next = new Set(current);
      for (const folder of folderList) next.add(folder.id);
      return next;
    });
    return list;
  };

  useEffect(() => {
    let alive = true;
    Promise.all([api.scratchpad.list(), api.scratchpad.folders.list()])
      .then(async ([list, folderList]) => {
        if (!alive) return;
        setFolders(folderList);
        setExpanded(new Set(folderList.map((folder) => folder.id)));
        if (list.length === 0) {
          const created = await api.scratchpad.create();
          if (!alive) return;
          setNotes([created]);
          applyDetail(created);
          return;
        }
        setNotes(list);
        const detail = await api.scratchpad.get(list[0].id);
        if (!alive) return;
        applyDetail(detail);
      })
      .catch((err: unknown) => {
        if (alive) {
          setError(err instanceof Error ? err.message : 'No pude cargar las notas');
          setStatus('error');
        }
      });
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
    latestFolder.current = folderId;
  }, [folderId]);

  useEffect(() => {
    try {
      localStorage.setItem(
        'xj-scratchpad-panel-collapsed',
        panelCollapsed ? '1' : '0',
      );
    } catch {
      // sin localStorage
    }
  }, [panelCollapsed]);

  useEffect(() => {
    latestLanguage.current = language;
  }, [language]);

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
      void saveNote(selectedId, title, content, folderId, language);
    }, 700);
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, folderId, language, loaded, selectedId]);

  useEffect(() => {
    return () => {
      const id = selectedRef.current;
      if (id && dirty.current) {
        void api.scratchpad
          .update(
            id,
            latestTitle.current,
            latestContent.current,
            latestFolder.current,
            latestLanguage.current,
          )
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
      const detail = await api.scratchpad.create('', '', activeFolderId, language);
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

  const removeNote = async (note: ScratchpadNote) => {
    if (note.id === selectedRef.current) {
      await deleteNote();
      return;
    }
    if (!window.confirm(`¿Eliminar "${noteLabel(note)}"?`)) return;
    clearTimer();
    await flushCurrent();
    try {
      await api.scratchpad.remove(note.id);
      setNotes((current) => current.filter((item) => item.id !== note.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar la nota');
    }
  };

  const createFolder = async (parentId: number | null) => {
    const name = window.prompt(parentId ? 'Nombre de la subcarpeta' : 'Nombre de la carpeta')?.trim();
    if (!name) return;
    try {
      const folder = await api.scratchpad.folders.create(name, parentId);
      setFolders((current) => [...current, folder]);
      setExpanded((current) => {
        const next = new Set(current);
        next.add(folder.id);
        if (parentId) next.add(parentId);
        return next;
      });
      setActiveFolderId(folder.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude crear la carpeta');
    }
  };

  const renameFolder = async (folder: ScratchpadFolder) => {
    const name = window.prompt('Nuevo nombre', folder.name)?.trim();
    if (!name || name === folder.name) return;
    try {
      const updated = await api.scratchpad.folders.update(folder.id, name);
      setFolders((current) =>
        current.map((item) => (item.id === folder.id ? updated : item)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude renombrar la carpeta');
    }
  };

  const removeFolder = async (folder: ScratchpadFolder) => {
    if (!window.confirm(`¿Eliminar la carpeta "${folder.name}" y todas sus notas?`)) return;
    clearTimer();
    dirty.current = false;
    try {
      await api.scratchpad.folders.remove(folder.id);
      setActiveFolderId(null);
      const list = await refreshLists();
      if (selectedId && !list.some((note) => note.id === selectedId)) {
        if (list[0]) await selectNote(list[0].id);
        else await createNote();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar la carpeta');
    }
  };

  const toggleFolder = (id: number) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const flattenedFolders: { folder: ScratchpadFolder; depth: number }[] = [];
  const walkFolders = (parentId: number | null, depth: number) => {
    for (const folder of folders.filter((item) => item.parentId === parentId)) {
      flattenedFolders.push({ folder, depth });
      walkFolders(folder.id, depth + 1);
    }
  };
  walkFolders(null, 0);

  const noteItem = (note: ScratchpadNote, depth: number) => (
    <div key={note.id} className={`http-saved${note.id === selectedId ? ' is-active' : ''}`}>
      <button
        className="http-saved-main"
        type="button"
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => void selectNote(note.id)}
      >
        <span className="http-saved-text">
          <strong>{noteLabel(note)}</strong>
          <small>{note.preview || 'Vacío'}</small>
        </span>
      </button>
      <button
        className="http-saved-delete"
        type="button"
        title="Eliminar nota"
        onClick={() => void removeNote(note)}
      >
        ✕
      </button>
    </div>
  );

  const renderTree = (parentId: number | null, depth: number) => (
    <>
      {folders
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => {
          const isExpanded = expanded.has(folder.id);
          return (
            <div key={folder.id}>
              <div
                className={`http-folder-row${activeFolderId === folder.id ? ' is-active' : ''}`}
                style={{ paddingLeft: 4 + depth * 14 }}
              >
                <button
                  className="http-folder-toggle"
                  type="button"
                  onClick={() => toggleFolder(folder.id)}
                  aria-label={isExpanded ? 'Contraer carpeta' : 'Expandir carpeta'}
                >
                  {isExpanded ? '▾' : '▸'}
                </button>
                <button
                  className="http-folder-main"
                  type="button"
                  onClick={() => {
                    setActiveFolderId(folder.id);
                    if (!isExpanded) toggleFolder(folder.id);
                  }}
                >
                  <span>{folder.name}</span>
                </button>
                <span className="http-folder-actions">
                  <button type="button" title="Nueva subcarpeta" onClick={() => void createFolder(folder.id)}>
                    +
                  </button>
                  <button type="button" title="Renombrar" onClick={() => void renameFolder(folder)}>
                    ✎
                  </button>
                  <button type="button" title="Eliminar" onClick={() => void removeFolder(folder)}>
                    ✕
                  </button>
                </span>
              </div>
              {isExpanded && renderTree(folder.id, depth + 1)}
            </div>
          );
        })}
      {notes.filter((note) => note.folderId === parentId).map((note) => noteItem(note, depth))}
    </>
  );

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
        subtitle="Tus notas, con carpetas y resaltado por lenguaje."
        actions={
          <>
            <span className={`scratchpad-status${status === 'error' ? ' is-error' : ''}`}>
              {statusText}
            </span>
            <button
              className="btn"
              type="button"
              onClick={() => setPanelCollapsed((value) => !value)}
            >
              {panelCollapsed ? 'Mostrar panel' : 'Ocultar panel'}
            </button>
          </>
        }
      />

      {error && <div className="alert">{error}</div>}

      <div
        className={`http-layout scratchpad-layout${panelCollapsed ? ' is-collapsed' : ''}`}
      >
        {!panelCollapsed && (
        <aside className="http-list">
          <div className="http-list-head">
            <button className="btn btn-sm" type="button" onClick={() => void createNote()}>
              + Nota
            </button>
            <button className="btn btn-sm" type="button" onClick={() => void createFolder(activeFolderId)}>
              + Carpeta
            </button>
          </div>
          <div className="http-saved-list">
            {renderTree(null, 0)}
            {notes.length === 0 && folders.length === 0 && (
              <p className="http-empty">No hay notas.</p>
            )}
          </div>
        </aside>
        )}

        <div className="http-main">
          <div className="scratchpad-card">
            <div className="scratchpad-title-row">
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
              <select
                className="http-folder-select scratchpad-language-select"
                value={language}
                title="Lenguaje"
                disabled={!loaded}
                onChange={(event) => setLanguage(event.target.value as CodeLanguage)}
              >
                {LANGUAGES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
              <select
                className="http-folder-select"
                value={folderId ?? ''}
                title="Carpeta"
                disabled={!loaded}
                onChange={(event) => {
                  const value = event.target.value ? Number(event.target.value) : null;
                  setFolderId(value);
                  setActiveFolderId(value);
                }}
              >
                <option value="">Sin carpeta</option>
                {flattenedFolders.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {'— '.repeat(depth)}
                    {folder.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="scratchpad-editor-wrap">
              <CodeEditor
                key={`${selectedId ?? 'new'}-${language}`}
                language={language}
                height="100%"
                value={content}
                onChange={setContent}
                placeholderText="Escribí acá…"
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
      </div>
    </div>
  );
}
