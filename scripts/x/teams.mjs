// Team colors for the post images (a chip in the team's color with its
// abbreviation stands in for logos and headshots, which aren't ours to use).
// Keys are the abbreviations our feeds use (ESPN and league APIs), with
// aliases. Unknown teams get a neutral chip.
const NBA = { ATL: '#C8102E', BOS: '#007A33', BKN: '#000000', CHA: '#1D1160', CHI: '#CE1141', CLE: '#860038', DAL: '#00538C', DEN: '#0E2240', DET: '#C8102E', GS: '#1D428A', HOU: '#CE1141', IND: '#002D62', LAC: '#C8102E', LAL: '#552583', MEM: '#5D76A9', MIA: '#98002E', MIL: '#00471B', MIN: '#0C2340', NO: '#0C2340', NY: '#006BB6', OKC: '#007AC1', ORL: '#0077C0', PHI: '#006BB6', PHX: '#1D1160', POR: '#E03A3E', SAC: '#5A2D81', SA: '#8A8D8F', TOR: '#CE1141', UTA: '#002B5C', WAS: '#002B5C' };
const NBA_ALIAS = { BRK: 'BKN', GSW: 'GS', NOP: 'NO', NYK: 'NY', SAS: 'SA', UTAH: 'UTA', WSH: 'WAS', PHO: 'PHX', CHO: 'CHA' };
const NHL = { ANA: '#F47A38', BOS: '#FFB81C', BUF: '#003087', CGY: '#C8102E', CAR: '#CE1126', CHI: '#CF0A2C', COL: '#6F263D', CBJ: '#002654', DAL: '#006847', DET: '#CE1126', EDM: '#041E42', FLA: '#C8102E', LAK: '#111111', MIN: '#154734', MTL: '#AF1E2D', NSH: '#FFB81C', NJD: '#CE1126', NYI: '#00539B', NYR: '#0038A8', OTT: '#C52032', PHI: '#F74902', PIT: '#000000', SJS: '#006D75', SEA: '#001628', STL: '#002F87', TBL: '#002868', TOR: '#00205B', UTA: '#71AFE5', VAN: '#00205B', VGK: '#B4975A', WSH: '#C8102E', WPG: '#041E42' };
const NHL_ALIAS = { LA: 'LAK', NJ: 'NJD', SJ: 'SJS', TB: 'TBL', MON: 'MTL', WAS: 'WSH', ARI: 'UTA' };
const NFL = { ARI: '#97233F', ATL: '#A71930', BAL: '#241773', BUF: '#00338D', CAR: '#0085CA', CHI: '#0B162A', CIN: '#FB4F14', CLE: '#311D00', DAL: '#041E42', DEN: '#FB4F14', DET: '#0076B6', GB: '#203731', HOU: '#03202F', IND: '#002C5F', JAX: '#006778', KC: '#E31837', LV: '#000000', LAC: '#0080C6', LAR: '#003594', MIA: '#008E97', MIN: '#4F2683', NE: '#002244', NO: '#D3BC8D', NYG: '#0B2265', NYJ: '#125740', PHI: '#004C54', PIT: '#101820', SF: '#AA0000', SEA: '#002244', TB: '#D50A0A', TEN: '#0C2340', WSH: '#5A1414' };
const NFL_ALIAS = { WAS: 'WSH', LA: 'LAR', JAC: 'JAX', OAK: 'LV' };
// Light team colors need dark text on the chip.
const LIGHT = new Set(['#FFB81C', '#D3BC8D', '#B4975A', '#71AFE5', '#8A8D8F', '#F47A38', '#FB4F14']);

const TABLES = { NBA: [NBA, NBA_ALIAS], WNBA: [{}, {}], NHL: [NHL, NHL_ALIAS], NFL: [NFL, NFL_ALIAS] };
export function teamColor(sport, abbr) {
  const code = String(abbr || '').toUpperCase();
  for (const key of sport && TABLES[sport] ? [sport] : Object.keys(TABLES)) {
    const [colors, alias] = TABLES[key];
    const hit = colors[code] || colors[alias[code]];
    if (hit) return { fill: hit, ink: LIGHT.has(hit) ? '#0B1230' : '#FFFFFF' };
  }
  return null;
}
// "DAL vs PHX · 8:00 PM" → "DAL"
export const teamFromMeta = meta => (String(meta || '').match(/^([A-Z]{2,4})\b/) || [])[1] || null;
export const sportFrom = (...texts) => (texts.join(' ').match(/\b(WNBA|NBA|NHL|NFL|MLB)\b/) || [])[1] || null;
