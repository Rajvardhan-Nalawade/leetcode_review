// Minimal LeetCode GraphQL client. Only public data is read: a user's recent
// accepted submissions and a problem's title/number/difficulty. No LeetCode login needed.

export class Budget {
  // Cloudflare's free plan allows 50 outgoing requests per invocation; keep headroom.
  constructor(n) { this.left = n; }
  take() { if (this.left <= 0) throw new BudgetExhausted(); this.left--; }
}
export class BudgetExhausted extends Error { constructor() { super('request budget exhausted'); } }

export function client(env, budget) {
  const url = env.LEETCODE_GRAPHQL || 'https://leetcode.com/graphql';

  async function gql(query, variables) {
    budget.take();
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Referer': 'https://leetcode.com/',
        'User-Agent': 'Mozilla/5.0 (compatible; leetcode-review/1.0)'
      },
      body: JSON.stringify({ query, variables })
    });
    if (!r.ok) throw new Error('LeetCode answered ' + r.status);
    const j = await r.json();
    if (j.errors && j.errors.length) throw new Error(j.errors[0].message);
    return j.data;
  }

  return {
    async recentAccepted(username) {
      const d = await gql(
        'query r($u:String!,$n:Int!){recentAcSubmissionList(username:$u,limit:$n){id title titleSlug timestamp}}',
        { u: username, n: 20 }
      );
      return (d.recentAcSubmissionList || []).map(s => ({
        id: String(s.id), slug: s.titleSlug, title: s.title, ts: Number(s.timestamp)
      }));
    },
    async userExists(username) {
      const d = await gql('query u($u:String!){matchedUser(username:$u){username}}', { u: username });
      return !!(d.matchedUser && d.matchedUser.username);
    },
    async question(slug) {
      const d = await gql('query q($s:String!){question(titleSlug:$s){titleSlug questionFrontendId title difficulty}}', { s: slug });
      const q = d.question;
      return q && q.titleSlug ? { slug: q.titleSlug, title: q.title, num: String(q.questionFrontendId || ''), diff: q.difficulty || '' } : null;
    },
    async search(text) {
      const d = await gql(
        'query s($f:QuestionListFilterInput){questionList(categorySlug:"",limit:1,skip:0,filters:$f){data{titleSlug questionFrontendId title difficulty}}}',
        { f: { searchKeywords: text } }
      );
      const q = d.questionList && d.questionList.data && d.questionList.data[0];
      return q ? { slug: q.titleSlug, title: q.title, num: String(q.questionFrontendId || ''), diff: q.difficulty || '' } : null;
    }
  };
}
