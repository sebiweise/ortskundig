import { ArrowLeft } from 'lucide-react';
import { useEffect } from 'react';

import type { JahrDetails } from '../../../api-typen.ts';

import { Bericht } from '@/components/Bericht';
import { Dateien } from '@/components/Dateien';
import { Kennzahlen } from '@/components/Kennzahlen';
import { Fehler, Laedt } from '@/components/Status';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { datumZeit, jahrApi, useJson } from '@/lib/api';

/** Ein Jahr: Bericht als Seite, darüber Downloads und Karte. */
export function Jahr({ liste, jahr }: { liste: string; jahr: string }) {
	const stand = useJson<JahrDetails>(jahrApi(liste, jahr));
	const titel = stand.zustand === 'fertig' ? stand.daten.titel : undefined;
	useEffect(() => {
		if (titel) document.title = titel;
	}, [titel]);
	if (stand.zustand === 'laedt') return <Laedt />;
	if (stand.zustand === 'fehler') return <Fehler text={stand.fehler} />;
	const j = stand.daten;
	return (
		<>
			<Button asChild variant="ghost" size="sm" className="-ml-3">
				<a href="/">
					<ArrowLeft /> Übersicht
				</a>
			</Button>
			<div>
				<h1 className="text-2xl font-semibold tracking-tight">{j.titel}</h1>
				<p className="text-sm text-muted-foreground">
					{j.liste} · erstellt {datumZeit(j.erstellt)}
				</p>
			</div>
			<Dateien dateien={j.dateien} liste={j.liste} jahr={j.jahr} karte={j.karte} />
			<Card>
				<CardContent>
					{j.bericht ? (
						<Bericht md={j.bericht} />
					) : (
						<div className="space-y-4">
							<Kennzahlen lauf={j.lauf} mitBezirken />
							<p className="text-sm text-muted-foreground">
								Für dieses Jahr gibt es keinen Bericht.
							</p>
						</div>
					)}
				</CardContent>
			</Card>
		</>
	);
}
