import Database from 'better-sqlite3';
import path from 'path';

export function openDb(): Database.Database {
  const db = new Database(path.join(process.cwd(), 'games.db'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS games (
      app_id INTEGER PRIMARY KEY,
      name TEXT,
      playtime_forever INTEGER,
      playtime_2weeks INTEGER,
      last_played INTEGER
    );

    CREATE TABLE IF NOT EXISTS game_metadata (
      app_id INTEGER PRIMARY KEY,
      short_description TEXT,
      release_date TEXT,
      positive_reviews INTEGER,
      negative_reviews INTEGER,
      price_cents INTEGER,
      hydrated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS genres (
      app_id INTEGER,
      genre TEXT,
      UNIQUE(app_id, genre)
    );

    CREATE TABLE IF NOT EXISTS tags (
      app_id INTEGER,
      tag TEXT,
      votes INTEGER,
      UNIQUE(app_id, tag)
    );
  `);
  return db;
}

export function getDbSummary(db: Database.Database): string {
  const totalGames = (db.prepare('SELECT COUNT(*) as n FROM games').get() as { n: number }).n;
  const unplayed = (db.prepare('SELECT COUNT(*) as n FROM games WHERE playtime_forever = 0').get() as { n: number }).n;

  const topTags = db.prepare(`
    SELECT tag, SUM(votes) as total_votes
    FROM tags
    GROUP BY tag
    ORDER BY total_votes DESC
    LIMIT 20
  `).all() as { tag: string; total_votes: number }[];

  const tagList = topTags.map(t => `  ${t.tag} (${t.total_votes.toLocaleString()} votes)`).join('\n');

  return `Library summary:
- Total games: ${totalGames}
- Unplayed (playtime_forever = 0): ${unplayed}

Top 20 tags by total votes:
${tagList}`;
}
