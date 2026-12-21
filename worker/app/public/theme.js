/* global document, localStorage, matchMedia */
// Theme vor dem ersten Zeichnen setzen, damit nichts aufblitzt (Logik wie src/lib/theme.ts).
try {
	const wahl = localStorage.getItem('ortskundig-theme');
	const dunkel =
		wahl === 'dunkel' || (wahl !== 'hell' && matchMedia('(prefers-color-scheme: dark)').matches);
	document.documentElement.classList.toggle('dark', dunkel);
} catch {
	// ohne localStorage: wie das System – das übernimmt src/lib/theme.ts
}
