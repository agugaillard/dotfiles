import { ConfigError, getService, getTask } from './db.js';
import { getGithubPullRequestHead } from './github.js';
import { expandHome, resolveServiceWorkspace } from './service-workspace.js';
import { sanitizeTmuxWindow } from './terminal.js';

const PR_URL = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i;

export type TaskTerminal = {
  cwd: string | null;
  window: string;
  serviceName: string;
  worktree: boolean;
  note?: string;
};

function basename(value: string): string {
  return value.split(/[\\/]/).filter(Boolean).pop() ?? '';
}

/**
 * Resolves the directory where a task terminal should open: the service
 * checkout, or the git worktree that matches one of the task's PRs when it can
 * be found. Falls back to the service local path when GitHub is unavailable.
 */
export async function resolveTaskTerminal(
  taskId: number,
  accountId?: number | null,
): Promise<TaskTerminal> {
  const task = getTask(taskId);
  if (!task.serviceId) {
    throw new ConfigError('Asocia un service a la tarea antes de abrir la terminal.');
  }
  const service = getService(task.serviceId);

  let workspace: Awaited<ReturnType<typeof resolveServiceWorkspace>> = null;
  for (const url of task.prs) {
    const match = PR_URL.exec(url);
    if (!match) continue;
    try {
      const head = await getGithubPullRequestHead(
        match[1],
        match[2],
        Number(match[3]),
        accountId,
      );
      workspace = await resolveServiceWorkspace(service, head);
      break;
    } catch {
      // GitHub may be unavailable; fall back to the configured local path.
    }
  }

  const localPath = service.localPath.trim();
  const cwd =
    workspace?.checkoutPath ??
    workspace?.localPath ??
    (localPath ? expandHome(localPath) : null);
  const window =
    sanitizeTmuxWindow(
      workspace?.worktree && workspace.checkoutPath
        ? basename(workspace.checkoutPath)
        : service.name,
    ) ?? `task-${task.id}`;

  return {
    cwd,
    window,
    serviceName: service.name,
    worktree: Boolean(workspace?.worktree),
    ...(workspace?.note
      ? { note: workspace.note }
      : !cwd
        ? { note: 'El service no tiene un directorio local configurado.' }
        : {}),
  };
}
