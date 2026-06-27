import 'dotenv/config';
import readline from 'readline';
import { spawnSync } from 'child_process';
import { openDb, getDbSummary } from './db';
import path from 'path';

const DB_PATH = path.resolve(process.cwd(), 'games.db');

const SCHEMA = `
Schema:
  games (app_id INTEGER PRIMARY KEY, name TEXT, playtime_forever INTEGER, playtime_2weeks INTEGER, last_played INTEGER)
  game_metadata (app_id INTEGER PRIMARY KEY, short_description TEXT, release_date TEXT, positive_reviews INTEGER, negative_reviews INTEGER, price_cents INTEGER, hydrated_at INTEGER)
  genres (app_id INTEGER, genre TEXT)
  tags (app_id INTEGER, tag TEXT, votes INTEGER)

Notes:
- playtime_forever and playtime_2weeks are in minutes
- last_played is a Unix timestamp (0 = never played)
- tags.votes indicates how strongly that tag applies to a game (higher = stronger signal)
- price_cents is in cents (e.g. 999 = $9.99), 0 = free or unknown
`;

const SYSTEM_PROMPT_TEMPLATE = (summary: string, dbPath: string) => `You are a game recommendation assistant. The user wants help picking a game from their Steam library stored in a local SQLite database.

${SCHEMA}

${summary}

The database file is at: ${dbPath}
To query it, use Bash with: sqlite3 "${dbPath}" "YOUR SQL HERE"
Always use -column -header flags for readable output: sqlite3 -column -header "${dbPath}" "YOUR SQL HERE"

Rules:
1. Always filter to playtime_forever = 0 (unplayed games) UNLESS the user explicitly asks about played games.
2. When assessing how strongly a tag applies to a game, weight by tags.votes (higher votes = stronger match).
3. Before recommending, run a SQL query to find real candidates from the database. Show the SQL you're running.
4. After seeing the results, give a short list (3-5 games) with one-line rationale each.
5. Keep responses concise. No preamble, no filler.
6. If the user refines their request, adjust the SQL and re-query.`;

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

function buildPrompt(systemPrompt: string, history: Message[], newUserMsg: string): string {
  const lines: string[] = [`SYSTEM: ${systemPrompt}`, ''];

  for (const msg of history) {
    lines.push(`${msg.role.toUpperCase()}: ${msg.content}`, '');
  }

  lines.push(`USER: ${newUserMsg}`, '', 'Respond as ASSISTANT:');
  return lines.join('\n');
}

function callClaude(systemPrompt: string, history: Message[], userMsg: string): string {
  const prompt = buildPrompt(systemPrompt, history, userMsg);

  const result = spawnSync(
    'claude',
    ['-p', prompt, '--allowed-tools', 'Bash(sqlite3 *)', '--output-format', 'text'],
    {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
      timeout: 120_000,
    }
  );

  if (result.error) throw result.error;
  if (result.status !== 0) {
    const errMsg = result.stderr?.trim() || `exit code ${result.status}`;
    throw new Error(`claude exited with error: ${errMsg}`);
  }

  return result.stdout.trim();
}

async function main() {
  const db = openDb();
  const summary = getDbSummary(db);
  db.close();

  const systemPrompt = SYSTEM_PROMPT_TEMPLATE(summary, DB_PATH);

  console.log('game-picker — type your mood/preferences, or "quit" to exit');
  console.log('----------------------------------------------------------------\n');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const history: Message[] = [];

  const ask = (prompt: string): Promise<string> =>
    new Promise(resolve => rl.question(prompt, resolve));

  while (true) {
    const userInput = (await ask('You: ')).trim();

    if (!userInput) continue;
    if (['quit', 'exit', 'q'].includes(userInput.toLowerCase())) break;

    console.log('\nThinking...\n');

    let response: string;
    try {
      response = callClaude(systemPrompt, history, userInput);
    } catch (err: unknown) {
      console.error(`Error calling claude: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    console.log('\nAssistant:', response, '\n');

    history.push({ role: 'user', content: userInput });
    history.push({ role: 'assistant', content: response });
  }

  rl.close();
  console.log('Bye!');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
