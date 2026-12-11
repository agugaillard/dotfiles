import type { ReactNode } from 'react';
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
  const url = api.agents.visualUrl(agentId, visual.file, environment);
  const title = visual.title || visual.file;
  const isImage = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(visual.file);

  return (
    <figure className="agent-visual-block">
      <figcaption className="agent-visual-head">
        <span className="agent-visual-title" title={title}>
          {title}
        </span>
        <a
          className="agent-visual-open"
          href={url}
          target="_blank"
          rel="noreferrer"
        >
          {t('Open', 'Abrir')}
        </a>
      </figcaption>
      {isImage ? (
        <img className="agent-visual-image" src={url} alt={title} loading="lazy" />
      ) : (
        <iframe
          className="agent-visual-frame"
          src={url}
          title={title}
          sandbox=""
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      )}
    </figure>
  );
}

export function AgentMessageContent({
  content,
  agentId,
  environment,
}: {
  content: string;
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
    return <MarkdownPreview content={content} />;
  }

  const after = content.slice(last).trim();
  if (after) {
    parts.push(<MarkdownPreview key={`text-${key++}`} content={after} />);
  }
  return <>{parts}</>;
}
