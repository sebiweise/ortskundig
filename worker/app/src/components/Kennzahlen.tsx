import type { LaufInfo } from '../../../api-typen.ts';

import { Badge } from '@/components/ui/badge';

const zahl = (n: unknown) => (typeof n === 'number' ? n.toLocaleString('de-DE') : '–');

/** Kennzahlen eines Laufs; die Zahl je Bezirk nur mit mitBezirken (nicht auf der Startseite). */
export function Kennzahlen({
	lauf,
	mitBezirken = false
}: {
	lauf?: LaufInfo;
	mitBezirken?: boolean;
}) {
	if (!lauf) return null;
	const werte: [string, unknown][] = [
		['Firmen', lauf.firmen],
		['neu', lauf.neu],
		['weggefallen', lauf.weggefallen],
		['mit E-Mail', lauf.mit_email],
		['Priorität A', lauf.prioritaet_a]
	];
	const bezirke = mitBezirken ? Object.entries(lauf.bezirke ?? {}) : [];
	return (
		<div className="space-y-3">
			<dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
				{werte.map(([name, wert]) => (
					<div key={name} className="rounded-lg bg-muted/60 px-3 py-2">
						<dd className="text-xl font-semibold tabular-nums">{zahl(wert)}</dd>
						<dt className="text-xs text-muted-foreground">{name}</dt>
					</div>
				))}
			</dl>
			{bezirke.length > 0 && (
				<div className="flex flex-wrap gap-1.5">
					{bezirke.map(([b, n]) => (
						<Badge key={b} variant="outline">
							{b}: {zahl(n)}
						</Badge>
					))}
				</div>
			)}
		</div>
	);
}
