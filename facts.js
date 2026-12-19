// Geek corner: facts about the aircraft type and where the plane is registered. Static, so it costs no
// API calls and works offline. Keyed by ICAO type designator (what adsbdb/feeds give, e.g. B738); the
// board's model text ("Boeing 737-800") is matched by pattern.

// [icao codes, name, first flight, length m, wingspan m, typical seats, engines, fact]
const T = [
  [['A318'], 'Airbus A318', '2002-01-15', 31.4, 34.1, '107-132', '2 × CFM56-5B or PW6000', 'The "Baby Bus", smallest of the A320 family. BA flew a 32-seat all-business A318 from London City to New York, stopping at Shannon for fuel (and US border checks) on the way out.'],
  [['A319'], 'Airbus A319', '1995-08-25', 33.8, 35.8, '124-156', '2 × CFM56-5B or IAE V2500', 'A320 with 3.7 m taken out of the fuselage. Its wings are the same size as the A320\'s, so it climbs like a rocket when lightly loaded.'],
  [['A320'], 'Airbus A320', '1987-02-22', 37.6, 35.8, '150-180', '2 × CFM56-5B or IAE V2500', 'First airliner with digital fly-by-wire and a sidestick instead of a control column. Computers keep it inside its safe flight envelope whatever the pilot does.'],
  [['A20N'], 'Airbus A320neo', '2014-09-25', 37.6, 35.8, '150-194', '2 × CFM LEAP-1A or PW1100G geared turbofan', '"neo" = New Engine Option. The Pratt & Whitney version has a gearbox so the big fan can turn slower than the turbine behind it; ~15-20% less fuel than the original.'],
  [['A321'], 'Airbus A321', '1993-03-11', 44.5, 35.8, '185-236', '2 × CFM56-5B or IAE V2500', 'Stretched A320 with double-slotted flaps to cope with the extra weight. Built at first in Hamburg, not Toulouse.'],
  [['A21N'], 'Airbus A321neo', '2016-02-09', 44.5, 35.8, '180-244', '2 × CFM LEAP-1A or PW1100G geared turbofan', 'The LR and XLR versions fly transatlantic on two engines and one aisle; the XLR does ~8,700 km. Look for the extra door pair over the wing on Cabin Flex versions.'],
  [['A332'], 'Airbus A330-200', '1997-08-13', 58.8, 60.3, '220-290', '2 × CF6-80E, PW4000 or Trent 700', 'Shares its wing with the four-engined A340; Airbus designed both at once. The -200 has a taller fin than the -300 because it\'s shorter.'],
  [['A333'], 'Airbus A330-300', '1992-11-02', 63.7, 60.3, '250-300', '2 × CF6-80E, PW4000 or Trent 700', 'Shares its wing with the four-engined A340; Airbus designed both at once.'],
  [['A339', 'A338'], 'Airbus A330neo', '2017-10-19', 63.7, 64.0, '260-300', '2 × Rolls-Royce Trent 7000', 'Only one engine choice: the Trent 7000, a Trent 1000 (787) derivative. New wingtips borrowed from the A350 add 3.7 m of span.'],
  [['A359', 'A35K'], 'Airbus A350', '2013-06-14', 66.8, 64.75, '300-350', '2 × Rolls-Royce Trent XWB', 'Over half the structure by weight is carbon composite. Spot the black "raccoon mask" round the cockpit windows and the curled wingtips that flex up in flight.'],
  [['A388'], 'Airbus A380', '2005-04-27', 72.7, 79.8, '480-615', '4 × Rolls-Royce Trent 900 or Engine Alliance GP7200', 'Biggest passenger jet ever: two full-length decks. Only 251 were built and production ended in 2021.'],
  [['A343', 'A346'], 'Airbus A340', '1991-10-25', 63.7, 60.3, '260-380', '4 × CFM56-5C (-300) or Trent 500 (-600)', 'Four engines so it could fly long routes before twin-engine (ETOPS) rules relaxed. The -600 was briefly the world\'s longest airliner.'],
  [['BCS1', 'BCS3'], 'Airbus A220', '2013-09-16', 38.7, 35.1, '100-150', '2 × PW1500G geared turbofan', 'Designed by Bombardier as the CSeries; Airbus took control in 2018 and renamed it. Five-abreast, so there\'s a two-seat side with no middle seat.'],
  [['B736', 'B737'], 'Boeing 737-700', '1997-02-09', 33.6, 35.8, '126-149', '2 × CFM56-7B', 'Part of the "Next Generation" 737s. The engine pods are flattened underneath (the "hamster pouch") because the 737 sits so low.'],
  [['B738'], 'Boeing 737-800', '1997-07-31', 39.5, 35.8, '162-189', '2 × CFM56-7B', 'Most-built 737 version: nearly 5,000. The engine pods are flattened underneath (the "hamster pouch") because the 737 was designed in the 1960s to sit low for airports with no air stairs.'],
  [['B739'], 'Boeing 737-900', '2000-08-03', 42.1, 35.8, '177-220', '2 × CFM56-7B', 'Longest 737NG. The -900ER added an extra pair of exits and a flat rear pressure bulkhead to squeeze in more seats.'],
  [['B38M'], 'Boeing 737 MAX 8', '2016-01-29', 39.5, 35.9, '162-210', '2 × CFM LEAP-1B', 'Spot it by the split "scimitar" winglets and the sawtooth (chevron) rear edges on the engine nacelles. Grounded worldwide March 2019 to November 2020. Ryanair\'s 197-seat 8-200 version needs an extra pair of exits.'],
  [['B39M', 'B3XM'], 'Boeing 737 MAX 9/10', '2017-04-13', 42.2, 35.9, '178-220', '2 × CFM LEAP-1B', 'The MAX 9 has a "mid-cabin exit" that some airlines plug when they don\'t need it; one of those plugs blew out on an Alaska flight in January 2024.'],
  [['B752'], 'Boeing 757-200', '1982-02-19', 47.3, 38.1, '200-239', '2 × Rolls-Royce RB211-535 or PW2000', 'Nicknamed the "flying pencil": long and thin with a huge amount of power, so it climbs steeply. Production ended in 2004 and nothing has quite replaced it.'],
  [['B753'], 'Boeing 757-300', '1998-08-02', 54.4, 38.1, '243-280', '2 × Rolls-Royce RB211-535 or PW2000', 'Longest single-aisle twinjet ever built; only 55 made. Has a retractable tail skid because it\'s so easy to scrape the tail on rotation.'],
  [['B762', 'B763', 'B764'], 'Boeing 767', '1981-09-26', 54.9, 47.6, '210-290', '2 × CF6-80, PW4000 or RB211-524', 'The "Gimli Glider" was a 767: in 1983 an Air Canada one ran out of fuel after a pounds/kilograms mix-up and glided to a landing on an old airbase.'],
  [['B772', 'B77L'], 'Boeing 777-200', '1994-06-12', 63.7, 60.9, '300-400', '2 × GE90, PW4000 or Trent 800', 'First airliner designed entirely on computer (CATIA), with no full-size mock-up. Six-wheel main bogies, so it\'s easy to spot from below.'],
  [['B77W', 'B773'], 'Boeing 777-300ER', '2003-02-24', 73.9, 64.8, '350-450', '2 × GE90-115B', 'The GE90-115B was the most powerful jet engine in service for years: its fan is about as wide as a 737\'s fuselage.'],
  [['B788', 'B789', 'B78X'], 'Boeing 787 Dreamliner', '2009-12-15', 62.8, 60.1, '240-330', '2 × GEnx-1B or Trent 1000', 'Composite fuselage, cabin pressurised to a lower "altitude" with more humidity, and electrically dimmed windows instead of blinds. Spot the sawtooth chevrons on the engine nacelles and the raked wingtips.'],
  [['B744', 'B748', 'B74F'], 'Boeing 747', '1969-02-09', 70.7, 64.4, '400-520', '4 × CF6, PW4000, RB211 or GEnx', 'The original Jumbo. The upper deck "hump" exists because Boeing expected it to end up as a freighter with a nose that swings up for cargo, so the cockpit had to sit above it. The last one was delivered in January 2023.'],
  [['E170', 'E75L', 'E75S'], 'Embraer 170/175', '2002-02-19', 31.7, 26.0, '70-88', '2 × GE CF34-8E', 'Brazilian "double bubble" fuselage: four abreast, no middle seats.'],
  [['E190', 'E195'], 'Embraer 190/195', '2004-03-12', 36.2, 28.7, '96-124', '2 × GE CF34-10E', 'Brazilian "double bubble" fuselage: four abreast, no middle seats. Popular at London City.'],
  [['E290', 'E295'], 'Embraer E2', '2016-05-23', 41.5, 35.1, '120-146', '2 × PW1900G geared turbofan', 'New wing, new engines, same four-abreast cabin.'],
  [['E135', 'E145'], 'Embraer ERJ 145', '1995-08-11', 29.9, 20.0, '37-50', '2 × Rolls-Royce AE 3007', 'One-and-two seating; the engines are mounted on the back of the fuselage, so it whines rather than roars.'],
  [['CRJ2', 'CRJ7', 'CRJ9', 'CRJX'], 'Bombardier CRJ', '1991-05-10', 36.2, 24.9, '50-90', '2 × GE CF34', 'Grew out of the Canadair Challenger business jet. Rear engines and a T-tail.'],
  [['AT72', 'AT75', 'AT76'], 'ATR 72', '1988-10-27', 27.2, 27.1, '68-78', '2 × PW127 turboprops', 'Franco-Italian. Passengers usually board at the back, and on the ground the right engine can run with its propeller held still by a brake ("Hotel mode") to power the aircraft.'],
  [['AT43', 'AT45', 'AT46'], 'ATR 42', '1984-08-16', 22.7, 24.6, '42-50', '2 × PW120-series turboprops', 'The smaller ATR; the 42 is the number of seats it was designed around.'],
  [['DH8D'], 'De Havilland Dash 8-400', '1998-01-31', 32.8, 28.4, '68-90', '2 × PW150A turboprops', 'One of the fastest turboprop airliners, ~360 knots. The old "Q" in Q400 stood for Quiet: it has active noise cancelling in the cabin.'],
  [['B712'], 'Boeing 717', '1998-09-02', 37.8, 28.5, '106-117', '2 × Rolls-Royce BR715', 'Really a McDonnell Douglas MD-95, renamed after the Boeing merger. Last of the DC-9 line.'],
  [['A306', 'A30B'], 'Airbus A300', '1972-10-28', 54.1, 44.8, '250-300 (most now freighters)', '2 × CF6-50/80 or PW4000', 'Airbus\'s first aircraft and the first wide-body twin. Mostly flies freight now.'],
  [['C130', 'C30J'], 'Lockheed C-130 Hercules', '1954-08-23', 29.8, 40.4, 'cargo / up to 92 troops', '4 × Allison T56 or (J) Rolls-Royce AE 2100', 'Built continuously for 70 years, longer than any other military aircraft. One landed and took off from the carrier USS Forrestal in 1963.'],
  [['A400'], 'Airbus A400M Atlas', '2009-12-11', 45.1, 42.4, 'cargo / up to 116 troops', '4 × Europrop TP400 turboprops', 'The propellers on each wing turn in opposite directions ("down between engines"), which keeps the airflow over the wing symmetrical.'],
];

// Board model text -> ICAO code, for when all we have is "Boeing 737-800" or "Airbus A320neo".
const MODEL = [
  [/737\s*MAX\s*(10|9)/i, 'B39M'], [/737\s*MAX|737-8\b|737-8200/i, 'B38M'], [/737-?900/i, 'B739'], [/737-?800/i, 'B738'], [/737-?[67]00/i, 'B737'],
  [/757-?300/i, 'B753'], [/757/i, 'B752'], [/767/i, 'B763'], [/777-?300|777-?3/i, 'B77W'], [/777/i, 'B772'], [/787/i, 'B789'], [/747/i, 'B744'], [/717/i, 'B712'],
  [/A?318/i, 'A318'], [/A?319/i, 'A319'], [/A?320\s*(neo|-?2\d\dN)/i, 'A20N'], [/A?321\s*(neo|-?2\d\dN)/i, 'A21N'], [/A?320/i, 'A320'], [/A?321/i, 'A321'],
  [/A?330-?9|A330\s*neo/i, 'A339'], [/A?330-?2/i, 'A332'], [/A?330/i, 'A333'], [/A?340/i, 'A343'], [/A?350/i, 'A359'], [/A?380/i, 'A388'], [/A?220|CS[13]00/i, 'BCS3'],
  [/A?300/i, 'A306'], [/A400/i, 'A400'],
  [/E(mbraer)?\s*-?19[05]\s*-?E2|E2\d\d/i, 'E295'], [/E(mbraer)?\s*-?19\d|ERJ-?19/i, 'E190'], [/E(mbraer)?\s*-?17\d|ERJ-?17/i, 'E170'], [/ERJ-?1[34]5|Embraer 1[34]5/i, 'E145'],
  [/CRJ|Regional Jet/i, 'CRJ9'], [/ATR\s*72/i, 'AT72'], [/ATR\s*42/i, 'AT43'], [/Dash\s*8|DHC-8|Q400/i, 'DH8D'], [/Hercules|C-130/i, 'C130'],
];

const BY_CODE = new Map(T.flatMap((t) => t[0].map((c) => [c, t])));

/** ICAO type code for a model description like "Boeing 737-800" (null if not recognised). */
export function codeFor(model) {
  const m = model && MODEL.find(([re]) => re.test(model));
  return m ? m[1] : null;
}

/** Facts for an ICAO type code and/or a model description. null if not in the table. */
export function typeFacts(code, model) {
  let t = code && BY_CODE.get(String(code).toUpperCase());
  if (!t && model) { const m = MODEL.find(([re]) => re.test(model)); if (m) t = BY_CODE.get(m[1]); }
  if (!t) return null;
  const [, name, ff, len, span, seats, engines, fact] = t;
  return { name, firstFlight: ff, years: new Date().getUTCFullYear() - Number(ff.slice(0, 4)), length: len, span, seats, engines, fact };
}

// Registration prefixes (ICAO nationality marks). Longest match wins.
const REG = {
  G: 'United Kingdom', EI: 'Ireland', F: 'France', D: 'Germany', EC: 'Spain', I: 'Italy', PH: 'Netherlands', OO: 'Belgium', LX: 'Luxembourg',
  HB: 'Switzerland', OE: 'Austria', SE: 'Sweden', LN: 'Norway', OY: 'Denmark', OH: 'Finland', TF: 'Iceland', SP: 'Poland', OK: 'Czechia',
  OM: 'Slovakia', HA: 'Hungary', YR: 'Romania', LZ: 'Bulgaria', SX: 'Greece', TC: 'Turkey', CS: 'Portugal', '9H': 'Malta', '9A': 'Croatia',
  S5: 'Slovenia', YU: 'Serbia', YL: 'Latvia', LY: 'Lithuania', ES: 'Estonia', UR: 'Ukraine', ER: 'Moldova', '5B': 'Cyprus', '4X': 'Israel',
  A6: 'United Arab Emirates', A7: 'Qatar', A9C: 'Bahrain', A4O: 'Oman', '9K': 'Kuwait', HZ: 'Saudi Arabia', SU: 'Egypt', CN: 'Morocco',
  ET: 'Ethiopia', ZS: 'South Africa', '5N': 'Nigeria', N: 'United States', C: 'Canada', XA: 'Mexico', VH: 'Australia', ZK: 'New Zealand',
  JA: 'Japan', HL: 'South Korea', B: 'China / Taiwan / Hong Kong / Macau', VT: 'India', '9V': 'Singapore', '9M': 'Malaysia', HS: 'Thailand',
  PK: 'Indonesia', RP: 'Philippines', PR: 'Brazil', PP: 'Brazil', PT: 'Brazil', PS: 'Brazil', LV: 'Argentina', CC: 'Chile', RA: 'Russia',
  '2': 'Guernsey', M: 'Isle of Man', ZJ: 'Jersey', VP: 'British overseas territory (Bermuda, Cayman, etc.)', VQ: 'Bermuda', T7: 'San Marino',
  '4L': 'Georgia', EK: 'Armenia', UP: 'Kazakhstan', AP: 'Pakistan', EP: 'Iran', '9G': 'Ghana', '5Y': 'Kenya',
};
const REG_NOTES = {
  '9H': 'Malta\'s register is a favourite for leasing and airline groups: Ryanair\'s Malta Air and Lauda Europe planes live on it.',
  EI: 'Ireland\'s register is huge for its size because aircraft leasing is big business in Dublin; Ryanair\'s own fleet is EI- too.',
  G: 'UK regs are G- plus four letters. Owners can pick vanity combinations, e.g. G-JMCx.',
  N: 'US regs are N plus up to five characters; there\'s no dash.',
  '2': 'Guernsey\'s 2- register is mostly used for leased and business aircraft.',
  T7: 'San Marino has no airport but runs a popular register for business jets and parked airliners.',
  VQ: 'Bermuda\'s VQ-B and VP-B registers held most of Russia\'s leased airliners before 2022.',
  M: 'The Isle of Man\'s M- register is used almost entirely for business jets.',
};

/** Country of registry from a registration like G-EUPT, EI-DWX or N123AB. */
export function regCountry(reg) {
  if (!reg) return null;
  const r = String(reg).toUpperCase();
  const pre = r.includes('-') ? r.split('-')[0] : r.startsWith('N') ? 'N' : null;
  if (!pre) return null;
  // Exact prefix only: a shorter fallback would read e.g. Angola's D2- as Germany's D-.
  return REG[pre] ? { prefix: pre === 'N' && !r.includes('-') ? 'N' : `${pre}-`, country: REG[pre], note: REG_NOTES[pre] ?? null } : null;
}

/** "Geek corner" lines for a chosen aircraft: type facts, registry, and what the transponder was saying. */
export function geekLines({ reg, code, model, ac = {}, flight = null, alt = null, distM = null }) {
  const out = [];
  const t = typeFacts(code, model);
  if (t) {
    out.push(`${t.name}: first flew ${new Date(t.firstFlight).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} (${t.years} years ago).`);
    out.push(`${t.length} m long, ${t.span} m wingspan, ${t.seats} seats, ${t.engines}.`);
    out.push(t.fact);
  }
  const rc = regCountry(reg);
  if (rc) out.push(`${rc.prefix} = registered in ${rc.country}.${rc.note ? ` ${rc.note}` : ''}`);
  if (ac.hex) out.push(`Mode-S transponder address ${ac.hex.toUpperCase()}: fixed to the airframe, so it's how feeds track it even with no callsign.`);
  if (alt != null && !ac.ground) {
    const bits = [`${(Math.round(alt / 100) * 100).toLocaleString()} ft`];
    if (ac.gs != null) bits.push(`${Math.round(ac.gs)} kt (${Math.round(ac.gs * 1.852)} km/h) over the ground`);
    if (ac.rate != null && Math.abs(ac.rate) >= 300) bits.push(`${ac.rate > 0 ? 'climbing' : 'descending'} ${Math.abs(Math.round(ac.rate / 100) * 100).toLocaleString()} ft/min`);
    if (distM != null && distM > 0) bits.push(`${Math.round(Math.hypot(distM, alt * 0.3048) / 100) / 10} km from you in a straight line`);
    out.push(`When seen: ${bits.join(', ')}.`);
    if (ac.rate != null && ac.rate < -300 && alt < 4000) out.push('Below ~4,000 ft and descending: probably established on the approach, gear and flaps out.');
  }
  if (ac.src && /mlat/i.test(ac.src)) out.push('Position by MLAT: it wasn\'t broadcasting GPS, so ground receivers timed its transponder pulses to triangulate it.');
  if (flight) {
    const bits = [flight.number, flight.dir === 'arr' ? `from ${flight.other ?? '?'}` : `to ${flight.other ?? '?'}`, flight.runway && `runway ${flight.runway}`].filter(Boolean);
    out.push(`Flight: ${bits.join(', ')}.`);
    if (flight.runway) {
      const h = parseInt(flight.runway, 10);
      if (h) out.push(`Runway ${flight.runway} points ~${h * 10}° magnetic; ${flight.dir === 'arr' ? 'it landed' : 'it took off'} heading that way, usually into the wind.`);
    }
  }
  return out;
}
