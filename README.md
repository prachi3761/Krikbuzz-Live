# 🏏 Krikbuzz Live

**A Real-Time Cricket Match Centre**

Krikbuzz Live is a mobile-first, real-time cricket platform that brings live scores, ball-by-ball commentary, fan predictions, leaderboards, real-time chat and AI-powered match insights together in one place.
 live server : krikbuzz-live-1-8l1p.onrender.com

## ✨ Features

- **Live Match Centre:** Real-time scoreboard with runs, wickets, overs and run rate.
- **Ball-by-Ball Feed:** Sequenced deliveries with reconnect and missed-ball replay.
- **Realtime Updates:** WebSocket-based live score broadcasting.
- **Authentication:** JWT-based signup/login with fan and admin roles.
- **Predictions:** Predict the next over's runs using `0-5`, `6-10` or `11+`.
- **Leaderboard:** Prediction scoring and rankings.
- **Fan Chat:** Real-time match chat with AI moderation and rate limiting.
- **AI Commentary:** AI-generated commentary based on ball data.
- **Ask the Match:** Grounded match Q&A with voice interaction.
- **AI Innings Summary:** Key highlights when an innings ends.
- **PWA:** Offline scorecard caching and installable app support.
- **Push Notifications:** Wicket alerts.

## 📸 Screenshots

### Live Match Centre
![Live Match Centre](<Screenshots/Live Match Centre.png>)

### Live Score & Ball-by-Ball Feed
![Live Score & Ball-by-Ball Feed](<Screenshots/Live Score & Ball-by-Ball Feed.png>)

### Predictions
![Predictions](Screenshots/Predictions.png)

### Fan Chat
![Fan Chat](<Screenshots/Fan Chat.png>)

### Voice Ask & AI Match Insights
![Voice Ask & AI Match Insights](<Screenshots/Voice Ask & AI Match Insights.png>)

## 🛠️ Tech Stack

| Layer | Technologies |
|---|---|
| Frontend | React, HTM, HTML, CSS |
| Backend | Node.js, Express.js |
| Database | PostgreSQL |
| Realtime | WebSockets (`ws`) |
| Authentication | JWT |
| Scaling | Redis Pub/Sub |
| AI | LLM-powered commentary, moderation and Q&A |
| PWA | Service Workers, Web Push API |

## 🏗️ Architecture

```text
              Web Client
                  |
           Express REST API
                  |
       +----------+----------+
       |          |          |
   PostgreSQL  WebSocket   AI Services
       |          |
   Persistent   Live Ball
     Storage    Broadcast
                  |
              Redis Pub/Sub
```

## 🚀 Getting Started

### Prerequisites

- Node.js
- PostgreSQL
- Redis (for Pub/Sub functionality)

### 1. Clone the repository

```bash
git clone https://github.com/prachi3761/Krikbuzz-Live.git
cd Krikbuzz-Live
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env` file in the project root:

```env
DATABASE_URL=your_postgresql_connection_string
JWT_SECRET=your_secure_jwt_secret
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=your_admin_password
REDIS_URL=your_redis_connection_string
```

Add any additional credentials required by your configured AI provider.

### 4. Start the application

```bash
npm start
```

Open: `http://localhost:3000`

### 5. Run tests

```bash
npm test
```

## 📡 API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Health check |
| POST | `/api/auth/signup` | Register user |
| POST | `/api/auth/login` | Login |
| GET | `/api/matches` | List matches |
| GET | `/api/matches/:id/balls?since=0` | Retrieve ball history |
| POST | `/api/matches/:id/predictions` | Submit prediction |
| GET | `/api/matches/:id/leaderboard` | Get leaderboard |
| POST | `/api/matches/:id/chat` | Send chat message |
| POST | `/api/matches/:id/ask` | Ask match questions |
| POST | `/api/matches/:id/simulate` | Admin-only simulation |

### WebSocket

```text
ws://localhost:3000/ws?matchId=demo&since=0
```

Live ball messages contain a `type: "ball"` field and an increasing `seq` value.

## 🧪 Testing

Unit tests cover:

- Wide deliveries and legal ball counting.
- Over completion.
- Innings termination and target calculation.
- Prediction scoring.
- Chat word filtering.
- Grounded match Q&A and unknown-question handling.

**Verified result: 6/6 unit tests passing.**

## 📱 PWA & Notifications

- Service worker-based app-shell caching.
- Offline access to cached resources.
- Wicket push notification support.
- Voice-based Ask the Match.

## 🔐 Security

- JWT-based authentication.
- Server-side role authorization.
- Chat rate limiting.
- AI moderation.
- Environment-based secret configuration.

## 🎯 Project Goal

To create a reliable and engaging cricket experience where fans receive live updates, reconnect without missing deliveries, compete through predictions, interact with other fans and understand the match through AI-powered insights.

---

**Built with ❤️ for cricket fans.**

**GitHub:** https://github.com/prachi3761/Krikbuzz-Live
