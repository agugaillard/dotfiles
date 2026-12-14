import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Icon } from './icons';
import { api, type AuthenticatorKey } from './lib/api';
import { useI18n } from './lib/i18n';
import { parseOtpAuthQr, type TotpKey } from './lib/totp';
import { useUI } from './ui';

export function QrImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported?: (keys: AuthenticatorKey[]) => void;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const scanRef = useRef<() => void>(() => {});
  const handledRef = useRef(false);
  const importRef = useRef<(keys: TotpKey[]) => void>(() => {});
  const [status, setStatus] = useState<'starting' | 'scanning' | 'importing' | 'error'>(
    'starting',
  );
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState('');

  const stopCamera = () => {
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
    if (scanTimerRef.current) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
  };

  importRef.current = async (keys: TotpKey[]) => {
    if (keys.length === 0) {
      setError(t('No TOTP keys found in this QR.', 'No se encontraron keys TOTP en este QR.'));
      return;
    }
    setStatus('importing');
    setError(null);
    try {
      const result = await api.authenticator.keys.import(
        keys.map((key) => ({ ...key })),
      );
      onImported?.(result.keys);
      ui.toast(
        keys.length === 1
          ? t('1 authenticator key imported', '1 key del autenticador importada')
          : t('{count} authenticator keys imported', '{count} keys del autenticador importadas', {
              count: keys.length,
            }),
        'ok',
      );
      stopCamera();
      onClose();
    } catch (err) {
      setStatus('scanning');
      handledRef.current = false;
      setError(
        err instanceof Error
          ? err.message
          : t('Could not import the keys.', 'No se pudieron importar las keys.'),
      );
      scanTimerRef.current = window.setTimeout(() => scanRef.current(), 300);
    }
  };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    handledRef.current = false;
    setStatus('starting');
    setError(null);
    setManual('');

    const scan = () => {
      if (!alive || handledRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        const width = video.videoWidth;
        const height = video.videoHeight;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (context) {
          context.drawImage(video, 0, 0, width, height);
          const image = context.getImageData(0, 0, width, height);
          const result = jsQR(image.data, width, height);
          if (result?.data) {
            const keys = parseOtpAuthQr(result.data);
            if (keys.length > 0) {
              handledRef.current = true;
              importRef.current(keys);
              return;
            }
          }
        }
      }
      scanTimerRef.current = window.setTimeout(scan, 250);
    };
    scanRef.current = scan;

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setError(
          t(
            'This browser cannot access the camera. Paste the QR content below instead.',
            'Este navegador no puede acceder a la cámara. Pegá el contenido del QR abajo.',
          ),
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!alive) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        if (!alive) return;
        setStatus('scanning');
        scan();
      } catch (err) {
        setStatus('error');
        setError(
          err instanceof Error
            ? err.message
            : t(
                'Could not access the camera. Paste the QR content below instead.',
                'No se pudo acceder a la cámara. Pegá el contenido del QR abajo.',
              ),
        );
      }
    };

    void start();
    return () => {
      alive = false;
      stopCamera();
    };
  }, [open]);

  if (!open) return null;

  const importManual = () => {
    const keys = parseOtpAuthQr(manual);
    if (keys.length === 0) {
      setError(
        t(
          'Paste a Google Authenticator QR (otpauth-migration://) or otpauth:// URI.',
          'Pegá un QR de Google Authenticator (otpauth-migration://) o una URI otpauth://.',
        ),
      );
      return;
    }
    handledRef.current = true;
    void importRef.current(keys);
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="move-dialog devutils-qr-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('Import Google Authenticator QR', 'Importar QR de Google Authenticator')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="move-dialog-head">
          <div className="move-dialog-title">
            <strong>{t('Import Google Authenticator', 'Importar Google Authenticator')}</strong>
            <span className="muted">
              {t(
                'Point the camera at the export QR code.',
                'Apuntá la cámara al QR de exportación.',
              )}
            </span>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            aria-label={t('Close', 'Cerrar')}
          >
            ✕
          </button>
        </div>
        <div className="move-dialog-body devutils-qr-body">
          <div className="devutils-qr-video-wrap">
            <video ref={videoRef} className="devutils-qr-video" muted playsInline />
            {status !== 'scanning' && status !== 'importing' && (
              <div className="devutils-qr-overlay">
                {status === 'starting'
                  ? t('Starting camera…', 'Iniciando cámara…')
                  : t('Camera unavailable', 'Cámara no disponible')}
              </div>
            )}
            {status === 'importing' && (
              <div className="devutils-qr-overlay">
                {t('Importing keys…', 'Importando keys…')}
              </div>
            )}
          </div>
          <canvas ref={canvasRef} hidden />
          {error && <div className="alert alert-tight">{error}</div>}
          <label className="field">
            <span>{t('Or paste the QR content', 'O pegá el contenido del QR')}</span>
            <textarea
              rows={3}
              value={manual}
              spellCheck={false}
              placeholder="otpauth-migration://offline?data=…"
              onChange={(event) => setManual(event.target.value)}
            />
          </label>
          <div className="devutils-actions">
            <button
              className="btn btn-primary btn-sm"
              type="button"
              disabled={!manual.trim() || status === 'importing'}
              onClick={importManual}
            >
              <Icon name="plus" width={12} height={12} />
              {t('Import pasted QR', 'Importar QR pegado')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

