import { Layout } from '@/components/Layout.tsx';
import { Jahr } from '@/seiten/Jahr.tsx';
import { Karte } from '@/seiten/Karte.tsx';
import { NichtGefunden } from '@/seiten/NichtGefunden.tsx';
import { Uebersicht } from '@/seiten/Uebersicht.tsx';

/** Seite aus der Adresse – gleiche Adressen wie früher, damit Links in PRs weiter passen. */
export function App() {
	let pfad: string;
	try {
		pfad = decodeURIComponent(location.pathname).replace(/^\/+/, '');
	} catch {
		pfad = '';
	}
	const jahr = /^_\/jahr\/(.+)\/(\d{4})$/.exec(pfad);
	const karte = /^_\/karte\/(.+)\/(\d{4})$/.exec(pfad);
	if (karte) return <Karte liste={karte[1]} jahr={karte[2]} />;
	return (
		<Layout>
			{jahr ? (
				<Jahr liste={jahr[1]} jahr={jahr[2]} />
			) : pfad === '' || pfad.endsWith('/') ? (
				<Uebersicht praefix={pfad} />
			) : (
				<NichtGefunden />
			)}
		</Layout>
	);
}
