import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { csvSchutz, leseCsv, schreibeCsv, schreibeXlsx } from '../src/ausgabe.ts';
import { leereFirma } from '../src/typen.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'firmenliste-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const firma = {
	...leereFirma(),
	name: 'Bäckerei "Müller"; Inh. M.',
	strasse: 'Kaiserstraße',
	telefon: '+49 2173 12345',
	notiz: '=HYPERLINK("http://x")',
	osm_id: 'node/1'
};

describe('Ausgabe', () => {
	it('schreibt CSV mit BOM und Semikolon und liest sie verlustfrei zurück', () => {
		const datei = path.join(dir, 'firmen.csv');
		schreibeCsv(datei, [firma]);
		expect(readFileSync(datei, 'utf8').startsWith('\uFEFFprioritaet;name;')).toBe(true);
		expect(leseCsv(datei)).toEqual([firma]);
	});

	it('schützt Zellen vor Formel-Auswertung in Excel', () => {
		expect(csvSchutz('+49 2173 1')).toBe("'+49 2173 1");
		expect(csvSchutz('=1+1')).toBe("'=1+1");
		expect(csvSchutz('@SUMME')).toBe("'@SUMME");
		expect(csvSchutz('Hauptstraße 1')).toBe('Hauptstraße 1');
		const datei = path.join(dir, 'schutz.csv');
		schreibeCsv(datei, [firma]);
		expect(readFileSync(datei, 'utf8')).toContain(";'+49 2173 12345;");
	});

	it('schreibt eine Excel-Datei mit drei Blättern, auch wenn eines leer ist', async () => {
		const datei = path.join(dir, 'liste.xlsx');
		await schreibeXlsx(datei, { Alle: [firma], Neu: [], Weggefallen: [firma] });
		const zip = readFileSync(datei);
		expect(zip.subarray(0, 2).toString()).toBe('PK');
		expect(zip.length).toBeGreaterThan(1000);
	});
});
