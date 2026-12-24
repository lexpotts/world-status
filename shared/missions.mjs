// Every probe that has orbited, flown past, landed on, driven across or hit the worlds in
// src/planets.ts, with when it was there. Used by the relay (which spacecraft to ask JPL Horizons
// about at a given time) and by the app (timeline, landers, "who was there on this date").
//
// - `horizons`: JPL Horizons id when Horizons has a trajectory. Many early or foreign missions
//   (Magellan, Viking orbiters, Mars Global Surveyor, Kaguya, the Soviet probes) have none: they
//   are listed with their dates but have no position.
// - `at`: periods near a world. `orbit` from arrival to end; `flyby` is ±3 days around closest
//   approach (`closest`); `cruise` is still on the way (shown from far away); `descent` is a probe
//   falling through an atmosphere.
// - `sites`: where it came down (`landed`, `impact`, or `entry` into an atmosphere without a surface), from that moment on.
// - `traverse`: a rover whose drive history the relay can fetch (`/api/traverse`).
// Dates are UTC. `to: null` = still there.

const DAY = 86400_000;
const JUPITER = ['jupiter', 'io', 'europa', 'ganymede', 'callisto'];
const SATURN = ['saturn', 'titan', 'enceladus', 'mimas', 'tethys', 'dione', 'rhea', 'iapetus', 'phoebe'];
const MARS_SYS = ['mars', 'phobos', 'deimos'];
const iso = (t) => new Date(t).toISOString().slice(0, 16) + 'Z';

const orbit = (bodies, from, to, label) => [bodies].flat().map((body) => ({ body, kind: 'orbit', from, to, label }));
const cruise = (bodies, from, to, label) => [bodies].flat().map((body) => ({ body, kind: 'cruise', from, to, label }));
const descent = (body, from, to, label) => [{ body, kind: 'descent', from, to, label }];
/** A flyby: ±3 days around closest approach (a few days is when it's close enough to matter). */
const flyby = (bodies, closest, label) => [bodies].flat().map((body) => {
  const t = Date.parse(closest);
  return { body, kind: 'flyby', from: iso(t - 3 * DAY), to: iso(t + 3 * DAY), closest, label };
});
const landed = (body, lat, lon, at, end = null, label) => ({ body, kind: 'landed', lat, lon, at, end, label });
/** Where a probe went into an atmosphere with no ground beneath. */
const entry = (body, lat, lon, at, end, label) => ({ body, kind: 'entry', lat, lon, at, end, label });
const impact = (body, lat, lon, at, label) => ({ body, kind: 'impact', lat, lon, at, end: at, label });

/** @type {import('./missions.d.mts').Mission[]} */
export const MISSIONS = [
  // ------------------------------------------------------------------ Mercury
  { id: 'mariner10', name: 'Mariner 10', agency: 'NASA', kind: 'flyby',
    note: 'First spacecraft to visit Mercury; mapped about 45% of it in three flybys.',
    at: [...flyby('mercury', '1974-03-29T20:47Z', 'Flyby 1'), ...flyby('mercury', '1974-09-21T20:59Z', 'Flyby 2'), ...flyby('mercury', '1975-03-16T22:39Z', 'Flyby 3'),
      ...flyby('venus', '1974-02-05T17:01Z', 'Venus flyby')] },
  { id: 'messenger', name: 'MESSENGER', agency: 'NASA', kind: 'orbiter', horizons: '-236',
    note: 'First Mercury orbiter (2011–2015); mapped the whole planet, then was crashed into it.',
    at: [...flyby('venus', '2006-10-24T08:34Z', 'Venus flyby 1'), ...flyby('venus', '2007-06-05T23:08Z', 'Venus flyby 2'),
      ...flyby('mercury', '2008-01-14T19:04Z', 'Flyby 1'), ...flyby('mercury', '2008-10-06T08:40Z', 'Flyby 2'), ...flyby('mercury', '2009-09-29T21:55Z', 'Flyby 3'),
      ...orbit('mercury', '2011-03-18T01:00Z', '2015-04-30T19:26Z')],
    sites: [impact('mercury', 54.4, -149.9, '2015-04-30T19:26Z', 'Deliberate impact')] },
  { id: 'bepicolombo', name: 'BepiColombo', agency: 'ESA/JAXA', kind: 'orbiter', horizons: '-121',
    note: 'Two orbiters, ESA’s MPO and JAXA’s Mio, that traveled together and parted on 9 December 2026. The place shown is MPO’s; none is published for Mio yet. Science starts in April 2027.',
    at: [...flyby('venus', '2020-10-15T03:58Z', 'Venus flyby 1'), ...flyby('venus', '2021-08-10T13:51Z', 'Venus flyby 2'),
      ...flyby('mercury', '2021-10-01T23:34Z', 'Flyby 1'), ...flyby('mercury', '2022-06-23T09:44Z', 'Flyby 2'), ...flyby('mercury', '2023-06-19T19:34Z', 'Flyby 3'),
      ...flyby('mercury', '2024-09-04T21:48Z', 'Flyby 4'), ...flyby('mercury', '2024-12-01T14:23Z', 'Flyby 5'), ...flyby('mercury', '2025-01-08T05:59Z', 'Flyby 6'),
      ...cruise('mercury', '2025-01-11T06:00Z', '2026-11-21T18:24Z', 'Final approach'),
      ...orbit('mercury', '2026-11-21T18:24Z', null)] },

  // ------------------------------------------------------------------ Venus
  { id: 'mariner2', name: 'Mariner 2', agency: 'NASA', kind: 'flyby', horizons: '-2',
    note: 'First successful planetary flyby: found Venus’s surface far hotter than expected.',
    at: flyby('venus', '1962-12-14T19:59Z') },
  { id: 'venera4', name: 'Venera 4', agency: 'USSR', kind: 'probe',
    note: 'First probe to send data from inside another planet’s atmosphere; crushed before reaching the ground.',
    at: descent('venus', '1967-10-18T04:34Z', '1967-10-18T06:08Z') },
  { id: 'mariner5', name: 'Mariner 5', agency: 'NASA', kind: 'flyby',
    note: 'Flew 4,000 km above Venus the day after Venera 4 arrived.', at: flyby('venus', '1967-10-19T17:34Z') },
  { id: 'venera7', name: 'Venera 7', agency: 'USSR', kind: 'lander',
    note: 'First soft landing on another planet; transmitted for 23 minutes from the surface.',
    sites: [landed('venus', -5, -9, '1970-12-15T05:34Z', '1970-12-15T05:57Z')] },
  { id: 'venera8', name: 'Venera 8', agency: 'USSR', kind: 'lander',
    note: 'Landed on the day side; measured sunlight reaching the surface.', sites: [landed('venus', -10.7, -24.75, '1972-07-22T09:32Z', '1972-07-22T10:22Z')] },
  { id: 'venera9', name: 'Venera 9', agency: 'USSR', kind: 'lander',
    note: 'First images from the surface of Venus; its orbiter was the first around Venus.',
    at: orbit('venus', '1975-10-22T00:00Z', '1976-03-22T00:00Z'),
    sites: [landed('venus', 31.01, -68.36, '1975-10-22T05:13Z', '1975-10-22T06:06Z')] },
  { id: 'venera10', name: 'Venera 10', agency: 'USSR', kind: 'lander', note: 'Lander and orbiter, three days after Venera 9.',
    at: orbit('venus', '1975-10-25T00:00Z', '1976-06-01T00:00Z'),
    sites: [landed('venus', 15.42, -68.49, '1975-10-25T05:17Z', '1975-10-25T06:22Z')] },
  { id: 'pioneervenus', name: 'Pioneer Venus Orbiter', agency: 'NASA', kind: 'orbiter',
    note: 'Radar-mapped Venus for 14 years, then burned up in its atmosphere.', at: orbit('venus', '1978-12-04T00:00Z', '1992-10-08T00:00Z') },
  { id: 'pioneervenus2', name: 'Pioneer Venus Multiprobe', agency: 'NASA', kind: 'probe',
    note: 'Four probes dropped into the atmosphere at once; one kept transmitting from the surface for an hour.',
    at: descent('venus', '1978-12-09T18:45Z', '1978-12-09T20:30Z', 'Four probes descend'),
    sites: [impact('venus', 4.4, -56, '1978-12-09T19:39Z', 'Large probe'), impact('venus', 59.3, 4.8, '1978-12-09T19:42Z', 'North probe'),
      landed('venus', -31.3, -42, '1978-12-09T19:56Z', '1978-12-09T21:03Z', 'Day probe'), impact('venus', -28.7, 56.7, '1978-12-09T19:52Z', 'Night probe')] },
  { id: 'venera11', name: 'Venera 11', agency: 'USSR', kind: 'lander', note: 'Detected lightning on the way down.', sites: [landed('venus', -14, -61, '1978-12-25T03:24Z', '1978-12-25T05:00Z')] },
  { id: 'venera12', name: 'Venera 12', agency: 'USSR', kind: 'lander', note: 'Transmitted for 110 minutes from the surface.', sites: [landed('venus', -7, -66, '1978-12-21T03:30Z', '1978-12-21T05:20Z')] },
  { id: 'venera13', name: 'Venera 13', agency: 'USSR', kind: 'lander',
    note: 'First color images and first sound recording from the surface; survived 127 minutes.', sites: [landed('venus', -7.5, -57, '1982-03-01T03:57Z', '1982-03-01T06:04Z')] },
  { id: 'venera14', name: 'Venera 14', agency: 'USSR', kind: 'lander', note: 'Twin of Venera 13; landed on basalt plains.', sites: [landed('venus', -13.25, -50, '1982-03-05T07:00Z', '1982-03-05T07:57Z')] },
  { id: 'venera15', name: 'Venera 15 & 16', agency: 'USSR', kind: 'orbiter', note: 'Radar orbiters that mapped the northern quarter of Venus.', at: orbit('venus', '1983-10-10T00:00Z', '1984-07-10T00:00Z') },
  { id: 'vega1', name: 'Vega 1', agency: 'USSR', kind: 'lander', note: 'Lander plus a balloon that floated 46 hours in the clouds, then flew on to Halley’s comet.',
    at: flyby('venus', '1985-06-11T03:00Z'), sites: [landed('venus', 7.2, 177.8, '1985-06-11T03:02Z', '1985-06-11T03:58Z')] },
  { id: 'vega2', name: 'Vega 2', agency: 'USSR', kind: 'lander', note: 'Lander and balloon, four days after Vega 1; last landing on Venus.',
    at: flyby('venus', '1985-06-15T03:00Z'), sites: [landed('venus', -7.14, 177.67, '1985-06-15T03:00Z', '1985-06-15T03:57Z')] },
  { id: 'magellan', name: 'Magellan', agency: 'NASA', kind: 'orbiter',
    note: 'Radar-mapped 98% of Venus; the source of the base maps here. No trajectory in JPL Horizons.', at: orbit('venus', '1990-08-10T17:00Z', '1994-10-12T10:05Z') },
  { id: 'galileo', name: 'Galileo', agency: 'NASA', kind: 'orbiter', horizons: '-77',
    note: 'First Jupiter orbiter (1995–2003): 35 orbits with close passes of Io, Europa, Ganymede and Callisto.',
    at: [...flyby('venus', '1990-02-10T05:58Z', 'Venus flyby'), ...orbit(JUPITER, '1995-12-07T22:00Z', '2003-09-21T18:57Z')],
    sites: [impact('jupiter', -0.3, -167, '2003-09-21T18:57Z', 'Galileo’s end')] },
  { id: 'galileoprobe', name: 'Galileo probe', agency: 'NASA', kind: 'probe',
    note: 'The only probe ever to enter Jupiter: it measured heat, pressure and density for 61 minutes, down to 22 bar.',
    at: descent('jupiter', '1995-12-07T22:04Z', '1995-12-07T23:05Z'), sites: [entry('jupiter', 6.4, -0.9, '1995-12-07T22:04Z', '1995-12-07T23:05Z', 'Galileo probe')] },
  { id: 'cassini', name: 'Cassini', agency: 'NASA/ESA/ASI', kind: 'orbiter', horizons: '-82',
    note: 'Saturn orbiter (2004–2017): 127 Titan flybys and 23 of Enceladus, then dove into Saturn.',
    at: [...flyby('venus', '1998-04-26T13:44Z', 'Venus flyby 1'), ...flyby('venus', '1999-06-24T20:30Z', 'Venus flyby 2'),
      ...flyby(JUPITER, '2000-12-30T10:05Z', 'Jupiter flyby'), ...orbit(SATURN, '2004-07-01T02:48Z', '2017-09-15T10:31Z')],
    // Read off Horizons' trajectory at loss of signal.
    sites: [entry('saturn', 9.1, -54.3, '2017-09-15T10:31Z', '2017-09-15T10:32Z', 'Cassini’s end')] },
  { id: 'venusexpress', name: 'Venus Express', agency: 'ESA', kind: 'orbiter', horizons: '-248',
    note: 'Studied Venus’s atmosphere for eight years; found signs of recent volcanism.', at: orbit('venus', '2006-04-11T08:17Z', '2014-11-28T00:00Z') },
  { id: 'akatsuki', name: 'Akatsuki', agency: 'JAXA', kind: 'orbiter', horizons: '-5',
    note: 'Missed orbit in 2010, tried again and succeeded five years later; watched the clouds until 2024.',
    at: [...flyby('venus', '2010-12-07T00:00Z', 'Failed orbit insertion'), ...orbit('venus', '2015-12-07T00:00Z', '2024-04-29T00:00Z')] },
  { id: 'parker', name: 'Parker Solar Probe', agency: 'NASA', kind: 'flyby', horizons: '-96',
    note: 'Uses seven Venus flybys to fall closer to the Sun.',
    at: ['2018-10-03T08:45Z', '2019-12-26T18:15Z', '2020-07-11T03:25Z', '2021-02-20T20:05Z', '2021-10-16T09:30Z', '2023-08-21T12:05Z', '2024-11-06T18:45Z']
      .flatMap((t, i) => flyby('venus', t, `Venus flyby ${i + 1}`)) },
  { id: 'solarorbiter', name: 'Solar Orbiter', agency: 'ESA/NASA', kind: 'flyby', horizons: '-144',
    note: 'Venus flybys tilt its orbit so it can see the Sun’s poles.',
    at: ['2020-12-27T12:39Z', '2021-08-09T04:42Z', '2022-09-04T01:26Z', '2025-02-18T20:50Z'].flatMap((t, i) => flyby('venus', t, `Venus flyby ${i + 1}`)) },

  // ------------------------------------------------------------------ the Moon
  { id: 'luna2', name: 'Luna 2', agency: 'USSR', kind: 'impactor', note: 'First human-made object to reach another world.', sites: [impact('moon', 29.1, 0, '1959-09-13T21:02Z')] },
  { id: 'luna3', name: 'Luna 3', agency: 'USSR', kind: 'flyby', note: 'First photos of the Moon’s far side.', at: flyby('moon', '1959-10-06T14:16Z') },
  { id: 'ranger7', name: 'Ranger 7', agency: 'NASA', kind: 'impactor', note: 'First close-up US images of the Moon, sent until impact.', sites: [impact('moon', -10.63, -20.68, '1964-07-31T13:25Z')] },
  { id: 'ranger8', name: 'Ranger 8', agency: 'NASA', kind: 'impactor', note: 'Imaged Mare Tranquillitatis before impact.', sites: [impact('moon', 2.64, 24.77, '1965-02-20T09:57Z')] },
  { id: 'ranger9', name: 'Ranger 9', agency: 'NASA', kind: 'impactor', note: 'Impact in Alphonsus crater, shown live on TV.', sites: [impact('moon', -12.83, -2.39, '1965-03-24T14:08Z')] },
  { id: 'luna9', name: 'Luna 9', agency: 'USSR', kind: 'lander', note: 'First soft landing on the Moon and first photos from its surface.', sites: [landed('moon', 7.08, -64.37, '1966-02-03T18:44Z', '1966-02-06T22:55Z')] },
  { id: 'luna10', name: 'Luna 10', agency: 'USSR', kind: 'orbiter', note: 'First spacecraft to orbit the Moon.', at: orbit('moon', '1966-04-03T18:44Z', '1966-05-30T00:00Z') },
  { id: 'surveyor1', name: 'Surveyor 1', agency: 'NASA', kind: 'lander', note: 'First US soft landing on the Moon.', sites: [landed('moon', -2.47, -43.34, '1966-06-02T06:17Z', '1967-01-07T00:00Z')] },
  { id: 'lunarorbiter', name: 'Lunar Orbiter 1–5', agency: 'NASA', kind: 'orbiter',
    note: 'Five orbiters that photographed 99% of the Moon to choose Apollo landing sites.', at: orbit('moon', '1966-08-14T15:23Z', '1968-01-31T00:00Z') },
  { id: 'surveyor3', name: 'Surveyor 3', agency: 'NASA', kind: 'lander', note: 'Dug the first trench on the Moon; Apollo 12 landed beside it.', sites: [landed('moon', -3.02, -23.42, '1967-04-20T00:04Z', '1967-05-04T00:00Z')] },
  { id: 'surveyor5', name: 'Surveyor 5', agency: 'NASA', kind: 'lander', note: 'First chemical analysis of lunar soil.', sites: [landed('moon', 1.41, 23.18, '1967-09-11T00:46Z', '1967-12-17T00:00Z')] },
  { id: 'surveyor6', name: 'Surveyor 6', agency: 'NASA', kind: 'lander', note: 'First lift-off from the Moon (a 3 m hop).', sites: [landed('moon', 0.47, -1.43, '1967-11-10T01:01Z', '1967-12-14T00:00Z')] },
  { id: 'surveyor7', name: 'Surveyor 7', agency: 'NASA', kind: 'lander', note: 'Landed near Tycho, in the highlands.', sites: [landed('moon', -41.01, -11.41, '1968-01-10T01:05Z', '1968-02-21T00:00Z')] },
  { id: 'apollo8', name: 'Apollo 8', agency: 'NASA', kind: 'crewed', note: 'First humans to orbit the Moon: 10 orbits over Christmas Eve 1968.', at: orbit('moon', '1968-12-24T09:59Z', '1968-12-25T06:10Z') },
  { id: 'apollo10', name: 'Apollo 10', agency: 'NASA', kind: 'crewed', note: 'Dress rehearsal: the lunar module dropped to 15 km above the surface.', at: orbit('moon', '1969-05-21T20:44Z', '1969-05-24T10:25Z') },
  { id: 'apollo11', name: 'Apollo 11', agency: 'NASA', kind: 'crewed', note: 'First humans on the Moon: Armstrong and Aldrin, 21.6 hours on the surface.',
    at: orbit('moon', '1969-07-19T17:21Z', '1969-07-22T04:55Z'), sites: [landed('moon', 0.674, 23.473, '1969-07-20T20:17Z', '1969-07-21T17:54Z')] },
  { id: 'apollo12', name: 'Apollo 12', agency: 'NASA', kind: 'crewed', note: 'Pinpoint landing next to Surveyor 3; brought parts of it home.',
    at: orbit('moon', '1969-11-18T03:47Z', '1969-11-21T20:49Z'), sites: [landed('moon', -3.012, -23.422, '1969-11-19T06:54Z', '1969-11-20T14:25Z')] },
  { id: 'luna16', name: 'Luna 16', agency: 'USSR', kind: 'lander', note: 'First robotic sample return.', sites: [landed('moon', -0.51, 56.36, '1970-09-20T05:18Z', '1970-09-21T07:43Z')] },
  { id: 'lunokhod1', name: 'Luna 17 / Lunokhod 1', agency: 'USSR', kind: 'rover', note: 'First rover on another world; drove 10.5 km in 10 months.', sites: [landed('moon', 38.24, -35.0, '1970-11-17T03:47Z', '1971-09-14T00:00Z')] },
  { id: 'apollo14', name: 'Apollo 14', agency: 'NASA', kind: 'crewed', note: 'Fra Mauro highlands; Shepard hit two golf balls.',
    at: orbit('moon', '1971-02-04T06:59Z', '1971-02-07T01:39Z'), sites: [landed('moon', -3.645, -17.471, '1971-02-05T09:18Z', '1971-02-06T18:48Z')] },
  { id: 'apollo15', name: 'Apollo 15', agency: 'NASA', kind: 'crewed', note: 'First Lunar Roving Vehicle; Hadley Rille.',
    at: orbit('moon', '1971-07-29T20:05Z', '1971-08-04T21:22Z'), sites: [landed('moon', 26.132, 3.634, '1971-07-30T22:16Z', '1971-08-02T17:11Z')] },
  { id: 'luna20', name: 'Luna 20', agency: 'USSR', kind: 'lander', note: 'Sample return from the highlands.', sites: [landed('moon', 3.79, 56.62, '1972-02-21T19:19Z', '1972-02-22T22:58Z')] },
  { id: 'apollo16', name: 'Apollo 16', agency: 'NASA', kind: 'crewed', note: 'Descartes highlands.',
    at: orbit('moon', '1972-04-19T20:22Z', '1972-04-25T02:15Z'), sites: [landed('moon', -8.973, 15.5, '1972-04-21T02:23Z', '1972-04-24T01:25Z')] },
  { id: 'apollo17', name: 'Apollo 17', agency: 'NASA', kind: 'crewed', note: 'Last crewed landing (so far); the only geologist to walk on the Moon.',
    at: orbit('moon', '1972-12-10T19:47Z', '1972-12-16T23:35Z'), sites: [landed('moon', 20.191, 30.772, '1972-12-11T19:54Z', '1972-12-14T22:54Z')] },
  { id: 'lunokhod2', name: 'Luna 21 / Lunokhod 2', agency: 'USSR', kind: 'rover', note: 'Drove 39 km in four months, a record for 40 years.', sites: [landed('moon', 25.85, 30.45, '1973-01-15T22:35Z', '1973-05-11T00:00Z')] },
  { id: 'luna24', name: 'Luna 24', agency: 'USSR', kind: 'lander', note: 'Last Soviet Moon mission; drilled 2 m and brought samples home.', sites: [landed('moon', 12.71, 62.21, '1976-08-18T06:36Z', '1976-08-19T05:25Z')] },
  { id: 'hiten', name: 'Hiten', agency: 'JAXA', kind: 'impactor', note: 'Japan’s first lunar probe; crashed on purpose at the end.', sites: [impact('moon', -34.3, 55.6, '1993-04-10T18:03Z')] },
  { id: 'clementine', name: 'Clementine', agency: 'NASA/BMDO', kind: 'orbiter', note: 'Mapped the Moon in 11 colors; first hints of polar ice.', at: orbit('moon', '1994-02-19T00:00Z', '1994-05-03T00:00Z') },
  { id: 'lunarprospector', name: 'Lunar Prospector', agency: 'NASA', kind: 'orbiter',
    note: 'Found hydrogen at the poles; crashed into a polar crater to look for water.', at: orbit('moon', '1998-01-16T00:00Z', '1999-07-31T09:52Z'),
    sites: [impact('moon', -87.7, 42.1, '1999-07-31T09:52Z')] },
  { id: 'smart1', name: 'SMART-1', agency: 'ESA', kind: 'orbiter', note: 'Europe’s first Moon mission, driven by an ion engine.', at: orbit('moon', '2004-11-15T00:00Z', '2006-09-03T05:42Z'),
    sites: [impact('moon', -34.26, -46.19, '2006-09-03T05:42Z')] },
  { id: 'kaguya', name: 'Kaguya (SELENE)', agency: 'JAXA', kind: 'orbiter', note: 'Detailed gravity and terrain maps; HD video of Earthrise.', at: orbit('moon', '2007-10-03T00:00Z', '2009-06-10T18:25Z'),
    sites: [impact('moon', -65.5, 80.4, '2009-06-10T18:25Z')] },
  { id: 'change1', name: 'Chang’e 1', agency: 'CNSA', kind: 'orbiter', note: 'China’s first lunar orbiter.', at: orbit('moon', '2007-11-05T00:00Z', '2009-03-01T08:13Z'),
    sites: [impact('moon', -1.5, 52.36, '2009-03-01T08:13Z')] },
  { id: 'chandrayaan1', name: 'Chandrayaan-1', agency: 'ISRO', kind: 'orbiter', note: 'India’s first Moon mission; its NASA instrument found water molecules on the surface.',
    at: orbit('moon', '2008-11-08T00:00Z', '2009-08-28T00:00Z'), sites: [impact('moon', -89.76, -39.4, '2008-11-14T15:01Z', 'Moon Impact Probe')] },
  { id: 'lro', name: 'LRO', agency: 'NASA', kind: 'orbiter', horizons: '-85', note: 'Lunar Reconnaissance Orbiter (2009–): LROC images and LOLA altimetry behind these maps.', at: orbit('moon', '2009-06-23T09:47Z', null) },
  { id: 'lcross', name: 'LCROSS', agency: 'NASA', kind: 'impactor', horizons: '-18', note: 'Crashed a spent rocket stage into Cabeus crater, then flew through the plume and found water.',
    at: [{ body: 'moon', kind: 'flyby', from: '2009-10-06T11:31Z', to: '2009-10-09T11:31Z', closest: '2009-10-09T11:31Z', label: 'Final approach' }], sites: [impact('moon', -84.68, -48.7, '2009-10-09T11:31Z')] },
  { id: 'change2', name: 'Chang’e 2', agency: 'CNSA', kind: 'orbiter', note: 'Mapped the Moon at 7 m, then left for an asteroid flyby.', at: orbit('moon', '2010-10-06T00:00Z', '2011-06-09T00:00Z') },
  { id: 'artemis-p1', name: 'ARTEMIS P1', agency: 'NASA', kind: 'orbiter', note: 'Former THEMIS-B: studies the solar wind and Earth’s magnetic tail from lunar orbit.', at: orbit('moon', '2011-06-27T00:00Z', null) },
  { id: 'artemis-p2', name: 'ARTEMIS P2', agency: 'NASA', kind: 'orbiter', note: 'Former THEMIS-C, twin of P1.', at: orbit('moon', '2011-07-17T00:00Z', null) },
  { id: 'grail', name: 'GRAIL (Ebb & Flow)', agency: 'NASA', kind: 'orbiter', horizons: '-177', note: 'Twin orbiters that mapped the Moon’s gravity; Ebb shown.',
    at: orbit('moon', '2012-01-01T00:00Z', '2012-12-17T22:28Z'), sites: [impact('moon', 75.62, -26.63, '2012-12-17T22:28Z', 'Ebb and Flow')] },
  { id: 'ladee', name: 'LADEE', agency: 'NASA', kind: 'orbiter', horizons: '-12', note: 'Studied the Moon’s thin dust and gas “atmosphere”.',
    at: orbit('moon', '2013-10-06T00:00Z', '2014-04-18T04:30Z'), sites: [impact('moon', 11.84, -93.25, '2014-04-18T04:30Z')] },
  { id: 'change3', name: 'Chang’e 3 / Yutu', agency: 'CNSA', kind: 'rover', note: 'First soft landing on the Moon since 1976.', sites: [landed('moon', 44.12, -19.51, '2013-12-14T13:11Z', null)] },
  { id: 'change4', name: 'Chang’e 4 / Yutu-2', agency: 'CNSA', kind: 'rover', note: 'First landing on the far side; Yutu-2 is still driving.', sites: [landed('moon', -45.44, 177.6, '2019-01-03T02:26Z', null)] },
  { id: 'beresheet', name: 'Beresheet', agency: 'SpaceIL', kind: 'lander', note: 'First private lander attempt; crashed after an engine fault.', sites: [impact('moon', 32.6, 19.3, '2019-04-11T19:23Z')] },
  { id: 'chandrayaan2', name: 'Chandrayaan-2', agency: 'ISRO', kind: 'orbiter', horizons: '-152', note: 'Orbiter (2019–) with high-resolution and radar mapping; its Vikram lander crashed.',
    at: orbit('moon', '2019-08-20T03:32Z', null), sites: [impact('moon', -70.88, 22.78, '2019-09-06T20:23Z', 'Vikram lander')] },
  { id: 'change5', name: 'Chang’e 5', agency: 'CNSA', kind: 'lander', note: 'Brought back 1.7 kg of young volcanic rock.', at: orbit('moon', '2020-11-28T00:00Z', '2020-12-13T00:00Z'),
    sites: [landed('moon', 43.06, -51.92, '2020-12-01T15:11Z', '2020-12-03T15:10Z')] },
  { id: 'capstone', name: 'CAPSTONE', agency: 'NASA', kind: 'orbiter', horizons: '-1176', note: 'CubeSat testing the near-rectilinear halo orbit planned for the Gateway station.', at: orbit('moon', '2022-11-14T00:00Z', null) },
  { id: 'artemis1', name: 'Artemis I (Orion)', agency: 'NASA', kind: 'orbiter', horizons: '-1023', note: 'Uncrewed test of Orion: two close flybys and a distant retrograde orbit.',
    at: orbit('moon', '2022-11-20T00:00Z', '2022-12-06T00:00Z') },
  { id: 'danuri', name: 'Danuri', agency: 'KARI', kind: 'orbiter', horizons: '-155', note: 'Korea Pathfinder Lunar Orbiter (2022–).', at: orbit('moon', '2022-12-16T00:00Z', null) },
  { id: 'hakuto1', name: 'Hakuto-R M1', agency: 'ispace', kind: 'lander', note: 'Crashed after misjudging its altitude.', sites: [impact('moon', 47.58, 44.09, '2023-04-25T16:43Z')] },
  { id: 'luna25', name: 'Luna 25', agency: 'Roscosmos', kind: 'lander', note: 'Crashed during a pre-landing burn.', sites: [impact('moon', -57.86, 61.36, '2023-08-19T11:57Z')] },
  { id: 'chandrayaan3', name: 'Chandrayaan-3', agency: 'ISRO', kind: 'lander', horizons: '-158', note: 'First landing near the south pole; the Pragyan rover drove 100 m.',
    at: orbit('moon', '2023-08-05T14:00Z', '2023-08-23T12:30Z', 'Lander in orbit'), sites: [landed('moon', -69.37, 32.32, '2023-08-23T12:33Z', '2023-09-03T00:00Z')] },
  { id: 'slim', name: 'SLIM', agency: 'JAXA', kind: 'lander', horizons: '-240', note: 'Landed within 100 m of its target, upside down, and still worked.',
    at: orbit('moon', '2023-12-25T00:00Z', '2024-01-19T15:20Z'), sites: [landed('moon', -13.32, 25.25, '2024-01-19T15:20Z', '2024-08-23T00:00Z')] },
  { id: 'im1', name: 'IM-1 Odysseus', agency: 'Intuitive Machines', kind: 'lander', note: 'First commercial landing; tipped on its side.', sites: [landed('moon', -80.13, 1.44, '2024-02-22T23:23Z', '2024-02-29T00:00Z')] },
  { id: 'change6', name: 'Chang’e 6', agency: 'CNSA', kind: 'lander', note: 'First samples from the far side.', at: orbit('moon', '2024-05-08T00:00Z', '2024-06-20T00:00Z'),
    sites: [landed('moon', -41.64, -153.99, '2024-06-01T22:23Z', '2024-06-03T23:38Z')] },
  { id: 'blueghost1', name: 'Blue Ghost M1', agency: 'Firefly', kind: 'lander', note: 'First fully successful commercial landing; worked through a lunar day.', sites: [landed('moon', 18.56, 61.81, '2025-03-02T08:34Z', '2025-03-16T00:00Z')] },
  { id: 'im2', name: 'IM-2 Athena', agency: 'Intuitive Machines', kind: 'lander', note: 'Landed near the south pole but fell over.', sites: [landed('moon', -84.79, 29.2, '2025-03-06T17:28Z', '2025-03-07T00:00Z')] },
  { id: 'hakuto2', name: 'Hakuto-R M2 Resilience', agency: 'ispace', kind: 'lander', note: 'Crashed in Mare Frigoris.', sites: [impact('moon', 60.5, -4.6, '2025-06-05T19:17Z')] },
  { id: 'artemis2', name: 'Artemis II (Orion)', agency: 'NASA', kind: 'crewed', horizons: '-1024', note: 'First crewed flight around the Moon since 1972.', at: flyby('moon', '2026-04-06T23:00Z', 'Crewed lunar flyby') },

  // ------------------------------------------------------------------ Mars
  { id: 'mariner4', name: 'Mariner 4', agency: 'NASA', kind: 'flyby', note: 'First close-up photos of Mars: craters, not canals.', at: flyby(MARS_SYS, '1965-07-15T01:00Z') },
  { id: 'mariner6', name: 'Mariner 6 & 7', agency: 'NASA', kind: 'flyby', note: 'Twin flybys that photographed the equator and south pole.', at: [...flyby(MARS_SYS, '1969-07-31T05:19Z', 'Mariner 6'), ...flyby(MARS_SYS, '1969-08-05T05:00Z', 'Mariner 7')] },
  { id: 'mariner9', name: 'Mariner 9', agency: 'NASA', kind: 'orbiter', note: 'First spacecraft to orbit another planet; waited out a global dust storm, then mapped Olympus Mons and Valles Marineris.', at: orbit(MARS_SYS, '1971-11-14T00:18Z', '1972-10-27T00:00Z') },
  { id: 'mars3', name: 'Mars 2 & 3', agency: 'USSR', kind: 'lander', note: 'Orbiters with landers: Mars 2 crashed, Mars 3 landed and fell silent after 20 seconds.', at: orbit(MARS_SYS, '1971-11-27T00:00Z', '1972-08-22T00:00Z'),
    sites: [impact('mars', -45, 47, '1971-11-27T00:00Z', 'Mars 2 lander'), landed('mars', -45, -158, '1971-12-02T13:50Z', '1971-12-02T13:52Z', 'Mars 3 lander')] },
  { id: 'viking1', name: 'Viking 1', agency: 'NASA', kind: 'lander', note: 'First successful Mars landing; lander worked for six years. No trajectory in JPL Horizons.',
    at: orbit(MARS_SYS, '1976-06-19T00:00Z', '1980-08-17T00:00Z'), sites: [landed('mars', 22.27, -47.95, '1976-07-20T11:53Z', '1982-11-11T00:00Z')] },
  { id: 'viking2', name: 'Viking 2', agency: 'NASA', kind: 'lander', note: 'Landed in Utopia Planitia; photographed frost.',
    at: orbit(MARS_SYS, '1976-08-07T00:00Z', '1978-07-25T00:00Z'), sites: [landed('mars', 47.64, 134.29, '1976-09-03T22:58Z', '1980-04-11T00:00Z')] },
  { id: 'phobos2', name: 'Phobos 2', agency: 'USSR', kind: 'orbiter', note: 'Reached Mars orbit and imaged Phobos, but was lost before its planned Phobos landers.', at: orbit(MARS_SYS, '1989-01-29T00:00Z', '1989-03-27T00:00Z') },
  { id: 'pathfinder', name: 'Mars Pathfinder', agency: 'NASA', kind: 'rover', horizons: '-530', note: 'Airbag landing; Sojourner was the first Mars rover.', sites: [landed('mars', 19.13, -33.22, '1997-07-04T16:57Z', '1997-09-27T10:23Z')] },
  { id: 'mgs', name: 'Mars Global Surveyor', agency: 'NASA', kind: 'orbiter', note: 'Mapped Mars’s height (MOLA) and found gullies. No trajectory in JPL Horizons.', at: orbit(MARS_SYS, '1997-09-12T01:17Z', '2006-11-02T00:00Z') },
  { id: 'mco', name: 'Mars Climate Orbiter', agency: 'NASA', kind: 'orbiter', note: 'Lost on arrival: one team used pound-seconds, the other newton-seconds.', at: flyby('mars', '1999-09-23T09:00Z', 'Lost on arrival') },
  { id: 'mpl', name: 'Mars Polar Lander', agency: 'NASA', kind: 'lander', note: 'Lost during landing near the south pole, probably after cutting its engine too early.', at: flyby('mars', '1999-12-03T20:00Z', 'Lost during landing') },
  { id: 'odyssey', name: 'Mars Odyssey', agency: 'NASA', kind: 'orbiter', horizons: '-53', note: 'Longest-working Mars spacecraft (2001–): THEMIS infrared mapping.', at: orbit(MARS_SYS, '2001-10-24T02:18Z', null) },
  { id: 'nozomi', name: 'Nozomi', agency: 'JAXA', kind: 'flyby', note: 'Japan’s Mars orbiter; failed to enter orbit and flew past.', at: flyby('mars', '2003-12-14T00:00Z') },
  { id: 'mex', name: 'Mars Express', agency: 'ESA', kind: 'orbiter', horizons: '-41', note: 'HRSC stereo color mosaics (2003–); the closest passes of Phobos. Its Beagle 2 lander went silent; it was found in 2015 with its panels half open.',
    at: orbit(MARS_SYS, '2003-12-25T03:00Z', null), sites: [landed('mars', 11.53, 90.43, '2003-12-25T02:54Z', '2003-12-25T03:00Z', 'Beagle 2')] },
  { id: 'spirit', name: 'Spirit', agency: 'NASA', kind: 'rover', horizons: '-254', note: 'Drove 7.7 km in Gusev crater; got stuck in soft sand in 2009.', sites: [landed('mars', -14.57, 175.47, '2004-01-04T04:35Z', '2010-03-22T00:00Z')] },
  { id: 'opportunity', name: 'Opportunity', agency: 'NASA', kind: 'rover', horizons: '-253', note: 'Planned for 90 days, drove 45 km over 14 years until a dust storm.', sites: [landed('mars', -1.95, -5.53, '2004-01-25T05:05Z', '2018-06-10T00:00Z')] },
  { id: 'mro', name: 'MRO', agency: 'NASA', kind: 'orbiter', horizons: '-74', note: 'Mars Reconnaissance Orbiter (2006–): HiRISE and CTX imagery, ~300 km up.', at: orbit(MARS_SYS, '2006-03-10T21:24Z', null) },
  { id: 'rosetta', name: 'Rosetta', agency: 'ESA', kind: 'flyby', horizons: '-226', note: 'Gravity assist on the way to comet 67P; passed 250 km above Mars.', at: flyby(MARS_SYS, '2007-02-25T01:54Z') },
  { id: 'phoenix', name: 'Phoenix', agency: 'NASA', kind: 'lander', horizons: '-84', note: 'Dug up water ice in the arctic plains.', sites: [landed('mars', 68.22, -125.75, '2008-05-25T23:38Z', '2008-11-02T00:00Z')] },
  { id: 'dawn', name: 'Dawn', agency: 'NASA', kind: 'orbiter', horizons: '-203', note: 'Only spacecraft to orbit two worlds beyond Earth: Vesta, then Ceres.',
    at: [...flyby(MARS_SYS, '2009-02-18T00:30Z', 'Mars flyby'), ...orbit('vesta', '2011-07-16T04:47Z', '2012-09-05T06:26Z'), ...orbit('ceres', '2015-03-06T12:29Z', '2018-10-31T00:00Z')] },
  { id: 'curiosity', name: 'Curiosity', agency: 'NASA', kind: 'rover', horizons: '-76', note: 'Mars Science Laboratory: climbing Mount Sharp in Gale crater since 2012.',
    sites: [landed('mars', -4.59, 137.44, '2012-08-06T05:17Z', null)], traverse: 'MSL' },
  { id: 'maven', name: 'MAVEN', agency: 'NASA', kind: 'orbiter', horizons: '-202', note: 'Upper-atmosphere orbiter (2014–); how Mars lost its air. Contact was lost in Dec 2025.', at: orbit(MARS_SYS, '2014-09-22T02:24Z', null) },
  { id: 'mom', name: 'Mangalyaan', agency: 'ISRO', kind: 'orbiter', horizons: '-3', note: 'Mars Orbiter Mission: India’s first interplanetary probe, reached orbit on its first try.', at: orbit(MARS_SYS, '2014-09-24T02:00Z', '2022-04-01T00:00Z') },
  { id: 'tgo', name: 'TGO', agency: 'ESA/Roscosmos', kind: 'orbiter', horizons: '-143', note: 'ExoMars Trace Gas Orbiter (2016–): CaSSIS color imaging. Its Schiaparelli lander crashed.',
    at: orbit(MARS_SYS, '2016-10-19T15:24Z', null), sites: [impact('mars', -2.07, -6.21, '2016-10-19T14:58Z', 'Schiaparelli')] },
  { id: 'insight', name: 'InSight', agency: 'NASA', kind: 'lander', horizons: '-189', note: 'Listened to 1,300 marsquakes and measured the core.', sites: [landed('mars', 4.5, 135.62, '2018-11-26T19:52Z', '2022-12-15T00:00Z')] },
  { id: 'marco', name: 'MarCO A & B', agency: 'NASA', kind: 'flyby', horizons: '-65', note: 'First interplanetary CubeSats; relayed InSight’s landing live. MarCO-A shown.', at: flyby('mars', '2018-11-26T19:52Z') },
  { id: 'hope', name: 'Hope', agency: 'UAE', kind: 'orbiter', horizons: '-62', note: 'Emirates Mars Mission (2021–): whole-planet weather views from high orbit.', at: orbit(MARS_SYS, '2021-02-09T15:57Z', null) },
  { id: 'tianwen1', name: 'Tianwen-1', agency: 'CNSA', kind: 'orbiter', note: 'Orbiter, lander and rover in one mission; the Zhurong rover drove 1.9 km.',
    at: orbit(MARS_SYS, '2021-02-10T11:52Z', null), sites: [landed('mars', 25.07, 109.93, '2021-05-14T23:18Z', '2022-05-20T00:00Z', 'Zhurong')] },
  { id: 'perseverance', name: 'Perseverance', agency: 'NASA', kind: 'rover', horizons: '-168', note: 'Collecting samples in Jezero crater; carried the Ingenuity helicopter (72 flights, 2021–2024).',
    sites: [landed('mars', 18.44, 77.45, '2021-02-18T20:55Z', null)], traverse: 'M20' },
  { id: 'clipper-mars', name: 'Europa Clipper', agency: 'NASA', kind: 'flyby', horizons: '-159', note: 'Gravity assist on the way to Jupiter.', at: flyby(MARS_SYS, '2025-03-01T17:57Z', 'Mars flyby') },
  { id: 'hera', name: 'Hera', agency: 'ESA', kind: 'flyby', horizons: '-91', note: 'Flew past Mars and imaged Deimos on the way to asteroid Didymos.', at: flyby(MARS_SYS, '2025-03-12T12:50Z') },
  { id: 'psyche', name: 'Psyche', agency: 'NASA', kind: 'flyby', horizons: '-255', note: 'Gravity assist on the way to the metal asteroid Psyche.', at: flyby(MARS_SYS, '2026-05-15T19:30Z') },

  // ------------------------------------------------------------------ Jupiter’s moons
  { id: 'pioneer10', name: 'Pioneer 10', agency: 'NASA', kind: 'flyby', horizons: '-23', note: 'First spacecraft through the asteroid belt and past Jupiter.', at: flyby(JUPITER, '1973-12-04T02:26Z') },
  { id: 'pioneer11', name: 'Pioneer 11', agency: 'NASA', kind: 'flyby', horizons: '-24', note: 'Swung past Jupiter, then made the first Saturn flyby.', at: [...flyby(JUPITER, '1974-12-03T05:22Z'), ...flyby(SATURN, '1979-09-01T16:31Z')] },
  { id: 'voyager1', name: 'Voyager 1', agency: 'NASA', kind: 'flyby', horizons: '-31', note: 'Discovered Io’s volcanoes; flew close to Titan, then left the planets behind.',
    at: [...flyby(JUPITER, '1979-03-05T12:05Z'), ...flyby(SATURN, '1980-11-12T23:46Z')] },
  { id: 'voyager2', name: 'Voyager 2', agency: 'NASA', kind: 'flyby', horizons: '-32', note: 'The only spacecraft to visit all four giant planets.',
    at: [...flyby(JUPITER, '1979-07-09T22:29Z'), ...flyby(SATURN, '1981-08-26T03:24Z'),
      ...flyby('uranus', '1986-01-24T17:59Z', 'The only visit to Uranus'), ...flyby(['neptune', 'triton'], '1989-08-25T03:56Z', 'The only visit to Neptune')] },
  { id: 'ulysses', name: 'Ulysses', agency: 'ESA/NASA', kind: 'flyby', horizons: '-55', note: 'Used Jupiter to swing out of the planets’ plane and over the Sun’s poles.', at: flyby(JUPITER, '1992-02-08T12:00Z') },
  { id: 'newhorizons', name: 'New Horizons', agency: 'NASA', kind: 'flyby', horizons: '-98', note: 'Flew past Jupiter in 2007 and Pluto and Charon in July 2015; now in the Kuiper belt.',
    at: [...flyby(JUPITER, '2007-02-28T05:43Z', 'Jupiter flyby'), ...flyby(['pluto', 'charon'], '2015-07-14T11:49Z', 'Pluto flyby'),
      ...cruise(['pluto', 'charon'], '2015-01-15T00:00Z', '2015-07-11T11:49Z', 'Approach'), ...cruise(['pluto', 'charon'], '2015-07-17T11:49Z', null, 'Into the Kuiper belt')] },
  { id: 'juno', name: 'Juno', agency: 'NASA', kind: 'orbiter', horizons: '-61', note: 'Jupiter orbiter (2016–): JunoCam, microwave and gravity maps; close flybys of Ganymede, Europa and Io.',
    at: orbit(JUPITER, '2016-07-05T03:53Z', null) },
  { id: 'juice', name: 'JUICE', agency: 'ESA', kind: 'orbiter', horizons: '-28', note: 'In cruise: arrives in 2031, then orbits Ganymede.', at: cruise(JUPITER, '2023-04-14T12:14Z', null, 'En route') },
  { id: 'clipper', name: 'Europa Clipper', agency: 'NASA', kind: 'orbiter', horizons: '-159', note: 'In cruise: arrives at Jupiter in 2030 for ~50 Europa flybys.', at: cruise(JUPITER, '2024-10-14T16:06Z', null, 'En route') },

  // ------------------------------------------------------------------ Saturn and its moons
  { id: 'huygens', name: 'Huygens', agency: 'ESA', kind: 'probe', horizons: '-150', note: 'Parachuted through Titan’s haze and landed on damp, pebbly ground: the most distant landing ever.',
    at: descent('titan', '2005-01-14T09:06Z', '2005-01-14T11:38Z'), sites: [landed('titan', -10.57, 167.67, '2005-01-14T11:38Z', '2005-01-14T12:50Z')] },
];

/** Notable moments to jump to, per world (closest approaches beyond the flyby windows above). */
export const MOMENTS = {
  moon: [['1969-07-20T20:17Z', 'Apollo 11 lands'], ['2022-11-21T13:00Z', 'Artemis I: 130 km above the far side'], ['2026-04-06T23:00Z', 'Artemis II: crew passes the far side']],
  mars: [['2012-08-06T05:17Z', 'Curiosity lands'], ['2021-02-18T20:55Z', 'Perseverance lands']],
  jupiter: [['1994-07-16T20:13Z', 'Comet Shoemaker–Levy 9 starts hitting Jupiter'], ['1995-12-07T23:00Z', 'Galileo probe falls through the clouds'], ['2016-08-27T12:51Z', 'Juno’s first close pass: 4,200 km over the clouds']],
  saturn: [['2004-07-01T03:00Z', 'Cassini goes into orbit'], ['2010-12-05T09:00Z', 'A storm breaks out that will circle the planet'], ['2017-04-26T09:00Z', 'Cassini’s first dive between the planet and the rings'], ['2017-09-15T10:00Z', 'Cassini’s last hour']],
  uranus: [['1986-01-24T18:00Z', 'Voyager 2 passes 81,500 km over the clouds']],
  neptune: [['1989-08-25T04:00Z', 'Voyager 2 passes 4,900 km over the north']],
  triton: [['1989-08-25T09:10Z', 'Voyager 2 passes 40,000 km from Triton']],
  phoebe: [['2004-06-11T19:33Z', 'Cassini: 2,070 km over Phoebe, on its way in']],
  deimos: [['2025-03-12T12:07Z', 'Hera: 1,000 km from Deimos']],
  io: [['1979-03-05T15:14Z', 'Voyager 1 passes Io (21,000 km)'], ['1999-10-11T04:33Z', 'Galileo I24: 611 km over Io'], ['2023-12-30T08:35Z', 'Juno: 1,500 km over Io']],
  europa: [['1997-12-16T12:03Z', 'Galileo E12: 196 km over Europa'], ['2022-09-29T09:36Z', 'Juno: 352 km over Europa']],
  ganymede: [['1996-06-27T06:29Z', 'Galileo G1: first close Ganymede pass'], ['2021-06-07T16:56Z', 'Juno: 1,038 km over Ganymede']],
  callisto: [['2001-05-25T11:23Z', 'Galileo C30: 138 km over Callisto']],
  titan: [['1980-11-12T05:41Z', 'Voyager 1 passes Titan (6,500 km)'], ['2005-01-14T11:38Z', 'Huygens lands']],
  enceladus: [['2008-10-09T19:06Z', 'Cassini E5: 25 km through the plumes'], ['2015-10-28T15:22Z', 'Cassini E21: 49 km over the south pole']],
  mimas: [['2010-02-13T22:30Z', 'Cassini: 9,500 km from Mimas']],
  iapetus: [['2007-09-10T14:16Z', 'Cassini: 1,620 km over Iapetus']],
  rhea: [['2010-03-02T17:40Z', 'Cassini: 100 km over Rhea']],
  dione: [['2015-08-17T18:33Z', 'Cassini: last Dione flyby, 474 km']],
  tethys: [['2005-09-24T02:15Z', 'Cassini: 1,500 km over Tethys']],
  phobos: [['2010-03-03T21:55Z', 'Mars Express: 67 km from Phobos'], ['2013-12-29T07:20Z', 'Mars Express: 45 km from Phobos']],
  pluto: [['2015-07-14T11:49Z', 'New Horizons: 12,500 km over Pluto']],
  charon: [['2015-07-14T12:03Z', 'New Horizons: 29,000 km from Charon']],
};

/** A period (orbit, flyby…) or surface stay as [from, to] in ms; `to` is Infinity while it lasts. */
const span = (from, to) => [Date.parse(from), to == null ? Infinity : Date.parse(to)];

/** Missions with a period near `body` that includes time t (orbiting, flying past, descending). */
export function presentAt(body, t) {
  const out = [];
  for (const m of MISSIONS) {
    const p = (m.at ?? []).find((a) => { if (a.body !== body) return false; const [f, e] = span(a.from, a.to); return t >= f && t <= e; });
    if (p) out.push({ mission: m, period: p });
  }
  return out;
}

/** Landing and impact sites on `body` reached by time t (still there afterwards: hardware stays). */
export function sitesAt(body, t) {
  const out = [];
  for (const m of MISSIONS) for (const s of m.sites ?? []) {
    if (s.body !== body) continue;
    const [f, e] = span(s.at, s.end);
    if (t >= f) out.push({ mission: m, site: s, active: s.kind === 'landed' && t <= e });
  }
  return out;
}

/** Every mission that ever visited `body`, oldest first, with its first and last date there. */
export function missionsFor(body) {
  const out = [];
  for (const m of MISSIONS) {
    const spans = [...(m.at ?? []).filter((a) => a.body === body).map((a) => span(a.from, a.to)),
      ...(m.sites ?? []).filter((s) => s.body === body).map((s) => span(s.at, s.end))];
    if (!spans.length) continue;
    out.push({ mission: m, from: Math.min(...spans.map((s) => s[0])), to: Math.max(...spans.map((s) => s[1])) });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Sol → time for rovers with a traverse (sol 0 starts at local midnight before landing). */
export const SOL_MS = 88775244;
export const SOL0 = { MSL: Date.parse('2012-08-05T13:53:13Z'), M20: Date.parse('2021-02-18T04:35:31Z') };
