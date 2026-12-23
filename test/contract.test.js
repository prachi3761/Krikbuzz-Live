// Runs against a running server: BASE_URL=https://your-app npm run test:contract
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const api = async (path, body, token) => {
  const r = await fetch(BASE + '/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) } : {});
  return { status: r.status, body: await r.json() };
};
const collect = (since, ms) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`), balls = [];
  ws.on('message', d => { const m = JSON.parse(d); if (m.type === 'ball') balls.push({ seq: m.seq, at: Date.now() }); });
  ws.on('error', reject);
  setTimeout(() => { ws.close(); resolve(balls); }, ms);
});
const user = { email: `t${Date.now()}@example.com`, password: 'secret123', name: 'Tester' };
const current = async () => (await api('/matches')).body.matches[0].seq;
let token;

test('health', async () => assert.deepEqual((await api('/health')).body, { status: 'ok' }));
test('signup and login', async () => {
  assert.ok((await api('/auth/signup', user)).body.token);
  const login = await api('/auth/login', user);
  assert.equal(login.body.user.role, 'fan');
  token = login.body.token;
});
test('simulate is admin only', async () => assert.equal((await api('/matches/demo/simulate', {}, token)).status, 403));
test('50 clients get each ball within 1 s', { timeout: 30000 }, async () => {
  const since = await current();
  const all = await Promise.all(Array.from({ length: 50 }, () => collect(since, 10000)));
  const shared = all[0].filter(b => all.every(c => c.some(x => x.seq === b.seq)));
  assert.ok(shared.length >= 2);
  for (const b of shared) {
    const times = all.map(c => c.find(x => x.seq === b.seq).at);
    assert.ok(Math.max(...times) - Math.min(...times) < 1000);
  }
});
test('reconnect replays missed balls in order', { timeout: 15000 }, async () => {
  const since = await current() - 2;
  const got = await collect(since, 4000);
  got.forEach((b, i) => assert.equal(b.seq, since + 1 + i));
  assert.ok(got.length >= 2);
});
test('no double predictions', async () => {
  const last = (await api(`/matches/demo/balls?since=${await current() - 1}`)).body.balls.at(-1);
  const p = { innings: last.innings, over: last.over + 1, bucket: '6-10' };
  const first = await api('/matches/demo/predictions', p, token);
  assert.ok([201, 409].includes(first.status)); // 409 if the over or innings just changed
  assert.equal((await api('/matches/demo/predictions', p, token)).status, 409);
});
test('leaderboard and ask', async () => {
  assert.ok(Array.isArray((await api('/matches/demo/leaderboard')).body.leaderboard));
  assert.equal(typeof (await api('/matches/demo/ask', { question: 'score?' }, token)).body.answer, 'string');
});
test('moderation and rate limit', async () => {
  const send = async text => (await api('/matches/demo/chat', { text }, token)).status;
  assert.equal(await send('you idiot'), 422);
  for (let i = 0; i < 4; i++) assert.equal(await send('go team'), 201);
  assert.equal(await send('one more'), 429);
});
