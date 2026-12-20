import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([
	js.configs.recommended,
	...tseslint.configs.strict,
	{ files: ['worker/app/**/*.{ts,tsx}'], extends: [reactHooks.configs.flat.recommended] },
	prettier,
	globalIgnores(['node_modules/**', 'data/**', 'coverage/**', 'worker/app/dist/**'])
]);
