import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([
	js.configs.recommended,
	...tseslint.configs.strict,
	prettier,
	globalIgnores(['node_modules/**', 'data/**', 'coverage/**'])
]);
