/**
 * Release-Hilfe für die Workflows „Release vorbereiten“ und „Release“.
 *
 *   node scripts/release.ts vorbereiten patch|minor|major   → schreibt die neue Version, gibt sie aus
 *   node scripts/release.ts notizen 1.2.1                    → Abschnitt dieser Version aus CHANGELOG.md
 *
 * „vorbereiten“ hebt die Version in package.json, macht aus „## Unveröffentlicht“ in
 * CHANGELOG.md einen Abschnitt „## vX.Y.Z – Datum“ und zieht die Versionsangaben in der
 * README nach (uses: sebiweise/ortskundig…@vX.Y.Z).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type Art = 'patch' | 'minor' | 'major';

export function naechsteVersion(version: string, art: Art): string {
	const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
	if (!m) throw new Error(`Ungültige Version: ${version}`);
	const [ma, mi, pa] = m.slice(1).map(Number);
	if (art === 'major') return `${ma + 1}.0.0`;
	if (art === 'minor') return `${ma}.${mi + 1}.0`;
	return `${ma}.${mi}.${pa + 1}`;
}

const UNVEROEFFENTLICHT = '## Unveröffentlicht';

/** Macht den Abschnitt „Unveröffentlicht“ zur neuen Version und legt einen leeren neuen an. */
export function changelogFortschreiben(changelog: string, version: string, datum: string): string {
	const start = changelog.indexOf(UNVEROEFFENTLICHT);
	if (start < 0) throw new Error(`CHANGELOG.md braucht einen Abschnitt „${UNVEROEFFENTLICHT}“.`);
	const inhaltStart = start + UNVEROEFFENTLICHT.length;
	const naechster = changelog.indexOf('\n## ', inhaltStart);
	const inhalt = changelog.slice(inhaltStart, naechster < 0 ? undefined : naechster).trim();
	if (!inhalt)
		throw new Error('Unter „Unveröffentlicht“ steht nichts – was soll veröffentlicht werden?');
	return (
		changelog.slice(0, start) +
		`${UNVEROEFFENTLICHT}\n\n## v${version} – ${datum}\n\n${inhalt}\n` +
		(naechster < 0 ? '' : changelog.slice(naechster))
	);
}

/** Inhalt des Abschnitts einer Version (für die Release-Notizen). */
export function notizen(changelog: string, version: string): string {
	const kopf = new RegExp(`^## v${version.replace(/\./g, '\\.')}\\b.*$`, 'm');
	const m = kopf.exec(changelog);
	if (!m) throw new Error(`Version ${version} steht nicht in CHANGELOG.md.`);
	const rest = changelog.slice(m.index + m[0].length);
	const ende = rest.indexOf('\n## ');
	return (ende < 0 ? rest : rest.slice(0, ende)).trim();
}

/** Ersetzt die Versionsangaben aller drei Actions in Beispielen. */
export function versionenInDoku(text: string, version: string): string {
	return text.replace(
		/(sebiweise\/ortskundig(?:\/hochladen|\/worker)?@v)\d+\.\d+\.\d+/g,
		`$1${version}`
	);
}

function main(): void {
	const root = path.resolve(import.meta.dirname, '..');
	const datei = (n: string) => path.join(root, n);
	const [befehl, wert] = process.argv.slice(2);
	if (befehl === 'vorbereiten') {
		if (!['patch', 'minor', 'major'].includes(wert))
			throw new Error('Art: patch, minor oder major');
		const pkg = JSON.parse(readFileSync(datei('package.json'), 'utf8')) as { version: string };
		const neu = naechsteVersion(pkg.version, wert as Art);
		const datum = new Date().toISOString().slice(0, 10);
		writeFileSync(
			datei('CHANGELOG.md'),
			changelogFortschreiben(readFileSync(datei('CHANGELOG.md'), 'utf8'), neu, datum)
		);
		pkg.version = neu;
		writeFileSync(datei('package.json'), `${JSON.stringify(pkg, null, '\t')}\n`);
		writeFileSync(
			datei('README.md'),
			versionenInDoku(readFileSync(datei('README.md'), 'utf8'), neu)
		);
		console.log(neu);
	} else if (befehl === 'notizen') {
		console.log(notizen(readFileSync(datei('CHANGELOG.md'), 'utf8'), wert));
	} else {
		throw new Error('Befehl: vorbereiten <art> | notizen <version>');
	}
}

if (process.argv[1] === import.meta.filename) {
	try {
		main();
	} catch (e) {
		console.error((e as Error).message);
		process.exit(1);
	}
}
