import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { getAppSettings } from './db.js';
import { CloudWatchClient, DescribeAlarmsCommand } from '@aws-sdk/client-cloudwatch';
import { EC2Client, DescribeInstancesCommand } from '@aws-sdk/client-ec2';
import { S3Client, ListBucketsCommand } from '@aws-sdk/client-s3';
import { LambdaClient, ListFunctionsCommand } from '@aws-sdk/client-lambda';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { fromIni, fromNodeProviderChain } from '@aws-sdk/credential-providers';
import {
  awsProfileMatchesFilters,
  currentAwsProfileFilters,
} from './awsProfileFilters.js';

const REQUEST_TIMEOUT_MS = 15_000;

export const AWS_REGIONS = [
  'us-east-1',
  'us-east-2',
  'us-west-1',
  'us-west-2',
  'ca-central-1',
  'ca-west-1',
  'sa-east-1',
  'mx-central-1',
  'eu-west-1',
  'eu-west-2',
  'eu-west-3',
  'eu-central-1',
  'eu-central-2',
  'eu-north-1',
  'eu-south-1',
  'eu-south-2',
  'ap-south-1',
  'ap-south-2',
  'ap-east-1',
  'ap-southeast-1',
  'ap-southeast-2',
  'ap-southeast-3',
  'ap-southeast-4',
  'ap-southeast-5',
  'ap-northeast-1',
  'ap-northeast-2',
  'ap-northeast-3',
  'me-south-1',
  'me-central-1',
  'af-south-1',
  'il-central-1',
];

export type AwsStatus = {
  configured: boolean;
  reachable: boolean;
  profile: string | null;
  account: string | null;
  arn: string | null;
  userId: string | null;
  region: string;
  regions: string[];
  profiles: string[];
  error?: string;
};

export type AwsInstance = {
  id: string;
  name: string | null;
  type: string;
  state: string;
  az: string;
  privateIp: string | null;
  publicIp: string | null;
  launchTime: string | null;
};

export type AwsBucket = {
  name: string;
  createdAt: string | null;
};

export type AwsLambda = {
  name: string;
  runtime: string;
  memorySize: number;
  timeout: number;
  codeSize: number;
  lastModified: string | null;
};

export type AwsAlarm = {
  name: string;
  state: string;
  metric: string;
  namespace: string;
  threshold: number | null;
  comparison: string;
  updatedAt: string | null;
};

export type AwsSection<T> = { items: T[]; error?: string };

export type AwsResources = {
  profile: string | null;
  region: string;
  ec2: AwsSection<AwsInstance>;
  s3: AwsSection<AwsBucket>;
  lambda: AwsSection<AwsLambda>;
  alarms: AwsSection<AwsAlarm>;
};

type IniSection = Record<string, string>;
type IniFile = Record<string, IniSection>;

function expandHome(value: string): string {
  return value.startsWith('~') ? path.join(os.homedir(), value.slice(1)) : value;
}

function parseIni(text: string): IniFile {
  const result: IniFile = {};
  let current = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const section = line.match(/^\[(.+)]$/);
    if (section) {
      current = section[1].trim();
      result[current] ??= {};
      continue;
    }
    if (!current) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[current][key] = value;
  }
  return result;
}

function readIniSafe(file: string | undefined, fallback: string): IniFile {
  const target = expandHome(file ?? fallback);
  try {
    return parseIni(fs.readFileSync(target, 'utf8'));
  } catch {
    return {};
  }
}

type ProfileInfo = { name: string; region?: string };

function readProfiles(): ProfileInfo[] {
  const config = readIniSafe(process.env.AWS_CONFIG_FILE, '~/.aws/config');
  const credentials = readIniSafe(process.env.AWS_SHARED_CREDENTIALS_FILE, '~/.aws/credentials');
  const profiles = new Map<string, string | undefined>();

  for (const [section, values] of Object.entries(config)) {
    if (section.startsWith('sso-session ')) continue;
    const name = section.startsWith('profile ') ? section.slice('profile '.length).trim() : section;
    if (!name) continue;
    profiles.set(name, values.region);
  }

  for (const name of Object.keys(credentials)) {
    if (!profiles.has(name)) profiles.set(name, undefined);
  }

  const filters = currentAwsProfileFilters();
  return [...profiles.entries()]
    .map(([name, region]) => ({ name, region }))
    .filter((profile) => awsProfileMatchesFilters(profile.name, filters))
    .sort((a, b) => (a.name === 'default' ? -1 : b.name === 'default' ? 1 : a.name.localeCompare(b.name)));
}

function hasEnvCredentials(): boolean {
  if (
    process.env.AWS_ACCESS_KEY_ID ||
    process.env.AWS_ROLE_ARN ||
    process.env.AWS_WEB_IDENTITY_TOKEN_FILE ||
    process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI ||
    process.env.AWS_CONTAINER_CREDENTIALS_FULL_URI
  ) {
    return true;
  }
  const profile = process.env.AWS_PROFILE?.trim();
  return Boolean(
    profile && awsProfileMatchesFilters(profile, currentAwsProfileFilters()),
  );
}

function resolveProfile(requested: string | undefined, profiles: ProfileInfo[]): string | null {
  const explicit = requested || process.env.AWS_PROFILE;
  if (
    explicit &&
    awsProfileMatchesFilters(explicit, currentAwsProfileFilters())
  ) {
    return explicit;
  }
  if (process.env.AWS_ACCESS_KEY_ID) return null;
  if (profiles.some((profile) => profile.name === 'default')) return 'default';
  return profiles[0]?.name ?? null;
}

function resolveRegion(requested: string | undefined, profile: string | null, profiles: ProfileInfo[]): string {
  const fromProfile = profiles.find((item) => item.name === profile)?.region;
  return (
    requested ||
    getAppSettings().awsRegion ||
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION ||
    fromProfile ||
    'us-east-1'
  );
}

function credentialsFor(profile: string | null) {
  return profile
    ? fromIni({ profile, ignoreCache: true })
    : fromNodeProviderChain({ ignoreCache: true });
}

function endpointFor(service: string): string | undefined {
  return (
    process.env[`AWS_ENDPOINT_URL_${service.toUpperCase()}`] ?? process.env.AWS_ENDPOINT_URL
  );
}

function clientOptions(service: string, profile: string | null, region: string) {
  const endpoint = endpointFor(service);
  return {
    region,
    credentials: credentialsFor(profile),
    ...(endpoint ? { endpoint } : {}),
  };
}

function timeout<T>(promise: Promise<T>, service: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${service} did not respond within ${REQUEST_TIMEOUT_MS / 1000}s`)),
      REQUEST_TIMEOUT_MS,
    );
    timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

function toAwsMessage(err: unknown, profile: string | null): string {
  const raw = err as { name?: string; message?: string; Code?: string };
  const name = raw?.name ?? raw?.Code ?? 'Error';
  const message = raw?.message ?? String(err);

  if (/AccessDenied|UnauthorizedOperation|Forbidden/i.test(name)) {
    return `${name}: ${message} Credentials are valid, but this profile lacks IAM permissions for this operation.`;
  }
  if (
    /expired|ExpiredToken/i.test(name) ||
    /session.*expired|token.*expired|request has expired|provided token has expired/i.test(message)
  ) {
    const hint = profile ? `aws sso login --profile ${profile}` : 'aws sso login';
    return `${message} (try: ${hint})`;
  }
  if (/CredentialsProviderError|ProfileNotFound|Credential/i.test(name)) {
    return `${message} Check ~/.aws/credentials, ~/.aws/config, or AWS_* environment variables`;
  }
  return message;
}

export async function getAwsStatus(
  requestedProfile?: string,
  requestedRegion?: string,
): Promise<AwsStatus> {
  const profiles = readProfiles();
  const configured = profiles.length > 0 || hasEnvCredentials();
  const profile = resolveProfile(requestedProfile, profiles);
  const region = resolveRegion(requestedRegion, profile, profiles);
  const regions = [...new Set([region, ...AWS_REGIONS])];

  const base: AwsStatus = {
    configured,
    reachable: false,
    profile,
    account: null,
    arn: null,
    userId: null,
    region,
    regions,
    profiles: profiles.map((item) => item.name),
  };

  if (!configured) {
    return {
      ...base,
      error:
        'No AWS credentials found. Configure ~/.aws/credentials, an SSO profile, or AWS_ACCESS_KEY_ID / AWS_PROFILE.',
    };
  }

  const explicit = requestedProfile || process.env.AWS_PROFILE;
  const explicitProfile = Boolean(
    explicit &&
      awsProfileMatchesFilters(explicit, currentAwsProfileFilters()),
  );
  const autoCandidates =
    !explicitProfile && !process.env.AWS_ACCESS_KEY_ID && profiles.length > 0
      ? [profile, ...profiles.map((item) => item.name).filter((name) => name !== profile)]
      : [profile];
  let lastError: unknown = null;
  let lastProfile: string | null = profile;

  for (const candidate of autoCandidates) {
    const candidateRegion = resolveRegion(requestedRegion, candidate, profiles);
    try {
      const client = new STSClient(clientOptions('sts', candidate, candidateRegion));
      const identity = await timeout(client.send(new GetCallerIdentityCommand({})), 'AWS STS');
      return {
        ...base,
        profile: candidate,
        region: candidateRegion,
        regions: [...new Set([candidateRegion, ...AWS_REGIONS])],
        reachable: true,
        account: identity.Account ?? null,
        arn: identity.Arn ?? null,
        userId: identity.UserId ?? null,
      };
    } catch (err) {
      lastError = err;
      lastProfile = candidate;
    }
  }

  return { ...base, error: toAwsMessage(lastError, lastProfile) };
}

async function section<T>(fn: () => Promise<T[]>, profile: string | null): Promise<AwsSection<T>> {
  try {
    return { items: await fn() };
  } catch (err) {
    return { items: [], error: toAwsMessage(err, profile) };
  }
}

async function listEc2(profile: string | null, region: string): Promise<AwsInstance[]> {
  const client = new EC2Client(clientOptions('ec2', profile, region));
  const result = await timeout(client.send(new DescribeInstancesCommand({})), 'EC2');
  const instances = (result.Reservations ?? []).flatMap((reservation) => reservation.Instances ?? []);
  return instances
    .map((instance) => ({
      id: instance.InstanceId ?? '—',
      name: instance.Tags?.find((tag) => tag.Key === 'Name')?.Value ?? null,
      type: instance.InstanceType ?? '—',
      state: instance.State?.Name ?? 'unknown',
      az: instance.Placement?.AvailabilityZone ?? '—',
      privateIp: instance.PrivateIpAddress ?? null,
      publicIp: instance.PublicIpAddress ?? null,
      launchTime: instance.LaunchTime ? instance.LaunchTime.toISOString() : null,
    }))
    .sort(
      (a, b) =>
        (a.name ?? a.id).localeCompare(b.name ?? b.id) || a.state.localeCompare(b.state),
    );
}

async function listBuckets(profile: string | null, region: string): Promise<AwsBucket[]> {
  const endpoint = endpointFor('s3');
  const client = new S3Client({
    ...clientOptions('s3', profile, region),
    ...(endpoint ? { forcePathStyle: true } : {}),
  });
  const result = await timeout(client.send(new ListBucketsCommand({})), 'S3');
  return (result.Buckets ?? [])
    .map((bucket) => ({
      name: bucket.Name ?? '—',
      createdAt: bucket.CreationDate ? bucket.CreationDate.toISOString() : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function listLambda(profile: string | null, region: string): Promise<AwsLambda[]> {
  const client = new LambdaClient(clientOptions('lambda', profile, region));
  const result = await timeout(
    client.send(new ListFunctionsCommand({ MaxItems: 500 })),
    'Lambda',
  );
  return (result.Functions ?? [])
    .map((fn) => ({
      name: fn.FunctionName ?? '—',
      runtime: fn.Runtime ?? '—',
      memorySize: fn.MemorySize ?? 0,
      timeout: fn.Timeout ?? 0,
      codeSize: fn.CodeSize ?? 0,
      lastModified: fn.LastModified ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function listAlarms(profile: string | null, region: string): Promise<AwsAlarm[]> {
  const client = new CloudWatchClient(clientOptions('cloudwatch', profile, region));
  const result = await timeout(
    client.send(new DescribeAlarmsCommand({ StateValue: 'ALARM', MaxRecords: 100 })),
    'CloudWatch',
  );
  return (result.MetricAlarms ?? [])
    .map((alarm) => ({
      name: alarm.AlarmName ?? '—',
      state: alarm.StateValue ?? 'unknown',
      metric: alarm.MetricName ?? '—',
      namespace: alarm.Namespace ?? '—',
      threshold: alarm.Threshold ?? null,
      comparison: alarm.ComparisonOperator ?? '—',
      updatedAt: alarm.StateUpdatedTimestamp ? alarm.StateUpdatedTimestamp.toISOString() : null,
    }))
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
}

export async function getAwsResources(
  requestedProfile?: string,
  requestedRegion?: string,
): Promise<AwsResources> {
  const profiles = readProfiles();
  const configured = profiles.length > 0 || hasEnvCredentials();
  const profile = resolveProfile(requestedProfile, profiles);
  const region = resolveRegion(requestedRegion, profile, profiles);

  if (!configured) {
    const error =
      'No AWS credentials found. Configure ~/.aws/credentials, an SSO profile, or AWS_ACCESS_KEY_ID / AWS_PROFILE.';
    return {
      profile,
      region,
      ec2: { items: [], error },
      s3: { items: [], error },
      lambda: { items: [], error },
      alarms: { items: [], error },
    };
  }

  const [ec2, s3, lambda, alarms] = await Promise.all([
    section(() => listEc2(profile, region), profile),
    section(() => listBuckets(profile, region), profile),
    section(() => listLambda(profile, region), profile),
    section(() => listAlarms(profile, region), profile),
  ]);

  return { profile, region, ec2, s3, lambda, alarms };
}


export type AwsProfilesSummary = {
  activeProfile: string | null;
  activeRegion: string;
  hasEnvCredentials: boolean;
  profiles: { name: string; region: string | null }[];
};

export function getAwsProfilesSummary(): AwsProfilesSummary {
  const profiles = readProfiles();
  const activeProfile = resolveProfile(undefined, profiles);
  const activeRegion = resolveRegion(undefined, activeProfile, profiles);
  return {
    activeProfile,
    activeRegion,
    hasEnvCredentials: hasEnvCredentials(),
    profiles: profiles.map((item) => ({ name: item.name, region: item.region ?? null })),
  };
}
