import { useEffect, useState } from 'react';

export type Theme = 'system' | 'hell' | 'dunkel';
const SCHLUESSEL = 'ortskundig-theme';
const DUNKEL = '(prefers-color-scheme: dark)';

function gespeichert(): Theme {
	try {
		const wert = localStorage.getItem(SCHLUESSEL);
		return wert === 'hell' || wert === 'dunkel' ? wert : 'system';
	} catch {
		return 'system';
	}
}

function anwenden(theme: Theme) {
	const dunkel = theme === 'dunkel' || (theme === 'system' && matchMedia(DUNKEL).matches);
	document.documentElement.classList.toggle('dark', dunkel);
}

/** Hell, dunkel oder wie das System; gemerkt im Browser (localStorage), Standard System. */
export function useTheme(): [Theme, (t: Theme) => void] {
	const [theme, setTheme] = useState<Theme>(gespeichert);
	useEffect(() => {
		anwenden(theme);
		try {
			if (theme === 'system') localStorage.removeItem(SCHLUESSEL);
			else localStorage.setItem(SCHLUESSEL, theme);
		} catch {
			// privat-Modus o. Ä.: gilt nur bis zum Neuladen
		}
		if (theme !== 'system') return;
		const medien = matchMedia(DUNKEL);
		const folgen = () => anwenden('system');
		medien.addEventListener('change', folgen);
		return () => medien.removeEventListener('change', folgen);
	}, [theme]);
	return [theme, setTheme];
}
