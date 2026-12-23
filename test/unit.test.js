import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh, nextBall, points, isAbusive } from '../engine.js';
import { answer } from '../ask.js';

const seq = (...v) => () => v.shift();
const four = () => seq(0.5, 9 / 12), wide = () => seq(0.01, 0), out = () => seq(0.99, 0);

test('a wide adds a run but not a ball', () => {
  const { ball, after } = nextBall(fresh(1, 1, 0), 'demo', wide());
  assert.equal(ball.score.runs, 1);
  assert.equal(ball.score.overs, '0.0');
  assert.equal(after.legal, 0);
});
test('six legal balls make an over', () => {
  let s = fresh(1, 1, 0), r;
  for (let i = 0; i < 6; i++) { r = nextBall(s, 'demo', four()); s = r.after; }
  assert.deepEqual(r.ball.score, { runs: 24, wickets: 0, overs: '1.0', runRate: 24 });
  assert.equal(r.overEnd, true);
  assert.equal(s.seq, 6);
});
test('the tenth wicket ends the innings and sets a target', () => {
  const r = nextBall({ ...fresh(1, 1, 0), wickets: 9, runs: 50 }, 'demo', out());
  assert.equal(r.inningsEnd, true);
  assert.equal(r.after.innings, 2);
  assert.equal(r.after.target, 51);
});
test('prediction points', () => {
  assert.deepEqual(['0-5', '6-10', '11+'].map(b => points(5, b)), [10, 3, 0]);
  assert.equal(points(11, '11+'), 10);
});
test('word filter', () => {
  assert.ok(isAbusive('you idiot'));
  assert.ok(!isAbusive('what a shot'));
});
test('answers come from the balls, and unknown questions are refused', async () => {
  const balls = [nextBall(fresh(1, 1, 0), 'demo', four()).ball];
  const none = async () => null;
  assert.match(await answer('who is the top scorer?', balls, none), /M Arjun, 4 runs/);
  assert.match(await answer('who will win?', balls, none), /can’t answer/);
});
