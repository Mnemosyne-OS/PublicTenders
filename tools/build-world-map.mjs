/**
 * Builds src/data/world.json, the outlines of the tenders map (doc 254 §4).
 * Run by hand when the outlines must be refreshed:
 *
 *   node tools/build-world-map.mjs [path to world-today.json]
 *
 * Source: the Natural Earth borders MnemoClio already ships
 * (apps/mnemo-clio/public/data/world-today.json, public domain). Each country
 * keeps its English name, its continent, and the ISO 3166-1 alpha-3 code TED
 * uses for `buyer-country`, from the table below. A country missing from the
 * table has no code: the map draws it grey, never at 0.
 *
 * Rings are simplified (Douglas-Peucker, about 10 km) and stored as flat lists
 * of integers, longitude then latitude, in thousandths of a degree (the same
 * shape as the départements file copied from ProspectionCRM).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const TOLERANCE_DEG = 0.09;
const MIN_RING_POINTS = 4;

/** English name in the source → ISO alpha-3. Europe in full (TED's reach), plus the big ones elsewhere. */
// Micro-states (Monaco, San Marino, Vatican) are dropped: their outline is under the simplification tolerance.
const ISO3 = {
  Albania: 'ALB', Andorra: 'AND', Austria: 'AUT', Belarus: 'BLR', Belgium: 'BEL', 'Bosnia and Herz.': 'BIH',
  Bulgaria: 'BGR', Croatia: 'HRV', Cyprus: 'CYP', Czechia: 'CZE', Denmark: 'DNK', Estonia: 'EST', Finland: 'FIN',
  France: 'FRA', Germany: 'DEU', Greece: 'GRC', Hungary: 'HUN', Iceland: 'ISL', Ireland: 'IRL', Italy: 'ITA',
  Kosovo: 'XKX', Latvia: 'LVA', Liechtenstein: 'LIE', Lithuania: 'LTU', Luxembourg: 'LUX', Malta: 'MLT',
  Moldova: 'MDA', Montenegro: 'MNE', Netherlands: 'NLD', 'North Macedonia': 'MKD', Norway: 'NOR',
  Poland: 'POL', Portugal: 'PRT', Romania: 'ROU', Russia: 'RUS', Serbia: 'SRB',
  Slovakia: 'SVK', Slovenia: 'SVN', Spain: 'ESP', Sweden: 'SWE', Switzerland: 'CHE', Ukraine: 'UKR',
  'United Kingdom': 'GBR', Turkey: 'TUR', Georgia: 'GEO', Armenia: 'ARM', Azerbaijan: 'AZE',
  'United States of America': 'USA', Canada: 'CAN', Mexico: 'MEX', Brazil: 'BRA', Argentina: 'ARG',
  China: 'CHN', India: 'IND', Japan: 'JPN', Australia: 'AUS', 'South Africa': 'ZAF', Morocco: 'MAR',
  Tunisia: 'TUN', Algeria: 'DZA', Egypt: 'EGY', Senegal: 'SEN', "Côte d'Ivoire": 'CIV',
};

/** Europe by name (the map's Europe frame), whatever the label point says. */
const EUROPE = new Set([
  'Albania', 'Andorra', 'Austria', 'Belarus', 'Belgium', 'Bosnia and Herz.', 'Bulgaria', 'Croatia', 'Cyprus',
  'Czechia', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland',
  'Italy', 'Kosovo', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta', 'Moldova', 'Monaco',
  'Montenegro', 'Netherlands', 'North Macedonia', 'Norway', 'Poland', 'Portugal', 'Romania', 'Russia',
  'San Marino', 'Serbia', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Ukraine',
  'United Kingdom', 'Vatican', 'N. Cyprus', 'Faeroe Is.', 'Guernsey', 'Jersey', 'Isle of Man', 'Åland',
]);

/** The islands and coasts the label-point rule below puts on the wrong continent. */
const OVERRIDES = {
  'Cabo Verde': 'africa', Eritrea: 'africa', Mauritius: 'africa', Seychelles: 'africa', Comoros: 'africa',
  Madagascar: 'africa', 'Papua New Guinea': 'oceania', Palau: 'oceania', Guam: 'oceania',
  'Fr. S. Antarctic Lands': 'antarctica', 'Heard I. and McDonald Is.': 'antarctica', 'Br. Indian Ocean Ter.': 'asia',
};

/** Continent of a country outside the Europe list, from its label point. Coarse on purpose: it only picks a frame. */
function continentOf(name, [lon, lat]) {
  if (EUROPE.has(name)) return 'europe';
  if (OVERRIDES[name]) return OVERRIDES[name];
  if (name === 'Antarctica' || lat < -60) return 'antarctica';
  if (lon < -25) return 'americas';
  if (lon > 110 && lat < -8) return 'oceania';
  if (lon > 150 || (lon < -150)) return 'oceania';
  if (lat < 37 && lon >= -20 && lon <= 52 && !(lat > 12 && lon > 34)) return 'africa';
  return 'asia';
}

function distToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function simplify(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop();
    let worst = 0;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const d = distToSegment(points[i], points[from], points[to]);
      if (d > worst) { worst = d; at = i; }
    }
    if (at !== -1 && worst > tolerance) {
      keep[at] = 1;
      stack.push([from, at], [at, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const here = dirname(fileURLToPath(import.meta.url));
const source = process.argv[2] ?? join(here, '../../mnemo-clio/public/data/world-today.json');
const world = JSON.parse(readFileSync(source, 'utf8'));

const out = [];
let points = 0;
const matched = new Set();
for (const c of world) {
  const rings = [];
  for (const flat of c.r) {
    const pts = [];
    for (let i = 0; i + 1 < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
    const kept = simplify(pts, TOLERANCE_DEG);
    if (kept.length < MIN_RING_POINTS) continue;
    rings.push(kept.flatMap(([lon, lat]) => [Math.round(lon * 1000), Math.round(lat * 1000)]));
    points += kept.length;
  }
  if (!rings.length) continue;
  const iso = ISO3[c.n];
  if (iso) matched.add(c.n);
  out.push({ n: c.n, ...(iso ? { iso } : {}), c: continentOf(c.n, c.l), r: rings });
}

const missing = Object.keys(ISO3).filter((n) => !matched.has(n));
if (missing.length) {
  console.error('names in the ISO table that the source does not carry:', missing.join(', '));
  process.exit(1);
}

const target = join(here, '../src/data/world.json');
writeFileSync(target, JSON.stringify(out));
console.log(`${out.length} countries, ${points} points, ${matched.size} with a code → ${target}`);
