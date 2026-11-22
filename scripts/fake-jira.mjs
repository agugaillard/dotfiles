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

    if (url.pathname.endsWith('/search/jql') || url.pathname.endsWith('/search')) {
      let jql = '';
      try {
        jql = String(JSON.parse(body).jql ?? '');
      } catch {
        // body inválido
      }
      const issues = jql.includes('assignee = currentUser()') ? assigned : reported;
      return res.end(JSON.stringify({ issues, total: issues.length, isLast: true }));
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ errorMessages: [`fake Jira: no route ${url.pathname}`] }));
  });
});

const PORT = Number(process.env.DEMO_FAKE_PORT ?? 3996);
server.listen(PORT, '127.0.0.1', () =>
  console.log(`[demo] fake Jira escuchando en http://127.0.0.1:${PORT}`),
);
