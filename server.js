
import express from 'express';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import pg from 'pg';
import webpush from 'web-push';
import { createClient } from 'redis';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import { answer, tally } from './ask.js';
import {
  TEAMS,
  BUCKETS,
  fresh,
  nextBall,
  points,
  isAbusive
} from './engine.js';

const {
  DATABASE_URL,
  JWT_SECRET,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  LLM_API_KEY,
  LLM_MODEL,
  LLM_URL = 'https://api.groq.com/openai/v1/chat/completions',
  REDIS_URL,
  PORT = 3000
} = process.env;

if (!DATABASE_URL || !JWT_SECRET) {
  throw new Error('Set DATABASE_URL and JWT_SECRET in .env');
}

const M = 'demo';

const db = new pg.Pool({
  connectionString: DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

db.on('error', error => {
  console.error('Database error:', error.message);
});

const q = async (sql, args = []) =>
  (await db.query(sql, args)).rows;

// ---------------- DATABASE ----------------

await q(`
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan'
);

CREATE TABLE IF NOT EXISTS balls (
  match TEXT NOT NULL,
  seq INT NOT NULL,
  data JSONB NOT NULL,
  PRIMARY KEY(match, seq)
);

CREATE TABLE IF NOT EXISTS predictions (
  match TEXT NOT NULL,
  game INT NOT NULL,
  innings INT NOT NULL,
  over INT NOT NULL,
  user_id INT REFERENCES users(id),
  bucket TEXT NOT NULL,
  points INT,
  PRIMARY KEY(match, game, innings, over, user_id)
);

CREATE TABLE IF NOT EXISTS chat (
  id SERIAL PRIMARY KEY,
  match TEXT NOT NULL,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS summaries (
  match TEXT NOT NULL,
  game INT NOT NULL,
  innings INT NOT NULL,
  data JSONB,
  PRIMARY KEY(match, game, innings)
);

CREATE TABLE IF NOT EXISTS live (
  match TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS subs (
  endpoint TEXT PRIMARY KEY,
  data JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  data JSONB NOT NULL
);
`);

await q(
  `INSERT INTO settings(key,data)
   VALUES('vapid',$1)
   ON CONFLICT(key) DO NOTHING`,
  [webpush.generateVAPIDKeys()]
);

const vapid = (
  await q(`SELECT data FROM settings WHERE key='vapid'`)
)[0].data;

webpush.setVapidDetails(
  `mailto:${ADMIN_EMAIL || 'admin@example.com'}`,
  vapid.publicKey,
  vapid.privateKey
);

if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  await q(
    `INSERT INTO users(email,name,hash,role)
     VALUES($1,'Admin',$2,'admin')
     ON CONFLICT(email)
     DO UPDATE SET hash=$2, role='admin'`,
    [
      ADMIN_EMAIL.toLowerCase(),
      await bcrypt.hash(ADMIN_PASSWORD, 12)
    ]
  );
}

// ---------------- AI SERVICE ----------------

async function llm(system, user) {
  if (!LLM_API_KEY || !LLM_MODEL) return null;

  try {
    const response = await fetch(LLM_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: {
        authorization: `Bearer ${LLM_API_KEY}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature: 0.3,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      })
    });

    if (!response.ok) return null;

    const data = await response.json();
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch (error) {
    console.error('AI service:', error.message);
    return null;
  }
}

// ---------------- WEBSOCKET HUB ----------------

const clients = new Set();

const ballsSince = async (match, since = 0) => {
  const rows = await q(
    `SELECT data FROM balls
     WHERE match=$1 AND seq>$2
     ORDER BY seq ASC`,
    [match, since]
  );

  return rows.map(row => row.data);
};

function deliver(match, message) {
  for (const client of clients) {
    if (client.match !== match) continue;

    client.chain = client.chain.then(async () => {
      if (client.closed) return;

      if (message.type !== 'ball') {
        client.send(message);
        return;
      }

      if (message.seq <= client.last) return;

      const missing = message.seq > client.last + 1
        ? await ballsSince(match, client.last)
        : [message];

      for (const ball of missing) {
        if (ball.seq <= client.last) continue;

        client.send(ball);
        client.last = ball.seq;
      }
    }).catch(error => {
      console.error('WebSocket delivery:', error.message);
      client.ws.close();
    });
  }
}

let pub = null;

if (REDIS_URL) {
  pub = createClient({
    url: REDIS_URL,
    disableOfflineQueue: true
  });

  const sub = createClient({ url: REDIS_URL });

  pub.on('error', error => console.error('Redis publisher:', error.message));
  sub.on('error', error => console.error('Redis subscriber:', error.message));

  await Promise.all([
    pub.connect(),
    sub.connect()
  ]);

  await sub.subscribe('krikbuzz:live', raw => {
    try {
      const { match, message } = JSON.parse(raw);
      deliver(match, message);
    } catch (error) {
      console.error('Invalid Redis event:', error.message);
    }
  });
}

function broadcast(match, message) {
  if (pub?.isReady) {
    pub.publish(
      'krikbuzz:live',
      JSON.stringify({ match, message })
    ).catch(() => deliver(match, message));
  } else {
    deliver(match, message);
  }
}

// ---------------- MATCH SIMULATOR ----------------

const previous = (
  await q(
    `SELECT
       COALESCE(MAX(seq),0) AS seq,
       COALESCE(MAX((data->>'game')::int),0) AS game
     FROM balls
     WHERE match=$1`,
    [M]
  )
)[0];

await q(
  `INSERT INTO live(match,data,at)
   VALUES($1,$2,now())
   ON CONFLICT(match) DO NOTHING`,
  [M, fresh(previous.game + 1, 1, previous.seq)]
);

const state = async () => {
  const rows = await q(
    `SELECT data FROM live WHERE match=$1`,
    [M]
  );

  if (!rows.length) throw new Error('Match state missing');
  return rows[0].data;
};

// ---------------- LEADERBOARD SCORING ----------------

async function scoreOver(game, innings, over) {
  const [{ runs }] = await q(
    `SELECT COALESCE(SUM((data->>'runs')::int),0)::int AS runs
     FROM balls
     WHERE match=$1
       AND (data->>'game')::int=$2
       AND (data->>'innings')::int=$3
       AND (data->>'over')::int=$4`,
    [M, game, innings, over]
  );

  await q(
    `UPDATE predictions
     SET points = CASE
       WHEN bucket='0-5' THEN $5
       WHEN bucket='6-10' THEN $6
       WHEN bucket='11+' THEN $7
       ELSE 0
     END
     WHERE match=$1 AND game=$2 AND innings=$3 AND over=$4`,
    [
      M,
      game,
      innings,
      over,
      ...BUCKETS.map(bucket => points(runs, bucket))
    ]
  );

  broadcast(M, { type: 'leaderboard' });
}

// ---------------- INNINGS SUMMARY ----------------

async function summarise(game, innings) {
  const balls = (await ballsSince(M, 0)).filter(
    ball => ball.game === game && ball.innings === innings
  );

  if (!balls.length) return;

  const end = balls.at(-1);

  const batters = tally(balls, 'batter', ball => ball.bat);
  const bowlers = tally(balls, 'bowler', ball => +ball.wicket);
  const overs = tally(balls, 'over', ball => ball.runs);

  const aiInsight = await llm(
    'Write one short cricket innings insight. Use only supplied facts. Do not invent players, scores or events.',
    JSON.stringify({
      team: end.team,
      topScorer: batters.names,
      topBowler: bowlers.names,
      score: end.score
    })
  );

  const summary = {
    type: 'summary',
    game,
    innings,
    text:
      `${end.team} finished on ${end.score.runs}/${end.score.wickets} ` +
      `in ${end.score.overs} overs.`,
    insight: aiInsight || 'Innings completed. Review the scorecard for match highlights.',
    highlights: [
      `${batters.names} top scored with ${batters.max}`,
      bowlers.max
        ? `${bowlers.names} took ${bowlers.max} wicket(s)`
        : 'No wickets fell',
      `Biggest over: number ${overs.names}, ${overs.max} runs`
    ]
  };

  await q(
    `INSERT INTO summaries(match,game,innings,data)
     VALUES($1,$2,$3,$4)
     ON CONFLICT(match,game,innings)
     DO UPDATE SET data=EXCLUDED.data`,
    [M, game, innings, summary]
  );

  broadcast(M, summary);
}

const latestSummary = async () => {
  const rows = await q(
    `SELECT data FROM summaries
     WHERE match=$1
     ORDER BY game DESC, innings DESC
     LIMIT 1`,
    [M]
  );

  return rows[0]?.data || null;
};

// ---------------- BALL COMMENTARY ----------------

async function comment(ball) {
  const line = await llm(
    `You are a cricket commentator.
     Write one short, exciting line based ONLY on the supplied ball data.
     Do not invent facts, players, scores or events.`,
    JSON.stringify({
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      bat: ball.bat,
      extra: ball.extra,
      wicket: ball.wicket
    })
  );

  if (!line || line.length > 250) return;

  const safeLine = line.replace(/[<>]/g, '');

  await q(
    `UPDATE balls
     SET data=jsonb_set(data,'{commentary}',to_jsonb($3::text))
     WHERE match=$1 AND seq=$2`,
    [M, ball.seq, safeLine]
  );

  broadcast(M, {
    type: 'commentary',
    seq: ball.seq,
    commentary: safeLine
  });
}

// ---------------- WICKET PUSH NOTIFICATIONS ----------------

async function notify(ball) {
  const body = JSON.stringify({
    title: 'WICKET!',
    body: `${ball.batter} is out. ${ball.team} ${ball.score.runs}/${ball.score.wickets}`
  });

  const subscriptions = await q('SELECT endpoint,data FROM subs');

  await Promise.all(
    subscriptions.map(async ({ endpoint, data }) => {
      try {
        await webpush.sendNotification(data, body, {
          TTL: 30,
          timeout: 5000
        });
      } catch (error) {
        if ([404, 410].includes(error.statusCode)) {
          await q('DELETE FROM subs WHERE endpoint=$1', [endpoint]);
        }
      }
    })
  );
}

// ---------------- TRANSACTIONAL BOWLING ----------------

async function bowl(force = false) {
  const tx = await db.connect();

  let ball;
  let after;
  let overEnd;
  let inningsEnd;

  try {
    await tx.query('BEGIN');

    const result = await tx.query(
      `SELECT data,
        now()-at > interval '2200 milliseconds' AS due
       FROM live
       WHERE match=$1
       FOR UPDATE`,
      [M]
    );

    const row = result.rows[0];

    if (!row) throw new Error('Live match not found');

    if (!force && !row.due) {
      await tx.query('ROLLBACK');
      return;
    }

    ({ ball, after, overEnd, inningsEnd } = nextBall(row.data, M));

    await tx.query(
      `INSERT INTO balls(match,seq,data)
       VALUES($1,$2,$3)`,
      [M, ball.seq, ball]
    );

    await tx.query(
      `UPDATE live
       SET data=$2, at=clock_timestamp()
       WHERE match=$1`,
      [M, after]
    );

    await tx.query('COMMIT');
  } catch (error) {
    await tx.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    tx.release();
  }

  broadcast(M, ball);

  if (ball.wicket) {
    notify(ball).catch(console.error);
  }

  if (overEnd || inningsEnd) {
    await scoreOver(ball.game, ball.innings, ball.over);
  }

  comment(ball).catch(console.error);

  if (inningsEnd) {
    summarise(ball.game, ball.innings).catch(console.error);

    await q(
      `DELETE FROM balls
       WHERE match=$1 AND (data->>'game')::int < $2`,
      [M, ball.game - 1]
    );
  }
}

const simulate = force => bowl(force).catch(console.error);

let running = true;

async function loop() {
  if (!running) return;

  await simulate(false);
  setTimeout(loop, 300);
}

loop();

// ---------------- EXPRESS API ----------------

const app = express();

app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

app.use(express.json({ limit: '10kb' }));
app.use(express.static('public'));

const fail = (res, status, error) =>
  res.status(status).json({ error });

const auth = (req, res, next) => {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ')
      ? header.slice(7)
      : '';

    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return fail(res, 401, 'Please log in first');
  }
};

const session = user => ({
  token: jwt.sign(
    {
      id: user.id,
      name: user.name,
      role: user.role
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  ),
  user: {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role
  }
});

app.param('id', (req, res, next, id) => {
  if (id !== M) return fail(res, 404, 'Match not found');
  next();
});

// ---------------- HEALTH ----------------

app.get('/api/health', (_, res) => {
  res.json({ status: 'ok' });
});

// ---------------- AUTHENTICATION ----------------

app.post('/api/auth/signup', async (req, res) => {
  try {
    const { email, password, name } = req.body || {};

    if (
      typeof email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' ||
      password.length < 8 ||
      typeof name !== 'string' ||
      !name.trim()
    ) {
      return fail(
        res,
        400,
        'Enter a valid name, email and password of at least 8 characters'
      );
    }

    const rows = await q(
      `INSERT INTO users(email,name,hash)
       VALUES($1,$2,$3)
       ON CONFLICT(email) DO NOTHING
       RETURNING *`,
      [
        email.toLowerCase().trim(),
        name.trim().slice(0, 30),
        await bcrypt.hash(password, 12)
      ]
    );

    if (!rows.length) {
      return fail(res, 409, 'Email already registered');
    }

    res.status(201).json(session(rows[0]));
  } catch (error) {
    console.error('Signup:', error.message);
    fail(res, 500, 'Could not create account');
  }
});

const failures = new Map();

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string') {
      return fail(res, 400, 'Email and password are required');
    }

    const key = `${req.ip}:${email.toLowerCase()}`;
    const now = Date.now();

    const recent = (failures.get(key) || []).filter(
      time => now - time < 15 * 60 * 1000
    );

    if (recent.length >= 10) {
      return fail(res, 429, 'Too many attempts. Try again later.');
    }

    const rows = await q(
      'SELECT * FROM users WHERE email=$1',
      [email.toLowerCase().trim()]
    );

    const user = rows[0];

    if (!user || !(await bcrypt.compare(password, user.hash))) {
      failures.set(key, [...recent, now]);
      return fail(res, 401, 'Wrong email or password');
    }

    failures.delete(key);
    res.json(session(user));
  } catch (error) {
    console.error('Login:', error.message);
    fail(res, 500, 'Login failed');
  }
});

// ---------------- MATCH APIs ----------------

app.get('/api/matches', async (_, res) => {
  const current = await state();

  res.json({
    matches: [{
      id: M,
      title: TEAMS.join(' vs '),
      live: true,
      seq: current.seq
    }]
  });
});

app.get('/api/matches/:id/balls', async (req, res) => {
  const since = Math.max(0, Number(req.query.since) || 0);

  res.json({
    balls: await ballsSince(M, since)
  });
});

// ---------------- PREDICTIONS ----------------

app.post('/api/matches/:id/predictions', auth, async (req, res) => {
  try {
    const { innings, over, bucket } = req.body || {};

    if (
      !Number.isInteger(Number(innings)) ||
      !Number.isInteger(Number(over)) ||
      Number(innings) < 1 ||
      Number(innings) > 2 ||
      Number(over) < 1 ||
      Number(over) > 20 ||
      !BUCKETS.includes(bucket)
    ) {
      return fail(res, 400, 'Invalid prediction');
    }

    const rows = await q(
      `INSERT INTO predictions(
         match,game,innings,over,user_id,bucket
       )
       SELECT
         match,
         (data->>'game')::int,
         $2,
         $3,
         $4,
         $5
       FROM live
       WHERE match=$1
         AND (data->>'innings')::int=$2
         AND (data->>'over')::int=$3-1
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        M,
        Number(innings),
        Number(over),
        req.user.id,
        bucket
      ]
    );

    if (!rows.length) {
      return fail(
        res,
        409,
        'This over is not open or you already predicted'
      );
    }

    res.status(201).json(rows[0]);
  } catch (error) {
    console.error('Prediction:', error.message);
    fail(res, 500, 'Prediction failed');
  }
});

// ---------------- LEADERBOARD ----------------

app.get('/api/matches/:id/leaderboard', async (_, res) => {
  const leaderboard = await q(
    `SELECT
       u.name,
       SUM(p.points)::int AS points
     FROM predictions p
     JOIN users u ON u.id=p.user_id
     WHERE p.match=$1 AND p.points IS NOT NULL
     GROUP BY u.id,u.name
     ORDER BY points DESC,u.name ASC
     LIMIT 20`,
    [M]
  );

  res.json({ leaderboard });
});

// ---------------- FAN CHAT ----------------

const rateLimits = new Map();

async function limited(userId) {
  const now = Date.now();
  const recent = (rateLimits.get(userId) || []).filter(
    time => now - time < 10000
  );

  if (recent.length >= 5) return true;

  rateLimits.set(userId, [...recent, now]);
  return false;
}

app.post('/api/matches/:id/chat', auth, async (req, res) => {
  try {
    if (await limited(req.user.id)) {
      return fail(res, 429, 'Maximum 5 messages per 10 seconds');
    }

    const text = String(req.body?.text || '').trim();

    if (!text || text.length > 300) {
      return fail(res, 400, 'Message must contain 1-300 characters');
    }

    const blocked = isAbusive(text);

    if (blocked) {
      return fail(res, 422, 'Message blocked by moderation');
    }

    const rows = await q(
      `INSERT INTO chat(match,name,text)
       VALUES($1,$2,$3)
       RETURNING id,at`,
      [M, req.user.name, text]
    );

    const message = {
      type: 'chat',
      id: rows[0].id,
      name: req.user.name,
      text,
      at: rows[0].at
    };

    broadcast(M, message);
    res.status(201).json(message);
  } catch (error) {
    console.error('Chat:', error.message);
    fail(res, 500, 'Could not send message');
  }
});

// ---------------- ASK THE MATCH ----------------

app.post('/api/matches/:id/ask', auth, async (req, res) => {
  try {
    const question = String(req.body?.question || '').trim();

    if (!question || question.length > 300) {
      return fail(res, 400, 'Question must contain 1-300 characters');
    }

    const all = await ballsSince(M, 0);
    const currentGame = all.at(-1)?.game;

    const matchBalls = all.filter(
      ball => ball.game === currentGame
    );

    const result = await answer(question, matchBalls, llm);

    res.json({ answer: result });
  } catch (error) {
    console.error('Ask:', error.message);
    fail(res, 500, 'Could not answer this question');
  }
});

// ---------------- SUMMARY ----------------

app.get('/api/matches/:id/summary', async (_, res) => {
  res.json({
    summary: await latestSummary()
  });
});

// ---------------- ADMIN SIMULATION ----------------

app.post('/api/matches/:id/simulate', auth, async (req, res) => {
  if (req.user.role !== 'admin') {
    return fail(res, 403, 'Admins only');
  }

  await bowl(true);

  res.json({
    ok: true,
    seq: (await state()).seq
  });
});

// ---------------- PUSH NOTIFICATIONS ----------------

app.get('/api/push/key', (_, res) => {
  res.json({ key: vapid.publicKey });
});

app.post('/api/push/subscribe', auth, async (req, res) => {
  try {
    const subscription = req.body;
    const endpoint = subscription?.endpoint;

    if (typeof endpoint !== 'string') {
      return fail(res, 400, 'Invalid subscription');
    }

    const url = new URL(endpoint);

    if (url.protocol !== 'https:') {
      return fail(res, 400, 'HTTPS endpoint required');
    }

    await q(
      `INSERT INTO subs(endpoint,data)
       VALUES($1,$2)
       ON CONFLICT(endpoint)
       DO UPDATE SET data=EXCLUDED.data`,
      [endpoint, subscription]
    );

    res.status(201).json({ ok: true });
  } catch {
    fail(res, 400, 'Invalid push subscription');
  }
});

// ---------------- SERVER + WEBSOCKETS ----------------

const server = http.createServer(app);

const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 1024,
  perMessageDeflate: false
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.dead) {
      ws.terminate();
      continue;
    }

    ws.dead = true;
    ws.ping();
  }
}, 15000);

wss.on('connection', async (ws, req) => {
  const params = new URL(
    req.url,
    'http://localhost'
  ).searchParams;

  if (params.get('matchId') !== M) {
    ws.close(1008, 'Unknown match');
    return;
  }

  const since = Math.max(
    0,
    Number(params.get('since')) || 0
  );

  const client = {
    ws,
    match: M,
    last: since,
    closed: false,
    chain: Promise.resolve(),

    send(message) {
      if (this.closed || ws.readyState !== 1) return;

      if (ws.bufferedAmount > 1024 * 1024) {
        ws.close(1013, 'Client too slow');
        return;
      }

      ws.send(JSON.stringify(message));
    }
  };

  ws.on('pong', () => {
    ws.dead = false;
  });

  ws.on('close', () => {
    client.closed = true;
    clients.delete(client);
  });

  ws.on('error', () => {
    client.closed = true;
    clients.delete(client);
  });

  clients.add(client);

  // Replay missed balls before delivering queued live events.
  client.chain = (async () => {
    const replay = await ballsSince(M, since);

    for (const ball of replay) {
      if (client.closed) return;

      client.send(ball);
      client.last = ball.seq;
    }

    const messages = await q(
      `SELECT id,name,text,at
       FROM (
         SELECT * FROM chat
         WHERE match=$1
         ORDER BY id DESC
         LIMIT 20
       ) recent
       ORDER BY id ASC`,
      [M]
    );

    for (const message of messages) {
      client.send({
        type: 'chat',
        ...message
      });
    }

    const summary = await latestSummary();

    if (summary) client.send(summary);
  })().catch(error => {
    console.error('WebSocket replay:', error.message);
    ws.close(1011, 'Replay failed');
  });
});

// ---------------- ERROR HANDLER ----------------

app.use((error, req, res, next) => {
  console.error('API error:', error.message);

  if (res.headersSent) return next(error);

  res.status(error.status || 500).json({
    error: 'Internal server error'
  });
});

// ---------------- START ----------------

server.listen(PORT, () => {
  console.log(`Krikbuzz Live running at http://localhost:${PORT}`);
});

async function shutdown() {
  console.log('Shutting down Krikbuzz Live...');

  running = false;

  for (const client of wss.clients) {
    client.close(1001, 'Server shutting down');
  }

  wss.close();

  server.close(async () => {
    await db.end();

    if (pub?.isOpen) await pub.quit();

    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
