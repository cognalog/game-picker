# game-picker

Pick a game from your Steam library using natural language.

## Setup

```bash
npm install
cp .env.example .env
```

Edit `.env`:

```
STEAM_API_KEY=your_key_here
STEAM_ID=your_steam_id_here
```

- **Steam API key**: get one at https://steamcommunity.com/dev/apikey
- **Steam ID**: your 64-bit Steam ID (find it at https://steamid.io)

## Usage

### 1. Ingest your library

```bash
npm run ingest
```

This fetches your Steam library and hydrates each game with metadata from SteamSpy. Games already hydrated within the last 30 days are skipped. SteamSpy calls are rate-limited to 1/sec. Progress is printed as it runs.

Data is stored in `games.db` (SQLite) in the project root.

### 2. Pick a game

```bash
npm run pick
```

An interactive session powered by the `claude` CLI. Describe what you're in the mood for and it will query the database and recommend games.

**Example prompts:**
- "Something short I can finish in a few hours, horror vibes"
- "Co-op game for me and a friend"
- "I want a deep RPG, at least 30 hours"
- "Show me my most-played games" (triggers played-game mode)
- "Something relaxing, no combat"

Type `quit` to exit.

## How it works

- **Ingest**: calls `IPlayerService/GetOwnedGames` (Steam) and `steamspy.com/api.php` (SteamSpy) and stores results in a local SQLite file.
- **Pick**: builds a system prompt with your DB schema and library summary, then sends each conversational turn to `claude -p` as a single prompt (full conversation history is passed each turn). The agent generates SQL, the tool runs it, and recommendations are shown.

## Schema

```sql
games (app_id, name, playtime_forever, playtime_2weeks, last_played)
game_metadata (app_id, short_description, release_date, positive_reviews, negative_reviews, price_cents, hydrated_at)
genres (app_id, genre)
tags (app_id, tag, votes)
```
