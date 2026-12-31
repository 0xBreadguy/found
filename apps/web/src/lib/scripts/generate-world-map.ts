import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { feature } from 'topojson-client';
import { splitAntimeridianGeometry } from '../engine/antimeridian';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '../../..');
const outFile = path.join(webRoot, 'static', 'maps', 'world-land.geojson');

function roundCoord(n: number): number {
	return Math.round(n * 1000) / 1000;
}

function roundCoordsDeep(value: unknown): unknown {
	if (Array.isArray(value)) {
		if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
			return [roundCoord(value[0]), roundCoord(value[1])];
		}
		return value.map(roundCoordsDeep);
	}
	return value;
}

async function main() {
	const atlasUrl = import.meta.resolve('world-atlas/countries-110m.json');
	const atlasPath = fileURLToPath(atlasUrl);
	const raw = JSON.parse(fs.readFileSync(atlasPath, 'utf8')) as {
		type: 'Topology';
		objects: { countries?: Parameters<typeof feature>[1] };
	};

	const countriesObj = raw.objects.countries;
	if (!countriesObj) {
		throw new Error('world-atlas/countries-110m.json is missing objects.countries');
	}

	const converted = feature(
		raw as unknown as Parameters<typeof feature>[0],
		countriesObj
	) as unknown as GeoJSON.FeatureCollection<GeoJSON.Geometry, { name?: string }>;

	const features = converted.features.map((f) => {
		const split = splitAntimeridianGeometry(f.geometry);
		return {
			type: 'Feature' as const,
			id: f.id ?? undefined,
			properties: {
				name: typeof f.properties?.name === 'string' ? f.properties.name : ''
			},
			geometry: {
				...split,
				coordinates: 'coordinates' in split ? roundCoordsDeep(split.coordinates) : undefined
			}
		};
	});

	const output = {
		type: 'FeatureCollection' as const,
		features
	};

	fs.mkdirSync(path.dirname(outFile), { recursive: true });
	const serialized = JSON.stringify(output);
	fs.writeFileSync(outFile, serialized, 'utf8');

	const kb = (Buffer.byteLength(serialized, 'utf8') / 1024).toFixed(1);
	console.log(`Generated ${outFile} (${features.length} features, ${kb} KB)`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
