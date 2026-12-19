import express, { type Request, type Response } from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  getPodLogs,
  getSecret,
  getStatus,
  listDeployments,
  listEvents,
  listNamespaces,
  listLogRecordings,
  getPodManifest,
  listPods,
  listSecrets,
  listTunnels,
  refreshKubeconfig,
  startLogRecording,
  startTunnel,
  stopLogRecording,
  stopTunnel,
  toKubeError,
} from './k8s.js';
import { runSamlLogin, SamlError, samlStatus } from './saml.js';
import { getAwsResources, getAwsStatus } from './aws.js';
import {
  getGithubOverview,
  searchGithubPullRequestsByKeys,
  getGithubPullRequestReview,
  getGithubPullRequestStatus,
  getGithubStatus,
  GithubError,
  type GithubPullRequestReview,
} from './github.js';
import { answerReviewQuestions } from './review-ai.js';
import {
  clearGithubReviewJobs,
  getGithubReviewJob,
  startGithubReviewGeneration,
} from './github-review-job.js';
import {
  addJiraComment,
  getJiraIssueDetail,
  getJiraOverview,
  getJiraStatus,
  getJiraTransitions,
  JiraError,
  transitionJiraIssue,
  updateJiraIssue,
} from './jira.js';
import {
  ConfigError,
  createConnection,
  createHttpEnvironment,
  createIntegrationAccount,
  createHttpFolder,
  createHttpRequest,
  createRedisConnection,
  createScratchpadFolder,
  createScratchpadNote,
  createService,
  createSettingsProfile,
  deleteSettingsProfile,
  exportProfile,
  importProfile,
  updateSettingsProfile,
  createSqlQuery,
  createSqlQueryFolder,
  deleteConnection,
  deleteHttpEnvironment,
  deleteHttpFolder,
  deleteHttpRequest,
  deleteIntegrationAccount,
  deleteRedisConnection,
  deleteScratchpadFolder,
  deleteScratchpadNote,
  deleteService,
  deleteSqlQuery,
  deleteSqlQueryFolder,
  duplicateHttpFolder,
  duplicateHttpRequest,
  duplicateSqlQuery,
  duplicateSqlQueryFolder,
  getAppSettings,
  getHttpRequest,
  getIntegrationAccount,
  getScratchpadNote,
  getService,
  getSqlQuery,
  getStorageInfo,
  listConnections,
  listHttpEnvironments,
  listHttpFolders,
  listHttpRequests,
  listIntegrationAccounts,
  listNotifications,
  createNotification,
  listRedisConnections,
  listScratchpadFolders,
  listScratchpadNotes,
  listServices,
  listSettingsProfiles,
  listSqlQueries,
  listSqlQueryFolders,
  dismissNotification,
  markAllNotificationsRead,
  resetNotifications,
  resolveSettingsProfileId,
  setNotificationRead,
  updateAppSettings,
  updateConnection,
  updateHttpEnvironment,
  updateHttpFolder,
  updateHttpRequest,
  updateIntegrationAccount,
  updateRedisConnection,
  updateScratchpadFolder,
  updateScratchpadNote,
  updateService,
  updateSqlQuery,
  updateSqlQueryFolder,
  withSettingsProfile,
  answerGithubReviewComment,
  createGithubReviewComment,
  deleteGithubReviewComment,
  getGithubReviewBasic,
  getGithubReviewDocument,
  getGithubReviewSession,
  deleteAuthenticatorKey,
  importAuthenticatorKeys,
  listAuthenticatorKeys,
  listGithubReviewComments,
  normalizeReviewKind,
  normalizeReviewNumber,
  normalizeReviewRepo,
  ADMIN_PROFILE_ID,
  saveGithubReviewSession,
  createTask,
  deleteGithubReviewData,
  deleteTask,
  findServiceForRepo,
  getTask,
  listTasks,
  updateTask,
  createAutomation,
  deleteAutomation,
  listAutomationRuns,
  listAutomations,
  updateAutomation,
  updateAutomationRunMetadata,
} from './db.js';
import {
  checkAutomationSchedules,
  generateCron,
  runAutomation,
  startAutomationScheduler,
} from './automations.js';
import {
  browseSkillDirs,
  createSkill,
  deleteSkill,
  getSkill,
  importSkillFromPath,
  listSkills,
  updateSkill,
} from './skills.js';
import {
  getXjCliStatus,
  installXjCli,
  uninstallXjCli,
} from './xj-cli.js';
import {
  activateOrcaWorkspace,
  createOrcaProject,
  createOrcaWorkspace,
  deleteOrcaWorkspace,
  launchOrcaAgent,
  listInstalledOrcaAgents,
  listOrcaAgentModels,
  listOrcaAgents,
  listOrcaProjects,
  listOrcaRefs,
  readOrcaAgent,
  readOrcaAgentAttachment,
  readOrcaAgentVisual,
  sendOrcaAgent,
  updateOrcaWorkspace,
  type OrcaCreateProjectInput,
  type OrcaCreateWorkspaceInput,
} from './orca-workspaces.js';
import {
  closeOrcaAgent,
  deleteOrcaQueuedMessage,
  isLocalOrcaEnvironment,
  readOrcaRuntimeStatus,
  renameOrcaAgent,
  respondToOrcaPrompt,
  resumeOrcaQueue,
  sendOrcaAgentWithSkills,
  sendOrcaQueuedMessage,
  stopOrcaAgent,
  updateOrcaQueuedMessage,
  type OrcaPromptAnswer,
  type OrcaSkillReference,
} from './orca-runtime.js';
import {
  attachTerminal,
  terminalInfo,
  terminalStartupWarning,
} from './terminal.js';
import { deleteConfigRow, getConfigDatabaseInfo, runConfigQuery, updateConfigRow } from './sqlite.js';
import {
  deleteConnectionRow,
  getConnectionSchema,
  runConnectionQuery,
  updateConnectionRow,
} from './sql.js';
import { generateSqlQuery } from './sql-ai.js';
import { sendHttpRequest } from './http.js';
import { resolveServiceWorkspace } from './service-workspace.js';
import { runDashboardBlock } from './dashboard-block.js';
import { resolveTaskTerminal } from './task-terminal.js';
import { analyzeHome } from './home-status.js';
import { getRedisInfo, getRedisKeyValue, runRedisCommand, scanRedisKeys } from './redis.js';
import { getAppStatus, invalidateAppStatusCache } from './status.js';
import {
  deleteOpenCodeSession,
  listOpenCodeModels,
  runOpenCode,
} from './opencode.js';
import {
  dockerBulkAction,
  dockerComposeAction,
  dockerContainerAction,
  DockerError,
  getDockerLogs,
  getDockerOverview,
  getDockerStatus,
  removeDockerContainer,
  removeDockerImage,
  removeDockerVolume,
} from './docker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const configuredPort = Number(process.env.PORT);
const PORT =
  Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort <= 65535
    ? configuredPort
    : 3001;
const HOST = '127.0.0.1';
const DASHBOARD_NAME = 'xj';
const startedAt = Date.now();

app.use(express.json({ limit: '25mb' }));

app.get('/api/settings/profiles', (_req, res) => settingsRoute(res, listSettingsProfiles));
app.post('/api/settings/profiles', (req, res) =>
  settingsRoute(res, () => createSettingsProfile(req.body?.name, req.body?.isWork)),
);
app.get('/api/settings/profiles/:id/export', (req, res) =>
  settingsRoute(res, () => exportProfile(resolveSettingsProfileId(req.params.id))),
);
app.post('/api/settings/profiles/import', (req, res) =>
  settingsRoute(res, () => importProfile(req.body)),
);
app.delete('/api/settings/profiles/:id', (req, res) =>
  settingsRoute(res, () =>
    deleteSettingsProfile(resolveSettingsProfileId(req.params.id)),
  ),
);
app.put('/api/settings/profiles/:id', (req, res) =>
  settingsRoute(res, () =>
    updateSettingsProfile(
      resolveSettingsProfileId(req.params.id),
      (req.body ?? {}) as { name?: unknown; color?: unknown; isWork?: unknown },
    ),
  ),
);

app.use('/api', (req, res, next) => {
  res.vary('X-XJ-Profile');
  res.vary('X-XJ-Write-Profile');
  const requested = req.get('X-XJ-Profile');
  if (requested !== null && String(requested).trim() === String(ADMIN_PROFILE_ID)) {
    let target = 1;
    try {
      target = resolveSettingsProfileId(req.get('X-XJ-Write-Profile') || '1');
    } catch {
      target = 1;
    }
    if (target === ADMIN_PROFILE_ID) target = 1;
    const readAll = req.method === 'GET' || req.method === 'HEAD';
    withSettingsProfile(target, next, readAll, !readAll);
    return;
  }
  let profileId: number;
  try {
    profileId = resolveSettingsProfileId(requested);
  } catch (error) {
    settingsError(res, error);
    return;
  }
  withSettingsProfile(profileId, next);
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    name: DASHBOARD_NAME,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    node: process.version,
  });
});

app.get('/api/notifications', (_req, res) =>
  settingsRoute(res, () => listNotifications()),
);

app.post('/api/notifications', (req, res) =>
  settingsRoute(res, () =>
    createNotification((req.body ?? {}) as Record<string, unknown>),
  ),
);

app.post('/api/notifications/read-all', (_req, res) =>
  settingsRoute(res, () => markAllNotificationsRead()),
);

app.post('/api/notifications/reset', (_req, res) =>
  settingsRoute(res, () => resetNotifications()),
);

app.patch('/api/notifications/:id', (req, res) =>
  settingsRoute(res, () => setNotificationRead(req.params.id, req.body?.read)),
);

app.delete('/api/notifications/:id', (req, res) =>
  settingsRoute(res, () => dismissNotification(req.params.id)),
);

app.get('/api/agents', (_req, res) =>
  serviceRoute(res, () => listOrcaAgents()),
);

app.get('/api/agents/:id/runtime', (req, res) =>
  settingsRoute(res, async () => ({
    runtime: await readOrcaRuntimeStatus(
      String(req.params.id ?? ''),
      optionalEnvironment(req.query.environment),
    ),
  })),
);

app.get('/api/agents/:id/visuals/:file', async (req, res) => {
  const visual = await readOrcaAgentVisual(
    String(req.params.id ?? ''),
    String(req.params.file ?? ''),
    optionalEnvironment(req.query.environment),
  );
  if (!visual) {
    res.status(404).type('text/plain').send('Visual not found.');
    return;
  }
  res.set('Cache-Control', 'no-store');
  res.setHeader('Content-Type', visual.contentType);
  res.sendFile(visual.path);
});

app.get('/api/agents/:id/attachments', async (req, res) => {
  const attachment = await readOrcaAgentAttachment(
    String(req.query.path ?? ''),
  );
  if (!attachment) {
    res.status(404).type('text/plain').send('Attachment not found.');
    return;
  }
  res.set('Cache-Control', 'no-store');
  res.setHeader('Content-Type', attachment.contentType);
  res.sendFile(attachment.path);
});

app.patch('/api/agents/:id/title', (req, res) =>
  settingsRoute(res, async () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) throw new ConfigError('Title is required.');
    if (title.length > 120) throw new ConfigError('Title is too long.');
    const result = await renameOrcaAgent(
      String(req.params.id ?? ''),
      title,
      optionalEnvironment(body.environment),
    );
    if (!result.renamed) {
      throw new ConfigError(result.error ?? 'Could not rename the session.');
    }
    return result;
  }),
);

app.get('/api/agents/:id/messages', (req, res) =>
  settingsRoute(res, () =>
    readOrcaAgent(
      String(req.params.id ?? ''),
      Number(req.query.limit),
      optionalEnvironment(req.query.environment),
    ),
  ),
);

app.post('/api/agents/:id/messages', (req, res) =>
  settingsRoute(res, async () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) throw new ConfigError('Message is required.');
    if (text.length > 20_000) throw new ConfigError('Message is too long.');
    const rawSkills = Array.isArray(body.skills) ? body.skills : [];
    if (rawSkills.length > 16) {
      throw new ConfigError('Too many skills selected.');
    }
    const seenSkills = new Set<string>();
    const skills: OrcaSkillReference[] = [];
    for (const raw of rawSkills) {
      const item =
        raw && typeof raw === 'object'
          ? (raw as Record<string, unknown>)
          : {};
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const path = typeof item.path === 'string' ? item.path.trim() : '';
      if (!name || !path || name.length > 200 || path.length > 4096) {
        throw new ConfigError('Invalid skill reference.');
      }
      const key = `${name}\0${path}`;
      if (seenSkills.has(key)) continue;
      seenSkills.add(key);
      skills.push({ name, path });
    }
    const environment = optionalEnvironment(body.environment);
    const sessionId = String(req.params.id ?? '');
    if (skills.length > 0 && isLocalOrcaEnvironment(environment)) {
      return sendOrcaAgentWithSkills(sessionId, text, skills, environment);
    }
    if (skills.length > 0) {
      const instructions = skills
        .map(
          (skill) =>
            `Use the "${skill.name}" skill (${skill.path}) and follow its instructions.`,
        )
        .join(' ');
      return sendOrcaAgent(sessionId, `${instructions}\n\n${text}`, environment);
    }
    return sendOrcaAgent(sessionId, text, environment);
  }),
);

app.post('/api/agents/:id/prompts/respond', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const kind =
      body.kind === 'approval'
        ? 'approval'
        : body.kind === 'question'
          ? 'question'
          : null;
    if (!kind) throw new ConfigError('Prompt kind is invalid.');
    const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
    if (!itemId) throw new ConfigError('Prompt item is required.');
    const expectedRevision = Number(body.expectedRevision);
    if (!Number.isInteger(expectedRevision) || expectedRevision <= 0) {
      throw new ConfigError('Prompt revision is invalid.');
    }
    const optionId =
      typeof body.optionId === 'string' ? body.optionId.trim() : '';
    const answers: OrcaPromptAnswer[] | undefined = Array.isArray(body.answers)
      ? body.answers.flatMap((raw) => {
          if (!raw || typeof raw !== 'object') return [];
          const answer = raw as Record<string, unknown>;
          const questionId =
            typeof answer.questionId === 'string'
              ? answer.questionId.trim()
              : '';
          if (!questionId) return [];
          const optionIds = Array.isArray(answer.optionIds)
            ? answer.optionIds
                .map((id) => (typeof id === 'string' ? id.trim() : ''))
                .filter((id): id is string => Boolean(id))
            : [];
          const other =
            typeof answer.other === 'string' ? answer.other.trim() : '';
          return [
            {
              questionId,
              optionIds,
              ...(other ? { other } : {}),
            },
          ];
        })
      : undefined;
    if (kind === 'approval' && !optionId) {
      throw new ConfigError('Approval option is required.');
    }
    if (kind === 'question' && !optionId && !answers?.length) {
      throw new ConfigError('A question answer is required.');
    }
    const feedback =
      typeof body.feedback === 'string' ? body.feedback.trim() : '';
    return respondToOrcaPrompt(
      String(req.params.id ?? ''),
      {
        kind,
        itemId,
        expectedRevision,
        ...(optionId ? { optionId } : {}),
        ...(answers ? { answers } : {}),
        ...(feedback ? { feedback } : {}),
      },
      optionalEnvironment(body.environment),
    );
  }),
);

app.post('/api/agents/:id/stop', (req, res) =>
  settingsRoute(res, () =>
    stopOrcaAgent(
      String(req.params.id ?? ''),
      optionalEnvironment((req.body ?? {}).environment),
    ),
  ),
);

app.post('/api/agents/:id/close', (req, res) =>
  settingsRoute(res, () =>
    closeOrcaAgent(
      String(req.params.id ?? ''),
      optionalEnvironment((req.body ?? {}).environment),
    ),
  ),
);

app.post('/api/agents/:id/queue/:messageId/send', (req, res) =>
  settingsRoute(res, () =>
    sendOrcaQueuedMessage(
      String(req.params.id ?? ''),
      String(req.params.messageId ?? ''),
      optionalEnvironment((req.body ?? {}).environment),
    ),
  ),
);

app.patch('/api/agents/:id/queue/:messageId', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    return updateOrcaQueuedMessage(
      String(req.params.id ?? ''),
      String(req.params.messageId ?? ''),
      typeof body.text === 'string' ? body.text : '',
      optionalEnvironment(body.environment),
    );
  }),
);

app.delete('/api/agents/:id/queue/:messageId', (req, res) =>
  settingsRoute(res, () =>
    deleteOrcaQueuedMessage(
      String(req.params.id ?? ''),
      String(req.params.messageId ?? ''),
      optionalEnvironment(req.query.environment),
    ),
  ),
);

app.post('/api/agents/:id/queue/resume', (req, res) =>
  settingsRoute(res, () =>
    resumeOrcaQueue(
      String(req.params.id ?? ''),
      optionalEnvironment((req.body ?? {}).environment),
    ),
  ),
);

app.get('/api/authenticator/keys', (_req, res) =>
  settingsRoute(res, () => listAuthenticatorKeys()),
);

app.post('/api/authenticator/keys/import', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    return { keys: importAuthenticatorKeys(body.keys) };
  }),
);

app.delete('/api/authenticator/keys/:id', (req, res) =>
  settingsRoute(res, () => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new ConfigError('Invalid authenticator key.');
    }
    deleteAuthenticatorKey(id);
    return { ok: true };
  }),
);

app.get('/api/orca/projects', (_req, res) =>
  serviceRoute(res, () => listOrcaProjects()),
);

app.get('/api/orca/refs', (req, res) =>
  serviceRoute(res, () =>
    listOrcaRefs(
      String(req.query.repoId ?? ''),
      typeof req.query.query === 'string' ? req.query.query : '',
      optionalEnvironment(req.query.environment),
    ),
  ),
);

app.post('/api/orca/projects', (req, res) =>
  serviceRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    let input: OrcaCreateProjectInput;
    if (body.mode === 'existing') {
      const path = typeof body.path === 'string' ? body.path.trim() : '';
      if (!path) throw new Error('Folder path is required.');
      input = { mode: 'existing', path };
    } else {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const parentPath =
        typeof body.parentPath === 'string' ? body.parentPath.trim() : '';
      if (!name) throw new Error('Project name is required.');
      if (!parentPath) throw new Error('Parent folder is required.');
      input = { mode: 'new', name, parentPath };
    }
    return createOrcaProject(input);
  }),
);

app.post('/api/orca/workspaces', (req, res) =>
  serviceRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const repoId = typeof body.repoId === 'string' ? body.repoId.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const baseBranch =
      typeof body.baseBranch === 'string' ? body.baseBranch.trim() : '';
    if (!repoId) throw new Error('Project is required.');
    if (!name) throw new Error('Workspace name is required.');
    const input: OrcaCreateWorkspaceInput = {
      repoId,
      name,
      environment: optionalEnvironment(body.environment),
      ...(baseBranch ? { baseBranch } : {}),
    };
    return createOrcaWorkspace(input);
  }),
);

app.post('/api/orca/workspaces/delete', (req, res) =>
  serviceRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) throw new Error('Workspace is required.');
    return deleteOrcaWorkspace(id, optionalEnvironment(body.environment));
  }),
);

app.post('/api/orca/workspaces/update', (req, res) =>
  serviceRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) throw new Error('Workspace is required.');
    const workspaceStatus =
      typeof body.workspaceStatus === 'string' ? body.workspaceStatus : undefined;
    return updateOrcaWorkspace({
      id,
      workspaceStatus,
      environment: optionalEnvironment(body.environment),
    });
  }),
);

app.post('/api/orca/workspaces/activate', (req, res) =>
  serviceRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) throw new Error('Workspace is required.');
    return activateOrcaWorkspace(id, optionalEnvironment(body.environment));
  }),
);

app.get('/api/orca/agents/installed', (_req, res) =>
  serviceRoute(res, () => listInstalledOrcaAgents()),
);

app.get('/api/orca/agents/models', (req, res) =>
  serviceRoute(res, () =>
    listOrcaAgentModels(
      String(req.query.agent ?? ''),
      typeof req.query.worktreeId === 'string' ? req.query.worktreeId : '',
      optionalEnvironment(req.query.environment),
    ),
  ),
);

app.post('/api/orca/agents/launch', (req, res) =>
  serviceRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const worktreeId =
      typeof body.worktreeId === 'string' ? body.worktreeId.trim() : '';
    const agent = typeof body.agent === 'string' ? body.agent.trim() : '';
    const prompt = typeof body.prompt === 'string' ? body.prompt : undefined;
    const surface = body.surface === 'terminal' ? 'terminal' : 'chat';
    if (!worktreeId) throw new Error('Workspace is required.');
    if (!agent) throw new Error('Agent is required.');
    return launchOrcaAgent({
      worktreeId,
      agent,
      prompt,
      surface,
      environment: optionalEnvironment(body.environment),
    });
  }),
);

app.get('/api/opencode/models', (_req, res) =>
  serviceRoute(res, () => listOpenCodeModels()),
);

app.post('/api/opencode/chat', (req, res) =>
  settingsRoute(res, async () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) throw new ConfigError('Message is required.');
    if (message.length > 20_000) throw new ConfigError('Message is too long.');
    const sessionId =
      typeof body.sessionId === 'string' && body.sessionId.trim()
        ? body.sessionId.trim()
        : null;
    const context =
      typeof body.context === 'string' ? body.context.trim() : '';
    const settings = getAppSettings();
    return runOpenCode({
      prompt: message,
      sessionId,
      ...(context ? { context } : {}),
      ...(settings.opencodeModel ? { model: settings.opencodeModel } : {}),
      ...(sessionId ? {} : { title: 'xj · OpenCode chat' }),
      timeoutMs: 300_000,
    });
  }),
);

app.delete('/api/opencode/sessions/:id', (req, res) =>
  settingsRoute(res, async () => {
    await deleteOpenCodeSession(String(req.params.id ?? ''));
    return { ok: true };
  }),
);

app.get('/api/stats', async (_req, res) => {
  const load = os.loadavg();
  const cpus = os.cpus().length;
  const totalMem = os.totalmem();
  const freeMem = os.freemem();

  let disk: { total: number; free: number } | null = null;
  try {
    const stats = await fs.promises.statfs('/');
    disk = { total: stats.blocks * stats.bsize, free: stats.bavail * stats.bsize };
  } catch {
    // statfs may not be available on some platforms
  }

  res.json({
    host: os.hostname(),
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    cpus,
    load1: Number(load[0].toFixed(2)),
    loadPercent: Math.min(100, Math.round((load[0] / cpus) * 100)),
    memory: {
      total: totalMem,
      free: freeMem,
      usedPercent: Math.round(((totalMem - freeMem) / totalMem) * 100),
    },
    disk: disk
      ? {
          total: disk.total,
          free: disk.free,
          usedPercent: Math.round(((disk.total - disk.free) / disk.total) * 100),
        }
      : null,
    uptimeSeconds: Math.round(os.uptime()),
  });
});

// ---------------------------------------------------------------- Settings

function settingsError(res: Response, err: unknown) {
  const status = err instanceof ConfigError ? err.status : 500;
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

async function settingsRoute(res: Response, fn: () => unknown | Promise<unknown>) {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await fn());
  } catch (err) {
    settingsError(res, err);
  }
}

function connectionId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid ID.');
  return id;
}

function noteId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid ID.');
  return id;
}

function httpRequestId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid ID.');
  return id;
}

function httpFolderId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid ID.');
  return id;
}

function scratchpadFolderId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid ID.');
  return id;
}

function sqlQueryId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid ID.');
  return id;
}

function sqlFolderId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid ID.');
  return id;
}

app.get('/api/app/status', (req, res) =>
  settingsRoute(res, () => getAppStatus(queryString(req, 'refresh') === '1')),
);

app.get('/api/settings', (_req, res) => settingsRoute(res, () => getStorageInfo()));

app.get('/api/settings/app', (_req, res) =>
  settingsRoute(res, () => getAppSettings()),
);

app.patch('/api/settings/app', (req, res) =>
  settingsRoute(res, () => updateAppSettings((req.body ?? {}) as Record<string, unknown>)),
);

app.get('/api/settings/xj-cli', (_req, res) =>
  settingsRoute(res, () => getXjCliStatus()),
);

app.post('/api/settings/xj-cli/install', (_req, res) =>
  settingsRoute(res, () => installXjCli()),
);

app.delete('/api/settings/xj-cli', (_req, res) =>
  settingsRoute(res, () => uninstallXjCli()),
);

app.get('/api/settings/accounts', (req, res) =>
  settingsRoute(res, () => {
    const kind = queryString(req, 'kind');
    return listIntegrationAccounts(
      kind === 'github' || kind === 'jira' || kind === 'k8s' ? kind : undefined,
    );
  }),
);

app.get('/api/settings/accounts/:id', (req, res) =>
  settingsRoute(res, () => getIntegrationAccount(connectionId(req))),
);

app.post('/api/settings/accounts', (req, res) =>
  settingsRoute(res, () => {
    const created = createIntegrationAccount((req.body ?? {}) as Record<string, unknown>);
    invalidateAppStatusCache();
    return created;
  }),
);

app.patch('/api/settings/accounts/:id', (req, res) =>
  settingsRoute(res, () => {
    const updated = updateIntegrationAccount(
      connectionId(req),
      (req.body ?? {}) as Record<string, unknown>,
    );
    invalidateAppStatusCache();
    return updated;
  }),
);

app.delete('/api/settings/accounts/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteIntegrationAccount(connectionId(req));
    invalidateAppStatusCache();
    return { ok: true };
  }),
);

app.get('/api/settings/connections', (_req, res) =>
  settingsRoute(res, () => listConnections()),
);
app.post('/api/settings/connections', (req, res) =>
  settingsRoute(res, () =>
    createConnection((req.body ?? {}) as Record<string, unknown>),
  ),
);

app.patch('/api/settings/connections/:id', (req, res) =>
  settingsRoute(res, () =>
    updateConnection(connectionId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.delete('/api/settings/connections/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteConnection(connectionId(req));
    return { ok: true };
  }),
);

app.get('/api/scratchpad/folders', (_req, res) =>
  settingsRoute(res, () => listScratchpadFolders()),
);

app.post('/api/scratchpad/folders', (req, res) =>
  settingsRoute(res, () =>
    createScratchpadFolder((req.body ?? {}) as Record<string, unknown>),
  ),
);

app.put('/api/scratchpad/folders/:id', (req, res) =>
  settingsRoute(res, () =>
    updateScratchpadFolder(
      scratchpadFolderId(req),
      (req.body ?? {}) as Record<string, unknown>,
    ),
  ),
);

app.delete('/api/scratchpad/folders/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteScratchpadFolder(scratchpadFolderId(req));
    return { ok: true };
  }),
);

app.get('/api/scratchpad/notes', (_req, res) =>
  settingsRoute(res, () => listScratchpadNotes()),
);

app.post('/api/scratchpad/notes', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as {
      title?: unknown;
      content?: unknown;
      folderId?: unknown;
      language?: unknown;
    };
    return createScratchpadNote(
      body.title ?? '',
      body.content ?? '',
      body.folderId ?? null,
      body.language ?? 'markdown',
    );
  }),
);

app.get('/api/scratchpad/notes/:id', (req, res) =>
  settingsRoute(res, () => getScratchpadNote(noteId(req))),
);

app.put('/api/scratchpad/notes/:id', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as {
      title?: unknown;
      content?: unknown;
      folderId?: unknown;
      language?: unknown;
    };
    return updateScratchpadNote(
      noteId(req),
      body.title,
      body.content,
      body.folderId ?? null,
      body.language ?? 'markdown',
    );
  }),
);

app.delete('/api/scratchpad/notes/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteScratchpadNote(noteId(req));
    return { ok: true };
  }),
);

// ------------------------------------------------------------------- Tasks

function taskId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new ConfigError('Invalid task.', 400);
  }
  return id;
}

app.get('/api/tasks', (_req, res) => settingsRoute(res, () => listTasks()));

app.post('/api/tasks', (req, res) =>
  settingsRoute(res, () => createTask(req.body ?? {})),
);

app.patch('/api/tasks/:id', (req, res) =>
  settingsRoute(res, () =>
    updateTask(taskId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.get('/api/tasks/:id/terminal', (req, res) =>
  settingsRoute(res, () =>
    resolveTaskTerminal(taskId(req), accountId(req)),
  ),
);

app.post('/api/tasks/:id/blocks/:blockId/run', (req, res) =>
  settingsRoute(res, async () => {
    const task = getTask(taskId(req));
    const blockId = String(req.params.blockId ?? '');
    const block = task.dashboards
      .flatMap((dashboard) => dashboard.blocks)
      .find((item) => item.id === blockId);
    if (!block) throw new ConfigError('Task block does not exist.', 404);
    return runDashboardBlock(block);
  }),
);

app.delete('/api/tasks/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteTask(taskId(req));
    return { ok: true };
  }),
);

// -------------------------------------------------------------- Automations

function automationId(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new ConfigError('Invalid automation.', 400);
  }
  return id;
}

app.get('/api/automations', (_req, res) =>
  settingsRoute(res, () => listAutomations()),
);

app.post('/api/automations/cron', (req, res) =>
  settingsRoute(res, () =>
    generateCron((req.body ?? {}).prompt),
  ),
);

app.post('/api/automations', (req, res) =>
  settingsRoute(res, () => {
    const created = createAutomation(req.body ?? {});
    void checkAutomationSchedules();
    return created;
  }),
);

app.patch('/api/automations/:id', (req, res) =>
  settingsRoute(res, () => {
    const updated = updateAutomation(
      automationId(req),
      (req.body ?? {}) as Record<string, unknown>,
    );
    void checkAutomationSchedules();
    return updated;
  }),
);

app.get('/api/automations/:id/runs', (req, res) =>
  settingsRoute(res, () => listAutomationRuns(automationId(req))),
);

app.post('/api/automations/:id/run', (req, res) =>
  settingsRoute(res, () => {
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    return runAutomation(automationId(req), 'manual', body.metadata);
  }),
);

app.patch('/api/automations/:id/runs/:runId', (req, res) =>
  settingsRoute(res, () => {
    const runId = Number(req.params.runId);
    if (!Number.isInteger(runId) || runId <= 0) {
      throw new ConfigError('Invalid automation run.', 400);
    }
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    return updateAutomationRunMetadata(
      automationId(req),
      runId,
      body.metadata,
    );
  }),
);

app.delete('/api/automations/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteAutomation(automationId(req));
    return { ok: true };
  }),
);

// ------------------------------------------------------------------- Skills

app.get('/api/skills', (_req, res) =>
  settingsRoute(res, () => listSkills()),
);

app.get('/api/skills/browse', (req, res) =>
  settingsRoute(res, () => browseSkillDirs(String(req.query.path ?? ''))),
);

app.get('/api/skills/:id', (req, res) =>
  settingsRoute(res, () => getSkill(String(req.params.id ?? ''))),
);

app.post('/api/skills', (req, res) =>
  settingsRoute(res, () =>
    createSkill((req.body ?? {}) as Record<string, unknown>),
  ),
);

app.post('/api/skills/import', (req, res) =>
  settingsRoute(res, () =>
    importSkillFromPath((req.body ?? {}) as Record<string, unknown>),
  ),
);

app.put('/api/skills/:id', (req, res) =>
  settingsRoute(res, () =>
    updateSkill(
      String(req.params.id ?? ''),
      (req.body ?? {}) as Record<string, unknown>,
    ),
  ),
);

app.delete('/api/skills/:id', (req, res) =>
  settingsRoute(res, () => deleteSkill(String(req.params.id ?? ''))),
);

// ------------------------------------------------------------- SQLite local

app.get('/api/sql/queries', (_req, res) => settingsRoute(res, () => listSqlQueries()));

app.post('/api/sql/queries', (req, res) =>
  settingsRoute(res, () => createSqlQuery((req.body ?? {}) as Record<string, unknown>)),
);

app.get('/api/sql/queries/:id', (req, res) =>
  settingsRoute(res, () => getSqlQuery(sqlQueryId(req))),
);

app.put('/api/sql/queries/:id', (req, res) =>
  settingsRoute(res, () =>
    updateSqlQuery(sqlQueryId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.delete('/api/sql/queries/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteSqlQuery(sqlQueryId(req));
    return { ok: true };
  }),
);

app.post('/api/sql/queries/:id/duplicate', (req, res) =>
  settingsRoute(res, () => duplicateSqlQuery(sqlQueryId(req))),
);

app.get('/api/sql/folders', (_req, res) => settingsRoute(res, () => listSqlQueryFolders()));

app.post('/api/sql/folders', (req, res) =>
  settingsRoute(res, () => createSqlQueryFolder((req.body ?? {}) as Record<string, unknown>)),
);

app.put('/api/sql/folders/:id', (req, res) =>
  settingsRoute(res, () =>
    updateSqlQueryFolder(sqlFolderId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.delete('/api/sql/folders/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteSqlQueryFolder(sqlFolderId(req));
    return { ok: true };
  }),
);

app.post('/api/sql/folders/:id/duplicate', (req, res) =>
  settingsRoute(res, () => duplicateSqlQueryFolder(sqlFolderId(req))),
);

app.post('/api/sql/generate', (req, res) =>
  settingsRoute(res, () => generateSqlQuery((req.body ?? {}) as Record<string, unknown>)),
);

app.get('/api/sql/config', (_req, res) => settingsRoute(res, () => getConfigDatabaseInfo()));

app.post('/api/sql/config/rows', (req, res) =>
  settingsRoute(res, () => updateConfigRow((req.body ?? {}) as Record<string, unknown>)),
);

app.post('/api/sql/config/rows/delete', (req, res) =>
  settingsRoute(res, () => deleteConfigRow((req.body ?? {}) as Record<string, unknown>)),
);

app.post('/api/sql/config/query', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as { sql?: unknown; limit?: unknown };
    return runConfigQuery(body.sql, body.limit);
  }),
);

app.get('/api/sql/connections/:id/schema', (req, res) =>
  settingsRoute(res, () => getConnectionSchema(connectionId(req))),
);

app.post('/api/sql/connections/:id/rows', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as { table?: unknown; key?: unknown; changes?: unknown };
    return updateConnectionRow(connectionId(req), body);
  }),
);

app.post('/api/sql/connections/:id/rows/delete', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as { table?: unknown; key?: unknown };
    return deleteConnectionRow(connectionId(req), body);
  }),
);

app.post('/api/sql/connections/:id/query', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as { sql?: unknown; limit?: unknown };
    return runConnectionQuery(connectionId(req), body.sql, body.limit);
  }),
);

// ---------------------------------------------------------------- HTTP

app.get('/api/http/folders', (_req, res) => settingsRoute(res, () => listHttpFolders()));

app.post('/api/http/folders', (req, res) =>
  settingsRoute(res, () => createHttpFolder((req.body ?? {}) as Record<string, unknown>)),
);

app.put('/api/http/folders/:id', (req, res) =>
  settingsRoute(res, () =>
    updateHttpFolder(httpFolderId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.delete('/api/http/folders/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteHttpFolder(httpFolderId(req));
    return { ok: true };
  }),
);

app.post('/api/http/folders/:id/duplicate', (req, res) =>
  settingsRoute(res, () => duplicateHttpFolder(httpFolderId(req))),
);

app.get('/api/http/requests', (_req, res) => settingsRoute(res, () => listHttpRequests()));

app.post('/api/http/requests', (req, res) =>
  settingsRoute(res, () => createHttpRequest((req.body ?? {}) as Record<string, unknown>)),
);

app.get('/api/http/requests/:id', (req, res) =>
  settingsRoute(res, () => getHttpRequest(httpRequestId(req))),
);

app.put('/api/http/requests/:id', (req, res) =>
  settingsRoute(res, () =>
    updateHttpRequest(httpRequestId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.delete('/api/http/requests/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteHttpRequest(httpRequestId(req));
    return { ok: true };
  }),
);

app.post('/api/http/requests/:id/duplicate', (req, res) =>
  settingsRoute(res, () => duplicateHttpRequest(httpRequestId(req))),
);

app.post('/api/http/send', (req, res) =>
  settingsRoute(res, () => sendHttpRequest((req.body ?? {}) as Record<string, unknown>)),
);

app.get('/api/http/environments', (_req, res) =>
  settingsRoute(res, () => listHttpEnvironments()),
);

app.post('/api/http/environments', (req, res) =>
  settingsRoute(res, () => createHttpEnvironment((req.body ?? {}) as Record<string, unknown>)),
);

app.put('/api/http/environments/:id', (req, res) =>
  settingsRoute(res, () =>
    updateHttpEnvironment(connectionId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.delete('/api/http/environments/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteHttpEnvironment(connectionId(req));
    return { ok: true };
  }),
);

// ------------------------------------------------------------------ Redis

app.get('/api/settings/redis', (_req, res) =>
  settingsRoute(res, () => listRedisConnections()),
);

app.post('/api/settings/redis', (req, res) =>
  settingsRoute(res, () => createRedisConnection((req.body ?? {}) as Record<string, unknown>)),
);

app.patch('/api/settings/redis/:id', (req, res) =>
  settingsRoute(res, () =>
    updateRedisConnection(connectionId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.delete('/api/settings/redis/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteRedisConnection(connectionId(req));
    return { ok: true };
  }),
);

app.get('/api/redis/connections/:id/info', (req, res) =>
  settingsRoute(res, () => getRedisInfo(connectionId(req))),
);

app.get('/api/redis/connections/:id/keys', (req, res) =>
  settingsRoute(res, () => {
    const pattern = queryString(req, 'pattern') ?? '*';
    const cursor = queryString(req, 'cursor') ?? '0';
    const count = Number(queryString(req, 'count') ?? 100);
    return scanRedisKeys(connectionId(req), pattern, cursor, count);
  }),
);

app.get('/api/redis/connections/:id/key', (req, res) =>
  settingsRoute(res, () => {
    const key = typeof req.query.key === 'string' ? req.query.key : '';
    return getRedisKeyValue(connectionId(req), key);
  }),
);

app.post('/api/redis/connections/:id/command', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as { command?: unknown };
    return runRedisCommand(connectionId(req), body.command);
  }),
);

// -------------------------------------------------------- Service Catalog

app.get('/api/services', (_req, res) => settingsRoute(res, () => listServices()));

app.get('/api/services/:id', (req, res) =>
  settingsRoute(res, () => getService(connectionId(req))),
);

app.post('/api/services', (req, res) =>
  settingsRoute(res, () => createService((req.body ?? {}) as Record<string, unknown>)),
);

app.put('/api/services/:id', (req, res) =>
  settingsRoute(res, () =>
    updateService(connectionId(req), (req.body ?? {}) as Record<string, unknown>),
  ),
);

app.post('/api/services/:id/blocks/:blockId/run', (req, res) =>
  settingsRoute(res, async () => {
    const service = getService(connectionId(req));
    const blockId = String(req.params.blockId ?? '');
    const block = service.dashboards
      .flatMap((dashboard) => dashboard.blocks)
      .find((item) => item.id === blockId);
    if (!block) throw new ConfigError('Service block does not exist.', 404);
    return runDashboardBlock(block);
  }),
);

app.delete('/api/services/:id', (req, res) =>
  settingsRoute(res, () => {
    deleteService(connectionId(req));
    return { ok: true };
  }),
);

// ---------------------------------------------------------- Global Search

app.get('/api/search', (_req, res) =>
  settingsRoute(res, () => ({
    notes: listScratchpadNotes(),
    httpRequests: listHttpRequests(),
    sqlQueries: listSqlQueries(),
    services: listServices().map((service) => ({
      id: service.id,
      name: service.name,
      description: service.description,
      owner: service.owner,
      tags: service.tags,
      localPath: service.localPath,
      prodUrl: service.prodUrl,
      repoUrl: service.repoUrl,
    })),
    sqlConnections: listConnections().map((c) => ({
      id: c.id,
      name: c.name,
      driver: c.driver,
    })),
    redisConnections: listRedisConnections().map((c) => ({
      id: c.id,
      name: c.name,
      host: c.host,
      port: c.port,
      db: c.db,
    })),
  })),
);

// ------------------------------------------------------------------- Docker

async function dockerRoute(res: Response, fn: () => Promise<unknown>) {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await fn());
  } catch (err) {
    const status =
      err instanceof DockerError && err.status && err.status >= 400 && err.status < 600
        ? err.status
        : 502;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

app.get('/api/docker/status', (_req, res) => dockerRoute(res, () => getDockerStatus()));

app.get('/api/docker/overview', (_req, res) => dockerRoute(res, () => getDockerOverview()));

app.get('/api/docker/containers/:id/logs', (req, res) =>
  dockerRoute(res, () => getDockerLogs(req.params.id, queryString(req, 'tail'))),
);

app.post('/api/docker/containers/:id/action', (req, res) =>
  dockerRoute(res, () => {
    const body = (req.body ?? {}) as { action?: unknown };
    return dockerContainerAction(req.params.id, body.action);
  }),
);

app.delete('/api/docker/containers/:id', (req, res) =>
  dockerRoute(res, () => removeDockerContainer(req.params.id, queryString(req, 'force'))),
);

app.delete('/api/docker/images/:id', (req, res) =>
  dockerRoute(res, () => removeDockerImage(req.params.id, queryString(req, 'force'))),
);

app.delete('/api/docker/volumes/:name', (req, res) =>
  dockerRoute(res, () => removeDockerVolume(req.params.name, queryString(req, 'force'))),
);

app.post('/api/docker/bulk', (req, res) =>
  dockerRoute(res, () => {
    const body = (req.body ?? {}) as { action?: unknown };
    return dockerBulkAction(body.action);
  }),
);

app.post('/api/docker/compose/:project/action', (req, res) =>
  dockerRoute(res, () =>
    dockerComposeAction(req.params.project, (req.body ?? {}) as Record<string, unknown>),
  ),
);

// ---------------------------------------------------------------- Kubernetes

function queryString(req: Request, key: string): string | undefined {
  const value = req.query[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function accountId(req: Request, key = 'account'): number | undefined {
  const raw = queryString(req, key);
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

/** Orca environment id, or null for this machine. */
function optionalEnvironment(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id && id !== 'local' ? id : null;
}

async function k8sRoute(res: Response, fn: () => Promise<unknown>) {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await fn());
  } catch (err) {
    const kubeErr = toKubeError(err);
    const status =
      kubeErr.statusCode === 400
        ? 400
        : kubeErr.statusCode === 401 || kubeErr.statusCode === 403
          ? 403
          : kubeErr.statusCode === 404
            ? 404
            : kubeErr.statusCode === 409
              ? 409
              : 502;
    res.status(status).json({ error: kubeErr.message, statusCode: kubeErr.statusCode ?? null });
  }
}

app.get('/api/k8s/status', (req, res) =>
  k8sRoute(res, () => getStatus(accountId(req), queryString(req, 'context'))),
);

app.post('/api/k8s/kubeconfig', (req, res) =>
  k8sRoute(res, () =>
    refreshKubeconfig(accountId(req), queryString(req, 'context')),
  ),
);

app.get('/api/k8s/namespaces', (req, res) =>
  k8sRoute(res, () => listNamespaces(accountId(req), queryString(req, 'context'))),
);

app.get('/api/k8s/pods', (req, res) =>
  k8sRoute(res, () =>
    listPods(accountId(req), queryString(req, 'context'), queryString(req, 'namespace')),
  ),
);

app.get('/api/k8s/deployments', (req, res) =>
  k8sRoute(res, () =>
    listDeployments(accountId(req), queryString(req, 'context'), queryString(req, 'namespace')),
  ),
);

app.get('/api/k8s/events', (req, res) =>
  k8sRoute(res, () =>
    listEvents(accountId(req), queryString(req, 'context'), queryString(req, 'namespace')),
  ),
);

app.get('/api/k8s/secrets', (req, res) =>
  k8sRoute(res, () =>
    listSecrets(accountId(req), queryString(req, 'context'), queryString(req, 'namespace')),
  ),
);

app.get('/api/k8s/secrets/:namespace/:name', (req, res) =>
  k8sRoute(res, () =>
    getSecret(
      accountId(req),
      queryString(req, 'context'),
      req.params.namespace,
      req.params.name,
    ),
  ),
);

app.get('/api/k8s/tunnels', (_req, res) => k8sRoute(res, async () => listTunnels()));

app.post('/api/k8s/tunnels', (req, res) =>
  k8sRoute(res, () =>
    startTunnel({
      ...((req.body ?? {}) as Record<string, unknown>),
      accountId: accountId(req),
    }),
  ),
);

app.delete('/api/k8s/tunnels/:id', (req, res) =>
  k8sRoute(res, () => stopTunnel(req.params.id)),
);

app.get('/api/k8s/recordings', (_req, res) =>
  k8sRoute(res, async () => listLogRecordings()),
);

app.post('/api/k8s/recordings', (req, res) =>
  k8sRoute(res, () =>
    startLogRecording({
      ...((req.body ?? {}) as Record<string, unknown>),
      accountId: accountId(req),
    }),
  ),
);

app.delete('/api/k8s/recordings/:id', (req, res) =>
  k8sRoute(res, async () => stopLogRecording(req.params.id)),
);

app.get('/api/k8s/pods/:namespace/:name/manifest', (req, res) =>
  k8sRoute(res, async () => {
    const yaml = await getPodManifest(
      accountId(req),
      queryString(req, 'context'),
      req.params.namespace,
      req.params.name,
    );
    return { yaml };
  }),
);

app.get('/api/k8s/pods/:namespace/:name/logs', (req, res) =>
  k8sRoute(res, async () => {
    const tail = Number(queryString(req, 'tailLines') ?? 200);
    const text = await getPodLogs(
      accountId(req),
      queryString(req, 'context'),
      req.params.namespace,
      req.params.name,
      queryString(req, 'container'),
      Number.isFinite(tail) ? tail : 200,
    );
    return { logs: text };
  }),
);

// ---------------------------------------------------------------------- AWS

async function serviceRoute(res: Response, fn: () => Promise<unknown>) {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await fn());
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

app.get('/api/aws/status', (req, res) =>
  serviceRoute(res, () => getAwsStatus(queryString(req, 'profile'), queryString(req, 'region'))),
);

app.get('/api/aws/resources', (req, res) =>
  serviceRoute(res, () =>
    getAwsResources(queryString(req, 'profile'), queryString(req, 'region')),
  ),
);

// ------------------------------------------------------------------- GitHub

app.get('/api/github/status', (req, res) =>
  serviceRoute(res, () => getGithubStatus(accountId(req))),
);

app.get('/api/github/overview', (req, res) =>
  serviceRoute(res, () => getGithubOverview(accountId(req))),
);

app.get('/api/github/search-prs', (req, res) =>
  serviceRoute(res, () => {
    const rawKeys = typeof req.query.keys === 'string' ? req.query.keys : '';
    const keys = rawKeys
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    return searchGithubPullRequestsByKeys(keys, accountId(req));
  }),
);

// ------------------------------------------------------------- PR review UI

async function githubReviewRoute(res: Response, fn: () => Promise<unknown> | unknown) {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await fn());
  } catch (err) {
    const status =
      err instanceof GithubError
        ? (err.status ?? 502)
        : err instanceof ConfigError
          ? err.status
          : 502;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

function reviewKey(params: { owner: string; repo: string; number: string }) {
  return {
    repo: normalizeReviewRepo(`${params.owner}/${params.repo}`),
    number: normalizeReviewNumber(params.number),
  };
}

type CachedPullRequestReview = GithubPullRequestReview & {
  workspace: Awaited<ReturnType<typeof resolveServiceWorkspace>>;
};

const reviewCache = new Map<
  string,
  { at: number; data: CachedPullRequestReview }
>();
const REVIEW_CACHE_TTL_MS = 60_000;

function reviewCacheKey(
  repo: string,
  number: number,
  accountId: number | null | undefined,
): string {
  return `${accountId ?? 'default'}:${repo.toLowerCase()}#${number}`;
}

app.get('/api/github/reviews/:owner/:repo/:number', (req, res) =>
  githubReviewRoute(res, async () => {
    const { repo, number } = reviewKey(req.params);
    const account = accountId(req);
    const key = reviewCacheKey(repo, number, account);
    const cached = reviewCache.get(key);
    if (cached && Date.now() - cached.at < REVIEW_CACHE_TTL_MS) {
      return cached.data;
    }
    const [owner, name] = repo.split('/');
    const review = await getGithubPullRequestReview(
      owner,
      name,
      number,
      account,
    );
    const workspace = await resolveServiceWorkspace(
      findServiceForRepo(repo),
      review,
    );
    const data = { ...review, workspace };
    reviewCache.set(key, { at: Date.now(), data });
    return data;
  }),
);

app.delete('/api/github/reviews/:owner/:repo/:number', (req, res) =>
  githubReviewRoute(res, () => {
    const { repo, number } = reviewKey(req.params);
    deleteGithubReviewData(repo, number);
    clearGithubReviewJobs(repo, number);
    return { ok: true };
  }),
);

app.get('/api/github/pulls/:owner/:repo/:number/status', (req, res) =>
  githubReviewRoute(res, () => {
    const { repo, number } = reviewKey(req.params);
    const [owner, name] = repo.split('/');
    return getGithubPullRequestStatus(owner, name, number, accountId(req));
  }),
);

app.get('/api/github/reviews/:owner/:repo/:number/basic', (req, res) =>
  githubReviewRoute(res, () => {
    const { repo, number } = reviewKey(req.params);
    return {
      basic: getGithubReviewBasic(repo, number),
      job: getGithubReviewJob(repo, number, 'basic'),
    };
  }),
);

app.post('/api/github/reviews/:owner/:repo/:number/basic/generate', (req, res) =>
  githubReviewRoute(res, () => {
    const { repo, number } = reviewKey(req.params);
    const [owner, name] = repo.split('/');
    const account = accountId(req);
    reviewCache.delete(reviewCacheKey(repo, number, account));
    return {
      job: startGithubReviewGeneration(owner, name, number, 'basic', account),
    };
  }),
);

app.get('/api/github/reviews/:owner/:repo/:number/documents/:kind', (req, res) =>
  githubReviewRoute(res, () => {
    const { repo, number } = reviewKey(req.params);
    const kind = normalizeReviewKind(req.params.kind);
    return {
      document: getGithubReviewDocument(repo, number, kind),
      job: getGithubReviewJob(repo, number, kind),
    };
  }),
);

app.post('/api/github/reviews/:owner/:repo/:number/documents/:kind/generate', (req, res) =>
  githubReviewRoute(res, () => {
    const { repo, number } = reviewKey(req.params);
    const kind = normalizeReviewKind(req.params.kind);
    const [owner, name] = repo.split('/');
    const account = accountId(req);
    reviewCache.delete(reviewCacheKey(repo, number, account));
    return {
      job: startGithubReviewGeneration(owner, name, number, kind, account),
    };
  }),
);

app.get('/api/github/reviews/:owner/:repo/:number/comments', (req, res) =>
  githubReviewRoute(res, () => {
    const { repo, number } = reviewKey(req.params);
    return { comments: listGithubReviewComments(repo, number) };
  }),
);

app.post('/api/github/reviews/:owner/:repo/:number/comments', (req, res) =>
  githubReviewRoute(res, () => {
    const { repo, number } = reviewKey(req.params);
    const body = (req.body ?? {}) as Record<string, unknown>;
    return {
      comment: createGithubReviewComment(
        repo,
        number,
        typeof body.body === 'string' ? body.body : '',
        {
          filePath: body.filePath,
          lineNumber: body.lineNumber,
          side: body.side,
          lineText: body.lineText,
          diffHunk: body.diffHunk,
        },
      ),
    };
  }),
);

app.post('/api/github/reviews/:owner/:repo/:number/comments/ask', (req, res) =>
  githubReviewRoute(res, async () => {
    const { repo, number } = reviewKey(req.params);
    const [owner, name] = repo.split('/');
    const review = await getGithubPullRequestReview(owner, name, number, accountId(req));
    const comments = listGithubReviewComments(repo, number);
    const unanswered = comments.filter((comment) => !comment.answer);
    if (unanswered.length === 0) {
      throw new ConfigError('There are no unanswered comments.', 400);
    }
    const settings = getAppSettings();
    const rawTab = (req.body as { tab?: unknown } | undefined)?.tab;
    const tab = rawTab === 'ai' || rawTab === 'basic' ? rawTab : 'guide';
    const document =
      tab === 'basic'
        ? getGithubReviewBasic(repo, number)?.summary ?? ''
        : getGithubReviewDocument(repo, number, tab)?.content ?? '';
    const sessionId = getGithubReviewSession(repo, number, 'comments');
    const workspace = await resolveServiceWorkspace(
      findServiceForRepo(repo),
      review,
    );
    const title = `xj · ${repo}#${number} · Comments`;
    const result = await answerReviewQuestions(review, unanswered, {
      model: settings.opencodeModel || undefined,
      sessionId,
      guideContent: document,
      title,
      workspace,
    });
    if (result.sessionId) {
      saveGithubReviewSession(repo, number, 'comments', result.sessionId);
    }
    for (const item of result.answers) {
      answerGithubReviewComment(item.id, item.answer);
    }
    return {
      comments: listGithubReviewComments(repo, number),
      ...(result.error ? { error: result.error } : {}),
    };
  }),
);

app.delete('/api/github/reviews/comments/:id', (req, res) =>
  githubReviewRoute(res, () => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new ConfigError('Invalid review comment.', 400);
    }
    deleteGithubReviewComment(id);
    return { ok: true };
  }),
);

// --------------------------------------------------------------------- Jira

async function jiraRoute(res: Response, fn: () => Promise<unknown>) {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await fn());
  } catch (err) {
    const status =
      err instanceof JiraError && err.status && err.status >= 400 && err.status < 500
        ? err.status
        : 502;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

app.get('/api/saml/accounts', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(samlStatus());
});

app.post('/api/saml/login', async (req, res) => {
  const body = (req.body ?? {}) as { account?: unknown; mfaToken?: unknown };
  try {
    const result = await runSamlLogin(String(body.account ?? ''), body.mfaToken ? String(body.mfaToken) : undefined);
    res.json(result);
  } catch (error) {
    const status = error instanceof SamlError ? error.status : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Login failed' });
  }
});

app.get('/api/jira/status', (req, res) =>
  jiraRoute(res, () => getJiraStatus(accountId(req))),
);

app.get('/api/jira/overview', (req, res) =>
  jiraRoute(res, () =>
    getJiraOverview(accountId(req), {
      includeClosed:
        req.query.includeClosed === '1' || req.query.includeClosed === 'true',
    }),
  ),
);

app.post('/api/home/analyze', (req, res) =>
  settingsRoute(res, () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    return analyzeHome({
      ticket:
        typeof body.ticket === 'string' && body.ticket.trim()
          ? body.ticket.trim().toUpperCase()
          : undefined,
      accountId: accountId(req, 'jira') ?? accountId(req),
      githubAccountId: accountId(req, 'github') ?? accountId(req),
    });
  }),
);

app.get('/api/jira/issues/:key', (req, res) =>
  jiraRoute(res, () => getJiraIssueDetail(req.params.key, accountId(req))),
);

app.patch('/api/jira/issues/:key', (req, res) =>
  jiraRoute(res, () =>
    updateJiraIssue(
      req.params.key,
      (req.body ?? {}) as Record<string, unknown>,
      accountId(req),
    ),
  ),
);

app.post('/api/jira/issues/:key/comments', (req, res) =>
  jiraRoute(res, () =>
    addJiraComment(
      req.params.key,
      (req.body ?? {}).body,
      accountId(req),
    ),
  ),
);

app.get('/api/jira/issues/:key/transitions', (req, res) =>
  jiraRoute(res, () => getJiraTransitions(req.params.key, accountId(req))),
);

app.post('/api/jira/issues/:key/transitions', (req, res) =>
  jiraRoute(res, () =>
    transitionJiraIssue(
      req.params.key,
      (req.body ?? {}) as Record<string, unknown>,
      accountId(req),
    ),
  ),
);

// ----------------------------------------------------------------- Terminal

app.get('/api/terminal/status', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(terminalInfo());
});

// In production, the backend serves the frontend build.
const webDist = path.resolve(__dirname, '../../web/dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

const server = app.listen(PORT, HOST, () => {
  // AI generations and answers can take several minutes; do not cut them off.
  server.requestTimeout = 16 * 60 * 1000;
  console.log(`[${DASHBOARD_NAME}] API listening on http://${HOST}:${PORT}`);
  const warning = terminalStartupWarning();
  if (warning) console.warn(warning);
  console.log(
    `[${DASHBOARD_NAME}] terminal ${terminalInfo().enabled ? 'enabled' : 'disabled'}`,
  );
  startAutomationScheduler();
});

attachTerminal(server);
