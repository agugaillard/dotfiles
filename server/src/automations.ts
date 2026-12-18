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
import { cronMatches, isValidCron } from './cron.js';
import { sendHttpRequest } from './http.js';
import { deleteOpenCodeSession, runOpenCode } from './opencode.js';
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

function currentProfileContext(): string {
  const profileId = currentSettingsProfileId();
  const profile = listSettingsProfiles().find((item) => item.id === profileId);
  return JSON.stringify({ profile: profile?.name ?? String(profileId) });
}

function parseCronResponse(text: string): {
  cron: string;
  explanation: string;
} {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(cleaned) as unknown;
  } catch {
    const match = cleaned.match(
      new RegExp('((?:[0-9*/?,A-Za-z-]+\\s+){4}[0-9*/?,A-Za-z-]+)'),
    );
    const cron = match?.[1]?.trim() ?? '';
    if (cron && isValidCron(cron)) return { cron, explanation: '' };
    throw new ConfigError(
      'OpenCode did not return a valid cron expression.',
      502,
    );
  }
  const raw =
    parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : {};
  const cron = typeof raw.cron === 'string' ? raw.cron.trim() : '';
  if (!cron || !isValidCron(cron)) {
    throw new ConfigError('OpenCode returned an invalid cron expression.', 502);
  }
  return {
    cron,
    explanation:
      typeof raw.explanation === 'string' ? raw.explanation.trim() : '',
  };
}

export async function generateCron(description: unknown): Promise<{
  cron: string;
  explanation: string;
}> {
  const prompt =
    typeof description === 'string' ? description.trim() : '';
  if (!prompt) throw new ConfigError('Describe the schedule first.');
  if (prompt.length > 2_000) {
    throw new ConfigError('The schedule description is too long.');
  }
  const now = new Date();
  const system = [
    'You convert a natural-language schedule into one cron expression.',
    'Return only JSON, with no Markdown and no extra text:',
    '{"cron":"<expression>","explanation":"<one short sentence>"}',
    'Use exactly five cron fields: minute hour day-of-month month day-of-week.',
    'Do not include seconds. Use 0-6 for Sunday-Saturday, or names like MON-FRI.',
    'Use the server local timezone. Prefer the simplest expression that matches the description.',
    `Current local date and time: ${now.toString()}.`,
    `Schedule to convert: ${prompt}`,
  ].join('\n');

  let sessionId: string | null = null;
  try {
    const result = await runOpenCode({
      prompt: system,
      title: 'Cron generator',
    });
    sessionId = result.sessionId;
    if (result.error) {
      throw new ConfigError(result.error, 502);
    }
    return parseCronResponse(result.text);
  } finally {
    // Keep the internal generator out of the OpenCode session history.
    if (sessionId) await deleteOpenCodeSession(sessionId);
  }
}

export async function runAutomation(
  id: number,
  trigger: 'manual' | 'schedule',
  metadata?: unknown,
): Promise<{ automation: Automation; run: AutomationRun }> {
  const automation = getAutomation(id);
  const key = String(id);
  if (runningAutomations.has(key)) {
    throw new ConfigError('Automation is already running.', 409);
  }
  runningAutomations.add(key);

  const startedAt = new Date();
  const runId = startAutomationRun(id, trigger, metadata);
  let status: 'ok' | 'error' = 'ok';
  let output = '';
  let error: string | null = null;

  try {
    if (automation.kind === 'prompt') {
      const settings = getAppSettings();
      const result = await runOpenCode({
        prompt: automation.target,
        context: currentProfileContext(),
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
        metadata: metadata ?? {},
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
      },
  };
}

export async function checkAutomationSchedules(): Promise<void> {
  const now = new Date();
  const currentMinute = minuteKey(now);

  // Automations are global. Run them in the default profile context so a
  // scheduled prompt still resolves the app settings (for example the model).
  try {
    const due = withSettingsProfile(1, () =>
      listAutomations().filter(
        (automation) =>
          automation.enabled && cronMatches(scheduleToCron(automation.schedule), now),
      ),
    );
    for (const automation of due) {
      const claimed = withSettingsProfile(1, () =>
        claimAutomationSchedule(automation.id, currentMinute),
      );
      if (!claimed) continue;
      void withSettingsProfile(1, () =>
        runAutomation(automation.id, 'schedule'),
      ).catch((err) => {
        console.error(`[automations] ${automation.name}: ${errorMessage(err)}`);
      });
    }
  } catch (err) {
    console.error(`[automations] ${errorMessage(err)}`);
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
