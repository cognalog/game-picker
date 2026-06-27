import 'dotenv/config';
import { openDb } from './db';

const STEAM_API_KEY = process.env.STEAM_API_KEY;
const STEAM_ID = process.env.STEAM_ID;

if (!STEAM_API_KEY || !STEAM_ID) {
  console.error('Missing STEAM_API_KEY or STEAM_ID in .env');
  process.exit(1);
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

interface SteamGame {
  appid: number;
  name?: string;
  playtime_forever: number;
  playtime_2weeks?: number;
  rtime_last_played?: number;
}

interface SteamSpyData {
  name: string;
  short_description?: string;
  release_date?: string;
  positive?: number;
  negative?: number;
  price?: string;
  genre?: string;
  tags?: Record<string, number>;
}

async function fetchSteamLibrary(): Promise<SteamGame[]> {
  const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${STEAM_API_KEY}&steamid=${STEAM_ID}&format=json&include_appinfo=1`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Steam API error: ${res.status} ${res.statusText}`);
  const data = await res.json() as { response: { games?: SteamGame[] } };
  return data.response.games ?? [];
}

async function fetchSteamSpy(appId: number): Promise<SteamSpyData | null> {
  const url = `https://steamspy.com/api.php?request=appdetails&appid=${appId}`;
  const res = await fetch(url);
  if (!res.ok) {
    console.warn(`  SteamSpy error for ${appId}: ${res.status}`);
    return null;
  }
  return res.json() as Promise<SteamSpyData>;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  const db = openDb();

  const upsertGame = db.prepare(`
    INSERT INTO games (app_id, name, playtime_forever, playtime_2weeks, last_played)
    VALUES (@app_id, @name, @playtime_forever, @playtime_2weeks, @last_played)
    ON CONFLICT(app_id) DO UPDATE SET
      name = excluded.name,
      playtime_forever = excluded.playtime_forever,
      playtime_2weeks = excluded.playtime_2weeks,
      last_played = excluded.last_played
  `);

  const upsertMeta = db.prepare(`
    INSERT INTO game_metadata (app_id, short_description, release_date, positive_reviews, negative_reviews, price_cents, hydrated_at)
    VALUES (@app_id, @short_description, @release_date, @positive_reviews, @negative_reviews, @price_cents, @hydrated_at)
    ON CONFLICT(app_id) DO UPDATE SET
      short_description = excluded.short_description,
      release_date = excluded.release_date,
      positive_reviews = excluded.positive_reviews,
      negative_reviews = excluded.negative_reviews,
      price_cents = excluded.price_cents,
      hydrated_at = excluded.hydrated_at
  `);

  const insertGenre = db.prepare(`INSERT OR IGNORE INTO genres (app_id, genre) VALUES (?, ?)`);
  const insertTag = db.prepare(`
    INSERT INTO tags (app_id, tag, votes) VALUES (?, ?, ?)
    ON CONFLICT(app_id, tag) DO UPDATE SET votes = excluded.votes
  `);

  console.log('Fetching Steam library...');
  const games = await fetchSteamLibrary();
  console.log(`Found ${games.length} games.\n`);

  const insertGames = db.transaction((games: SteamGame[]) => {
    for (const g of games) {
      upsertGame.run({
        app_id: g.appid,
        name: g.name ?? `App ${g.appid}`,
        playtime_forever: g.playtime_forever,
        playtime_2weeks: g.playtime_2weeks ?? 0,
        last_played: g.rtime_last_played ?? 0,
      });
    }
  });

  insertGames(games);
  console.log(`Saved ${games.length} games to games table.\n`);

  const now = Date.now();
  let hydrated = 0;
  let skipped = 0;

  for (let i = 0; i < games.length; i++) {
    const game = games[i];
    const existing = db.prepare('SELECT hydrated_at FROM game_metadata WHERE app_id = ?').get(game.appid) as { hydrated_at: number } | undefined;

    if (existing && now - existing.hydrated_at * 1000 < THIRTY_DAYS_MS) {
      skipped++;
      continue;
    }

    process.stdout.write(`[${i + 1}/${games.length}] Hydrating: ${game.name ?? game.appid}...`);

    const spy = await fetchSteamSpy(game.appid);

    if (spy) {
      upsertMeta.run({
        app_id: game.appid,
        short_description: spy.short_description ?? null,
        release_date: spy.release_date ?? null,
        positive_reviews: spy.positive ?? 0,
        negative_reviews: spy.negative ?? 0,
        price_cents: spy.price ? parseInt(spy.price, 10) : 0,
        hydrated_at: Math.floor(now / 1000),
      });

      if (spy.genre) {
        for (const genre of spy.genre.split(',').map(s => s.trim()).filter(Boolean)) {
          insertGenre.run(game.appid, genre);
        }
      }

      if (spy.tags) {
        for (const [tag, votes] of Object.entries(spy.tags)) {
          insertTag.run(game.appid, tag, votes);
        }
      }

      hydrated++;
      process.stdout.write(' done\n');
    } else {
      process.stdout.write(' skipped (no data)\n');
    }

    await sleep(1000);
  }

  console.log(`\nDone. Hydrated: ${hydrated}, Skipped (fresh): ${skipped}`);
  db.close();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
