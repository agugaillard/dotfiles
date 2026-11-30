import { listIntegrationAccounts } from './db.js';
import { getAwsProfilesSummary, type AwsProfilesSummary } from './aws.js';
import { getGithubStatus } from './github.js';
import { getJiraStatus } from './jira.js';
import { getKubeLocalSummary, type KubeLocalSummary } from './k8s.js';
import { samlStatus, type SamlStatus } from './saml.js';

const REMOTE_CACHE_TTL_MS = 60_000;

export type StatusGithubAccount = {
  id: number;
  name: string;
  login: string | null;
  displayName: string | null;
  reachable: boolean;
  error?: string;
};

export type StatusJiraAccount = {
  id: number;
  name: string;
  user: string | null;
  email: string | null;
  baseUrl: string | null;
  reachable: boolean;
  error?: string;
};

export type AppStatusPayload = {
  github: StatusGithubAccount[];
  jira: StatusJiraAccount[];
  k8s: KubeLocalSummary;
  aws: AwsProfilesSummary;
  saml: SamlStatus;
  updatedAt: string;
};

let remoteCache: {
  fetchedAt: number;
  github: StatusGithubAccount[];
  jira: StatusJiraAccount[];
} | null = null;

let inflightRemote: Promise<{
  github: StatusGithubAccount[];
  jira: StatusJiraAccount[];
}> | null = null;

export function invalidateAppStatusCache(): void {
  remoteCache = null;
}

async function fetchRemoteAccounts(): Promise<{
  github: StatusGithubAccount[];
  jira: StatusJiraAccount[];
}> {
  const ghAccounts = listIntegrationAccounts('github');
  const jiraAccounts = listIntegrationAccounts('jira');

  const [github, jira] = await Promise.all([
    Promise.all(
      ghAccounts.map(async (account): Promise<StatusGithubAccount> => {
        try {
          const status = await getGithubStatus(account.id);
          return {
            id: account.id,
            name: account.name,
            login: status.login,
            displayName: status.name,
            reachable: status.reachable,
            ...(status.error ? { error: status.error } : {}),
          };
        } catch (err) {
          return {
            id: account.id,
            name: account.name,
            login: null,
            displayName: null,
            reachable: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    ),
    Promise.all(
      jiraAccounts.map(async (account): Promise<StatusJiraAccount> => {
        try {
          const status = await getJiraStatus(account.id);
          return {
            id: account.id,
            name: account.name,
            user: status.name,
            email: status.email,
            baseUrl: status.baseUrl,
            reachable: status.reachable,
            ...(status.error ? { error: status.error } : {}),
          };
        } catch (err) {
          return {
            id: account.id,
            name: account.name,
            user: null,
            email: null,
            baseUrl: String(account.config.baseUrl ?? '') || null,
            reachable: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    ),
  ]);

  remoteCache = { fetchedAt: Date.now(), github, jira };
  return { github, jira };
}

async function getRemoteAccounts(refresh: boolean): Promise<{
  github: StatusGithubAccount[];
  jira: StatusJiraAccount[];
}> {
  if (!refresh && remoteCache && Date.now() - remoteCache.fetchedAt < REMOTE_CACHE_TTL_MS) {
    return { github: remoteCache.github, jira: remoteCache.jira };
  }
  if (!inflightRemote) {
    inflightRemote = fetchRemoteAccounts().finally(() => {
      inflightRemote = null;
    });
  }
  return inflightRemote;
}

export async function getAppStatus(refresh = false): Promise<AppStatusPayload> {
  const remote = await getRemoteAccounts(refresh);
  return {
    github: remote.github,
    jira: remote.jira,
    k8s: getKubeLocalSummary(),
    aws: getAwsProfilesSummary(),
    saml: samlStatus(),
    updatedAt: new Date().toISOString(),
  };
}
