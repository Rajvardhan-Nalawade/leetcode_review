// Stand-ins for LeetCode's GraphQL endpoint and Resend's e-mail API, used by test/e2e.mjs.
//   POST /graphql  answers the queries the app makes
//   POST /emails   records a "sent" e-mail
import http from 'node:http';

const QUESTIONS = {
  'two-sum': { titleSlug: 'two-sum', title: 'Two Sum', questionFrontendId: '1', difficulty: 'Easy' },
  'powx-n': { titleSlug: 'powx-n', title: 'Pow(x, n)', questionFrontendId: '50', difficulty: 'Medium' },
  'old-one': { titleSlug: 'old-one', title: 'Old One', questionFrontendId: '9', difficulty: 'Hard' }
};

export function startMock(port = 8799) {
  const state = { subs: [], emails: [], calls: 0 };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const send = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/emails') { state.emails.push(JSON.parse(body)); return send({ id: 'e' + state.emails.length }); }
    state.calls++;
    const { query, variables: v = {} } = JSON.parse(body || '{}');
    if (query.includes('recentAcSubmissionList')) return send({ data: { recentAcSubmissionList: v.u === 'alice' ? state.subs : [] } });
    if (query.includes('matchedUser')) return send({ data: { matchedUser: v.u === 'alice' ? { username: 'alice' } : null } });
    if (query.includes('question(')) return send({ data: { question: QUESTIONS[v.s] || null } });
    if (query.includes('questionList')) {
      const k = String(v.f?.searchKeywords || '').toLowerCase();
      const hit = Object.values(QUESTIONS).find(q => q.title.toLowerCase().includes(k));
      return send({ data: { questionList: { data: hit ? [hit] : [] } } });
    }
    send({ errors: [{ message: 'unknown query' }] });
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({ server, state })));
}
