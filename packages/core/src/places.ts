import type {
  MigrationCorridor,
  Place,
  PlacePrecision,
  PrivateEvent,
  PrivatePerson,
  PublicPerson,
  Relationship,
} from "./schema";

export function calibrateUncertaintyKm(precision: PlacePrecision): number {
  return { exact: 0.25, city: 8, county: 35, region: 140, country: 450 }[precision];
}

// Approximate centroids, never building coordinates. Prefer the most specific
// recognized component, retaining the raw label on the originating event.
const states = [
  "AL Alabama 32.8 -86.8",
  "AK Alaska 64 -152",
  "AZ Arizona 34 -111",
  "AR Arkansas 35 -92",
  "CA California 37 -119",
  "CO Colorado 39 -105.5",
  "CT Connecticut 41.6 -72.7",
  "DE Delaware 39 -75.5",
  "FL Florida 28 -81.7",
  "GA Georgia 32.7 -83.5",
  "HI Hawaii 20.8 -157",
  "ID Idaho 44 -114",
  "IL Illinois 40 -89",
  "IN Indiana 40 -86",
  "IA Iowa 42 -93",
  "KS Kansas 38.5 -98",
  "KY Kentucky 37.5 -85",
  "LA Louisiana 31 -92",
  "ME Maine 45 -69",
  "MD Maryland 39 -76.7",
  "MA Massachusetts 42.3 -71.8",
  "MI Michigan 44 -85",
  "MN Minnesota 46 -94",
  "MS Mississippi 33 -90",
  "MO Missouri 38.5 -92.5",
  "MT Montana 47 -110",
  "NE Nebraska 41.5 -99.8",
  "NV Nevada 39 -117",
  "NH New Hampshire 43.7 -71.6",
  "NJ New_Jersey 40.1 -74.6",
  "NM New_Mexico 34.5 -106",
  "NY New_York 43 -75",
  "NC North_Carolina 35.5 -79",
  "ND North_Dakota 47.5 -100.5",
  "OH Ohio 40.3 -82.8",
  "OK Oklahoma 35.5 -97.5",
  "OR Oregon 44 -120.6",
  "PA Pennsylvania 40.9 -77.7",
  "RI Rhode_Island 41.7 -71.5",
  "SC South_Carolina 33.8 -81",
  "SD South_Dakota 44.5 -100",
  "TN Tennessee 35.8 -86",
  "TX Texas 31 -99",
  "UT Utah 39.3 -111.7",
  "VT Vermont 44 -72.7",
  "VA Virginia 37.5 -78.8",
  "WA Washington 47.4 -120.5",
  "WV West_Virginia 38.6 -80.6",
  "WI Wisconsin 44.5 -89.6",
  "WY Wyoming 43 -107.5",
  "DC District_of_Columbia 38.9 -77",
];
const locations = [
  "MO|St. Louis|38.63|-90.2|St. Louis County;Kansas City|39.1|-94.58|Jackson County;Springfield|37.21|-93.29|Greene County;Columbia|38.95|-92.33|Boone County;Cape Girardeau|37.31|-89.52|Cape Girardeau County;St. Charles|38.79|-90.5|St. Charles County",
  "AL|Birmingham|33.52|-86.8|Jefferson County;Mobile|30.69|-88.04|Mobile County;Montgomery|32.37|-86.3|Montgomery County;Huntsville|34.73|-86.59|Madison County;Tuscaloosa|33.21|-87.57|Tuscaloosa County;Dothan|31.22|-85.39|Houston County;Bay Minette|30.88|-87.77|Baldwin County",
  "FL|Miami|25.76|-80.19|Miami-Dade County;Tampa|27.95|-82.46|Hillsborough County;Pensacola|30.42|-87.22|Escambia County;Orlando|28.54|-81.38|Orange County;Jacksonville|30.33|-81.66|Duval County;St. Petersburg|27.77|-82.64|Pinellas County;Fort Lauderdale|26.12|-80.14|Broward County;West Palm Beach|26.71|-80.05|Palm Beach County",
  "IL|Chicago|41.88|-87.63|Cook County;Springfield|39.8|-89.64|Sangamon County;Peoria|40.69|-89.59|Peoria County;Belleville|38.52|-89.98|St. Clair County;Rockford|42.27|-89.09|Winnebago County",
  "NJ|Newark|40.74|-74.17|Essex County;Jersey City|40.72|-74.04|Hudson County;Trenton|40.22|-74.74|Mercer County;Camden|39.93|-75.12|Camden County;Paterson|40.92|-74.17|Passaic County;Hackensack|40.89|-74.04|Bergen County;New Brunswick|40.49|-74.45|Middlesex County",
  "PA|Philadelphia|39.95|-75.16|Philadelphia County;Pittsburgh|40.44|-80|Allegheny County;Lancaster|40.04|-76.31|Lancaster County;Reading|40.34|-75.93|Berks County;West Chester|39.96|-75.61|Chester County;Doylestown|40.31|-75.13|Bucks County",
  "VA|Richmond|37.54|-77.44|Henrico County;Norfolk|36.85|-76.29|Norfolk County;Fairfax|38.85|-77.31|Fairfax County;Williamsburg|37.27|-76.71|James City County;Charlottesville|38.03|-78.48|Albemarle County;Staunton|38.15|-79.07|Augusta County",
  "NC|Raleigh|35.78|-78.64|Wake County;Charlotte|35.23|-80.84|Mecklenburg County;Salisbury|35.67|-80.47|Rowan County;Asheville|35.6|-82.55|Buncombe County;Greensboro|36.07|-79.79|Guilford County",
  "OH|Cleveland|41.5|-81.69|Cuyahoga County;Columbus|39.96|-83|Franklin County;Cincinnati|39.1|-84.51|Hamilton County;Dayton|39.76|-84.19|Montgomery County;Toledo|41.65|-83.54|Lucas County",
  "WI|Milwaukee|43.04|-87.91|Milwaukee County;Madison|43.07|-89.4|Dane County;Green Bay|44.51|-88.02|Brown County;Kenosha|42.58|-87.82|Kenosha County",
  "KY|Louisville|38.25|-85.76|Jefferson County;Lexington|38.04|-84.5|Fayette County;Covington|39.08|-84.51|Kenton County;Bowling Green|36.99|-86.44|Warren County",
  "MD|Baltimore|39.29|-76.61|Baltimore County;Annapolis|38.98|-76.49|Anne Arundel County;Frederick|39.41|-77.41|Frederick County;Rockville|39.08|-77.15|Montgomery County",
  "NY|New York City|40.71|-74.01|New York County;Brooklyn|40.68|-73.94|Kings County;Albany|42.65|-73.75|Albany County",
  "MA|Boston|42.36|-71.06|Suffolk County;Plymouth|41.96|-70.67|Plymouth County",
];
function key(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}|\./gu, "")
    .toLowerCase()
    .trim()
    .replace(/^saint /, "st ")
    .replace(/ co$/, " county");
}
const names = new Map<string, Partial<Place>[]>();
function add(
  name: string,
  country: string,
  precision: PlacePrecision,
  lat: number,
  lng: number,
  region?: string,
  county?: string,
  aliases: string[] = [],
) {
  const item = {
    canonicalName: [...new Set([name, region, country].filter(Boolean))].join(", "),
    country,
    precision,
    lat,
    lng,
    region,
    county,
    locality: precision === "city" ? name : undefined,
    uncertaintyRadiusKm: calibrateUncertaintyKm(precision),
  };
  for (const alias of [name, ...aliases]) {
    const k = key(alias);
    names.set(k, [...(names.get(k) ?? []), item]);
  }
}
add("USA", "USA", "country", 39.8, -98.6, undefined, undefined, [
  "US",
  "United States",
  "United States of America",
]);
for (const state of states) {
  const [abbr, label, lat, lng] = state.split(" ");
  const region = label!.replaceAll("_", " ");
  add(region, "USA", "region", Number(lat), Number(lng), region, undefined, [abbr!]);
}
for (const row of locations) {
  const region = names.get(key(row.slice(0, 2)))![0]!.region;
  for (const entry of row.slice(3).split(";")) {
    const [name, lat, lng, county] = entry.split("|");
    add(name!, "USA", "city", Number(lat), Number(lng), region, county);
    add(county!, "USA", "county", Number(lat), Number(lng), region, county);
  }
}
for (const [country, lat, lng, aliases, locations] of [
  [
    "Netherlands",
    52.2,
    5.4,
    ["Holland", "The Netherlands", "Nederland"],
    [
      ["Amsterdam", 52.37, 4.9, "North Holland"],
      ["Utrecht", 52.09, 5.12, "Utrecht"],
      ["Leeuwarden", 53.2, 5.8, "Friesland"],
      ["Beulake", 52.7, 6.03, "Overijssel"],
      ["Overijssel", 52.44, 6.5],
      ["Friesland", 53.1, 5.8],
      ["Rotterdam", 51.92, 4.48, "South Holland"],
    ],
  ],
  [
    "England",
    52.5,
    -1.4,
    ["UK", "United Kingdom"],
    [
      ["Sherborne", 50.95, -2.52, "Dorset"],
      ["Dorchester", 50.71, -2.44, "Dorset"],
      ["Dorset", 50.8, -2.4],
      ["Ipswich", 52.06, 1.16, "Suffolk"],
      ["Suffolk", 52.2, 1.1],
      ["London", 51.51, -0.13, "Greater London"],
      ["Liverpool", 53.41, -2.98, "Lancashire"],
    ],
  ],
  [
    "Italy",
    42.8,
    12.7,
    ["Italia"],
    [
      ["Campagna", 40.66, 15.11, "Campania"],
      ["Salerno", 40.68, 14.76, "Campania"],
      ["Calabria", 39, 16.5],
      ["Lecce", 40.35, 18.17, "Puglia"],
      ["Naples", 40.85, 14.27, "Campania"],
      ["Campania", 41, 14.5],
    ],
  ],
  [
    "Germany",
    51,
    10.4,
    ["Deutschland"],
    [
      ["Berlin", 52.52, 13.41, "Berlin"],
      ["Heidelberg", 49.41, 8.69, "Baden"],
      ["Baden", 48.5, 8.2],
      ["Schönau", 49.44, 8.81, "Baden"],
      ["Palatinate", 49.4, 7.9],
      ["Hamburg", 53.55, 9.99, "Hamburg"],
    ],
  ],
  [
    "Ireland",
    53.4,
    -8,
    ["Éire"],
    [
      ["Galway", 53.27, -9.05, "Galway"],
      ["County Galway", 53.34, -8.76],
      ["Ulster", 54.7, -7],
      ["Dublin", 53.35, -6.26, "Dublin"],
      ["Cork", 51.9, -8.47, "Cork"],
    ],
  ],
] as const) {
  add(country, country, "country", lat, lng, undefined, undefined, [...aliases]);
  for (const [name, y, x, region] of locations)
    add(name, country, region ? "city" : "region", y, x, region ?? name);
}

export function lookupOfflinePlace(rawPlace: string): Partial<Place> | null {
  const parts = rawPlace.split(/[,;]+/).map(key);
  let match: Partial<Place> | undefined;
  const rank = { exact: 0, city: 1, county: 2, region: 3, country: 4 };
  for (const part of parts.reverse()) {
    const records = names
      .get(part)
      ?.filter(
        (p) =>
          !match || (p.country === match.country && (!match.region || p.region === match.region)),
      );
    if (records?.length !== 1) continue;
    const p = records[0]!;
    if (!match || rank[p.precision!] <= rank[match.precision!]) match = p;
  }
  return match ? { ...match } : null;
}

type Person = PrivatePerson | PublicPerson;
export function computeMigrationCorridors(
  people: Person[],
  events: PrivateEvent[],
  places: Place[],
  relationships?: Relationship[],
): MigrationCorridor[] {
  const locations = new Map(places.map((p) => [p.id, p]));
  const byId = new Set(people.map((p) => p.id));
  const tracks = new Map<string, { place: Place; year: number }[]>();
  const corridors = new Map<string, MigrationCorridor>();
  function mark(id: string, placeId?: string, year?: number) {
    const place = placeId && locations.get(placeId);
    if (!byId.has(id) || !place || place.lat == null || place.lng == null || year == null) return;
    if (!tracks.has(id)) tracks.set(id, []);
    tracks.get(id)!.push({ place, year });
  }
  function link(from: Place, to: Place, id: string, year: number) {
    if (from.id === to.id || (from.lat === to.lat && from.lng === to.lng)) return;
    const key = JSON.stringify([from.id, to.id]);
    let entry = corridors.get(key);
    if (!entry) {
      entry = {
        id: "corridor_" + corridors.size,
        fromPlaceId: from.id,
        toPlaceId: to.id,
        fromLabel: from.canonicalName,
        toLabel: to.canonicalName,
        fromCountry: from.country,
        toCountry: to.country,
        fromCoords: [from.lng!, from.lat!],
        toCoords: [to.lng!, to.lat!],
        personIds: [],
        count: 0,
      };
      corridors.set(key, entry);
    }
    if (!entry.personIds.includes(id)) entry.personIds.push(id);
    entry.count = entry.personIds.length;
    entry.earliestYear = Math.min(entry.earliestYear ?? year, year);
    entry.latestYear = Math.max(entry.latestYear ?? year, year);
  }
  const yearOf = (date?: PrivateEvent["date"]) =>
    date?.sortYear ?? date?.latestYear ?? date?.earliestYear;
  for (const person of people) mark(person.id, person.birthPlaceId, yearOf(person.birth));
  for (const event of events)
    for (const id of event.personIds) mark(id, event.placeId, yearOf(event.date));
  for (const person of people) {
    mark(person.id, person.deathPlaceId, yearOf(person.death));
    const track = tracks.get(person.id)?.sort((a, b) => a.year - b.year) ?? [];
    for (let i = 1; i < track.length; i++)
      link(track[i - 1]!.place, track[i]!.place, person.id, track[i]!.year);
  }
  function shift(parent: string, child: string) {
    const a = tracks.get(parent)?.[0],
      b = tracks.get(child)?.[0];
    if (a && b && a.year < b.year) link(a.place, b.place, child, b.year);
  }
  if (relationships) {
    for (const r of relationships) if (r.kind.endsWith("_parent")) shift(r.fromId, r.toId);
  } else {
    const slots = new Map(people.map((p) => [p.ahnentafel, p.id]));
    for (const p of people)
      if (p.ahnentafel) {
        const child = slots.get(Math.floor(p.ahnentafel / 2));
        if (child) shift(p.id, child);
      }
  }
  return [...corridors.values()];
}
