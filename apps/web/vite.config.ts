import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const coreRoot = path.resolve(__dirname, '../../packages/core/src');

const MIME_BY_EXT: Record<string, string> = {
	'.json': 'application/json; charset=utf-8',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.pdf': 'application/pdf'
};

function candidateLocalPreviewDirs(): string[] {
	const candidates: string[] = [];
	if (process.env.FOUND_LOCAL_PREVIEW_DIR) {
		candidates.push(path.resolve(process.env.FOUND_LOCAL_PREVIEW_DIR));
	}
	candidates.push(path.resolve(__dirname, '../../.local-data/local-preview'));
	try {
		const commonGitDir = execFileSync('git', ['rev-parse', '--git-common-dir'], {
			cwd: __dirname,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		}).trim();
		if (commonGitDir) {
			candidates.push(path.resolve(__dirname, commonGitDir, '../.local-data/local-preview'));
		}
	} catch {
		// Ignore when outside a git repo
	}
	return [...new Set(candidates)];
}

function resolveLocalPreviewDir(candidates: readonly string[]): string | null {
	for (const dir of candidates) {
		if (fs.existsSync(path.join(dir, 'published-bundle.json'))) return dir;
	}
	return null;
}

/**
 * Dev/preview-only middleware that serves gitignored local family preview bundles
 * from `.local-data/local-preview/` at `/local-preview/*` without ever baking
 * private family files into public `apps/web/build/` output.
 */
function localPreviewPlugin(): Plugin {
	const candidates = candidateLocalPreviewDirs();
	const mount = (middlewares: {
		use: (
			fn: (
				req: { url?: string; method?: string },
				res: {
					statusCode: number;
					setHeader: (k: string, v: string) => void;
					end: (body?: Buffer | string) => void;
				},
				next: () => void
			) => void
		) => void;
	}) => {
		middlewares.use((req, res, next) => {
			if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
			const pathname = req.url.split('?')[0] ?? '';
			if (!pathname.startsWith('/local-preview/')) return next();
			const previewDir = resolveLocalPreviewDir(candidates);
			if (!previewDir) return next();
			let rel: string;
			try {
				rel = decodeURIComponent(pathname.slice('/local-preview/'.length));
			} catch {
				return next();
			}
			if (!rel || rel.includes('..') || path.isAbsolute(rel)) return next();
			const target = path.resolve(previewDir, rel);
			if (!target.startsWith(previewDir + path.sep) || !fs.existsSync(target)) return next();
			let realRoot: string;
			let realTarget: string;
			try {
				realRoot = fs.realpathSync(previewDir);
				realTarget = fs.realpathSync(target);
			} catch {
				return next();
			}
			if (!realTarget.startsWith(realRoot + path.sep)) return next();
			const stat = fs.statSync(realTarget);
			if (!stat.isFile()) return next();
			const ext = path.extname(realTarget).toLowerCase();
			res.statusCode = 200;
			res.setHeader('Content-Type', MIME_BY_EXT[ext] ?? 'application/octet-stream');
			res.setHeader('Cache-Control', 'no-store');
			if (req.method === 'HEAD') {
				res.end();
			} else {
				res.end(fs.readFileSync(realTarget));
			}
		});
	};

	return {
		name: 'found-local-preview',
		configureServer(server) {
			mount(server.middlewares);
		},
		configurePreviewServer(server) {
			mount(server.middlewares);
		}
	};
}

export default defineConfig({
	plugins: [localPreviewPlugin(), sveltekit()],
	resolve: {
		alias: {
			'@found/core/schema': path.resolve(coreRoot, 'schema.ts'),
			'@found/core': path.resolve(coreRoot, 'index.ts')
		}
	},
	worker: {
		format: 'es'
	},
	build: {
		sourcemap: false
	}
});
