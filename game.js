// The game: XP, RAF-style ranks, missions, daily sorties and streaks, all worked out from the catch log alone.
// Pure (no DOM), so the phone and the league server (relay/sync-core.js) score a log exactly the same way.
// Anything can be recomputed from the log at any time: delete a catch and its points go with it.
//
// Days, streaks, sorties and weeks use UTC days (= UK time in winter, Tenerife all year), so everyone's
// league week starts and ends at the same moment.
import { codeFor, regCountry } from './facts.js';
import { DEX_AIRLINES, DEX_MILESTONES, DEX_SETS, DEX_TYPES, dexAirline, dexType } from './dex.js';

// ---------- ranks ----------
// RAF Air Cadets up through the commissioned ranks. min = total XP needed.
export const RANKS = [
  // Tuned 2026-12-20 for the Hangardex: a spotter doing 2 sessions of ~8 catches a week reaches Leading Cadet in
  // their first session, Pilot Officer in ~2 months, Squadron Leader in ~6 months, Group Captain in a year and
  // Marshal of the RAF in ~5 years (simulated with computeGame on a UK airport traffic mix).
  ['Cadet', 'Cdt', 0], ['Leading Cadet', 'LCdt', 500], ['Cadet Corporal', 'CCpl', 2500], ['Cadet Sergeant', 'CSgt', 4500],
  ['Cadet Flight Sergeant', 'CFS', 7500], ['Cadet Warrant Officer', 'CWO', 10000], ['Pilot Officer', 'Plt Off', 14000],
  ['Flying Officer', 'Fg Off', 19000], ['Flight Lieutenant', 'Flt Lt', 27000], ['Squadron Leader', 'Sqn Ldr', 33000],
  ['Wing Commander', 'Wg Cdr', 45000], ['Group Captain', 'Gp Capt', 55000], ['Air Commodore', 'Air Cdre', 73000],
  ['Air Vice-Marshal', 'AVM', 92000], ['Air Marshal', 'Air Mshl', 120000], ['Air Chief Marshal', 'ACM', 150000],
  ['Marshal of the Royal Air Force', 'MRAF', 175000],
].map(([name, short, min], i) => ({ i, name, short, min }));

export function rankFor(xp) {
  let i = 0;
  while (i + 1 < RANKS.length && xp >= RANKS[i + 1].min) i++;
  const r = RANKS[i], next = RANKS[i + 1] ?? null;
  return { ...r, next, progress: next ? (xp - r.min) / (next.min - r.min) : 1, toNext: next ? next.min - xp : 0 };
}

// ---------- what kind of aircraft ----------
const RX = {
  heli: /^(EC\d\d|H1[2-9]\d|H160|H175|AS\d\d|A1[0-8]9|AW\d+|B06|B06T|B407|B412|B429|B505|R22|R44|R66|S76|S92|EH10|H47|H60|H64|NH90|MRLN|LYNX|WILD|PUMA|EXPL|B212|UH1|S61|BK17|MI8|CH47|GAZL)$/,
  vintage: /^(DC3|DC4|DC6|C47|CONI|L749|SPIT|HURI|LANC|B17|P51|DH89|DHC1|DH82|TIGR|VAMP|JPRO|B25|AN2|JU52|CONC|HUNT|VULC|SEFI|MOSQ|BLEN|DOVE|HERN|PRVR)$/,
  outsize: /^(A3ST|A337|BLCF|A124|A225|SGUP)$/,
  quad: /^(A388|A34[2356]|B74\w|A400|C17|C130|C30J|A124|A225|IL76|B461|B462|B463|RJ70|RJ85|RJ1H|DC8\w?|K35R|E3TF|E3CF|R135|B52|P3|L188|DC4|DC6|CONI|DH4|IL62|VC10|B703|B707)$/,
  wide: /^(A30[06B]|A310|A33\d|A34\d|A35[9K]|A388|B74\w|B76\w|B77\w|B78\w|MD11|DC10|L101|IL96|A3ST|A337|BLCF|A124|A225|KC46|K35R|C17)$/,
  prop: /^(AT4\d|AT7\d|DH8\w|SF34|SB20|D328|JS3\d|JS41|J328|B190|BE20|BE9L|BE99|BE30|C208|PC12|DHC6|DHC7|L410|AN26|AN24|AN2|C130|C30J|A400|P3|F50|F27|E120|SW4|C212|CN35|C295|BN2P|TBM\d|P180|DC3|DC6|L188|AT8T|PA31|C404|DHC2|DHC3|SPIT|HURI|LANC|B17|P51|DH89|DHC1|DH82|C172|C152|P28A|SR22|DA40|DA42)$/,
  regional: /^(E1[3-9]\d|E17\d|E75[LS]|E29\d|E2\d\d|CRJ\w|B461|B462|B463|RJ\w\w|F70|F100|AT4\d|AT7\d|DH8\w|SF34|SB20|JS41|D328|J328|E145|E135|BCS[13])$/,
  biz: /^(C25\w|C5[0-9]\w|C6[0-9]\w|C68A|C700|C750|CL30|CL35|CL60|GL5T|GL6T|GL7T|GL8T|GLEX|GLF\w|G280|G150|G200|LJ\d\d|FA\d\w|F2TH|F900|FA7X|FA8X|FA6X|FA50|E55P|E50P|E545|E550|E35L|PC24|HDJT|BE40|H25B|PRM1|SF50|ASTR|GALX|C56X)$/,
  mil: /^(EUFI|F35|F16|F15|F18|FA18|F22|HAWK|T6|TEX2|PC21|A400|C17|C130|C30J|K35R|KC46|P8|E3TF|E3CF|R135|RC35|E6|U2|B52|B1|B2|TYPH|RFAL|TOR|M346|L39|ALPH|H47|H64|WILD|MRLN|NH90|C295|CN35|P3|E7|SHAD|PRTR|T45|G115|TUTR|A3TT|MRTT)$/,
  classic: /^(B72\d|B73[1-5]|B752|B753|B762|B763|B764|MD8\d|MD90|DC9\w?|DC10|MD11|L101|A30[06B]|A310|B461|B462|B463|RJ70|RJ85|RJ1H|F70|F100|F28|IL62|T134|T154|BA11|VC10|B703|B707|DC8\w?)$/,
  neo: /^(A19N|A20N|A21N|B37M|B38M|B39M|B3XM|A339|A338|E290|E295|E275)$/,
};
const MIL_OP = /air force|royal air force|\braf\b|navy|army|luftwaffe|arm[ée]e de l|aeronautica militare|ej[ée]rcito|marine|military|ministry of defen[cs]e|air corps|coast guard|national guard|nato\b/i;
const MIL_CALL = /^(RRR|ASCOT|RCH|CFC|GAF|IAM|CTM|NATO|BAF|NAF|HKY|SPAR|SAM|TARTN|COMET|KITTY)\d/i;

const MAKERS = [
  [/^(A[0-9]{2}[0-9A-Z]|BCS[13]|A3ST|A337|A400|MRTT|A3TT)$/, 'Airbus'],
  [/^(B7\d\w|B3\dM|B3XM|B7[0-9]M|BLCF|K35R|KC46|P8|E3TF|E3CF|C17|B52|B712|E7)$/, 'Boeing'],
  [/^(MD\d\d|DC\d+\w?)$/, 'McDonnell Douglas'],
  [/^(E\d\d\d|E\d\d[LSP]|E545|E550|E35L)$/, 'Embraer'],
  [/^AT\d\w$/, 'ATR'], [/^(DH8\w|DHC\d)$/, 'De Havilland Canada'], [/^(CRJ\w|CL\d\d|GL\w\w|GLEX)$/, 'Bombardier'],
  [/^(C\d\d\w?|C208|C68A|C700|C750)$/, 'Cessna'], [/^(GLF\w|G280|G150|G200)$/, 'Gulfstream'], [/^(FA\d\w|F2TH|F900|RFAL)$/, 'Dassault'],
  [/^PC\d\d$/, 'Pilatus'], [/^LJ\d\d$/, 'Learjet'], [/^(A124|A225|AN\d+)$/, 'Antonov'], [/^(SF34|SB20)$/, 'Saab'],
  [/^(C130|C30J|L101|P3|F35|F16|F22)$/, 'Lockheed Martin'], [/^EUFI$/, 'Eurofighter'], [/^(B461|B462|B463|RJ\w\w)$/, 'BAe'],
];
const makerKey = (s) => {
  const t = String(s ?? '').toLowerCase();
  if (!t) return null;
  for (const [re, name] of [[/airbus/, 'Airbus'], [/boeing/, 'Boeing'], [/mcdonnell|douglas/, 'McDonnell Douglas'], [/embraer/, 'Embraer'], [/\batr\b|avions de transport/, 'ATR'],
    [/de ?havilland|dhc|bombardier.*dash|viking/, 'De Havilland Canada'], [/bombardier|canadair/, 'Bombardier'], [/cessna|textron/, 'Cessna'], [/gulfstream/, 'Gulfstream'],
    [/dassault/, 'Dassault'], [/pilatus/, 'Pilatus'], [/learjet/, 'Learjet'], [/antonov/, 'Antonov'], [/saab/, 'Saab'], [/lockheed/, 'Lockheed Martin'], [/british aerospace|bae/, 'BAe']]) if (re.test(t)) return name;
  return s.trim().split(/\s+/)[0];
};

/** Normalised ICAO type code for a catch: the feed's code, else read off the model text. */
export function typeCode(c) {
  const t = String(c.type ?? '').toUpperCase().trim();
  if (/^[A-Z0-9]{2,4}$/.test(t)) return t;
  return codeFor(c.desc) ?? codeFor(c.type) ?? null;
}

const RARITY = [
  { key: 'common', name: 'Common', min: 0 }, { key: 'uncommon', name: 'Uncommon', min: 14 }, { key: 'rare', name: 'Rare', min: 20 },
  { key: 'epic', name: 'Epic', min: 35 }, { key: 'legendary', name: 'Legendary', min: 70 },
];
export const rarityOf = (base) => [...RARITY].reverse().find((r) => base >= r.min);

/** What a catch is: maker, classes (wide, prop, heli...), how rare, its base XP. */
export function classify(c) {
  const code = typeCode(c);
  const is = {};
  for (const [k, re] of Object.entries(RX)) is[k] = !!(code && re.test(code));
  if (!is.mil && (MIL_OP.test(c.operator ?? '') || MIL_CALL.test(c.call ?? ''))) is.mil = true;
  if (is.mil) is.biz = false;
  const maker = (code && MAKERS.find(([re]) => re.test(code))?.[1]) || makerKey(c.maker) || makerKey(c.desc);
  let base = 10, why = 'Airliner';
  if (is.regional || is.prop) { base = 14; why = is.prop ? 'Turboprop' : 'Regional jet'; }
  if (is.classic) { base = 22; why = 'Classic'; }
  if (is.wide) { base = 20; why = 'Widebody'; }
  if (is.biz) { base = 20; why = 'Business jet'; }
  if (is.heli) { base = 28; why = 'Helicopter'; }
  if (is.quad) { base = Math.max(base, 38); why = 'Four engines'; }
  if (is.mil) { base = Math.max(base, 40); why = 'Military'; }
  if (is.outsize) { base = 75; why = 'Outsize freighter'; }
  if (is.vintage) { base = 80; why = 'Vintage'; }
  if (c.specialLivery) { base = Math.max(base, 70); why = `${why} in special colours`; }
  return { code, maker, is, base, why, rarity: rarityOf(base) };
}

// ---------- helpers ----------
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayNum = (ms) => Math.floor(ms / 86400000);
const opKey = (s) => {
  const t = String(s ?? '').toLowerCase().replace(/\b(airlines?|airways|air lines|aviation|limited|ltd|dac|plc|group|s\.?a\.?|gmbh|ag|inc|llc|company|co|uk|international|leasing)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  return t ? t.split(' ').slice(0, 2).join(' ') : null;
};
// Airline for the daily sorties: the callsign's ICAO airline code (EXS19CK -> EXS) when it has one, so a catch
// still counts when the owner lookup came back empty; otherwise the operator's name.
const airlineKey = (c) => {
  const m = /^([A-Z]{3})\d/.exec(String(c.call ?? '').trim().toUpperCase());
  return m ? `icao:${m[1]}` : opKey(c.operator ?? c.airline);
};
const km = (a, b) => {
  const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};
/** Sun's elevation in degrees (NOAA approximation, good to ~1°) and whether it's morning. */
export function sun(lat, lon, ms) {
  const r = Math.PI / 180, d = ms / 86400000 - 10957.5; // days since J2000
  const g = (357.529 + 0.98560028 * d) * r, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * r, e = (23.439 - 0.00000036 * d) * r;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = ((gmst * 15 + lon) * r - ra);
  const el = Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(ha)) / r;
  return { el, morning: Math.sin(ha) < 0 };
}
const seed = (s) => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };

// ---------- missions ----------
// value(A) reads the running tallies. tiers: [target, xp]. Shown in the app as bronze/silver/gold/platinum...
export const MISSIONS = [
  // Basic training
  { id: 'first', cat: 'Basic training', icon: '🛫', name: 'First Contact', desc: 'Log your first catch', tiers: [[1, 50]], value: (A) => A.n },
  { id: 'photo', cat: 'Basic training', icon: '📸', name: 'Shutterbug', desc: (n) => `Catch ${n} planes with your own photo`, tiers: [[1, 25], [10, 75], [50, 200], [200, 500]], value: (A) => A.photos },
  { id: 'posid', cat: 'Basic training', icon: '🎯', name: 'Positive ID', desc: (n) => `Lock ${n} catches at 90%+ confidence`, tiers: [[5, 50], [25, 150], [100, 400]], value: (A) => A.posid },
  { id: 'busyday', cat: 'Basic training', icon: '🔥', name: 'Busy Day', desc: (n) => `${n} different airframes in one day`, tiers: [[3, 40], [10, 120], [25, 300]], value: (A) => A.bestDay },
  // Collection
  { id: 'airframes', cat: 'Collection', icon: '🧾', name: 'Airframe Collector', desc: (n) => `Catch ${n} different airframes`, tiers: [[10, 50], [50, 150], [100, 300], [250, 600], [500, 1200], [1000, 2500]], value: (A) => A.regs.size },
  // (Type Rating and Airline Alliance retired 2026-12-20: the Hangardex does their job.)
  { id: 'countries', cat: 'Collection', icon: '🌍', name: 'Passport Stamps', desc: (n) => `Catch planes registered in ${n} countries`, tiers: [[3, 50], [10, 150], [30, 500], [50, 1000]], value: (A) => A.countries.size },
  { id: 'fleet', cat: 'Collection', icon: '🛩️', name: 'Fleet Spotter', desc: (n) => `${n} airframes from one airline`, tiers: [[10, 50], [25, 150], [50, 400]], value: (A) => A.bestFleet },
  { id: 'alphabet', cat: 'Collection', icon: '🔤', name: 'Phonetic Alphabet', desc: (n) => `Regs ending in ${n} different letters`, tiers: [[10, 50], [20, 150], [26, 500]], value: (A) => A.lastLetters.size },
  // Manufacturers
  { id: 'airbus', cat: 'Manufacturers', icon: '🇪🇺', name: 'Airbus Trio', desc: (n) => `Catch ${n} different Airbus airframes`, tiers: [[3, 30], [25, 150], [100, 400]], value: (A) => A.byMaker.get('Airbus')?.size ?? 0 },
  { id: 'boeing', cat: 'Manufacturers', icon: '🇺🇸', name: 'Boeing Field', desc: (n) => `Catch ${n} different Boeing airframes`, tiers: [[3, 30], [25, 150], [100, 400]], value: (A) => A.byMaker.get('Boeing')?.size ?? 0 },
  { id: 'family', cat: 'Manufacturers', icon: '👨‍👩‍👦', name: 'Family Album', desc: () => 'Catch an A319, an A320 and an A321 (neo counts)', tiers: [[3, 75]], value: (A) => A.a32x.size },
  { id: 'sevens', cat: 'Manufacturers', icon: '7️⃣', name: 'Seven Series', desc: (n) => `Catch ${n} of Boeing's 717/737/747/757/767/777/787`, tiers: [[3, 50], [5, 150], [7, 400]], value: (A) => A.sevens.size },
  { id: 'makers', cat: 'Manufacturers', icon: '🏭', name: 'Factory Tour', desc: (n) => `Catch aircraft from ${n} manufacturers`, tiers: [[3, 40], [6, 120], [10, 300]], value: (A) => A.byMaker.size },
  { id: 'neo', cat: 'Manufacturers', icon: '⚡', name: 'New Engine Option', desc: (n) => `Catch ${n} neo / MAX / E2 airframes`, tiers: [[5, 50], [50, 250]], value: (A) => A.cls.neo.size },
  // Big and rare
  { id: 'regional', cat: 'Big and rare', icon: '🚌', name: 'Regional Rocket', desc: (n) => `Catch ${n} regional jets or turboprops`, tiers: [[3, 40], [15, 150]], value: (A) => A.cls.regional.size },
  { id: 'prop', cat: 'Big and rare', icon: '🌀', name: 'Prop Head', desc: (n) => `Catch ${n} turboprops or piston planes`, tiers: [[1, 25], [10, 120], [30, 300]], value: (A) => A.cls.prop.size },
  { id: 'heavy', cat: 'Big and rare', icon: '🐋', name: 'Heavy Metal', desc: (n) => `Catch ${n} widebodies`, tiers: [[1, 40], [10, 150], [50, 400]], value: (A) => A.cls.wide.size },
  { id: 'queen', cat: 'Big and rare', icon: '👑', name: 'Queen of the Skies', desc: () => 'Catch a Boeing 747', tiers: [[1, 100]], value: (A) => A.b747 },
  { id: 'superjumbo', cat: 'Big and rare', icon: '🏔️', name: 'Superjumbo', desc: () => 'Catch an Airbus A380', tiers: [[1, 100]], value: (A) => A.a380 },
  { id: 'quad', cat: 'Big and rare', icon: '4️⃣', name: 'Four Holer', desc: (n) => `Catch ${n} four-engined aircraft`, tiers: [[1, 60], [5, 200]], value: (A) => A.cls.quad.size },
  { id: 'outsize', cat: 'Big and rare', icon: '🐳', name: 'Outsize Cargo', desc: () => 'Catch a Beluga, Dreamlifter or Antonov An-124', tiers: [[1, 300]], value: (A) => A.cls.outsize.size },
  { id: 'biz', cat: 'Big and rare', icon: '💼', name: 'Fat Cat', desc: (n) => `Catch ${n} business jets`, tiers: [[1, 40], [10, 200]], value: (A) => A.cls.biz.size },
  { id: 'heli', cat: 'Big and rare', icon: '🚁', name: 'Rotorhead', desc: (n) => `Catch ${n} helicopters`, tiers: [[1, 50], [5, 200]], value: (A) => A.cls.heli.size },
  { id: 'mil', cat: 'Big and rare', icon: '🎖️', name: 'Military Ops', desc: (n) => `Catch ${n} military aircraft`, tiers: [[1, 75], [10, 300]], value: (A) => A.cls.mil.size },
  { id: 'classic', cat: 'Big and rare', icon: '📼', name: 'Classic Metal', desc: (n) => `Catch ${n} classics (757, 767, MD-80, A300, 737 Classic, RJ…)`, tiers: [[1, 40], [10, 200]], value: (A) => A.cls.classic.size },
  { id: 'vintage', cat: 'Big and rare', icon: '🕰️', name: 'Warbird', desc: () => 'Catch a vintage aircraft (Spitfire, DC-3, Lancaster…)', tiers: [[1, 250]], value: (A) => A.cls.vintage.size },
  // Skill
  { id: 'livery', cat: 'Skill', icon: '🎨', name: 'Paint Job', desc: (n) => `Photograph ${n} special or non-standard liveries`, tiers: [[1, 150], [5, 400], [15, 1000]], value: (A) => A.liveries.size },
  { id: 'low', cat: 'Skill', icon: '🔊', name: 'Low and Loud', desc: (n) => `Catch ${n} within 2 km and below 3,000 ft`, tiers: [[1, 40], [10, 150]], value: (A) => A.low },
  { id: 'high', cat: 'Skill', icon: '☁️', name: 'Contrail Hunter', desc: (n) => `Catch ${n} above 35,000 ft`, tiers: [[1, 30], [10, 120]], value: (A) => A.high },
  { id: 'far', cat: 'Skill', icon: '🔭', name: 'Long Lens', desc: () => 'Catch one more than 20 km away', tiers: [[1, 40]], value: (A) => A.far },
  { id: 'night', cat: 'Skill', icon: '🦉', name: 'Night Owl', desc: (n) => `Catch ${n} after dark`, tiers: [[1, 50], [10, 200]], value: (A) => A.night },
  { id: 'dawn', cat: 'Skill', icon: '🌅', name: 'Dawn Patrol', desc: () => 'Catch one in the hour around sunrise', tiers: [[1, 50]], value: (A) => A.dawn },
  { id: 'golden', cat: 'Skill', icon: '✨', name: 'Golden Hour', desc: (n) => `Photograph ${n} catches with the sun low`, tiers: [[1, 50], [10, 200]], value: (A) => A.golden },
  // Dedication
  { id: 'streak', cat: 'Dedication', icon: '📅', name: 'On Duty', desc: (n) => `Catch something ${n} days in a row`, tiers: [[3, 50], [7, 150], [30, 600], [100, 2000]], value: (A) => A.bestStreak },
  { id: 'weekend', cat: 'Dedication', icon: '🗓️', name: 'Weekend Warrior', desc: (n) => `${n} weekends with catches on Saturday and Sunday`, tiers: [[1, 40], [5, 150]], value: (A) => A.weekends },
  { id: 'rush', cat: 'Dedication', icon: '⏱️', name: 'Rush Hour', desc: (n) => `${n} different airframes within 30 minutes`, tiers: [[5, 60], [10, 200]], value: (A) => A.bestRush },
  { id: 'oldfriend', cat: 'Dedication', icon: '🤝', name: 'Old Friend', desc: (n) => `${n} airframes caught on 3 different days`, tiers: [[1, 40], [5, 150]], value: (A) => A.friends },
  { id: 'sorties', cat: 'Dedication', icon: '🧭', name: 'Sortie Master', desc: (n) => `Complete ${n} daily sorties`, tiers: [[5, 50], [25, 200], [100, 600]], value: (A) => A.sortiesDone },
  // Exploration
  { id: 'away', cat: 'Exploration', icon: '🚗', name: 'Away Day', desc: (n) => `Spot from ${n} places at least 50 km apart`, tiers: [[2, 50], [5, 150], [15, 500]], value: (A) => A.spots.length },
  { id: 'abroad', cat: 'Exploration', icon: '🏝️', name: 'Holiday Spotter', desc: () => 'Catch one 1,000 km or more from your first catch', tiers: [[1, 150]], value: (A) => A.abroad },
];
export const TIER_NAMES = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ace'];

// ---------- daily sorties ----------
// Three a day (easy, medium, hard), picked from the date, the same for everyone. Each counts distinct keys.
const SORTIES = {
  easy: [
    { id: 'any2', text: 'Catch 2 different airframes', n: 2, key: (c) => c.reg },
    { id: 'airbus1', text: 'Catch an Airbus', n: 1, key: (c, k) => k.maker === 'Airbus' && c.reg },
    { id: 'boeing1', text: 'Catch a Boeing', n: 1, key: (c, k) => k.maker === 'Boeing' && c.reg },
    { id: 'photo1', text: 'Catch one with a photo', n: 1, key: (c) => c.hasPhoto && c.reg },
    { id: 'low1', text: 'Catch one below 5,000 ft', n: 1, key: (c) => c.altFt != null && c.altFt < 5000 && c.reg },
  ],
  medium: [
    { id: 'any4', text: 'Catch 4 different airframes', n: 4, key: (c) => c.reg },
    { id: 'ops2', text: 'Catch 2 different airlines', n: 2, key: (c) => airlineKey(c) },
    { id: 'types2', text: 'Catch 2 different types', n: 2, key: (c, k) => k.code },
    { id: 'new1', text: 'Catch an airframe new to your log', n: 1, key: (c, k, f) => f.newReg && c.reg },
    { id: 'high1', text: 'Catch one above 30,000 ft', n: 1, key: (c) => c.altFt != null && c.altFt > 30000 && c.reg },
    { id: 'photo2', text: 'Photograph 2 different planes', n: 2, key: (c) => c.hasPhoto && c.reg },
    { id: 'small1', text: 'Catch a regional jet or turboprop', n: 1, key: (c, k) => (k.is.regional || k.is.prop) && c.reg },
  ],
  hard: [
    { id: 'any8', text: 'Catch 8 different airframes', n: 8, key: (c) => c.reg },
    { id: 'wide1', text: 'Catch a widebody', n: 1, key: (c, k) => k.is.wide && c.reg },
    { id: 'foreign1', text: 'Catch one registered abroad', n: 1, key: (c, k, f) => f.foreign && c.reg },
    { id: 'posid2', text: 'Lock 2 catches at 90%+ confidence', n: 2, key: (c, k, f) => f.posid && c.reg },
    { id: 'newtype1', text: 'Catch a type new to your log', n: 1, key: (c, k, f) => f.newType && k.code },
    { id: 'ops3', text: 'Catch 3 different airlines', n: 3, key: (c) => airlineKey(c) },
  ],
};
const SORTIE_XP = { easy: 30, medium: 60, hard: 100 };
export function sortiesFor(dayStr) {
  return ['easy', 'medium', 'hard'].map((lvl) => {
    const pool = SORTIES[lvl];
    return { ...pool[seed(`${dayStr}:${lvl}`) % pool.length], lvl, xp: SORTIE_XP[lvl] };
  });
}

// ---------- scoring ----------
/**
 * Score a whole log. catches: sighting records (reg, type, desc, maker, operator, call, seenAt, lat, lon,
 * distKm, altFt, matchConfidence, method, specialLivery, photo/hasPhoto, uid). Deleted ones must be left out.
 */
export function computeGame(catches, { now = Date.now() } = {}) {
  // verified === false: logged without a photo match, so it's in the logbook but earns nothing (older catches,
  // from before the photo rule, have no flag and still count).
  const list = catches.filter((c) => c && c.reg && c.seenAt && !c.deleted && c.verified !== false)
    .map((c) => ({ ...c, t: Date.parse(c.seenAt), hasPhoto: !!(c.photo || c.hasPhoto) }))
    .filter((c) => Number.isFinite(c.t))
    .sort((a, b) => a.t - b.t || String(a.savedAt ?? '').localeCompare(String(b.savedAt ?? '')) || String(a.uid ?? '').localeCompare(String(b.uid ?? '')));
  const A = {
    n: 0, photos: 0, posid: 0, bestDay: 0, regs: new Set(), types: new Set(), ops: new Set(), countries: new Set(), fleets: new Map(), bestFleet: 0,
    lastLetters: new Set(), byMaker: new Map(), a32x: new Set(), sevens: new Set(), b747: 0, a380: 0, liveries: new Set(),
    cls: Object.fromEntries(Object.keys(RX).map((k) => [k, new Set()])), low: 0, high: 0, far: 0, night: 0, dawn: 0, golden: 0,
    bestStreak: 0, weekends: 0, bestRush: 0, friends: 0, sortiesDone: 0, spots: [], abroad: 0,
    countryCount: new Map(),
  };
  const D = { types: new Map(), airlines: new Map(), done: new Set() };
  const regDays = new Map(), dayRegs = new Map(), weekendDays = new Map(), sortieState = new Map();
  const per = new Map(), events = [];
  const missionDone = new Map(MISSIONS.map((m) => [m.id, 0]));
  let streak = 0, lastDay = null, first = null;
  const rush = [];

  for (const c of list) {
    const k = classify(c);
    const d = day(c.t), dn = dayNum(c.t);
    const reg = String(c.reg).toUpperCase();
    const country = regCountry(reg)?.country ?? null;
    // Home country = the most common one so far (before this catch).
    let home = null, homeN = 0;
    for (const [cty, n] of A.countryCount) if (n > homeN) { home = cty; homeN = n; }
    const f = {
      newReg: !A.regs.has(reg), newType: !!k.code && !A.types.has(k.code), newOp: !!opKey(c.operator) && !A.ops.has(opKey(c.operator)),
      newCountry: !!country && !A.countries.has(country), posid: (c.matchConfidence ?? 0) >= 0.9 || c.matchSource === 'reg read',
      foreign: !!country && !!home && country !== home,
    };
    const todays = dayRegs.get(d) ?? new Set();
    const again = todays.has(reg);

    // streak
    if (lastDay == null || dn > lastDay) { streak = lastDay != null && dn === lastDay + 1 ? streak + 1 : 1; lastDay = dn; }
    A.bestStreak = Math.max(A.bestStreak, streak);

    // XP for the catch itself
    const lines = [];
    let xp = 0;
    if (again) lines.push({ label: 'Already caught today', xp: 0 });
    else {
      const base = f.newReg ? k.base : Math.round(k.base * 0.3);
      lines.push({ label: f.newReg ? k.why : `${k.why} (seen before)`, xp: base });
      if (f.newReg) lines.push({ label: 'New airframe', xp: 20 });
      if (f.newType) lines.push({ label: `New type: ${k.code}`, xp: 30 });
      if (f.newOp) lines.push({ label: 'New operator', xp: 20 });
      if (f.newCountry) lines.push({ label: `New country: ${country}`, xp: 40 });
      if (c.hasPhoto) lines.push({ label: 'Photo', xp: 5 });
      if (c.specialLivery && c.hasPhoto) lines.push({ label: 'Special livery', xp: 50 });
      if (f.posid) lines.push({ label: 'Positive ID', xp: 5 });
      if (c.distKm != null && c.distKm <= 2 && c.altFt != null && c.altFt < 3000) lines.push({ label: 'Low and loud', xp: 10 });
      let raw = lines.reduce((s, l) => s + l.xp, 0);
      const mult = 1 + 0.1 * Math.min(5, streak - 1);
      if (mult > 1) { const extra = Math.round(raw * (mult - 1)); lines.push({ label: `Streak ×${mult.toFixed(1)} (${streak} days)`, xp: extra }); raw += extra; }
      xp = raw;
    }
    // Hangardex: first catch of a listed type / airline
    const dt = dexType(k.code), da = dexAirline(c);
    const dexNew = [];
    for (const [kind, e, book] of [['type', dt, D.types], ['airline', da, D.airlines]]) {
      if (!e) continue;
      let rec = book.get(e.id);
      if (!rec) {
        rec = { first: c.t, uids: [] }; book.set(e.id, rec); dexNew.push({ kind, e });
        events.push({ at: c.t, xp: e.tier.xp, kind: 'dex', id: `${kind}:${e.id}`, label: `Hangardex: ${e.name} (${e.tier.name})` });
      }
      rec.uids.push(c.uid ?? `${reg}@${c.seenAt}`);
    }
    if (dexNew.length) {
      for (const [key, book, list] of [['types', D.types, DEX_TYPES], ['airlines', D.airlines, DEX_AIRLINES]]) {
        DEX_MILESTONES.forEach(([share, mx], i) => {
          const id = `${key}:${i}`;
          if (!D.done.has(id) && book.size >= Math.ceil(share * list.length)) {
            D.done.add(id); events.push({ at: c.t, xp: mx, kind: 'dexm', id, label: `Hangardex ${key === 'types' ? 'Types' : 'Airlines'} ${Math.round(share * 100)}%` });
          }
        });
      }
      for (const set of DEX_SETS) {
        if (D.done.has(set.id)) continue;
        if ((set.ids ?? []).every((x) => D.types.has(x)) && (set.air ?? []).every((x) => D.airlines.has(x))) {
          D.done.add(set.id); events.push({ at: c.t, xp: set.xp, kind: 'dexset', id: set.id, label: `Set complete: ${set.name}` });
        }
      }
    }
    per.set(c.uid ?? `${reg}@${c.seenAt}`, { xp, lines, dexNew, dexType: dt?.id ?? null, dexAirline: da?.id ?? null, rarity: k.rarity, why: k.why, code: k.code, maker: k.maker, country, streak, ...f, again });
    if (xp) events.push({ at: c.t, xp, kind: 'catch' });

    // tallies
    A.n++;
    if (c.hasPhoto) A.photos++;
    if (f.posid) A.posid++;
    todays.add(reg); dayRegs.set(d, todays); A.bestDay = Math.max(A.bestDay, todays.size);
    A.regs.add(reg);
    if (k.code) A.types.add(k.code);
    const ok = opKey(c.operator);
    if (ok) { A.ops.add(ok); const fl = A.fleets.get(ok) ?? new Set(); fl.add(reg); A.fleets.set(ok, fl); A.bestFleet = Math.max(A.bestFleet, fl.size); }
    if (country) { A.countries.add(country); A.countryCount.set(country, (A.countryCount.get(country) ?? 0) + 1); }
    const last = reg.replace(/[^A-Z]/g, '').slice(-1);
    if (last) A.lastLetters.add(last);
    if (k.maker) { const m = A.byMaker.get(k.maker) ?? new Set(); m.add(reg); A.byMaker.set(k.maker, m); }
    if (k.code) {
      if (/^A(319|19N)$/.test(k.code)) A.a32x.add('319');
      if (/^A(320|20N)$/.test(k.code)) A.a32x.add('320');
      if (/^A(321|21N)$/.test(k.code)) A.a32x.add('321');
      const sv = k.code.match(/^B7([1-8])\w$/)?.[1] ?? (/^B3[0-9X]M$/.test(k.code) ? '3' : null);
      if (sv) A.sevens.add(sv);
      if (/^B74/.test(k.code)) A.b747 = 1;
      if (k.code === 'A388') A.a380 = 1;
    }
    for (const [key, on] of Object.entries(k.is)) if (on) A.cls[key].add(reg);
    if (c.specialLivery && c.hasPhoto) A.liveries.add(reg);
    if (c.distKm != null && c.distKm <= 2 && c.altFt != null && c.altFt < 3000) A.low++;
    if (c.altFt != null && c.altFt > 35000) A.high++;
    if (c.distKm != null && c.distKm > 20) A.far++;
    if (c.lat != null && c.lon != null) {
      const s = sun(c.lat, c.lon, c.t);
      if (s.el < -6) A.night++;
      if (s.morning && s.el > -6 && s.el < 6) A.dawn++;
      if (c.hasPhoto && s.el > -4 && s.el < 8) A.golden++;
      const here = { lat: c.lat, lon: c.lon };
      if (!A.spots.some((p) => km(p, here) < 50)) A.spots.push(here);
      first ??= here;
      if (km(first, here) >= 1000) A.abroad = 1;
    }
    const rd = regDays.get(reg) ?? new Set();
    if (!rd.has(d)) { rd.add(d); regDays.set(reg, rd); if (rd.size === 3) A.friends++; }
    const wd = new Date(c.t).getUTCDay();
    if (wd === 6 || wd === 0) {
      const sat = day(c.t - (wd === 0 ? 86400000 : 0));
      const m = (weekendDays.get(sat) ?? 0) | (wd === 6 ? 1 : 2);
      if (m === 3 && weekendDays.get(sat) !== 3) A.weekends++;
      weekendDays.set(sat, m);
    }
    rush.push({ t: c.t, reg });
    while (rush.length && c.t - rush[0].t > 30 * 60000) rush.shift();
    A.bestRush = Math.max(A.bestRush, new Set(rush.map((x) => x.reg)).size);

    // daily sorties for this catch's day
    let ss = sortieState.get(d);
    if (!ss) { ss = sortiesFor(d).map((s) => ({ ...s, keys: new Set(), doneAt: null })); sortieState.set(d, ss); }
    for (const s of ss) {
      if (s.doneAt) continue;
      const key = s.key(c, k, f);
      if (key) s.keys.add(key);
      if (s.keys.size >= s.n) { s.doneAt = c.t; A.sortiesDone++; events.push({ at: c.t, xp: s.xp, kind: 'sortie', label: s.text }); }
    }
    // mission tiers reached by this catch
    for (const m of MISSIONS) {
      const v = m.value(A);
      let done = missionDone.get(m.id);
      while (done < m.tiers.length && v >= m.tiers[done][0]) {
        events.push({ at: c.t, xp: m.tiers[done][1], kind: 'mission', id: m.id, tier: done, label: `${m.name} ${TIER_NAMES[done]}` });
        done++;
      }
      missionDone.set(m.id, done);
    }
  }

  const xp = events.reduce((s, e) => s + e.xp, 0);
  const today = day(now), dnNow = dayNum(now);
  const current = lastDay != null && dnNow - lastDay <= 1 ? streak : 0;
  const todaySorties = (sortieState.get(today) ?? sortiesFor(today).map((s) => ({ ...s, keys: new Set(), doneAt: null })))
    .map((s) => ({ id: s.id, text: s.text, lvl: s.lvl, n: s.n, have: Math.min(s.n, s.keys.size), xp: s.xp, done: !!s.doneAt }));
  const missions = MISSIONS.map((m) => {
    const value = m.value(A), done = missionDone.get(m.id), next = m.tiers[done] ?? null;
    return {
      id: m.id, cat: m.cat, icon: m.icon, name: m.name, value, done, total: m.tiers.length,
      tiers: m.tiers.map(([n, x]) => ({ n, xp: x })),
      desc: typeof m.desc === 'function' ? m.desc((next ?? m.tiers[m.tiers.length - 1])[0]) : m.desc,
      next: next ? { n: next[0], xp: next[1], progress: Math.min(1, value / next[0]) } : null,
    };
  });
  const ws = weekStart(now);
  return {
    xp, rank: rankFor(xp), catches: list.length, per, events, missions,
    sorties: { day: today, list: todaySorties, resetsAt: (dnNow + 1) * 86400000 },
    streak: { current, best: A.bestStreak, caughtToday: lastDay === dnNow },
    stats: {
      dexTypes: D.types.size, dexAirlines: D.airlines.size,
      airframes: A.regs.size, types: A.types.size, airlines: A.ops.size, countries: A.countries.size,
      typeList: [...A.types], countryList: [...A.countries], makerCounts: Object.fromEntries([...A.byMaker].map(([m, s]) => [m, s.size])),
    },
    weekXp: events.filter((e) => e.at >= ws).reduce((s, e) => s + e.xp, 0),
    medals: missions.reduce((s, m) => s + m.done, 0),
    dex: { types: D.types, airlines: D.airlines, done: D.done },
  };
}

/** Monday 00:00 UTC of the week containing ms. */
export function weekStart(ms) {
  const dn = dayNum(ms), wd = (new Date(ms).getUTCDay() + 6) % 7;
  return (dn - wd) * 86400000;
}

/** What changed between two scorings (before and after a new catch): XP, new rank, mission tiers, sorties. */
export function gains(before, after) {
  const key = (e) => `${e.kind}:${e.id ?? e.label}:${e.tier ?? ''}:${e.kind === 'sortie' ? new Date(e.at).toISOString().slice(0, 10) : ''}`;
  const had = new Set(before.events.filter((e) => e.kind !== 'catch').map(key));
  return {
    xp: after.xp - before.xp,
    rankUp: after.rank.i > before.rank.i ? after.rank : null,
    unlocked: after.events.filter((e) => e.kind !== 'catch' && !had.has(key(e))),
  };
}
