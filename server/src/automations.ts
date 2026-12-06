import {
  ConfigError,
  claimAutomationSchedule,
  currentSettingsProfileId,
  finishAutomationRun,
  getAppSettings,
  getAutomation,
  listAutomations,
  listAutomationRuns,
  listSettingsProfiles,
  startAutomationRun,
  withSettingsProfile,
  type Automation,
  type AutomationRun,
  type AutomationSchedule,
  type AutomationWeekday,
} from './db.js';
import { cronMatches } from './cron.js';
import { sendHttpRequest } from './http.js';
import { runOpenCode } from './opencode.js';
import { runTaskSnippet } from './task-runner.js';

const WEEKDAY_NUMBERS: Record<AutomationWeekday, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const runningAutomations = new Set<string>();
let schedulerTimer: NodeJS.Timeout | null = null;

function scheduleToCron(schedule: AutomationSchedule): string {
  const [hour, minute] = schedule.time.split(':').map(Number);
  if (schedule.preset === 'daily') return `${minute} ${hour} * * *`;
  if (schedule.preset === 'weekdays') return `${minute} ${hour} * * 1-5`;
  if (schedule.preset === 'weekly') {
    return `${minute} ${hour} * * ${WEEKDAY_NUMBERS[schedule.weekday]}`;
  }
  if (schedule.preset === 'monthly') {
    return `${minute} ${hour} ${schedule.dayOfMonth} * *`;
  }
  return schedule.cron;
}

function minuteKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runAutomation(
  id: number,
  trigger: 'manual' | 'schedule',
): Promise<{ automation: Automation; run: AutomationRun }> {
  const automation = getAutomation(id);
  const profileId = currentSettingsProfileId();
  const key = `${profileId}:${id}`;
  if (runningAutomations.has(key)) {
    throw new ConfigError('Automation is already running.', 409);
  }
  runningAutomations.add(key);

  const startedAt = new Date();
  const runId = startAutomationRun(id, trigger);
  let status: 'ok' | 'error' = 'ok';
  let output = '';
  let error: string | null = null;

  try {
    if (automation.kind === 'prompt') {
      const settings = getAppSettings();
      const result = await runOpenCode({
        prompt: automation.target,
        title: `Automation: ${automation.name}`,
        ...(settings.opencodeModel ? { model: settings.opencodeModel } : {}),
      });
      output = result.text;
      if (result.error) {
        status = 'error';
        error = result.error;
      }
    } else if (automation.kind === 'command') {
      const result = await runTaskSnippet(automation.target);
      output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
      if (!result.ok) {
        status = 'error';
        error = result.timedOut
          ? 'Command timed out.'
          : result.stderr.trim() ||
            `Command failed with exit code ${result.code ?? 'unknown'}.`;
      }
    } else {
      const response = await sendHttpRequest({
        method: 'GET',
        url: automation.target,
      });
      output = `HTTP ${response.status} ${response.statusText}\n\n${response.body}`;
      if (response.status < 200 || response.status >= 400) {
        status = 'error';
        error = `HTTP ${response.status} ${response.statusText}`.trim();
      }
    }
  } catch (err) {
    status = 'error';
    error = errorMessage(err);
  } finally {
    const finishedAt = new Date();
    finishAutomationRun(
      runId,
      id,
      status,
      output,
      error,
      finishedAt.getTime() - startedAt.getTime(),
    );
    runningAutomations.delete(key);
  }

  const updated = getAutomation(id);
  const storedRun = listAutomationRuns(id).find((run) => run.id === runId);
  return {
    automation: updated,
    run:
      storedRun ?? {
        id: runId,
        automationId: id,
        trigger,
        status,
        output,
        error,
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
      },
  };
}

export async function checkAutomationSchedules(): Promise<void> {
  const now = new Date();
  const currentMinute = minuteKey(now);

  for (const profile of listSettingsProfiles()) {
    try {
      const due = withSettingsProfile(profile.id, () =>
        listAutomations().filter(
          (automation) =>
            automation.enabled && cronMatches(scheduleToCron(automation.schedule), now),
        ),
      );
      for (const automation of due) {
        const claimed = withSettingsProfile(profile.id, () =>
          claimAutomationSchedule(automation.id, currentMinute),
        );
        if (!claimed) continue;
        void withSettingsProfile(profile.id, () =>
          runAutomation(automation.id, 'schedule'),
        ).catch((err) => {
          console.error(
            `[automations] profile ${profile.id} · ${automation.name}: ${errorMessage(err)}`,
          );
        });
      }
    } catch (err) {
      console.error(`[automations] profile ${profile.id}: ${errorMessage(err)}`);
    }
  }
}

export function startAutomationScheduler(): void {
  if (schedulerTimer) return;
  const tick = () => {
    void checkAutomationSchedules();
  };
  const startup = setTimeout(tick, 2_000);
  startup.unref();
  schedulerTimer = setInterval(tick, 30_000);
  schedulerTimer.unref();
}
