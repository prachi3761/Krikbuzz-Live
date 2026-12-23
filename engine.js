// Pure match rules, kept apart from I/O so they can be unit tested.
export const TEAMS = ['Mumbai Mariners', 'Delhi Dynamos'];
export const BUCKETS = ['0-5', '6-10', '11+'];
const squad = t => ['Arjun','Kabir','Vivaan','Ishan','Rohan','Dev','Aman','Neel','Yash','Sameer','Tarun'].map(p => `${t ? 'D' : 'M'} ${p}`);
export const fresh = (game, innings, seq, target = null) => ({ seq, game, innings, target, over: 0, legal: 0, runs: 0, wickets: 0, striker: 0, other: 1, next: 2 });

export function nextBall(state, matchId, rnd = Math.random) {
  const n = { ...state };
  const p = rnd(), bat = [0,0,0,1,1,1,1,2,2,4,4,6][rnd() * 12 | 0];
  const extra = p < 0.03 ? 'wide' : p < 0.05 ? 'no-ball' : null;
  const wicket = !extra && p > 0.95;
  const team = squad((n.innings - 1) % 2), bowlers = squad(n.innings % 2).slice(6);
  const over = Math.floor(n.legal / 6) + 1;
  n.over = over;
  const runs = extra ? 1 : wicket ? 0 : bat;
  const ball = { type: 'ball', matchId, seq: ++n.seq, game: n.game, innings: n.innings, over, ball: n.legal % 6 + 1,
    legal: !extra, extra, runs, bat: extra || wicket ? 0 : bat, wicket, team: TEAMS[(n.innings - 1) % 2],
    batter: team[n.striker], bowler: bowlers[(over - 1) % 5], target: n.target };
  n.runs += runs; if (!extra) n.legal++;
  if (wicket) { n.wickets++; n.striker = n.next++; } else if (!extra && bat % 2) [n.striker, n.other] = [n.other, n.striker];
  const overEnd = !extra && n.legal % 6 === 0;
  if (overEnd) [n.striker, n.other] = [n.other, n.striker];
  ball.score = { runs: n.runs, wickets: n.wickets, overs: `${n.legal / 6 | 0}.${n.legal % 6}`, runRate: n.legal ? +(n.runs * 6 / n.legal).toFixed(2) : 0 };
  ball.commentary = `${ball.bowler} to ${ball.batter}: ${wicket ? 'OUT!' : extra ? extra : bat === 0 ? 'no run' : bat === 4 ? 'FOUR!' : bat === 6 ? 'SIX!' : `${bat} run(s)`}`;
  const inningsEnd = n.wickets === 10 || n.legal === 120 || Boolean(n.target && n.runs >= n.target);
  const after = !inningsEnd ? n : n.innings === 1 ? fresh(n.game, 2, n.seq, n.runs + 1) : fresh(n.game + 1, 1, n.seq);
  return { ball, after, overEnd, inningsEnd };
}

export function points(runs, bucket) {
  const gap = Math.abs(BUCKETS.indexOf(bucket) - (runs <= 5 ? 0 : runs <= 10 ? 1 : 2));
  return gap === 0 ? 10 : gap === 1 ? 3 : 0;
}

export const isAbusive = text => /\b(idiot|stupid|moron|bastard|fuck\w*|shit\w*|bitch\w*|chutiya|madarchod|bhenchod|bhosdike|gandu|harami|kamina|asshole|scum|worthless|go die|kill yourself|kys)\b/i.test(text);
