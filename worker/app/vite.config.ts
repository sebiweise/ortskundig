import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { vorschau } from './vorschau.ts';

const paket = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
	version: string;
};

// Die Oberfläche liegt unter /_/app/; der Worker liefert sie nur nach geprüftem Login aus
// (assets.run_worker_first). dist/ spiegelt deshalb den Pfad: dist/_/app/…
export default defineConfig({
	root: fileURLToPath(new URL('.', import.meta.url)),
	base: '/_/app/',
	plugins: [react(), tailwindcss(), vorschau()],
	server: { host: 'localhost', port: 5173 },
	define: { __VERSION__: JSON.stringify(paket.version) },
	resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
	build: {
		outDir: fileURLToPath(new URL('./dist/_/app', import.meta.url)),
		emptyOutDir: true,
		chunkSizeWarningLimit: 1000
	}
});
