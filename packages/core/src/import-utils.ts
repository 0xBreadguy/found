import { SCHEMA_VERSION, type Place, type PrivateArchive } from "./schema";
import { calibrateUncertaintyKm, lookupOfflinePlace } from "./places";

export function emptyArchive(archiveId: string, title: string): PrivateArchive {
  return {
    kind: "private-archive",
    archiveId,
    title,
    generatedAt: new Date().toISOString(),
    schemaVersion: SCHEMA_VERSION,
    probandId: "",
    people: [],
    relationships: [],
    places: [],
    events: [],
    sources: [],
    media: [],
    stories: [],
  };
}

export function registerPlaces(archive: PrivateArchive) {
  const seen = new Map<string, Place>();
  return (label: string, details: Partial<Place> = {}) => {
    const match = lookupOfflinePlace(label);
    const precision = details.precision ?? match?.precision ?? "country";
    const canonicalName = details.canonicalName ?? match?.canonicalName ?? label;
    const lat = details.lat ?? match?.lat,
      lng = details.lng ?? match?.lng;
    const key = JSON.stringify([canonicalName, lat, lng, precision]);
    const existing = seen.get(key);
    if (existing) return existing.id;
    const place: Place = {
      ...match,
      id: "pl_" + (seen.size + 1),
      canonicalName,
      country: details.country ?? match?.country ?? "Unknown",
      precision,
      lat,
      lng,
      uncertaintyRadiusKm: calibrateUncertaintyKm(precision),
    };
    archive.places.push(place);
    seen.set(key, place);
    return place.id;
  };
}
