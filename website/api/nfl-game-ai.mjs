// "AI says" for one NFL game (Dec 27 2026), like the college football read:
// members only, facts read on the server from the published nfl_page.json
// (never from the browser), one cached read per game.
import { authorize } from './member-data.mjs';
import { json } from '../lib/account-server.mjs';
import { readFile } from 'node:fs/promises';
import { createPublishedDataReaderWithLocalLoader } from '../lib/published-data-core.mjs';

const cache = new Map();
const PAGE_MAX_AGE_MS = 90 * 60_000; // NFL refresh runs every 30 minutes
const BANNED = /\b(edge|edges|\+ev|positive ev|value bet|best value|lock|locks|guaranteed|hammer|smash)\b/i;

const schema = {
  type: 'object', additionalProperties: false,
  required: ['headline', 'overview', 'moneyline', 'spread', 'total', 'risks'],
  properties: {
    headline: { type: 'string' }, overview: { type: 'string' },
    moneyline: { type: 'string' }, spread: { type: 'string' }, total: { type: 'string' },
    risks: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string' } }
  }
};

async function loadPage() {
  const read = createPublishedDataReaderWithLocalLoader({ async loadLocal() {
    try { return JSON.parse(await readFile(new URL('../data/nfl_page.json', import.meta.url), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  } });
  return read('nfl_page.json');
}

export function matchupFacts(game, test, homeEdge) {
  const p = game.projection, line = game.line;
  const side = key => ({ name: game[key].name, abbreviation: game[key].abbreviation,
    offenseRating: p.ratings?.[key]?.offense ?? null, defenseRating: p.ratings?.[key]?.defense ?? null, gamesRated: p.ratings?.[key]?.games ?? null });
  return {
    gameId: game.id, kickoff: game.kickoff, away: side('away'), home: side('home'), homeFieldPoints: homeEdge ?? null,
    projectedScore: { away: Math.round(p.awayScore), home: Math.round(p.homeScore) },
    projectedHomeMargin: p.margin, projectedTotal: p.total, homeWinChance: p.homeWinChance, limitedData: Boolean(p.limited),
    line: line ? { homeSpread: line.homeSpread ?? null, total: line.total ?? null, homeMoneyline: line.homeMoneyline ?? null, awayMoneyline: line.awayMoneyline ?? null } : null,
    weather: game.indoor ? 'indoors' : game.weather || null,
    seasonTest: test ? { games: test.games, winnerPickRate: test.modelWinnerRate, favoriteWinRate: test.lineWinnerRate ?? null,
      spreadSideRate: test.spread?.rate ?? null, totalSideRate: test.total?.rate ?? null } : null
  };
}

const PROMPT = 'Write a short pregame NFL read for The Slip Lab using only the supplied facts. '
  + 'Ratings are points per game against an average team: offense above zero scores more, defense above zero allows less. '
  + 'headline: one short line. overview: two or three sentences on how the ratings and home field produce the projected score. '
  + 'moneyline: who the model favors and how strongly, using homeWinChance, and how that compares with the moneylines if supplied. '
  + 'spread and total: say which side the model leans compared with the line and by how many points, and say plainly how the model\'s side did this season (seasonTest; if a rate is null, say it has not been graded yet). If no line is supplied, call it a model-only view. Mention wind or rain only if the weather fact shows it. '
  + 'risks: one to three specific things the model cannot see, such as injuries and inactives, quarterback changes, rest and travel, teams resting starters late in the season, or weather. '
  + 'Never invent injuries, news, lines, odds or statistics. Never call anything a bet, lock, edge or value, and never guarantee a result. Write projected scores as whole numbers.';

async function generate(facts, model, key) {
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ model, store: false, reasoning: { effort: 'low' },
      input: [{ role: 'developer', content: PROMPT }, { role: 'user', content: JSON.stringify(facts) }],
      text: { format: { type: 'json_schema', name: 'nfl_matchup_read', strict: true, schema } }, max_output_tokens: 1400 })
  });
  if (!response.ok) { console.error('NFL game AI provider status', response.status); throw new Error('AI provider unavailable'); }
  const payload = await response.json();
  const output = payload.output?.flatMap(item => item.content || []).find(item => item.type === 'output_text')?.text;
  const read = JSON.parse(output || '{}');
  for (const field of ['headline', 'overview', 'moneyline', 'spread', 'total']) {
    if (typeof read[field] !== 'string' || !read[field].trim()) throw new Error('Incomplete AI read');
  }
  if (!Array.isArray(read.risks) || !read.risks.length) throw new Error('Incomplete AI read');
  if (BANNED.test(JSON.stringify(read))) throw new Error('AI read used banned wording');
  return { headline: read.headline, overview: read.overview, moneyline: read.moneyline, spread: read.spread, total: read.total, risks: read.risks.slice(0, 3) };
}

export function createNflGameAiHandler({ checkAccess = authorize, readPage = loadPage, writeRead = generate,
  apiKey = () => process.env.OPENAI_API_KEY, now = () => Date.now() } = {}) {
  return async function handler(request, response) {
    if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); return json(response, 405, { error: 'Method not allowed' }); }
    try {
      const access = await checkAccess(request);
      if (!access.allowed) return json(response, access.status, { error: access.status === 401 ? 'Sign in to use the AI read.' : 'Member access is required.' });
      const gameId = request.body?.gameId;
      if (typeof gameId !== 'string' || !/^\d{1,20}$/.test(gameId)) return json(response, 400, { error: 'Choose a game from this week’s slate.' });
      const key = apiKey();
      if (!key) return json(response, 503, { error: 'AI reads are temporarily unavailable.' });
      const page = await readPage();
      const age = now() - Date.parse(page?.generatedAt);
      if (page?.sport !== 'NFL' || !(age >= -60_000 && age <= PAGE_MAX_AGE_MS)) return json(response, 503, { error: 'The current slate could not be verified. Refresh and try again.' });
      const game = (page.games || []).find(g => g.id === gameId);
      if (!game?.projection || game.state !== 'pre' || !(Date.parse(game.kickoff) > now())) return json(response, 409, { error: 'This game has no current pregame projection.' });
      const facts = matchupFacts(game, page.gameTest, page.homeEdge);
      const model = process.env.NFL_AI_MODEL || process.env.NCAAM_AI_MODEL || 'gpt-5.6-sol';
      const cacheKey = JSON.stringify([model, facts]);
      let read = cache.get(cacheKey);
      if (!read) {
        read = Promise.resolve().then(() => writeRead(facts, model, key));
        cache.set(cacheKey, read);
        read.catch(() => { if (cache.get(cacheKey) === read) cache.delete(cacheKey); });
        if (cache.size > 96) cache.delete(cache.keys().next().value);
      }
      return json(response, 200, { ...(await read), gameId });
    } catch (error) {
      console.error('NFL game AI read failed', error.name);
      return json(response, 502, { error: 'The AI read is temporarily unavailable. Try again shortly.' });
    }
  };
}

export default createNflGameAiHandler();
