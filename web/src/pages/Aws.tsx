import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import {
  lastUsedAwsProfile,
  recordAwsProfileUse,
} from '../lib/awsProfiles';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { readQueryCache, writeQueryCache } from '../lib/queryCache';
import { useSetViewContext } from '../lib/viewContext';
import { pickSamlAccount, useSamlAccounts, useSamlLogin } from '../SamlLogin';
import { useUI } from '../ui';
import {
  api,
  formatAge,
  formatBytes,
  type AwsAlarm,
  type AwsBucket,
  type AwsInstance,
  type AwsLambda,
  type AwsResources,
  type AwsStatus,
} from '../lib/api';

type Tab = 'ec2' | 's3' | 'lambda' | 'alarms';
type Ec2Filter = 'all' | 'running' | 'stopped' | 'attention';
type S3Sort = 'name' | 'newest' | 'oldest';
type LambdaSort = 'name' | 'modified' | 'memory' | 'size';
type Tone = 'accent' | 'warn' | 'bad' | 'neutral';

type AwsResourceTarget =
  | { kind: 'ec2'; item: AwsInstance }
  | { kind: 's3'; item: AwsBucket }
  | { kind: 'lambda'; item: AwsLambda }
  | { kind: 'alarm'; item: AwsAlarm };

type AwsCatalog = {
  profiles: string[];
  regions: string[];
};

const AWS_CATALOG_CACHE_KEY = 'aws-catalog';

function awsResourcesCacheKey(profile: string, region: string): string {
  return `aws:resources:${profile || 'auto'}:${region || 'default'}`;
}

function readCachedAwsCatalog(): AwsCatalog {
  const entry = readQueryCache<Partial<AwsCatalog>>(AWS_CATALOG_CACHE_KEY);
  const profiles = Array.isArray(entry?.data?.profiles)
    ? entry.data.profiles.filter((item): item is string => typeof item === 'string')
    : [];
  const regions = Array.isArray(entry?.data?.regions)
    ? entry.data.regions.filter((item): item is string => typeof item === 'string')
    : [];
  return { profiles, regions };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function ageFrom(iso: string | null): string {
  if (!iso) return '—';
  const timestamp = new Date(iso).getTime();
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  return formatAge(seconds);
}

function dateFrom(iso: string | null, locale: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleDateString(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function fullDateFrom(iso: string | null, locale: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleString(locale);
}

function timestampOf(iso: string | null): number {
  if (!iso) return 0;
  const ts = new Date(iso).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

function instanceTone(state: string): Tone {
  if (state === 'running') return 'accent';
  if (state === 'stopped') return 'neutral';
  if (state === 'pending' || state === 'stopping' || state === 'shutting-down') return 'warn';
  return 'bad';
}

function isInstancePulse(state: string): boolean {
  return state === 'pending' || state === 'stopping' || state === 'shutting-down';
}

function isInstanceStopped(state: string): boolean {
  return state === 'stopped' || state === 'terminated';
}

function instanceStateLabel(state: string, t: I18nContextValue['t']): string {
  if (state === 'running') return t('Running', 'En ejecución');
  if (state === 'stopped') return t('Stopped', 'Detenida');
  if (state === 'stopping') return t('Stopping', 'Deteniendo');
  if (state === 'pending') return t('Pending', 'Iniciando');
  if (state === 'shutting-down') return t('Shutting down', 'Apagando');
  if (state === 'terminated') return t('Terminated', 'Terminada');
  return state;
}

function shortPrincipalFromArn(arn: string | null): string | null {
  if (!arn) return null;
  const idx = arn.lastIndexOf(':');
  if (idx === -1 || idx >= arn.length - 1) return arn;
  return arn.slice(idx + 1);
}

function formatComparison(comparison: string): string {
  const map: Record<string, string> = {
    GreaterThanOrEqualToThreshold: '≥',
    GreaterThanThreshold: '>',
    LessThanThreshold: '<',
    LessThanOrEqualToThreshold: '≤',
    LessThanLowerOrGreaterThanUpperThreshold: '∉',
    LessThanLowerThreshold: '< lower',
    GreaterThanUpperThreshold: '> upper',
  };
  return map[comparison] ?? comparison;
}

function formatAlarmCondition(alarm: AwsAlarm): string {
  const symbol = formatComparison(alarm.comparison);
  return alarm.threshold !== null ? `${symbol} ${alarm.threshold}` : symbol;
}

function awsConsoleUrl(
  service: Tab,
  region: string,
  resourceId?: string,
): string {
  const safeRegion = encodeURIComponent(region || 'us-east-1');
  if (service === 'ec2') {
    return resourceId
      ? `https://${safeRegion}.console.aws.amazon.com/ec2/home?region=${safeRegion}#InstanceDetails:instanceId=${encodeURIComponent(resourceId)}`
      : `https://${safeRegion}.console.aws.amazon.com/ec2/home?region=${safeRegion}#Instances:`;
  }
  if (service === 's3') {
    return resourceId
      ? `https://s3.console.aws.amazon.com/s3/buckets/${encodeURIComponent(resourceId)}`
      : `https://s3.console.aws.amazon.com/s3/buckets?region=${safeRegion}`;
  }
  if (service === 'lambda') {
    return resourceId
      ? `https://${safeRegion}.console.aws.amazon.com/lambda/home?region=${safeRegion}#/functions/${encodeURIComponent(resourceId)}`
      : `https://${safeRegion}.console.aws.amazon.com/lambda/home?region=${safeRegion}#/functions`;
  }
  return resourceId
    ? `https://${safeRegion}.console.aws.amazon.com/cloudwatch/home?region=${safeRegion}#alarmsV2:alarm/${encodeURIComponent(resourceId)}`
    : `https://${safeRegion}.console.aws.amazon.com/cloudwatch/home?region=${safeRegion}#alarmsV2:`;
}

function cliFlags(profile: string | null, region: string): string {
  const parts: string[] = [];
  if (profile) parts.push(`--profile ${profile}`);
  if (region) parts.push(`--region ${region}`);
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

function CopyButton({
  text,
  label,
  className = 'icon-link',
  size = 14,
}: {
  text: string;
  label: string;
  className?: string;
  size?: number;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <button
      type="button"
      className={`${className}${copied ? ' is-copied' : ''}`}
      onClick={(event) => {
        event.stopPropagation();
        void copy();
      }}
      title={copied ? t('Copied', 'Copiado') : label}
      aria-label={copied ? t('Copied', 'Copiado') : label}
    >
      <Icon name={copied ? 'check' : 'copy'} width={size} height={size} />
    </button>
  );
}

function DetailRow({
  label,
  value,
  copyable = false,
}: {
  label: string;
  value: string;
  copyable?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="dk-kv-row">
      <span className="dk-kv-key mono">{label}</span>
      <div className="dk-kv-val-wrap">
        <code className="dk-kv-val">{value || '—'}</code>
        {copyable && value && value !== '—' && (
          <CopyButton
            text={value}
            label={t('Copy value', 'Copiar valor')}
            className="dk-kv-copy"
            size={13}
          />
        )}
      </div>
    </div>
  );
}

function CommandRow({
  label,
  command,
}: {
  label: string;
  command: string;
}) {
  const { t } = useI18n();
  return (
    <div className="aws-cmd-row">
      <div className="aws-cmd-main">
        <span className="aws-cmd-label">{label}</span>
        <code className="aws-cmd-code mono">{command}</code>
      </div>
      <CopyButton
        text={command}
        label={t('Copy command', 'Copiar comando')}
        className="dk-icon-action"
        size={13}
      />
    </div>
  );
}

function SetupHelp({
  error,
  loading,
  samlAccount,
  onOpenSaml,
  onRetry,
}: {
  error?: string;
  loading: boolean;
  samlAccount: string | null;
  onOpenSaml: (account: string) => void;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="git-setup-wrap">
      <div className="git-setup-card">
        <div className="git-setup-icon">
          <Icon name="aws" width={22} height={22} />
        </div>
        <div className="git-setup-body">
          <h2>
            {t(
              'Connect an AWS account to browse cloud resources',
              'Conectá una cuenta de AWS para explorar recursos en la nube',
            )}
          </h2>
          <p className="muted-block">
            {t(
              'Inspect EC2 instances, S3 buckets, Lambda functions, and active CloudWatch alarms using the same credentials as the AWS CLI: profiles from ',
              'Inspeccioná instancias EC2, buckets S3, funciones Lambda y alarmas activas de CloudWatch usando las mismas credenciales que la AWS CLI: perfiles de ',
            )}
            <code>~/.aws/config</code>
            {t(' and ', ' y ')}
            <code>~/.aws/credentials</code>
            {t(
              ', an active SSO session, or environment variables. Everything here is read-only.',
              ', una sesión SSO activa o variables de entorno. Todo acá es de solo lectura.',
            )}
          </p>
          <ol className="git-setup-steps">
            <li>
              {t('Configure a CLI profile with ', 'Configurá un perfil CLI con ')}
              <code>aws configure --profile my-profile</code>
              {t(' or sign in via SSO with ', ' o iniciá sesión por SSO con ')}
              <code>aws sso login --profile my-profile</code>.
            </li>
            <li>
              {t(
                'Or set the default AWS region and endpoint in Settings → Application, then reload.',
                'O configurá la región y el endpoint de AWS por defecto en Configuración → Aplicación y recargá.',
              )}
            </li>
          </ol>
          <div className="git-setup-actions">
            <Link className="btn btn-primary" to="/settings">
              <Icon name="settings" width={14} height={14} />
              <span>{t('Open Settings', 'Abrir Configuración')}</span>
            </Link>
            {samlAccount && (
              <button
                type="button"
                className="btn"
                onClick={() => onOpenSaml(samlAccount)}
              >
                <Icon name="key" width={14} height={14} />
                <span>{t('Sign in', 'Iniciar sesión')}</span>
              </button>
            )}
            <button
              type="button"
              className={`btn git-refresh-btn${loading ? ' is-spinning' : ''}`}
              onClick={onRetry}
              disabled={loading}
            >
              <Icon name="refresh" width={13} height={13} />
              <span>{loading ? t('Checking…', 'Comprobando…') : t('Retry', 'Reintentar')}</span>
            </button>
          </div>
        </div>
      </div>
      {error && <div className="alert mt">{error}</div>}
    </div>
  );
}

function Ec2RowCard({
  instance,
  region,
  focused,
  onFocus,
  onOpen,
}: {
  instance: AwsInstance;
  region: string;
  focused: boolean;
  onFocus: () => void;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const tone = instanceTone(instance.state);
  const pulse = isInstancePulse(instance.state);
  const dimmed = isInstanceStopped(instance.state);
  const primaryIp = instance.publicIp ?? instance.privateIp;

  const rowClasses = [
    'kube-row',
    'aws-row',
    dimmed ? 'is-done' : '',
    tone === 'bad' ? 'is-bad' : '',
    tone === 'warn' ? 'is-warn' : '',
    focused ? 'is-focused' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={rowClasses}
      role="listitem"
      data-aws-key={`ec2:${instance.id}`}
      onMouseEnter={onFocus}
      onClick={onOpen}
    >
      <div
        className={`kube-state-icon is-${tone}`}
        title={instanceStateLabel(instance.state, t)}
        aria-hidden="true"
      >
        <Icon name="server" width={15} height={15} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <button
            type="button"
            className="git-pr-title git-pr-title-btn kube-row-title mono"
            title={instance.name ?? instance.id}
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            {instance.name || instance.id}
          </button>
          <span className="jira-key-pill mono" title={t('Instance type', 'Tipo de instancia')}>
            {instance.type}
          </span>
        </div>

        <div className="git-pr-meta-line">
          {instance.name && (
            <>
              <span className="git-pr-id mono" title={instance.id}>
                {instance.id}
              </span>
              <span className="git-meta-sep" aria-hidden="true">·</span>
            </>
          )}
          <span className="kube-meta-chip mono" title={t('Availability Zone', 'Zona de disponibilidad')}>
            {instance.az}
          </span>
          {instance.privateIp && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span className="aws-ip-chip mono" title={t('Private IP', 'IP privada')}>
                {instance.privateIp}
              </span>
            </>
          )}
          {instance.publicIp && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span className="aws-ip-chip is-public mono" title={t('Public IP', 'IP pública')}>
                {instance.publicIp}
              </span>
            </>
          )}
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span
            className="git-meta-time mono"
            title={
              instance.launchTime
                ? `${t('Launched', 'Iniciada')}: ${fullDateFrom(instance.launchTime, locale)}`
                : undefined
            }
          >
            {ageFrom(instance.launchTime)}
          </span>
        </div>
      </div>

      <div className="git-pr-signals" onClick={(event) => event.stopPropagation()}>
        <span className={`git-signal-pill tone-${tone}`}>
          <span className={`git-status-dot tone-${tone}${pulse ? ' is-pulse' : ''}`} />
          <span>{instanceStateLabel(instance.state, t)}</span>
        </span>
      </div>

      <div className="git-pr-actions" onClick={(event) => event.stopPropagation()}>
        <CopyButton
          text={primaryIp ?? instance.id}
          label={
            primaryIp
              ? t('Copy IP ({ip})', 'Copiar IP ({ip})', { ip: primaryIp })
              : t('Copy instance ID', 'Copiar ID de instancia')
          }
        />
        <a
          className="icon-link"
          href={awsConsoleUrl('ec2', region, instance.id)}
          target="_blank"
          rel="noreferrer"
          title={t('Open in AWS Console', 'Abrir en la consola de AWS')}
          aria-label={t('Open in AWS Console', 'Abrir en la consola de AWS')}
        >
          <Icon name="external" width={14} height={14} />
        </a>
        <button
          type="button"
          className="git-pr-open-btn"
          onClick={onOpen}
          title={t('Inspect instance (Enter)', 'Inspeccionar instancia (Enter)')}
        >
          <span>{t('Open', 'Abrir')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function BucketRowCard({
  bucket,
  region,
  focused,
  onFocus,
  onOpen,
}: {
  bucket: AwsBucket;
  region: string;
  focused: boolean;
  onFocus: () => void;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const s3Uri = `s3://${bucket.name}`;

  return (
    <div
      className={`kube-row aws-row${focused ? ' is-focused' : ''}`}
      role="listitem"
      data-aws-key={`s3:${bucket.name}`}
      onMouseEnter={onFocus}
      onClick={onOpen}
    >
      <div className="kube-state-icon is-neutral" aria-hidden="true">
        <Icon name="database" width={15} height={15} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <button
            type="button"
            className="git-pr-title git-pr-title-btn kube-row-title mono"
            title={bucket.name}
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            {bucket.name}
          </button>
        </div>

        <div className="git-pr-meta-line">
          <span className="git-pr-id mono">{s3Uri}</span>
          {bucket.createdAt && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span
                className="git-meta-time mono"
                title={fullDateFrom(bucket.createdAt, locale)}
              >
                {t('Created {date}', 'Creado el {date}', {
                  date: dateFrom(bucket.createdAt, locale),
                })}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="git-pr-signals" onClick={(event) => event.stopPropagation()}>
        <span
          className="git-signal-pill mono"
          title={bucket.createdAt ? fullDateFrom(bucket.createdAt, locale) : undefined}
        >
          {ageFrom(bucket.createdAt)}
        </span>
      </div>

      <div className="git-pr-actions" onClick={(event) => event.stopPropagation()}>
        <CopyButton
          text={s3Uri}
          label={t('Copy S3 URI', 'Copiar URI de S3')}
        />
        <a
          className="icon-link"
          href={awsConsoleUrl('s3', region, bucket.name)}
          target="_blank"
          rel="noreferrer"
          title={t('Open in AWS Console', 'Abrir en la consola de AWS')}
          aria-label={t('Open in AWS Console', 'Abrir en la consola de AWS')}
        >
          <Icon name="external" width={14} height={14} />
        </a>
        <button
          type="button"
          className="git-pr-open-btn"
          onClick={onOpen}
          title={t('Inspect bucket (Enter)', 'Inspeccionar bucket (Enter)')}
        >
          <span>{t('Open', 'Abrir')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function LambdaRowCard({
  fn,
  region,
  focused,
  onFocus,
  onOpen,
}: {
  fn: AwsLambda;
  region: string;
  focused: boolean;
  onFocus: () => void;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();

  return (
    <div
      className={`kube-row aws-row${focused ? ' is-focused' : ''}`}
      role="listitem"
      data-aws-key={`lambda:${fn.name}`}
      onMouseEnter={onFocus}
      onClick={onOpen}
    >
      <div className="kube-state-icon is-accent" aria-hidden="true">
        <Icon name="code" width={15} height={15} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <button
            type="button"
            className="git-pr-title git-pr-title-btn kube-row-title mono"
            title={fn.name}
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            {fn.name}
          </button>
          <span className="jira-key-pill mono" title={t('Runtime', 'Runtime')}>
            {fn.runtime}
          </span>
        </div>

        <div className="git-pr-meta-line">
          <span className="kube-meta-chip mono" title={t('Code package size', 'Tamaño del paquete')}>
            {formatBytes(fn.codeSize)}
          </span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span
            className="git-meta-time mono"
            title={
              fn.lastModified
                ? `${t('Modified', 'Modificada')}: ${fullDateFrom(fn.lastModified, locale)}`
                : undefined
            }
          >
            {t('Updated {age}', 'Actualizada hace {age}', { age: ageFrom(fn.lastModified) })}
          </span>
        </div>
      </div>

      <div className="git-pr-signals" onClick={(event) => event.stopPropagation()}>
        <span className="dk-metric-pill mono" title={t('Allocated memory', 'Memoria asignada')}>
          <span className="dk-metric-label">MEM</span>
          <span className="dk-metric-val">{fn.memorySize} MB</span>
        </span>
        <span className="dk-metric-pill mono" title={t('Execution timeout', 'Timeout de ejecución')}>
          <span className="dk-metric-label">TTL</span>
          <span className="dk-metric-val">{fn.timeout}s</span>
        </span>
      </div>

      <div className="git-pr-actions" onClick={(event) => event.stopPropagation()}>
        <CopyButton
          text={fn.name}
          label={t('Copy function name', 'Copiar nombre de función')}
        />
        <a
          className="icon-link"
          href={awsConsoleUrl('lambda', region, fn.name)}
          target="_blank"
          rel="noreferrer"
          title={t('Open in AWS Console', 'Abrir en la consola de AWS')}
          aria-label={t('Open in AWS Console', 'Abrir en la consola de AWS')}
        >
          <Icon name="external" width={14} height={14} />
        </a>
        <button
          type="button"
          className="git-pr-open-btn"
          onClick={onOpen}
          title={t('Inspect function (Enter)', 'Inspeccionar función (Enter)')}
        >
          <span>{t('Open', 'Abrir')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function AlarmRowCard({
  alarm,
  region,
  focused,
  onFocus,
  onOpen,
}: {
  alarm: AwsAlarm;
  region: string;
  focused: boolean;
  onFocus: () => void;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const condition = formatAlarmCondition(alarm);

  return (
    <div
      className={`kube-row aws-row is-bad${focused ? ' is-focused' : ''}`}
      role="listitem"
      data-aws-key={`alarm:${alarm.name}`}
      onMouseEnter={onFocus}
      onClick={onOpen}
    >
      <div className="kube-state-icon is-bad" aria-hidden="true">
        <Icon name="alert-triangle" width={15} height={15} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <button
            type="button"
            className="git-pr-title git-pr-title-btn kube-row-title"
            title={alarm.name}
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            {alarm.name}
          </button>
          <span className="jira-key-pill mono" title={alarm.namespace}>
            {alarm.namespace}
          </span>
        </div>

        <div className="git-pr-meta-line">
          <span className="git-pr-id mono" title={t('Metric', 'Métrica')}>
            {alarm.metric}
          </span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span
            className="git-meta-time mono"
            title={
              alarm.updatedAt
                ? `${t('State updated', 'Estado actualizado')}: ${fullDateFrom(alarm.updatedAt, locale)}`
                : undefined
            }
          >
            {t('Updated {age} ago', 'Actualizada hace {age}', { age: ageFrom(alarm.updatedAt) })}
          </span>
        </div>
      </div>

      <div className="git-pr-signals" onClick={(event) => event.stopPropagation()}>
        <span
          className="dk-metric-pill tone-warn mono"
          title={`${alarm.comparison}${alarm.threshold !== null ? ` ${alarm.threshold}` : ''}`}
        >
          <span className="dk-metric-val">{condition}</span>
        </span>
        <span className="git-signal-pill tone-bad">
          <span className="git-status-dot tone-bad is-pulse" />
          <span>{alarm.state}</span>
        </span>
      </div>

      <div className="git-pr-actions" onClick={(event) => event.stopPropagation()}>
        <CopyButton
          text={alarm.name}
          label={t('Copy alarm name', 'Copiar nombre de alarma')}
        />
        <a
          className="icon-link"
          href={awsConsoleUrl('alarms', region, alarm.name)}
          target="_blank"
          rel="noreferrer"
          title={t('Open in AWS Console', 'Abrir en la consola de AWS')}
          aria-label={t('Open in AWS Console', 'Abrir en la consola de AWS')}
        >
          <Icon name="external" width={14} height={14} />
        </a>
        <button
          type="button"
          className="git-pr-open-btn"
          onClick={onOpen}
          title={t('Inspect alarm (Enter)', 'Inspeccionar alarma (Enter)')}
        >
          <span>{t('Open', 'Abrir')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function AwsResourceDrawer({
  target,
  profile,
  region,
  account,
  onClose,
}: {
  target: AwsResourceTarget;
  profile: string | null;
  region: string;
  account: string | null;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const flags = cliFlags(profile, region);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = isEditableTarget(event.target);
      const isEscape = event.key === 'Escape';
      const isCloseKey = !isEscape && !typing && event.key.toLowerCase() === 'q';
      if (!isEscape && !isCloseKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const meta = (() => {
    if (target.kind === 'ec2') {
      const inst = target.item;
      const tone = instanceTone(inst.state);
      return {
        icon: 'server' as IconName,
        tone,
        pulse: isInstancePulse(inst.state),
        kindLabel: 'EC2',
        title: inst.name || inst.id,
        subtitle: inst.name ? `${inst.id} · ${inst.az}` : inst.az,
        statusLabel: instanceStateLabel(inst.state, t),
        consoleHref: awsConsoleUrl('ec2', region, inst.id),
        details: [
          { label: t('Instance ID', 'ID de instancia'), value: inst.id, copyable: true },
          { label: t('Name', 'Nombre'), value: inst.name ?? '—', copyable: Boolean(inst.name) },
          { label: t('State', 'Estado'), value: inst.state },
          { label: t('Instance type', 'Tipo de instancia'), value: inst.type, copyable: true },
          { label: t('Availability Zone', 'Zona de disponibilidad'), value: inst.az, copyable: true },
          { label: t('Region', 'Región'), value: region || '—', copyable: Boolean(region) },
          { label: t('Private IP', 'IP privada'), value: inst.privateIp ?? '—', copyable: Boolean(inst.privateIp) },
          { label: t('Public IP', 'IP pública'), value: inst.publicIp ?? '—', copyable: Boolean(inst.publicIp) },
          {
            label: t('Launch time', 'Fecha de inicio'),
            value: inst.launchTime ? `${fullDateFrom(inst.launchTime, locale)} (${ageFrom(inst.launchTime)})` : '—',
          },
          ...(account ? [{ label: t('AWS Account', 'Cuenta AWS'), value: account, copyable: true }] : []),
        ],
        commands: [
          {
            label: t('SSM Session', 'Sesión SSM'),
            command: `aws ssm start-session --target ${inst.id}${flags}`,
          },
          {
            label: t('Describe instance', 'Describir instancia'),
            command: `aws ec2 describe-instances --instance-ids ${inst.id}${flags}`,
          },
          ...(inst.publicIp
            ? [{ label: 'SSH', command: `ssh ec2-user@${inst.publicIp}` }]
            : inst.privateIp
              ? [{ label: t('SSH (private IP)', 'SSH (IP privada)'), command: `ssh ec2-user@${inst.privateIp}` }]
              : []),
        ],
      };
    }

    if (target.kind === 's3') {
      const bucket = target.item;
      const uri = `s3://${bucket.name}`;
      return {
        icon: 'database' as IconName,
        tone: 'neutral' as Tone,
        pulse: false,
        kindLabel: 'S3',
        title: bucket.name,
        subtitle: uri,
        statusLabel: t('Bucket', 'Bucket'),
        consoleHref: awsConsoleUrl('s3', region, bucket.name),
        details: [
          { label: t('Bucket name', 'Nombre del bucket'), value: bucket.name, copyable: true },
          { label: 'S3 URI', value: uri, copyable: true },
          { label: 'ARN', value: `arn:aws:s3:::${bucket.name}`, copyable: true },
          {
            label: t('Created', 'Creado'),
            value: bucket.createdAt ? `${fullDateFrom(bucket.createdAt, locale)} (${ageFrom(bucket.createdAt)})` : '—',
          },
          ...(account ? [{ label: t('AWS Account', 'Cuenta AWS'), value: account, copyable: true }] : []),
        ],
        commands: [
          {
            label: t('List objects', 'Listar objetos'),
            command: `aws s3 ls ${uri}/ --human-readable${profile ? ` --profile ${profile}` : ''}`,
          },
          {
            label: t('Bucket size summary', 'Resumen de tamaño'),
            command: `aws s3 ls ${uri} --recursive --human-readable --summarize${profile ? ` --profile ${profile}` : ''}`,
          },
        ],
      };
    }

    if (target.kind === 'lambda') {
      const fn = target.item;
      const arn = account && region ? `arn:aws:lambda:${region}:${account}:function:${fn.name}` : null;
      return {
        icon: 'code' as IconName,
        tone: 'accent' as Tone,
        pulse: false,
        kindLabel: 'Lambda',
        title: fn.name,
        subtitle: `${fn.runtime} · ${fn.memorySize} MB · ${fn.timeout}s`,
        statusLabel: fn.runtime,
        consoleHref: awsConsoleUrl('lambda', region, fn.name),
        details: [
          { label: t('Function name', 'Nombre de la función'), value: fn.name, copyable: true },
          ...(arn ? [{ label: 'ARN', value: arn, copyable: true }] : []),
          { label: t('Runtime', 'Runtime'), value: fn.runtime, copyable: true },
          { label: t('Memory', 'Memoria'), value: `${fn.memorySize} MB` },
          { label: t('Timeout', 'Timeout'), value: `${fn.timeout}s` },
          { label: t('Code size', 'Tamaño del código'), value: formatBytes(fn.codeSize) },
          { label: t('Region', 'Región'), value: region || '—', copyable: Boolean(region) },
          {
            label: t('Last modified', 'Última modificación'),
            value: fn.lastModified ? `${fullDateFrom(fn.lastModified, locale)} (${ageFrom(fn.lastModified)})` : '—',
          },
        ],
        commands: [
          {
            label: t('Tail CloudWatch logs', 'Seguir logs de CloudWatch'),
            command: `aws logs tail /aws/lambda/${fn.name} --follow${flags}`,
          },
          {
            label: t('Get configuration', 'Obtener configuración'),
            command: `aws lambda get-function-configuration --function-name ${fn.name}${flags}`,
          },
        ],
      };
    }

    const alarm = target.item;
    return {
      icon: 'alert-triangle' as IconName,
      tone: 'bad' as Tone,
      pulse: true,
      kindLabel: 'CloudWatch',
      title: alarm.name,
      subtitle: `${alarm.namespace} · ${alarm.metric}`,
      statusLabel: alarm.state,
      consoleHref: awsConsoleUrl('alarms', region, alarm.name),
      details: [
        { label: t('Alarm name', 'Nombre de la alarma'), value: alarm.name, copyable: true },
        { label: t('State', 'Estado'), value: alarm.state },
        { label: t('Namespace', 'Namespace'), value: alarm.namespace, copyable: true },
        { label: t('Metric', 'Métrica'), value: alarm.metric, copyable: true },
        {
          label: t('Condition', 'Condición'),
          value: `${formatAlarmCondition(alarm)} (${alarm.comparison})`,
        },
        {
          label: t('Threshold', 'Umbral'),
          value: alarm.threshold !== null ? String(alarm.threshold) : '—',
        },
        { label: t('Region', 'Región'), value: region || '—', copyable: Boolean(region) },
        {
          label: t('State updated', 'Estado actualizado'),
          value: alarm.updatedAt ? `${fullDateFrom(alarm.updatedAt, locale)} (${ageFrom(alarm.updatedAt)})` : '—',
        },
      ],
      commands: [
        {
          label: t('Describe alarm', 'Describir alarma'),
          command: `aws cloudwatch describe-alarms --alarm-names "${alarm.name}"${flags}`,
        },
        {
          label: t('Alarm history', 'Historial de la alarma'),
          command: `aws cloudwatch describe-alarm-history --alarm-name "${alarm.name}" --max-records 10${flags}`,
        },
      ],
    };
  })();

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer jira-detail-drawer aws-detail-drawer"
        onClick={(event) => event.stopPropagation()}
        aria-label={t('{name} details', 'Detalles de {name}', { name: meta.title })}
      >
        <header className="jira-drawer-head">
          <div className="jira-drawer-head-top">
            <div className="jira-drawer-crumb">
              <span className={`kube-state-icon kube-state-icon-sm is-${meta.tone}`}>
                <Icon name={meta.icon} width={13} height={13} />
              </span>
              <span className="jira-key-pill mono">{meta.kindLabel}</span>
              {region && (
                <>
                  <span className="git-meta-sep" aria-hidden="true">·</span>
                  <span className="mono muted jira-drawer-project">{region}</span>
                </>
              )}
              {profile && (
                <>
                  <span className="git-meta-sep" aria-hidden="true">·</span>
                  <span className="mono muted jira-drawer-project">{profile}</span>
                </>
              )}
            </div>

            <div className="jira-detail-head-actions">
              <span className={`git-signal-pill tone-${meta.tone}`}>
                <span className={`git-status-dot tone-${meta.tone}${meta.pulse ? ' is-pulse' : ''}`} />
                <span>{meta.statusLabel}</span>
              </span>
              <a
                className="btn btn-sm aws-console-btn"
                href={meta.consoleHref}
                target="_blank"
                rel="noreferrer"
              >
                <Icon name="external" width={12} height={12} />
                <span>{t('AWS Console', 'Consola AWS')}</span>
              </a>
              <button
                className="icon-btn"
                type="button"
                onClick={onClose}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>
          </div>

          <div className="aws-drawer-heading">
            <h2 className="jira-drawer-title mono">{meta.title}</h2>
            <p className="aws-drawer-subtitle mono">{meta.subtitle}</p>
          </div>
        </header>

        <div className="jira-detail-body">
          <section className="dk-detail-section">
            <div className="dk-section-head">
              <span className="dk-section-title">{t('Details', 'Detalles')}</span>
            </div>
            <div className="dk-kv-surface">
              {meta.details.map((row) => (
                <DetailRow
                  key={row.label}
                  label={row.label}
                  value={row.value}
                  copyable={row.copyable}
                />
              ))}
            </div>
          </section>

          <section className="dk-detail-section">
            <div className="dk-section-head">
              <span className="dk-section-title">{t('Quick AWS CLI commands', 'Comandos rápidos de AWS CLI')}</span>
              <span className="dk-section-count mono">{meta.commands.length}</span>
            </div>
            <div className="dk-kv-surface">
              {meta.commands.map((cmd) => (
                <CommandRow key={cmd.label} label={cmd.label} command={cmd.command} />
              ))}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}

export default function Aws() {
  const { t, locale } = useI18n();
  const ui = useUI();
  const searchRef = useRef<HTMLInputElement>(null);

  const [status, setStatus] = useState<AwsStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [profile, setProfile] = useState(() => lastUsedAwsProfile() ?? '');
  const [awsCatalog, setAwsCatalog] = useState<AwsCatalog>(readCachedAwsCatalog);
  const [region, setRegion] = useState('');
  const [resources, setResources] = useState<AwsResources | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('ec2');
  const [search, setSearch] = useState('');
  const [ec2Filter, setEc2Filter] = useState<Ec2Filter>('all');
  const [azFilter, setAzFilter] = useState('');
  const [s3Sort, setS3Sort] = useState<S3Sort>('name');
  const [runtimeFilter, setRuntimeFilter] = useState('');
  const [lambdaSort, setLambdaSort] = useState<LambdaSort>('name');
  const [namespaceFilter, setNamespaceFilter] = useState('');
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [drawerTarget, setDrawerTarget] = useState<AwsResourceTarget | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const saml = useSamlAccounts();

  const rememberAwsCatalog = useCallback((data: AwsStatus) => {
    if (data.profiles.length === 0 && data.regions.length === 0) return;
    const next = { profiles: data.profiles, regions: data.regions };
    setAwsCatalog(next);
    writeQueryCache(AWS_CATALOG_CACHE_KEY, next);
  }, []);

  const loadStatus = useCallback(
    async (nextProfile?: string, nextRegion?: string, silent = false) => {
      if (!silent) setStatusLoading(true);
      try {
        const data = await api.aws.status(nextProfile, nextRegion);
        setStatus(data);
        rememberAwsCatalog(data);
        setProfile(data.profile ?? '');
        if (data.region) setRegion(data.region);
      } catch (err) {
        setStatus({
          configured: true,
          reachable: false,
          profile: nextProfile ?? null,
          account: null,
          arn: null,
          userId: null,
          region: nextRegion ?? '',
          regions: nextRegion ? [nextRegion] : [],
          profiles: [],
          error:
            err instanceof Error
              ? err.message
              : t('Could not query AWS', 'No se pudo consultar AWS'),
        });
      } finally {
        if (!silent) setStatusLoading(false);
      }
    },
    [rememberAwsCatalog, t],
  );

  const { openSamlLogin } = useSamlLogin(() => {
    void loadStatus(profile || undefined, region || undefined, true);
  });

  useEffect(() => {
    let alive = true;
    const initial = lastUsedAwsProfile() || undefined;
    setStatusLoading(true);
    const run = async () => {
      try {
        let data = await api.aws.status(initial);
        if (!alive) return;
        if (initial && !data.reachable && data.profiles.length > 0) {
          const fallback = await api.aws.status(undefined);
          if (!alive) return;
          data = fallback;
          if (fallback.reachable && fallback.profile) {
            recordAwsProfileUse(fallback.profile);
          }
        }
        setStatus(data);
        rememberAwsCatalog(data);
        setProfile(data.profile ?? '');
        if (data.region) setRegion(data.region);
      } catch (err) {
        if (!alive) return;
        setStatus({
          configured: true,
          reachable: false,
          profile: initial ?? null,
          account: null,
          arn: null,
          userId: null,
          region: '',
          regions: [],
          profiles: [],
          error:
            err instanceof Error
              ? err.message
              : t('Could not query AWS', 'No se pudo consultar AWS'),
        });
      } finally {
        if (alive) setStatusLoading(false);
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [rememberAwsCatalog, t]);

  useEffect(() => {
    if (!status || statusLoading) return;
    if (
      profile &&
      status.profiles.length > 0 &&
      !status.profiles.includes(profile)
    ) {
      void loadStatus(undefined, region || undefined, true);
    }
  }, [loadStatus, profile, region, status, statusLoading]);

  const profileOptions =
    status && status.profiles.length > 0 ? status.profiles : awsCatalog.profiles;
  const regionOptions =
    status && status.regions.length > 0 ? status.regions : awsCatalog.regions;
  const reachable = status?.reachable ?? false;
  const activeRegion = region || status?.region || '';

  // Seed resources from cache immediately when profile/region changes
  useEffect(() => {
    if (!activeRegion) return;
    const cached = readQueryCache<AwsResources>(awsResourcesCacheKey(profile, activeRegion));
    if (cached?.data) {
      setResources(cached.data);
      setLastUpdated(new Date(cached.updatedAt));
    }
  }, [profile, activeRegion]);

  const loadResources = useCallback(async () => {
    if (!reachable) return;
    setLoading(true);
    try {
      const data = await api.aws.resources(profile || undefined, activeRegion || undefined);
      setResources(data);
      writeQueryCache(awsResourcesCacheKey(profile, data.region || activeRegion), data);
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not read AWS resources', 'No se pudieron leer los recursos de AWS'),
      );
      void loadStatus(profile || undefined, activeRegion || undefined, true);
    } finally {
      setLoading(false);
    }
  }, [profile, activeRegion, reachable, loadStatus, t]);

  useEffect(() => {
    void loadResources();
  }, [loadResources]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void loadResources();
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadResources]);

  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(profile || undefined, activeRegion || undefined, true);
    }, 20_000);
    return () => clearInterval(timer);
  }, [status?.configured, status?.reachable, profile, activeRegion, loadStatus]);

  const changeProfile = (next: string) => {
    setProfile(next);
    setRegion('');
    setResources(null);
    setDrawerTarget(null);
    setFocusedKey(null);
    setAzFilter('');
    setRuntimeFilter('');
    setNamespaceFilter('');
    if (next) {
      recordAwsProfileUse(next);
    }
    void loadStatus(next || undefined);
  };

  const changeRegion = (next: string) => {
    setRegion(next);
    setDrawerTarget(null);
    setFocusedKey(null);
    setAzFilter('');
    setRuntimeFilter('');
    setNamespaceFilter('');
    const cached = readQueryCache<AwsResources>(awsResourcesCacheKey(profile, next));
    setResources(cached?.data ?? null);
  };

  const switchTab = (next: Tab) => {
    setTab(next);
    setFocusedKey(null);
  };

  const term = search.trim().toLowerCase();

  const ec2 = resources?.ec2;
  const s3 = resources?.s3;
  const lambda = resources?.lambda;
  const alarms = resources?.alarms;

  const allInstances = ec2?.items ?? [];
  const allBuckets = s3?.items ?? [];
  const allFunctions = lambda?.items ?? [];
  const allAlarms = alarms?.items ?? [];

  const ec2Counts = useMemo(() => {
    let running = 0;
    let stopped = 0;
    let attention = 0;
    for (const inst of allInstances) {
      if (inst.state === 'running') running += 1;
      else if (inst.state === 'stopped') stopped += 1;
      else attention += 1;
    }
    return { total: allInstances.length, running, stopped, attention };
  }, [allInstances]);

  const availableAzs = useMemo(
    () =>
      [...new Set(allInstances.map((item) => item.az).filter((az) => az && az !== '—'))].sort(),
    [allInstances],
  );

  const availableRuntimes = useMemo(
    () =>
      [...new Set(allFunctions.map((item) => item.runtime).filter((rt) => rt && rt !== '—'))].sort(),
    [allFunctions],
  );

  const availableNamespaces = useMemo(
    () =>
      [...new Set(allAlarms.map((item) => item.namespace).filter((ns) => ns && ns !== '—'))].sort(),
    [allAlarms],
  );

  const ec2Items = useMemo(
    () =>
      allInstances.filter((instance) => {
        if (ec2Filter === 'running' && instance.state !== 'running') return false;
        if (ec2Filter === 'stopped' && instance.state !== 'stopped') return false;
        if (
          ec2Filter === 'attention' &&
          (instance.state === 'running' || instance.state === 'stopped')
        ) {
          return false;
        }
        if (azFilter && instance.az !== azFilter) return false;
        return (
          !term ||
          instance.id.toLowerCase().includes(term) ||
          (instance.name ?? '').toLowerCase().includes(term) ||
          instance.state.toLowerCase().includes(term) ||
          instance.type.toLowerCase().includes(term) ||
          instance.az.toLowerCase().includes(term) ||
          (instance.privateIp ?? '').toLowerCase().includes(term) ||
          (instance.publicIp ?? '').toLowerCase().includes(term)
        );
      }),
    [allInstances, ec2Filter, azFilter, term],
  );

  const groupedEc2 = useMemo(() => {
    if (ec2Filter !== 'all') return null;
    const running = ec2Items.filter((item) => item.state === 'running');
    const attention = ec2Items.filter(
      (item) => item.state !== 'running' && item.state !== 'stopped',
    );
    const stopped = ec2Items.filter((item) => item.state === 'stopped');
    const sections = [
      ...(attention.length > 0
        ? [
            {
              id: 'attention',
              title: t('Transitional / Other', 'En transición / Otros'),
              tone: 'warn' as const,
              items: attention,
            },
          ]
        : []),
      ...(running.length > 0
        ? [
            {
              id: 'running',
              title: t('Running', 'En ejecución'),
              tone: 'accent' as const,
              items: running,
            },
          ]
        : []),
      ...(stopped.length > 0
        ? [
            {
              id: 'stopped',
              title: t('Stopped', 'Detenidas'),
              tone: 'muted' as const,
              items: stopped,
            },
          ]
        : []),
    ];
    return sections.length > 1 ? sections : null;
  }, [ec2Items, ec2Filter, t]);

  const orderedVisibleEc2 = useMemo(
    () => (groupedEc2 ? groupedEc2.flatMap((section) => section.items) : ec2Items),
    [groupedEc2, ec2Items],
  );

  const bucketItems = useMemo(() => {
    const filtered = allBuckets.filter(
      (bucket) => !term || bucket.name.toLowerCase().includes(term),
    );
    if (s3Sort === 'newest') {
      return [...filtered].sort((a, b) => timestampOf(b.createdAt) - timestampOf(a.createdAt));
    }
    if (s3Sort === 'oldest') {
      return [...filtered].sort((a, b) => timestampOf(a.createdAt) - timestampOf(b.createdAt));
    }
    return filtered;
  }, [allBuckets, term, s3Sort]);

  const lambdaItems = useMemo(() => {
    const filtered = allFunctions.filter((fn) => {
      if (runtimeFilter && fn.runtime !== runtimeFilter) return false;
      return (
        !term ||
        fn.name.toLowerCase().includes(term) ||
        fn.runtime.toLowerCase().includes(term)
      );
    });
    if (lambdaSort === 'modified') {
      return [...filtered].sort(
        (a, b) => timestampOf(b.lastModified) - timestampOf(a.lastModified),
      );
    }
    if (lambdaSort === 'memory') {
      return [...filtered].sort((a, b) => b.memorySize - a.memorySize || a.name.localeCompare(b.name));
    }
    if (lambdaSort === 'size') {
      return [...filtered].sort((a, b) => b.codeSize - a.codeSize || a.name.localeCompare(b.name));
    }
    return filtered;
  }, [allFunctions, runtimeFilter, term, lambdaSort]);

  const alarmItems = useMemo(
    () =>
      allAlarms.filter((alarm) => {
        if (namespaceFilter && alarm.namespace !== namespaceFilter) return false;
        return (
          !term ||
          alarm.name.toLowerCase().includes(term) ||
          alarm.metric.toLowerCase().includes(term) ||
          alarm.namespace.toLowerCase().includes(term)
        );
      }),
    [allAlarms, namespaceFilter, term],
  );

  const visibleEntries = useMemo<{ key: string; target: AwsResourceTarget }[]>(() => {
    if (tab === 'ec2') {
      return orderedVisibleEc2.map((item) => ({
        key: `ec2:${item.id}`,
        target: { kind: 'ec2', item },
      }));
    }
    if (tab === 's3') {
      return bucketItems.map((item) => ({
        key: `s3:${item.name}`,
        target: { kind: 's3', item },
      }));
    }
    if (tab === 'lambda') {
      return lambdaItems.map((item) => ({
        key: `lambda:${item.name}`,
        target: { kind: 'lambda', item },
      }));
    }
    return alarmItems.map((item) => ({
      key: `alarm:${item.name}`,
      target: { kind: 'alarm', item },
    }));
  }, [tab, orderedVisibleEc2, bucketItems, lambdaItems, alarmItems]);

  // Keep ViewContext synced with the active AWS workspace or inspected resource
  useSetViewContext(
    useMemo(() => {
      if (drawerTarget) {
        if (drawerTarget.kind === 'ec2') {
          const i = drawerTarget.item;
          return {
            page: 'AWS',
            route: '/aws',
            summary: `EC2 ${i.name ?? i.id} (${i.state})`,
            details: {
              Profile: profile || undefined,
              Account: status?.account ?? undefined,
              Region: activeRegion || undefined,
              InstanceId: i.id,
              Type: i.type,
              AZ: i.az,
              PrivateIP: i.privateIp ?? undefined,
              PublicIP: i.publicIp ?? undefined,
            },
          };
        }
        if (drawerTarget.kind === 's3') {
          return {
            page: 'AWS',
            route: '/aws',
            summary: `S3 s3://${drawerTarget.item.name}`,
            details: {
              Profile: profile || undefined,
              Account: status?.account ?? undefined,
              Region: activeRegion || undefined,
            },
          };
        }
        if (drawerTarget.kind === 'lambda') {
          const fn = drawerTarget.item;
          return {
            page: 'AWS',
            route: '/aws',
            summary: `Lambda ${fn.name} (${fn.runtime})`,
            details: {
              Profile: profile || undefined,
              Account: status?.account ?? undefined,
              Region: activeRegion || undefined,
              Memory: `${fn.memorySize} MB`,
              Timeout: `${fn.timeout}s`,
            },
          };
        }
        const alarm = drawerTarget.item;
        return {
          page: 'AWS',
          route: '/aws',
          summary: `Alarm ${alarm.name} (${alarm.state})`,
          details: {
            Profile: profile || undefined,
            Account: status?.account ?? undefined,
            Region: activeRegion || undefined,
            Namespace: alarm.namespace,
            Metric: alarm.metric,
            Condition: formatAlarmCondition(alarm),
          },
        };
      }
      return {
        page: 'AWS',
        route: '/aws',
        summary: [profile || t('automatic', 'automático'), activeRegion, tab.toUpperCase()]
          .filter(Boolean)
          .join(' · '),
        details: {
          Account: status?.account ?? undefined,
          ARN: status?.arn ?? undefined,
          Region: activeRegion || undefined,
          EC2: `${ec2Counts.running}/${ec2Counts.total} running`,
          S3: `${allBuckets.length} buckets`,
          Lambda: `${allFunctions.length} functions`,
          Alarms: `${allAlarms.length} in ALARM`,
        },
      };
    }, [
      drawerTarget,
      profile,
      status?.account,
      status?.arn,
      activeRegion,
      tab,
      ec2Counts.running,
      ec2Counts.total,
      allBuckets.length,
      allFunctions.length,
      allAlarms.length,
      t,
    ]),
  );

  // Keyboard navigation
  useEffect(() => {
    if (drawerTarget) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) {
        if (event.key === 'Escape' && document.activeElement === searchRef.current) {
          if (search) setSearch('');
          searchRef.current?.blur();
        }
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        void loadStatus(profile || undefined, activeRegion || undefined, true);
        void loadResources();
        return;
      }
      if (event.key === '1') {
        event.preventDefault();
        switchTab('ec2');
        return;
      }
      if (event.key === '2') {
        event.preventDefault();
        switchTab('s3');
        return;
      }
      if (event.key === '3') {
        event.preventDefault();
        switchTab('lambda');
        return;
      }
      if (event.key === '4') {
        event.preventDefault();
        switchTab('alarms');
        return;
      }

      if (visibleEntries.length === 0) return;

      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        setFocusedKey((current) => {
          const idx = visibleEntries.findIndex((entry) => entry.key === current);
          const next = idx < 0 ? 0 : Math.min(visibleEntries.length - 1, idx + 1);
          const nextKey = visibleEntries[next]?.key ?? null;
          if (nextKey) {
            document
              .querySelector(`[data-aws-key="${CSS.escape(nextKey)}"]`)
              ?.scrollIntoView({ block: 'nearest' });
          }
          return nextKey;
        });
      } else if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        setFocusedKey((current) => {
          const idx = visibleEntries.findIndex((entry) => entry.key === current);
          const next = idx <= 0 ? 0 : idx - 1;
          const nextKey = visibleEntries[next]?.key ?? null;
          if (nextKey) {
            document
              .querySelector(`[data-aws-key="${CSS.escape(nextKey)}"]`)
              ?.scrollIntoView({ block: 'nearest' });
          }
          return nextKey;
        });
      } else if (event.key === 'Enter' && focusedKey) {
        const match = visibleEntries.find((entry) => entry.key === focusedKey);
        if (match) {
          event.preventDefault();
          setDrawerTarget(match.target);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    drawerTarget,
    search,
    profile,
    activeRegion,
    loadStatus,
    loadResources,
    visibleEntries,
    focusedKey,
  ]);

  const samlAccount = pickSamlAccount(saml, profile || null);

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <SetupHelp
          error={status.error}
          loading={statusLoading}
          samlAccount={samlAccount}
          onOpenSaml={openSamlLogin}
          onRetry={() => void loadStatus(profile || undefined, activeRegion || undefined)}
        />
      </>
    );
  }

  const copyWithToast = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ui.toast(message);
    } catch {
      ui.toast(
        t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'),
        'danger',
      );
    }
  };

  const hasActiveFilters =
    Boolean(term) ||
    (tab === 'ec2' && (ec2Filter !== 'all' || Boolean(azFilter))) ||
    (tab === 'lambda' && Boolean(runtimeFilter)) ||
    (tab === 'alarms' && Boolean(namespaceFilter));

  const clearAllFilters = () => {
    setSearch('');
    setEc2Filter('all');
    setAzFilter('');
    setRuntimeFilter('');
    setNamespaceFilter('');
  };

  const searchPlaceholder =
    tab === 'ec2'
      ? t('Search EC2…', 'Buscar en EC2…')
      : tab === 's3'
        ? t('Search buckets…', 'Buscar buckets…')
        : tab === 'lambda'
          ? t('Search functions…', 'Buscar funciones…')
          : t('Search alarms…', 'Buscar alarmas…');

  const hasTabFilters =
    (tab === 'ec2' && availableAzs.length > 1) ||
    (tab === 's3' && allBuckets.length > 1) ||
    (tab === 'lambda' &&
      (availableRuntimes.length > 1 || allFunctions.length > 1)) ||
    (tab === 'alarms' && availableNamespaces.length > 1);

  const principalLabel = shortPrincipalFromArn(status?.arn ?? null);
  const footerSummary = [
    status?.profile || (profile || null),
    status?.account,
    activeRegion,
    t('Read-only', 'Solo lectura'),
  ]
    .filter(Boolean)
    .join(' · ');

  const isInitialLoading = (statusLoading || loading) && !resources;

  return (
    <div className="git-hub aws-hub">
      <div className="jira-toolbar aws-toolbar">
        <div className="aws-topline">
          <div
            className="git-segmented aws-service-tabs"
            role="tablist"
            aria-label={t('AWS services', 'Servicios de AWS')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'ec2'}
              className={`git-segmented-btn${tab === 'ec2' ? ' is-active' : ''}`}
              onClick={() => switchTab('ec2')}
            >
              <Icon name="server" width={13} height={13} />
              <span>EC2</span>
              {ec2Counts.attention > 0 ? (
                <span
                  className="git-status-dot tone-warn is-pulse"
                  title={t('{count} transitional', '{count} en transición', {
                    count: ec2Counts.attention,
                  })}
                />
              ) : ec2Counts.running > 0 ? (
                <span
                  className="git-status-dot tone-accent"
                  title={t('{count} running', '{count} en ejecución', {
                    count: ec2Counts.running,
                  })}
                />
              ) : null}
              <span className="git-segmented-count">{allInstances.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === 's3'}
              className={`git-segmented-btn${tab === 's3' ? ' is-active' : ''}`}
              onClick={() => switchTab('s3')}
            >
              <Icon name="database" width={13} height={13} />
              <span>S3</span>
              <span className="git-segmented-count">{allBuckets.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === 'lambda'}
              className={`git-segmented-btn${tab === 'lambda' ? ' is-active' : ''}`}
              onClick={() => switchTab('lambda')}
            >
              <Icon name="code" width={13} height={13} />
              <span>Lambda</span>
              <span className="git-segmented-count">{allFunctions.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === 'alarms'}
              className={`git-segmented-btn${tab === 'alarms' ? ' is-active' : ''}`}
              onClick={() => switchTab('alarms')}
            >
              <Icon name="bell" width={13} height={13} />
              <span>{t('Alarms', 'Alarmas')}</span>
              {allAlarms.length > 0 && (
                <span
                  className="git-status-dot tone-bad is-pulse"
                  title={t('{count} in ALARM state', '{count} en estado ALARM', {
                    count: allAlarms.length,
                  })}
                />
              )}
              <span
                className={`git-segmented-count${allAlarms.length > 0 ? ' is-bad' : ''}`}
              >
                {allAlarms.length}
              </span>
            </button>
          </div>

          <div className="aws-context">
            <span
              className={`git-status-dot tone-${
                reachable ? 'accent' : statusLoading ? 'warn' : 'bad'
              }${statusLoading ? ' is-pulse' : ''}`}
              title={
                reachable
                  ? t('Connected to AWS', 'Conectado a AWS')
                  : statusLoading
                    ? t('Checking AWS session…', 'Comprobando sesión de AWS…')
                    : t('Not authenticated', 'Sin autenticar')
              }
            />
            <Icon name="aws" width={15} height={15} className="aws-identity-logo" />

            {profileOptions.length > 0 && (
              <select
                className="git-select aws-inline-select aws-profile-select"
                value={profile}
                aria-label={t('AWS profile', 'Perfil de AWS')}
                onChange={(event) => changeProfile(event.target.value)}
              >
                <option value="">{t('Auto profile', 'Perfil automático')}</option>
                {profileOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            )}

            {regionOptions.length > 0 && (
              <select
                className="git-select aws-inline-select aws-region-select mono"
                value={activeRegion}
                aria-label={t('AWS region', 'Región de AWS')}
                onChange={(event) => changeRegion(event.target.value)}
              >
                {regionOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="git-search-wrap jira-search-wrap aws-search-wrap">
            <Icon name="search" width={14} height={14} />
            <input
              ref={searchRef}
              type="search"
              placeholder={searchPlaceholder}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search ? (
              <button
                type="button"
                className="git-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear search', 'Limpiar búsqueda')}
              >
                <Icon name="x" width={12} height={12} />
              </button>
            ) : (
              <kbd className="git-search-kbd">/</kbd>
            )}
          </div>

          <div className="aws-topline-actions">
            {lastUpdated && (
              <span className="git-updated-at mono">
                {loading
                  ? t('syncing…', 'sincronizando…')
                  : lastUpdated.toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
              </span>
            )}

            {samlAccount && (
              <button
                type="button"
                className={`btn git-refresh-btn aws-login-btn${
                  status?.configured && !status.reachable ? ' btn-primary' : ''
                }`}
                title={t(
                  'Sign in to AWS as {account}',
                  'Iniciar sesión en AWS como {account}',
                  { account: samlAccount },
                )}
                onClick={() => openSamlLogin(samlAccount)}
              >
                <Icon name="key" width={13} height={13} />
                <span>{t('Sign in', 'Iniciar sesión')}</span>
              </button>
            )}

            <button
              type="button"
              className={`btn git-refresh-btn kube-refresh-btn aws-refresh-btn${
                loading || statusLoading ? ' is-spinning' : ''
              }`}
              onClick={() => {
                void loadStatus(profile || undefined, activeRegion || undefined, true);
                if (reachable) void loadResources();
              }}
              disabled={loading || statusLoading}
              title={t('Refresh AWS data (R)', 'Actualizar datos de AWS (R)')}
              aria-label={t('Refresh AWS data (R)', 'Actualizar datos de AWS (R)')}
            >
              <Icon name="refresh" width={13} height={13} />
            </button>
          </div>
        </div>

        {status?.reachable && (
          <div className="aws-identity-strip">
            <div className="aws-identity-left">
              {status.account && (
                <button
                  type="button"
                  className="aws-identity-chip mono"
                  title={t('Click to copy AWS Account ID', 'Hacé clic para copiar el ID de cuenta AWS')}
                  onClick={() =>
                    void copyWithToast(
                      status.account!,
                      t('Account ID copied', 'ID de cuenta copiado'),
                    )
                  }
                >
                  <span>{status.account}</span>
                  <Icon name="copy" width={11} height={11} />
                </button>
              )}

              {principalLabel && (
                <button
                  type="button"
                  className="aws-identity-arn mono"
                  title={status.arn ?? principalLabel}
                  onClick={() =>
                    void copyWithToast(
                      status.arn ?? principalLabel,
                      t('Caller ARN copied', 'ARN copiado'),
                    )
                  }
                >
                  {principalLabel}
                </button>
              )}
            </div>

            <div className="aws-identity-right">
              <a
                className="aws-console-link"
                href={awsConsoleUrl(tab, activeRegion)}
                target="_blank"
                rel="noreferrer"
                title={t('Open {service} in AWS Console', 'Abrir {service} en la consola de AWS', {
                  service: tab.toUpperCase(),
                })}
              >
                <span>{t('Console', 'Consola')}</span>
                <Icon name="external" width={12} height={12} />
              </a>
            </div>
          </div>
        )}

        {hasTabFilters && (
          <div className="jira-toolbar-main aws-filter-row">
            {tab === 'ec2' && availableAzs.length > 1 && (
              <select
                className="git-select jira-toolbar-select mono"
                value={azFilter}
                aria-label={t('Filter by Availability Zone', 'Filtrar por zona de disponibilidad')}
                onChange={(event) => {
                  setAzFilter(event.target.value);
                  setFocusedKey(null);
                }}
              >
                <option value="">{t('All AZs', 'Todas las AZ')}</option>
                {availableAzs.map((az) => (
                  <option key={az} value={az}>
                    {az}
                  </option>
                ))}
              </select>
            )}

            {tab === 's3' && allBuckets.length > 1 && (
              <select
                className="git-select jira-toolbar-select"
                value={s3Sort}
                aria-label={t('Sort buckets', 'Ordenar buckets')}
                onChange={(event) => setS3Sort(event.target.value as S3Sort)}
              >
                <option value="name">{t('Name (A–Z)', 'Nombre (A–Z)')}</option>
                <option value="newest">{t('Newest first', 'Más recientes')}</option>
                <option value="oldest">{t('Oldest first', 'Más antiguos')}</option>
              </select>
            )}

            {tab === 'lambda' && (
              <>
                {availableRuntimes.length > 1 && (
                  <select
                    className="git-select jira-toolbar-select mono"
                    value={runtimeFilter}
                    aria-label={t('Filter by runtime', 'Filtrar por runtime')}
                    onChange={(event) => {
                      setRuntimeFilter(event.target.value);
                      setFocusedKey(null);
                    }}
                  >
                    <option value="">{t('All runtimes', 'Todos los runtimes')}</option>
                    {availableRuntimes.map((rt) => (
                      <option key={rt} value={rt}>
                        {rt}
                      </option>
                    ))}
                  </select>
                )}
                {allFunctions.length > 1 && (
                  <select
                    className="git-select jira-toolbar-select"
                    value={lambdaSort}
                    aria-label={t('Sort functions', 'Ordenar funciones')}
                    onChange={(event) => setLambdaSort(event.target.value as LambdaSort)}
                  >
                    <option value="name">{t('Name (A–Z)', 'Nombre (A–Z)')}</option>
                    <option value="modified">{t('Recently modified', 'Modificadas recientemente')}</option>
                    <option value="memory">{t('Highest memory', 'Mayor memoria')}</option>
                    <option value="size">{t('Largest package', 'Mayor tamaño')}</option>
                  </select>
                )}
              </>
            )}

            {tab === 'alarms' && availableNamespaces.length > 1 && (
              <select
                className="git-select jira-toolbar-select mono"
                value={namespaceFilter}
                aria-label={t('Filter by namespace', 'Filtrar por namespace')}
                onChange={(event) => {
                  setNamespaceFilter(event.target.value);
                  setFocusedKey(null);
                }}
              >
                <option value="">{t('All namespaces', 'Todos los namespaces')}</option>
                {availableNamespaces.map((ns) => (
                  <option key={ns} value={ns}>
                    {ns}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {tab === 'ec2' && allInstances.length > 0 && (
          <div className="git-filter-pills" role="group" aria-label={t('EC2 state filters', 'Filtros de estado EC2')}>
            {(
              [
                { id: 'all', label: t('All', 'Todas'), count: ec2Counts.total },
                ...(ec2Counts.running > 0
                  ? [{ id: 'running' as const, label: t('Running', 'En ejecución'), count: ec2Counts.running }]
                  : []),
                ...(ec2Counts.stopped > 0
                  ? [{ id: 'stopped' as const, label: t('Stopped', 'Detenidas'), count: ec2Counts.stopped }]
                  : []),
                ...(ec2Counts.attention > 0
                  ? [{ id: 'attention' as const, label: t('Other', 'Otras'), count: ec2Counts.attention }]
                  : []),
              ] as { id: Ec2Filter; label: string; count: number }[]
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                className={`git-pill-btn${ec2Filter === pill.id ? ' is-active' : ''}`}
                onClick={() => {
                  setEc2Filter(pill.id);
                  setFocusedKey(null);
                }}
              >
                <span>{pill.label}</span>
                <span className="git-pill-count">{pill.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {status?.configured && !status.reachable && (
        <div className="alert aws-auth-alert">
          <div className="aws-auth-alert-body">
            <div>
              {status.error ??
                t('Could not authenticate with AWS.', 'No se pudo autenticar con AWS.')}
            </div>
            <span className="alert-hint">
              {t('If you use SSO, renew the session with ', 'Si usás SSO, renová la sesión con ')}
              <code>aws sso login --profile {status.profile ?? 'my-profile'}</code>.
              {t(
                ' Retrying automatically every 20 seconds.',
                ' Se reintenta automáticamente cada 20 segundos.',
              )}
            </span>
          </div>
          <div className="aws-auth-alert-actions">
            {samlAccount && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => openSamlLogin(samlAccount)}
              >
                <Icon name="key" width={12} height={12} />
                <span>{t('Sign in', 'Iniciar sesión')}</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={statusLoading}
              onClick={() => void loadStatus(profile || undefined, activeRegion || undefined)}
            >
              {t('Retry now', 'Reintentar')}
            </button>
          </div>
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      {allAlarms.length > 0 && tab !== 'alarms' && (
        <button
          type="button"
          className="alert alert-tight dk-unhealthy-banner"
          onClick={() => {
            switchTab('alarms');
            setSearch('');
            setNamespaceFilter('');
          }}
        >
          <span className="aws-banner-text">
            <Icon name="alert-triangle" width={14} height={14} />
            <span>
              {allAlarms.length === 1
                ? t(
                    '1 CloudWatch alarm is in ALARM state.',
                    '1 alarma de CloudWatch está en estado ALARM.',
                  )
                : t(
                    '{count} CloudWatch alarms are in ALARM state.',
                    '{count} alarmas de CloudWatch están en estado ALARM.',
                    { count: allAlarms.length },
                  )}
            </span>
          </span>
          <span className="dk-unhealthy-cta">
            {t('Inspect', 'Ver')}
            <Icon name="chevron-right" width={13} height={13} />
          </span>
        </button>
      )}

      <div className="git-content-area">
        {tab === 'ec2' && (
          <>
            {ec2?.error && <div className="alert alert-tight">{ec2.error}</div>}
            {isInitialLoading ? (
              <div className="git-surface git-skeleton-surface">
                <Skeleton lines={5} height={24} />
              </div>
            ) : orderedVisibleEc2.length === 0 ? (
              !ec2?.error && (
                <EmptyState
                  icon="server"
                  title={
                    hasActiveFilters
                      ? t('No matching EC2 instances', 'No hay instancias EC2 coincidentes')
                      : t('No EC2 instances in this region', 'No hay instancias EC2 en esta región')
                  }
                  description={
                    hasActiveFilters
                      ? t(
                          'Try clearing your search or switching to another state or AZ filter.',
                          'Probá limpiar la búsqueda o cambiar el filtro de estado o AZ.',
                        )
                      : t(
                          'EC2 instances in {region} will appear here automatically.',
                          'Las instancias EC2 en {region} aparecerán acá automáticamente.',
                          { region: activeRegion || 'AWS' },
                        )
                  }
                  action={
                    hasActiveFilters ? (
                      <button type="button" className="btn" onClick={clearAllFilters}>
                        {t('Reset filters', 'Restablecer filtros')}
                      </button>
                    ) : undefined
                  }
                />
              )
            ) : groupedEc2 ? (
              <div className="git-pr-sections">
                {groupedEc2.map((section) => (
                  <section key={section.id} className="git-pr-section">
                    <div className="git-section-head">
                      <span
                        className={`git-section-title${
                          section.tone === 'accent'
                            ? ' tone-accent'
                            : section.tone === 'warn'
                              ? ' tone-warn'
                              : ' tone-muted'
                        }`}
                      >
                        {section.title}
                      </span>
                      <span className="git-section-count mono">{section.items.length}</span>
                    </div>
                    <div className="git-surface" role="list">
                      {section.items.map((instance) => (
                        <Ec2RowCard
                          key={instance.id}
                          instance={instance}
                          region={activeRegion}
                          focused={focusedKey === `ec2:${instance.id}`}
                          onFocus={() => setFocusedKey(`ec2:${instance.id}`)}
                          onOpen={() => setDrawerTarget({ kind: 'ec2', item: instance })}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="git-surface" role="list">
                {orderedVisibleEc2.map((instance) => (
                  <Ec2RowCard
                    key={instance.id}
                    instance={instance}
                    region={activeRegion}
                    focused={focusedKey === `ec2:${instance.id}`}
                    onFocus={() => setFocusedKey(`ec2:${instance.id}`)}
                    onOpen={() => setDrawerTarget({ kind: 'ec2', item: instance })}
                  />
                ))}
              </div>
            )}
          </>
        )}

        {tab === 's3' && (
          <>
            {s3?.error && <div className="alert alert-tight">{s3.error}</div>}
            {isInitialLoading ? (
              <div className="git-surface git-skeleton-surface">
                <Skeleton lines={5} height={22} />
              </div>
            ) : bucketItems.length === 0 ? (
              !s3?.error && (
                <EmptyState
                  icon="database"
                  title={
                    hasActiveFilters
                      ? t('No matching buckets', 'No hay buckets coincidentes')
                      : t('No S3 buckets found', 'No se encontraron buckets S3')
                  }
                  description={
                    hasActiveFilters
                      ? t(
                          'Try clearing your search query to view all buckets.',
                          'Probá limpiar la búsqueda para ver todos los buckets.',
                        )
                      : t(
                          'S3 buckets accessible to this AWS account will appear here.',
                          'Los buckets S3 accesibles por esta cuenta de AWS aparecerán acá.',
                        )
                  }
                  action={
                    hasActiveFilters ? (
                      <button type="button" className="btn" onClick={clearAllFilters}>
                        {t('Reset filters', 'Restablecer filtros')}
                      </button>
                    ) : undefined
                  }
                />
              )
            ) : (
              <div className="git-surface" role="list">
                {bucketItems.map((bucket) => (
                  <BucketRowCard
                    key={bucket.name}
                    bucket={bucket}
                    region={activeRegion}
                    focused={focusedKey === `s3:${bucket.name}`}
                    onFocus={() => setFocusedKey(`s3:${bucket.name}`)}
                    onOpen={() => setDrawerTarget({ kind: 's3', item: bucket })}
                  />
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'lambda' && (
          <>
            {lambda?.error && <div className="alert alert-tight">{lambda.error}</div>}
            {isInitialLoading ? (
              <div className="git-surface git-skeleton-surface">
                <Skeleton lines={5} height={24} />
              </div>
            ) : lambdaItems.length === 0 ? (
              !lambda?.error && (
                <EmptyState
                  icon="code"
                  title={
                    hasActiveFilters
                      ? t('No matching Lambda functions', 'No hay funciones Lambda coincidentes')
                      : t('No Lambda functions in this region', 'No hay funciones Lambda en esta región')
                  }
                  description={
                    hasActiveFilters
                      ? t(
                          'Try clearing your search or switching to another runtime filter.',
                          'Probá limpiar la búsqueda o cambiar el filtro de runtime.',
                        )
                      : t(
                          'Lambda functions deployed in {region} will appear here.',
                          'Las funciones Lambda desplegadas en {region} aparecerán acá.',
                          { region: activeRegion || 'AWS' },
                        )
                  }
                  action={
                    hasActiveFilters ? (
                      <button type="button" className="btn" onClick={clearAllFilters}>
                        {t('Reset filters', 'Restablecer filtros')}
                      </button>
                    ) : undefined
                  }
                />
              )
            ) : (
              <div className="git-surface" role="list">
                {lambdaItems.map((fn) => (
                  <LambdaRowCard
                    key={fn.name}
                    fn={fn}
                    region={activeRegion}
                    focused={focusedKey === `lambda:${fn.name}`}
                    onFocus={() => setFocusedKey(`lambda:${fn.name}`)}
                    onOpen={() => setDrawerTarget({ kind: 'lambda', item: fn })}
                  />
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'alarms' && (
          <>
            {alarms?.error && <div className="alert alert-tight">{alarms.error}</div>}
            {isInitialLoading ? (
              <div className="git-surface git-skeleton-surface">
                <Skeleton lines={4} height={24} />
              </div>
            ) : alarmItems.length === 0 ? (
              !alarms?.error && (
                <EmptyState
                  icon={hasActiveFilters ? 'bell' : 'check-circle'}
                  title={
                    hasActiveFilters
                      ? t('No matching alarms', 'No hay alarmas coincidentes')
                      : t('All clear — no active alarms', 'Todo en orden — sin alarmas activas')
                  }
                  description={
                    hasActiveFilters
                      ? t(
                          'Try clearing your search or switching to another namespace filter.',
                          'Probá limpiar la búsqueda o cambiar el filtro de namespace.',
                        )
                      : t(
                          'No CloudWatch alarms are currently in ALARM state in {region}.',
                          'No hay alarmas de CloudWatch en estado ALARM en {region}.',
                          { region: activeRegion || 'AWS' },
                        )
                  }
                  action={
                    hasActiveFilters ? (
                      <button type="button" className="btn" onClick={clearAllFilters}>
                        {t('Reset filters', 'Restablecer filtros')}
                      </button>
                    ) : undefined
                  }
                />
              )
            ) : (
              <div className="git-surface" role="list">
                {alarmItems.map((alarm) => (
                  <AlarmRowCard
                    key={alarm.name}
                    alarm={alarm}
                    region={activeRegion}
                    focused={focusedKey === `alarm:${alarm.name}`}
                    onFocus={() => setFocusedKey(`alarm:${alarm.name}`)}
                    onOpen={() => setDrawerTarget({ kind: 'alarm', item: alarm })}
                  />
                ))}
              </div>
            )}
          </>
        )}

        {visibleEntries.length > 0 && (
          <div className="jira-footer-bar">
            <div className="git-footer-hints">
              <span>
                <kbd className="kbd">J</kbd> / <kbd className="kbd">K</kbd>{' '}
                {t('navigate', 'navegar')}
              </span>
              <span>
                <kbd className="kbd">Enter</kbd> {t('inspect', 'inspeccionar')}
              </span>
              <span>
                <kbd className="kbd">1</kbd>–<kbd className="kbd">4</kbd>{' '}
                {t('tabs', 'pestañas')}
              </span>
              <span>
                <kbd className="kbd">/</kbd> {t('search', 'buscar')}
              </span>
              <span>
                <kbd className="kbd">R</kbd> {t('refresh', 'actualizar')}
              </span>
            </div>
            {footerSummary && (
              <span className="jira-footer-projects mono" title={status?.arn ?? undefined}>
                {footerSummary}
              </span>
            )}
          </div>
        )}
      </div>

      {drawerTarget && (
        <AwsResourceDrawer
          target={drawerTarget}
          profile={status?.profile ?? (profile || null)}
          region={activeRegion}
          account={status?.account ?? null}
          onClose={() => setDrawerTarget(null)}
        />
      )}

    </div>
  );
}
