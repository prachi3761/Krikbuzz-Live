# Krikbuzz Live (prototype)

    cp .env.example .env
    docker compose up -d
    npm install && npm start     # http://localhost:3000

For Groq, set LLM_API_KEY and a current model name in LLM_MODEL.

Assumptions: overs in the API are 1-based; "3 for the next one" means an adjacent bucket.

AI moderation and AI commentary need LLM_API_KEY and LLM_MODEL; without them a word list and templates are used.
Ball history keeps the current and previous game. Innings summary: GET /api/matches/demo/summary.

Scaling: set REDIS_URL, then run instances on different PORTs against the same database.
Also included: wicket push alerts (log in, tap "Wicket alerts"), offline score and recent balls, voice Ask (browser support varies).
Push and offline need https or localhost. iPhone push needs the app added to the Home Screen.
The failed-login limit is counted per instance.

## Tests
    npm test                  # unit tests, no database needed
    npm run test:contract     # needs a running server; set BASE_URL for the live link

## Walkthrough notes
- Reconnect: the client sends its last seq; stored balls are sent first and live ones queue behind them.
- No invented stats: code computes every number from stored balls; the LLM only picks the question type.
- At 100,000 fans (expected, not load tested): socket fan-out, reconnect storms and leaderboard refetches.
