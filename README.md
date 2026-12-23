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
Run a single instance only: the simulator and rate limit live in process memory.
