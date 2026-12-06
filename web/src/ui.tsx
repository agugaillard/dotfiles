import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useI18n } from './lib/i18n';

export type ToastTone = 'default' | 'ok' | 'danger';

type ToastItem = {
  id: number;
  message: string;
  tone: ToastTone;
};

export type ConfirmOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};

export type PromptOptions = {
  title: string;
  label?: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
};

type DialogState =
  | {
      kind: 'confirm';
      options: ConfirmOptions;
      resolve: (value: boolean) => void;
    }
  | {
      kind: 'prompt';
      options: PromptOptions;
      resolve: (value: string | null) => void;
    };

type UIContextValue = {
  toast: (message: string, tone?: ToastTone) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
};

const UIContext = createContext<UIContextValue | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const nextToastId = useRef(1);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, tone: ToastTone = 'default') => {
      const id = nextToastId.current++;
      setToasts((current) => [...current.slice(-3), { id, message, tone }]);
      window.setTimeout(() => dismissToast(id), 2800);
    },
    [dismissToast],
  );

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setDialog({ kind: 'confirm', options, resolve });
    });
  }, []);

  const prompt = useCallback((options: PromptOptions) => {
    return new Promise<string | null>((resolve) => {
      setPromptValue(options.initialValue ?? '');
      setDialog({ kind: 'prompt', options, resolve });
    });
  }, []);

  const closeDialog = useCallback(() => {
    setDialog((current) => {
      if (!current) return null;
      if (current.kind === 'confirm') current.resolve(false);
      else current.resolve(null);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!dialog) return;
    const timer = window.setTimeout(() => {
      if (dialog.kind === 'prompt') {
        inputRef.current?.focus();
        inputRef.current?.select();
      } else {
        confirmBtnRef.current?.focus();
      }
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDialog();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [dialog, closeDialog]);

  return (
    <UIContext.Provider value={{ toast, confirm, prompt }}>
      {children}

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`toast toast-${item.tone}`}
              onClick={() => dismissToast(item.id)}
            >
              {item.message}
            </button>
          ))}
        </div>
      )}

      {dialog && (
        <div className="modal-backdrop" onMouseDown={closeDialog}>
          <div
            className="move-dialog ui-dialog"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{dialog.options.title}</strong>
              </div>
            </div>

            {dialog.kind === 'confirm' ? (
              <div className="move-dialog-body ui-dialog-body">
                {dialog.options.message && (
                  <p className="ui-dialog-message">{dialog.options.message}</p>
                )}
                <div className="move-dialog-actions">
                  <button className="btn" type="button" onClick={closeDialog}>
                    {dialog.options.cancelLabel ?? t('Cancel', 'Cancelar')}
                  </button>
                  <button
                    ref={confirmBtnRef}
                    className={`btn ${dialog.options.danger ? 'btn-danger-solid' : 'btn-primary'}`}
                    type="button"
                    onClick={() => {
                      dialog.resolve(true);
                      setDialog(null);
                    }}
                  >
                    {dialog.options.confirmLabel ?? t('Confirm', 'Confirmar')}
                  </button>
                </div>
              </div>
            ) : (
              <form
                className="move-dialog-body move-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const cleaned = promptValue.trim();
                  if (!cleaned) return;
                  dialog.resolve(cleaned);
                  setDialog(null);
                }}
              >
                <label className="field">
                  {dialog.options.label && <span>{dialog.options.label}</span>}
                  <input
                    ref={inputRef}
                    value={promptValue}
                    placeholder={dialog.options.placeholder}
                    onChange={(event) => setPromptValue(event.target.value)}
                  />
                </label>
                <div className="move-dialog-actions">
                  <button className="btn" type="button" onClick={closeDialog}>
                    {dialog.options.cancelLabel ?? t('Cancel', 'Cancelar')}
                  </button>
                  <button
                    className="btn btn-primary"
                    type="submit"
                    disabled={!promptValue.trim()}
                  >
                    {dialog.options.confirmLabel ?? t('Save', 'Guardar')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </UIContext.Provider>
  );
}

export function useUI(): UIContextValue {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error('useUI must be used inside UIProvider');
  return ctx;
}
