// The Slip Lab connector for AI apps, step 1 (Dec 29 2026): an MCP server
// (Streamable HTTP, JSON responses, no sessions) with read-only tools from
// website/lib/mcp-tools.mjs. Members sign in with their Slip Lab account
// (OAuth, website/lib/mcp-auth.mjs, step 2, Dec 29 2026). The owner's test
// key (MCP_TEST_KEY, ?key= in the address) still works.
import { timingSafeEqual } from 'node:crypto';
import { json } from '../lib/account-server.mjs';
import { createPublishedDataReaderWithLocalLoader } from '../lib/published-data-core.mjs';
import { readAccess, challengeHeader, secretOk } from '../lib/mcp-auth.mjs';
import { TOOLS, FILES, INSTRUCTIONS, board, lookupPlayer, trackRecord, vulnerableDefense } from '../lib/mcp-tools.mjs';

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export function keyOk(request, env) {
  const want = env.MCP_TEST_KEY || '';
  if (want.length < 24) return false;
  const url = new URL(request.url || '/', 'https://www.thesliplab.com');
  const given = url.searchParams.get('key') || String(request.headers?.authorization || '').replace(/^Bearer\s+/i, '');
  return Boolean(given) && same(given, want);
}

const cache = new Map();
function reader(fetcher) {
  const read = createPublishedDataReaderWithLocalLoader({ fetcher, loadLocal: async () => undefined });
  return async names => Object.fromEntries(await Promise.all(names.map(async n => {
    const hit = cache.get(n);
    if (hit && Date.now() - hit.at < 60_000) return [n, hit.value];
    const value = await read(n).catch(() => null);
    cache.set(n, { at: Date.now(), value });
    return [n, value];
  })));
}

export async function callTool(name, args = {}, { load, now = Date.now() }) {
  if (name === 'get_board') { const files = FILES.get_board[args.sport]; if (!files) throw new Error('Pick a sport: NBA, NHL, NFL, NCAAM or CFB.'); return board(args.sport, await load(files), { now, limit: args.limit }); }
  if (name === 'lookup_player') { const sports = args.sport ? [args.sport] : ['NBA', 'NHL', 'NFL']; const data = await load(sports.map(s => FILES.lookup_player[s][0])); return lookupPlayer(args.name, data, { sport: args.sport }); }
  if (name === 'get_track_record') { const d = await load(FILES.get_track_record); return trackRecord(d['track_record.json'], { sport: args.sport, calibration: d['nba_calibration.json'] }); }
  if (name === 'get_vulnerable_defense') { const f = FILES.get_vulnerable_defense[args.sport]?.[0]; if (!f) throw new Error('Pick a sport: NBA, NHL or NFL.'); return vulnerableDefense(args.sport, (await load([f]))[f], { now }); }
  throw new Error(`Unknown tool: ${name}`);
}

async function answer(msg, ctx) {
  const { id, method, params = {} } = msg || {};
  if (id === undefined) return null; // a notification: nothing to send back
  const ok = result => ({ jsonrpc: '2.0', id, result }), fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (method === 'initialize') return ok({ protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
    capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'the-slip-lab', title: 'The Slip Lab', version: '0.1.0' }, instructions: INSTRUCTIONS });
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: TOOLS });
  if (method === 'tools/call') {
    try {
      const out = await callTool(params.name, params.arguments || {}, ctx);
      return ok({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: out });
    } catch (error) {
      return ok({ content: [{ type: 'text', text: String(error?.message || error) }], isError: true });
    }
  }
  return fail(-32601, `Method not found: ${method}`);
}

export function createMcpHandler({ fetcher = fetch, env = process.env, now = Date.now } = {}) {
  return async function handler(request, response) {
    if (request.method === 'OPTIONS') { response.setHeader('Access-Control-Allow-Origin', '*'); response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id'); response.statusCode = 204; return response.end(); }
    const bearer = String(request.headers?.authorization || '').replace(/^Bearer\s+/i, '');
    const allowed = keyOk(request, env) || (secretOk(env.MCP_OAUTH_SECRET) && Boolean(readAccess(bearer, env.MCP_OAUTH_SECRET, now())));
    if (!allowed) {
      response.setHeader('WWW-Authenticate', challengeHeader());
      return json(response, 401, { error: 'invalid_token', error_description: 'Sign in with your Slip Lab account.' });
    }
    if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); return json(response, 405, { error: 'Use POST (MCP Streamable HTTP).' }); }
    let body = request.body;
    try { if (typeof body === 'string') body = JSON.parse(body || 'null'); } catch { return json(response, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    const ctx = { load: reader(fetcher), now: now() };
    const out = Array.isArray(body) ? (await Promise.all(body.map(m => answer(m, ctx)))).filter(Boolean) : await answer(body, ctx);
    if (!out || (Array.isArray(out) && !out.length)) { response.statusCode = 202; return response.end(); }
    return json(response, 200, out);
  };
}

export default createMcpHandler();
