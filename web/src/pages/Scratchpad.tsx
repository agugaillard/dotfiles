import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '../components';
import { api } from '../lib/api';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

function wordsIn(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export default function Scratchpad() {
  const [content, setContent] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const latest = useRef('');
  const dirty = useRef(false);
  const skipNext = useRef(true);

  useEffect(() => {
    let alive = true;

    api.scratchpad
      .get()
      .then((data) => {
        if (!alive) return;
        setContent(data.content);
        latest.current = data.content;
        setSavedAt(data.updatedAt);
        setStatus('saved');
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'No pude cargar el scratchpad');
        setStatus('error');
        setLoaded(true);
      });

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    latest.current = content;
  }, [content]);

  const persist = async (text: string) => {
    setStatus('saving');
    try {
      const data = await api.scratchpad.save(text);
      setSavedAt(data.updatedAt);
      setStatus('saved');
      setError(null);
      if (text === latest.current) dirty.current = false;
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : 'No pude guardar');
    }
  };

  useEffect(() => {
    if (!loaded) return;
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }

    dirty.current = true;
    setStatus('saving');
    const timer = window.setTimeout(() => {
      void persist(content);
    }, 700);

    return () => window.clearTimeout(timer);
    // persist usa refs/estado estable para este guardado
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, loaded]);

  useEffect(() => {
    return () => {
      if (dirty.current) {
        void api.scratchpad.save(latest.current).catch(() => {});
      }
    };
  }, []);

  const clear = () => {
    if (!window.confirm('¿Vaciar el scratchpad?')) return;
    setContent('');
    latest.current = '';
    dirty.current = true;
    void persist('');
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
        subtitle="Un espacio para anotar lo que se te ocurra."
        actions={
          <span className={`scratchpad-status${status === 'error' ? ' is-error' : ''}`}>
            {statusText}
          </span>
        }
      />

      {error && <div className="alert">{error}</div>}

      <div className="scratchpad-card">
        <textarea
          className="scratchpad-editor"
          value={content}
          disabled={!loaded}
          autoFocus
          spellCheck
          placeholder={loaded ? 'Escribí acá…' : 'Cargando…'}
          onChange={(event) => setContent(event.target.value)}
          onBlur={() => {
            if (loaded && dirty.current) void persist(latest.current);
          }}
        />
      </div>

      <div className="scratchpad-footer">
        <span>
          {wordsIn(content)} palabra(s) · {content.length} caracteres
        </span>
        <button className="btn btn-sm" type="button" onClick={clear} disabled={!loaded}>
          Vaciar
        </button>
      </div>
    </div>
  );
}
