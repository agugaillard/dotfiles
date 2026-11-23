import http from 'node:http';

const now = Date.now();
const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
const dateOnly = (daysFromNow) =>
  new Date(now + daysFromNow * 86_400_000).toISOString().slice(0, 10);

const issue = (key, summary, type, status, category, priority, project, assignee, reporter, minutesAgo, due) => ({
  key,
  fields: {
    summary,
    status: { name: status, statusCategory: { key: category } },
    priority: { name: priority },
    issuetype: { name: type },
    project: { key: project, name: project },
    assignee: { displayName: assignee },
    reporter: { displayName: reporter },
    updated: iso(minutesAgo),
    created: iso(minutesAgo + 5000),
    duedate: due,
  },
});

const assigned = [
  issue(
    'ABC-142',
    'Fix login redirect loop',
    'Bug',
    'In Progress',
    'indeterminate',
    'High',
    'ABC',
    'Demo User',
    'Ana',
    30,
    dateOnly(-1),
  ),
  issue(
    'ABC-138',
    'Add audit log',
    'Story',
    'To Do',
    'new',
    'Medium',
    'ABC',
    'Demo User',
    'Ana',
    120,
    dateOnly(5),
  ),
];

const reported = [
  issue(
    'OPS-77',
    'Upgrade Postgres 16',
    'Task',
    'In Review',
    'indeterminate',
    'Highest',
    'OPS',
    'Bruno',
    'Demo User',
    60,
    dateOnly(3),
  ),
  issue(
    'ABC-150',
    'Docs for API',
    'Task',
    'To Do',
    'new',
    'Low',
    'ABC',
    'Demo User',
    'Demo User',
    240,
    null,
  ),
];

const TRANSITIONS = {
  'To Do': [
    { id: '11', name: 'Start progress', to: 'In Progress', category: 'indeterminate' },
    {
      id: '31',
      name: 'Done',
      to: 'Done',
      category: 'done',
      fields: {
        resolution: {
          required: true,
          name: 'Resolution',
          schema: { type: 'resolution', system: 'resolution' },
          allowedValues: [
            { id: '1', name: 'Fixed' },
            { id: '2', name: "Won't Do" },
          ],
        },
      },
    },
  ],
  'In Progress': [
    { id: '21', name: 'Review', to: 'In Review', category: 'indeterminate' },
    { id: '12', name: 'Stop progress', to: 'To Do', category: 'new' },
    {
      id: '32',
      name: 'Done',
      to: 'Done',
      category: 'done',
      fields: {
        resolution: {
          required: true,
          name: 'Resolution',
          schema: { type: 'resolution', system: 'resolution' },
          allowedValues: [
            { id: '1', name: 'Fixed' },
            { id: '2', name: "Won't Do" },
          ],
        },
      },
    },
  ],
  'In Review': [
    { id: '22', name: 'Back to progress', to: 'In Progress', category: 'indeterminate' },
    { id: '41', name: 'Back to To Do', to: 'To Do', category: 'new' },
    {
      id: '33',
      name: 'Done',
      to: 'Done',
      category: 'done',
      fields: {
        resolution: {
          required: true,
          name: 'Resolution',
          schema: { type: 'resolution', system: 'resolution' },
          allowedValues: [
            { id: '1', name: 'Fixed' },
            { id: '2', name: "Won't Do" },
          ],
        },
      },
    },
  ],
  Done: [{ id: '13', name: 'Reopen', to: 'To Do', category: 'new' }],
};

const transitionPayload = (transition) => ({
  id: transition.id,
  name: transition.name,
  to: {
    name: transition.to,
    statusCategory: { key: transition.category },
  },
  ...(transition.fields ? { fields: transition.fields } : {}),
});

const issueByKey = (key) =>
  [...assigned, ...reported].find((item) => item.key.toLowerCase() === key.toLowerCase());

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');

    if (url.pathname.endsWith('/myself')) {
      return res.end(
        JSON.stringify({
          displayName: 'Demo User',
          emailAddress: 'demo@example.com',
          accountId: 'demo-account',
        }),
      );
    }

    const transitionMatch = url.pathname.match(
      /^\/rest\/api\/\d+\/issue\/([^/]+)\/transitions$/,
    );
    if (transitionMatch) {
      const issue = issueByKey(decodeURIComponent(transitionMatch[1]));
      if (!issue) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ errorMessages: ['Issue not found.'] }));
      }

      if (req.method === 'GET') {
        const transitions = TRANSITIONS[issue.fields.status.name] ?? [];
        return res.end(JSON.stringify({ transitions: transitions.map(transitionPayload) }));
      }

      if (req.method === 'POST') {
        let payload = {};
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          // invalid body
        }
        const transitionId = String(payload.transition?.id ?? '');
        const transition = (TRANSITIONS[issue.fields.status.name] ?? []).find(
          (item) => item.id === transitionId,
        );
        if (!transition) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ errorMessages: ['Transition not available.'] }));
        }
        for (const [fieldId, field] of Object.entries(transition.fields ?? {})) {
          if (field.required && !payload.fields?.[fieldId]) {
            res.statusCode = 400;
            return res.end(
              JSON.stringify({ errorMessages: [`${field.name} is required.`] }),
            );
          }
        }
        issue.fields.status = {
          name: transition.to,
          statusCategory: { key: transition.category },
        };
        issue.fields.updated = iso(0);
        res.statusCode = 204;
        return res.end();
      }
    }

    if (url.pathname.endsWith('/search/jql') || url.pathname.endsWith('/search')) {
      let jql = '';
      try {
        jql = String(JSON.parse(body).jql ?? '');
      } catch {
        // invalid body
      }
      const list = jql.includes('assignee = currentUser()') ? assigned : reported;
      const issues = list.filter(
        (item) => item.fields.status.statusCategory.key !== 'done',
      );
      return res.end(JSON.stringify({ issues, total: issues.length, isLast: true }));
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ errorMessages: [`fake Jira: no route ${url.pathname}`] }));
  });
});

const PORT = Number(process.env.DEMO_FAKE_PORT ?? 3996);
server.listen(PORT, '127.0.0.1', () =>
  console.log(`[demo] fake Jira listening on http://127.0.0.1:${PORT}`),
);
