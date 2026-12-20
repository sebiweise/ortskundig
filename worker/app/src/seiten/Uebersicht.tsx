import { ChevronRight } from 'lucide-react';

import type { Uebersicht as UebersichtDaten } from '../../../api-typen.ts';

import { Dateien } from '@/components/Dateien';
import { Kennzahlen } from '@/components/Kennzahlen';
import { Fehler, Laedt } from '@/components/Status';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { dateiLink, datumZeit, jahresLink, useJson } from '@/lib/api';

export function Uebersicht({ praefix }: { praefix: string }) {
	const stand = useJson<UebersichtDaten>(
		`/_/api/uebersicht?praefix=${encodeURIComponent(praefix)}`
	);
	if (stand.zustand === 'laedt') return <Laedt />;
	if (stand.zustand === 'fehler') return <Fehler text={stand.fehler} />;
	const { email, jahrgaenge, weitere } = stand.daten;
	return (
		<>
			<div>
				<h1 className="text-2xl font-semibold tracking-tight">Listen</h1>
				<p className="text-sm text-muted-foreground">Angemeldet als {email || 'unbekannt'}.</p>
			</div>
			{jahrgaenge.length === 0 && <p>Noch keine Listen.</p>}
			{jahrgaenge.map((j) => (
				<Card key={`${j.liste}/${j.jahr}`}>
					<CardHeader>
						<CardTitle className="text-lg">
							<a
								href={jahresLink(j.liste, j.jahr)}
								className="inline-flex items-center gap-1 hover:underline"
							>
								{j.titel}
								<ChevronRight className="size-4 text-muted-foreground" />
							</a>
						</CardTitle>
						<CardDescription>
							{j.liste} · erstellt {datumZeit(j.erstellt)}
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						<Kennzahlen lauf={j.lauf} />
						<Dateien dateien={j.dateien} liste={j.liste} jahr={j.jahr} karte={j.karte} />
					</CardContent>
				</Card>
			))}
			{weitere.length > 0 && (
				<section className="space-y-2">
					<h2 className="font-semibold">Weitere Dateien</h2>
					<ul className="space-y-1 text-sm">
						{weitere.map((d) => (
							<li key={d.key}>
								<a className="underline underline-offset-2" href={dateiLink(d.key)}>
									{d.key}
								</a>{' '}
								<span className="text-muted-foreground">
									({Math.ceil(d.groesse / 1024)} KB
									{d.hochgeladen ? `, ${d.hochgeladen.slice(0, 10)}` : ''})
								</span>
							</li>
						))}
					</ul>
				</section>
			)}
		</>
	);
}
