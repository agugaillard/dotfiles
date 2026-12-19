import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons';
import { api } from './lib/api';
import { useI18n } from './lib/i18n';
import { MarkdownPreview } from './lib/markdown';

type Visual = { file: string; title?: string };

function parseVisual(raw: string): Visual | null {
  const attrs: Record<string, string> = {};
  const pattern = /([A-Za-z][\w-]*)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    attrs[match[1]] = match[2];
  }
  const file = attrs.file?.trim();
  if (!file) return null;
  return {
    file,
    ...(attrs.title?.trim() ? { title: attrs.title.trim() } : {}),
  };
}

function VisualBlock({
  agentId,
  environment,
  visual,
}: {
  agentId: string;
  environment: string | null;
  visual: Visual;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [frameHeight, setFrameHeight] = useState<number | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const url = api.agents.visualUrl(agentId, visual.file, environment);
  const title = visual.title || visual.file;
  const isImage = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(visual.file);

  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    },
    [],
  );

  const measureFrame = () => {
    const frame = frameRef.current;
    if (!frame) return;
    try {
      const doc = frame.contentDocument;
      const body = doc?.body;
      if (!doc || !body) return;
      const measure = () => {
        const style = doc.defaultView?.getComputedStyle(body);
        const marginTop = Number.parseFloat(style?.marginTop ?? '0') || 0;
        const marginBottom = Number.parseFloat(style?.marginBottom ?? '0') || 0;
        const height = Math.ceil(
          Math.max(body.getBoundingClientRect().height, body.scrollHeight) +
            marginTop +
            marginBottom,
        );
        if (height > 0) setFrameHeight(height);
      };
      measure();
      observerRef.current?.disconnect();
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(measure);
        observer.observe(body);
        if (doc.documentElement) observer.observe(doc.documentElement);
        observerRef.current = observer;
      }
    } catch {
      // Keep the default fixed height if the frame cannot be measured.
    }
  };
  const canExpand = !isImage && frameHeight !== null && frameHeight > 520;
  const maxFrameHeight = expanded ? 820 : 520;
  const frameStyle =
    !isImage && frameHeight !== null
      ? { height: `${Math.min(frameHeight, maxFrameHeight)}px` }
      : undefined;

  return (
    <figure className={`agent-visual-block${expanded ? ' is-expanded' : ''}`}>
      <figcaption className="agent-visual-head">
        <span className="agent-visual-title-wrap">
          <Icon name={isImage ? 'eye' : 'sparkles'} width={12} height={12} />
          <span className="agent-visual-title" title={title}>
            {title}
          </span>
        </span>
        <span className="agent-visual-actions">
          {canExpand && (
            <button
              type="button"
              className="agent-visual-btn"
              onClick={() => setExpanded((value) => !value)}
              title={
                expanded
                  ? t('Collapse height', 'Reducir altura')
                  : t('Expand height', 'Expandir altura')
              }
            >
              <Icon
                name={expanded ? 'minimize' : 'maximize'}
                width={11}
                height={11}
              />
              {expanded ? t('Compact', 'Compactar') : t('Expand', 'Expandir')}
            </button>
          )}
          <a
            className="agent-visual-open"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {t('Open', 'Abrir')}
            <Icon name="external" width={11} height={11} />
          </a>
        </span>
      </figcaption>
      {isImage ? (
        <a
          className="agent-visual-image-link"
          href={url}
          target="_blank"
          rel="noreferrer"
          title={t('Open full image', 'Abrir imagen completa')}
        >
          <img
            className="agent-visual-image"
            src={url}
            alt={title}
            loading="lazy"
          />
        </a>
      ) : (
        <iframe
          ref={frameRef}
          className="agent-visual-frame"
          src={url}
          title={title}
          sandbox="allow-same-origin"
          loading="lazy"
          referrerPolicy="no-referrer"
          style={frameStyle}
          onLoad={measureFrame}
        />
      )}
    </figure>
  );
}

function AttachmentBlock({
  agentId,
  environment,
  path,
}: {
  agentId: string;
  environment: string | null;
  path: string;
}) {
  const { t } = useI18n();
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  const url = api.agents.attachmentUrl(agentId, path, environment);
  const title = path.split('/').pop() || path;
  return (
    <figure className="agent-attachment-block">
      <a
        className="agent-visual-image-link"
        href={url}
        target="_blank"
        rel="noreferrer"
        title={t('Open full image', 'Abrir imagen completa')}
      >
        <img
          className="agent-visual-image agent-attachment-image"
          src={url}
          alt={title}
          loading="lazy"
          onError={() => setMissing(true)}
        />
      </a>
    </figure>
  );
}

export function AgentMessageContent({
  content,
  images = [],
  agentId,
  environment,
}: {
  content: string;
  images?: string[];
  agentId: string;
  environment: string | null;
}) {
  const parts: ReactNode[] = [];
  const directive = /::orca-visual\{([^}]*)\}/g;
  let last = 0;
  let key = 0;
  let match: RegExpExecArray | null;

  while ((match = directive.exec(content)) !== null) {
    const before = content.slice(last, match.index).trim();
    if (before) {
      parts.push(<MarkdownPreview key={`text-${key++}`} content={before} />);
    }
    const visual = parseVisual(match[1] ?? '');
    if (visual) {
      parts.push(
        <VisualBlock
          key={`visual-${key++}`}
          agentId={agentId}
          environment={environment}
          visual={visual}
        />,
      );
    }
    last = directive.lastIndex;
  }

  if (parts.length === 0) {
    if (content.trim()) {
      parts.push(<MarkdownPreview key={`text-${key++}`} content={content} />);
    }
  } else {
    const after = content.slice(last).trim();
    if (after) {
      parts.push(<MarkdownPreview key={`text-${key++}`} content={after} />);
    }
  }

  for (const path of images) {
    parts.push(
      <AttachmentBlock
        key={`image-${key++}`}
        agentId={agentId}
        environment={environment}
        path={path}
      />,
    );
  }
  return <>{parts}</>;
}
