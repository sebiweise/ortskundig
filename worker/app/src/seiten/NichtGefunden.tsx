import { Fehler } from '@/components/Status';

export function NichtGefunden() {
	return <Fehler titel="Nicht gefunden" text="Diese Seite gibt es nicht." />;
}
