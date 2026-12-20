import { CircleAlert, LoaderCircle } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export function Laedt() {
	return (
		<p className="flex items-center gap-2 text-sm text-muted-foreground">
			<LoaderCircle className="size-4 animate-spin" /> Wird geladen …
		</p>
	);
}

export function Fehler({ titel = 'Nicht ladbar', text }: { titel?: string; text: string }) {
	return (
		<Alert>
			<CircleAlert />
			<AlertTitle>{titel}</AlertTitle>
			<AlertDescription className="whitespace-pre-line">{text}</AlertDescription>
		</Alert>
	);
}
