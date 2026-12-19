// Airport list so finding "your" airport costs no API calls.
// Full list: airports.json, every large/medium airport with scheduled flights worldwide (~3,200),
// built from OurAirports (public domain). FALLBACK below is used only if that file can't load.
export const FALLBACK = [
  ['EGLL', 'Heathrow', 51.4700, -0.4543], ['EGKK', 'Gatwick', 51.1537, -0.1821], ['EGSS', 'Stansted', 51.8860, 0.2389],
  ['EGGW', 'Luton', 51.8747, -0.3683], ['EGLC', 'London City', 51.5053, 0.0553], ['EGMC', 'Southend', 51.5714, 0.6956],
  ['EGCC', 'Manchester', 53.3537, -2.2750], ['EGBB', 'Birmingham', 52.4539, -1.7480], ['EGPH', 'Edinburgh', 55.9500, -3.3725],
  ['EGPF', 'Glasgow', 55.8719, -4.4331], ['EGPK', 'Prestwick', 55.5094, -4.5867], ['EGGD', 'Bristol', 51.3827, -2.7191],
  ['EGNT', 'Newcastle', 55.0375, -1.6917], ['EGGP', 'Liverpool', 53.3336, -2.8497], ['EGNX', 'East Midlands', 52.8311, -1.3281],
  ['EGNM', 'Leeds Bradford', 53.8659, -1.6606], ['EGNV', 'Teesside', 54.5092, -1.4294], ['EGNJ', 'Humberside', 53.5744, -0.3508],
  ['EGCN', 'Doncaster', 53.4805, -1.0106], ['EGSH', 'Norwich', 52.6758, 1.2828], ['EGHI', 'Southampton', 50.9503, -1.3568],
  ['EGHH', 'Bournemouth', 50.7800, -1.8425], ['EGTE', 'Exeter', 50.7344, -3.4139], ['EGFF', 'Cardiff', 51.3967, -3.3433],
  ['EGAA', 'Belfast Intl', 54.6575, -6.2158], ['EGAC', 'Belfast City', 54.6181, -5.8725], ['EGPD', 'Aberdeen', 57.2019, -2.1978],
  ['EGPE', 'Inverness', 57.5425, -4.0475], ['EGNS', 'Isle of Man', 54.0833, -4.6239], ['EGJJ', 'Jersey', 49.2079, -2.1955],
  ['EGJB', 'Guernsey', 49.4350, -2.6020], ['EIDW', 'Dublin', 53.4213, -6.2701], ['EICK', 'Cork', 51.8413, -8.4911],
  ['EINN', 'Shannon', 52.7020, -8.9248], ['EHAM', 'Amsterdam', 52.3105, 4.7683], ['EBBR', 'Brussels', 50.9014, 4.4844],
  ['LFPG', 'Paris CDG', 49.0097, 2.5479], ['LFPO', 'Paris Orly', 48.7262, 2.3652], ['EDDF', 'Frankfurt', 50.0379, 8.5622],
  ['EDDM', 'Munich', 48.3538, 11.7861], ['EDDB', 'Berlin', 52.3667, 13.5033], ['EDDH', 'Hamburg', 53.6304, 9.9882],
  ['LSZH', 'Zurich', 47.4582, 8.5555], ['LOWW', 'Vienna', 48.1103, 16.5697], ['EKCH', 'Copenhagen', 55.6180, 12.6508],
  ['ESSA', 'Stockholm Arlanda', 59.6519, 17.9186], ['ENGM', 'Oslo', 60.1976, 11.1004], ['LEMD', 'Madrid', 40.4983, -3.5676],
  ['LEBL', 'Barcelona', 41.2974, 2.0833], ['LEPA', 'Palma', 39.5517, 2.7388], ['LEMG', 'Malaga', 36.6749, -4.4991],
  ['LPPT', 'Lisbon', 38.7742, -9.1342], ['LIRF', 'Rome Fiumicino', 41.8003, 12.2389],
].map(([icao, name, lat, lon]) => ({ icao, name, lat, lon }));

let full = null;
/** All airports, loaded once on first use (about 180 KB). */
export async function loadAirports() {
  if (full) return full;
  try {
    const r = await fetch('airports.json?v=22');
    if (!r.ok) throw new Error(r.status);
    full = (await r.json()).map(([icao, name, lat, lon]) => ({ icao, name, lat, lon }));
  } catch { return FALLBACK; }
  return full;
}
