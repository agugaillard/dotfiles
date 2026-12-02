import {
  currentSettingsProfileId,
  findServiceForRepo,
  getAppSettings,
  getGithubReviewSession,
  listGithubReviewComments,
  saveGithubReviewBasic,
  saveGithubReviewDocument,
  saveGithubReviewSession,
  type GithubReviewDocumentKind,
  type GithubReviewSessionKind,
} from './db.js';
import { getGithubPullRequestReview } from './github.js';
import { generateBasicReview, generateReviewDocument } from './review-ai.js';
import { resolveServiceWorkspace } from './service-workspace.js';

export type GithubReviewJobStatus = 'running' | 'done' | 'error';

export type GithubReviewJob = {
  status: GithubReviewJobStatus;
  startedAt: string;
  finishedAt?: string;
  error?: string;
};

const jobs = new Map<string, GithubReviewJob>();
const JOB_TTL_MS = 30 * 60 * 1000;

function jobKey(
  repo: string,
  number: number,
  kind: GithubReviewSessionKind,
): string {
  return `${currentSettingsProfileId()}:${repo.toLowerCase()}#${number}:${kind}`;
}

function prune(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [key, job] of jobs) {
    if (job.status === 'running') continue;
    const at = Date.parse(job.finishedAt ?? job.startedAt);
    if (Number.isFinite(at) && at < cutoff) jobs.delete(key);
  }
}

export function getGithubReviewJob(
  repo: string,
  number: number,
  kind: GithubReviewSessionKind,
): GithubReviewJob | null {
  prune();
  return jobs.get(jobKey(repo, number, kind)) ?? null;
}

export function clearGithubReviewJobs(repo: string, number: number): void {
  for (const kind of ['basic', 'guide', 'ai'] as GithubReviewSessionKind[]) {
    jobs.delete(jobKey(repo, number, kind));
  }
}

/**
 * Starts a generation in the background and returns immediately. The UI polls
 * the document endpoint for the job state and the resulting document.
 */
export function startGithubReviewGeneration(
  owner: string,
  repoName: string,
  number: number,
  kind: GithubReviewDocumentKind | 'basic',
  accountId?: number | null,
): GithubReviewJob {
  const repo = `${owner}/${repoName}`;
  prune();
  const key = jobKey(repo, number, kind);
  const current = jobs.get(key);
  if (current?.status === 'running') return current;

  const job: GithubReviewJob = {
    status: 'running',
    startedAt: new Date().toISOString(),
  };
  jobs.set(key, job);

  void (async () => {
    try {
      const review = await getGithubPullRequestReview(owner, repoName, number, accountId);
      const settings = getAppSettings();
      const sessionId = getGithubReviewSession(repo, number, kind);
      const comments = listGithubReviewComments(repo, number);
      const workspace = await resolveServiceWorkspace(
        findServiceForRepo(repo),
        review,
      );

      if (kind === 'basic') {
        const result = await generateBasicReview(review, {
          prompt: settings.opencodeBasicPrompt,
          model: settings.opencodeModel || undefined,
          sessionId,
          title: `xj · ${repo}#${number} · Basic`,
          workspace,
          comments,
        });
        if (result.sessionId) {
          saveGithubReviewSession(repo, number, kind, result.sessionId);
        }
        if (result.error) throw new Error(result.error);
        saveGithubReviewBasic(
          repo,
          number,
          result.summary,
          result.hidden,
          review.headSha,
        );
      } else {
        const result = await generateReviewDocument(review, kind, {
          prompt:
            kind === 'guide'
              ? settings.opencodeGuidePrompt
              : settings.opencodeAiPrompt,
          model: settings.opencodeModel || undefined,
          sessionId,
          title: `xj · ${repo}#${number} · ${kind === 'guide' ? 'Guided' : 'AI'}`,
          workspace,
          comments,
        });
        if (result.sessionId) {
          saveGithubReviewSession(repo, number, kind, result.sessionId);
        }
        if (result.error || !result.content) {
          throw new Error(result.error ?? 'OpenCode returned an empty document.');
        }
        saveGithubReviewDocument(repo, number, kind, result.content, review.headSha);
      }

      jobs.set(key, {
        ...job,
        status: 'done',
        finishedAt: new Date().toISOString(),
      });
    } catch (error) {
      jobs.set(key, {
        ...job,
        status: 'error',
        finishedAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();

  return job;
}
