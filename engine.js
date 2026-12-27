
// Pure cricket match rules. No database or network dependencies.

export const TEAMS = ['Mumbai Mariners', 'Delhi Dynamos'];
export const BUCKETS = ['0-5', '6-10', '11+'];

const PLAYERS = [
  'Arjun', 'Kabir', 'Vivaan', 'Ishan', 'Rohan',
  'Dev', 'Aman', 'Neel', 'Yash', 'Sameer', 'Tarun'
];

const squad = (teamIndex) =>
  PLAYERS.map(name => `${teamIndex === 0 ? 'M' : 'D'} ${name}`);

export const fresh = (
  game,
  innings,
  seq,
  target = null
) => ({
  seq,
  game,
  innings,
  target,
  over: 0,
  legal: 0,
  runs: 0,
  wickets: 0,
  striker: 0,
  other: 1,
  next: 2
});

export function nextBall(state, matchId, rnd = Math.random) {
  const n = { ...state };

  const battingTeamIndex = (n.innings - 1) % 2;
  const bowlingTeamIndex = n.innings % 2;

  const batters = squad(battingTeamIndex);
  const bowlers = squad(bowlingTeamIndex).slice(6);

  // Generate ball outcome.
  const probability = rnd();
  const outcomes = [0, 0, 0, 1, 1, 1, 1, 2, 2, 4, 4, 6];
  const batRuns = outcomes[Math.floor(rnd() * outcomes.length)];

  const isWide = probability < 0.025;
  const isNoBall = probability >= 0.025 && probability < 0.045;
  const extra = isWide ? 'wide' : isNoBall ? 'no-ball' : null;

  const wicket = !extra && probability > 0.95;

  const over = Math.floor(n.legal / 6) + 1;
  const ballNumber = (n.legal % 6) + 1;

  const batter = batters[n.striker] || 'Unknown batter';
  const bowler = bowlers[(over - 1) % bowlers.length];

  // Extras: wide = 1 run; no-ball = 1 penalty + bat runs.
  const extraRuns = isWide ? 1 : isNoBall ? 1 : 0;
  const actualBatRuns = extra ? (isNoBall ? batRuns : 0) : wicket ? 0 : batRuns;
  const totalRuns = extraRuns + actualBatRuns;

  const ball = {
    type: 'ball',
    matchId,
    seq: n.seq + 1,
    game: n.game,
    innings: n.innings,
    over,
    ball: ballNumber,
    legal: !extra,
    extra,
    extraRuns,
    runs: totalRuns,
    bat: actualBatRuns,
    wicket,
    team: TEAMS[battingTeamIndex],
    batter,
    bowler,
    target: n.target
  };

  n.seq++;
  n.over = over;
  n.runs += totalRuns;

  if (!extra) {
    n.legal++;
  }

  if (wicket) {
    n.wickets++;

    if (n.wickets < 10) {
      n.striker = n.next++;
    }
  } else if (actualBatRuns % 2 === 1) {
    [n.striker, n.other] = [n.other, n.striker];
  }

  const overEnd = !extra && n.legal % 6 === 0;

  if (overEnd) {
    [n.striker, n.other] = [n.other, n.striker];
  }

  const completedOvers = Math.floor(n.legal / 6);
  const remainingBalls = n.legal % 6;

  ball.score = {
    runs: n.runs,
    wickets: n.wickets,
    overs: `${completedOvers}.${remainingBalls}`,
    runRate: n.legal
      ? Number((n.runs * 6 / n.legal).toFixed(2))
      : 0
  };

  ball.commentary = `${bowler} to ${batter}: ${
    wicket
      ? 'OUT!'
      : isWide
        ? 'Wide!'
        : isNoBall
          ? `No-ball, ${totalRuns} run(s)`
          : actualBatRuns === 0
            ? 'No run'
            : actualBatRuns === 4
              ? 'FOUR!'
              : actualBatRuns === 6
                ? 'SIX!'
                : `${actualBatRuns} run(s)`
  }`;

  const inningsEnd =
    n.wickets >= 10 ||
    n.legal >= 120 ||
    (n.target !== null && n.runs >= n.target);

  let after;

  if (!inningsEnd) {
    after = n;
  } else if (n.innings === 1) {
    after = fresh(
      n.game,
      2,
      n.seq,
      n.runs + 1
    );
  } else {
    after = fresh(
      n.game + 1,
      1,
      n.seq,
      null
    );
  }

  return {
    ball,
    after,
    overEnd,
    inningsEnd
  };
}

// Prediction scoring.
export function points(runs, bucket) {
  if (!BUCKETS.includes(bucket)) return 0;

  const actualBucket =
    runs <= 5 ? '0-5' :
    runs <= 10 ? '6-10' :
    '11+';

  const gap = Math.abs(
    BUCKETS.indexOf(bucket) -
    BUCKETS.indexOf(actualBucket)
  );

  return gap === 0 ? 10 : gap === 1 ? 3 : 0;
}

// Basic abusive-content detection.
export const isAbusive = (text) => {
  if (typeof text !== 'string') return false;

  return /\b(idiot|stupid|moron|bastard|fuck\w*|shit\w*|bitch\w*|chutiya|madarchod|bhenchod|bhosdike|gandu|harami|kamina|asshole|scum|worthless|go die|kill yourself|kys)\b/i.test(text);
};
