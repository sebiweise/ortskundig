import { Download, FileSpreadsheet, FileText, Map, Mail } from 'lucide-react';

import type { Datei } from '../../../api-typen.ts';

import { Button } from '@/components/ui/button';
import { dateiLink, kartenLink } from '@/lib/api';

const SYMBOL = {
	'Excel-Liste': FileSpreadsheet,
	'Serienbrief (Word)': Mail,
	Bericht: FileText
} as const;

/** Downloads eines Jahres und, wenn vorhanden, die Karte. */
export function Dateien({
	dateien,
	liste,
	jahr,
	karte
}: {
	dateien: Datei[];
	liste: string;
	jahr: string;
	karte: boolean;
}) {
	return (
		<div className="flex flex-wrap gap-2">
			{dateien.map((d) => {
				const Symbol = SYMBOL[d.art as keyof typeof SYMBOL] ?? Download;
				return (
					<Button key={d.key} asChild variant="outline" size="sm" title={d.name}>
						<a href={dateiLink(d.key)}>
							<Symbol />
							{d.art ?? d.name}
						</a>
					</Button>
				);
			})}
			{karte && (
				<Button asChild size="sm">
					<a href={kartenLink(liste, jahr)}>
						<Map />
						Karte
					</a>
				</Button>
			)}
		</div>
	);
}
