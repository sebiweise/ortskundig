import { useEffect, useState } from 'react';

/** Adresse einer Datei im Speicher, Teil für Teil kodiert. */
export const dateiLink = (key: string) => `/${key.split('/').map(encodeURIComponent).join('/')}`;
const pfadLink = (liste: string) => liste.split('/').map(encodeURIComponent).join('/');
export const jahresLink = (liste: string, jahr: string) => `/_/jahr/${pfadLink(liste)}/${jahr}`;
export const kartenLink = (liste: string, jahr: string) => `/_/karte/${pfadLink(liste)}/${jahr}`;
export const jahrApi = (liste: string, jahr: string) => `/_/api/jahr/${pfadLink(liste)}/${jahr}`;

export async function ladeJson<T>(url: string): Promise<T> {
	const res = await fetch(url, { credentials: 'same-origin' });
	if (!res.ok) {
		const text = (await res.text()).trim();
		throw new Error(text || `HTTP ${res.status}`);
	}
	return (await res.json()) as T;
}

export type Ladezustand<T> =
	{ zustand: 'laedt' } | { zustand: 'fehler'; fehler: string } | { zustand: 'fertig'; daten: T };

/** Lädt JSON einmal pro Adresse. */
export function useJson<T>(url: string): Ladezustand<T> {
	const [stand, setStand] = useState<{ url: string; wert: Ladezustand<T> }>();
	useEffect(() => {
		let aktiv = true;
		ladeJson<T>(url).then(
			(daten) => aktiv && setStand({ url, wert: { zustand: 'fertig', daten } }),
			(e: Error) => aktiv && setStand({ url, wert: { zustand: 'fehler', fehler: e.message } })
		);
		return () => {
			aktiv = false;
		};
	}, [url]);
	return stand?.url === url ? stand.wert : { zustand: 'laedt' };
}

export function datumZeit(iso?: string): string {
	if (!iso) return '';
	const d = new Date(iso);
	return Number.isNaN(d.getTime())
		? ''
		: d.toLocaleString('de-DE', {
				dateStyle: 'medium',
				timeStyle: 'short',
				timeZone: 'Europe/Berlin'
			});
}
