import { MapPinned } from 'lucide-react';
import type { ReactNode } from 'react';

import { Konto, ThemeWahl } from '@/components/Kopfleiste';
import { cn } from '@/lib/utils';

export function Kopf({ children }: { children?: ReactNode }) {
	return (
		<header className="border-b bg-card">
			<div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
				<a href="/" className="flex items-center gap-2 font-semibold">
					<MapPinned className="size-5 text-primary" />
					Listen
				</a>
				<div className="ml-auto flex items-center gap-2">
					{children}
					<ThemeWahl />
					<Konto />
				</div>
			</div>
		</header>
	);
}

export function Fuss({ className }: { className?: string }) {
	return (
		<footer className={cn('mx-auto max-w-5xl px-4 py-8 text-xs text-muted-foreground', className)}>
			Erstellt mit{' '}
			<a className="underline underline-offset-2" href="https://github.com/sebiweise/ortskundig">
				ortskundig
			</a>{' '}
			<a
				className="underline underline-offset-2"
				href={`https://github.com/sebiweise/ortskundig/releases/tag/v${__VERSION__}`}
			>
				v{__VERSION__}
			</a>
			. Daten: © OpenStreetMap-Mitwirkende, ODbL.
		</footer>
	);
}

export function Layout({ children }: { children: ReactNode }) {
	return (
		<div className="min-h-screen">
			<Kopf />
			<main className="mx-auto max-w-5xl space-y-6 px-4 py-8">{children}</main>
			<Fuss />
		</div>
	);
}
