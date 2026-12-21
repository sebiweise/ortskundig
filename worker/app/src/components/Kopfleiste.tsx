import { LogOut, Monitor, Moon, Sun } from 'lucide-react';

import type { Ich } from '../../../api-typen.ts';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { useJson } from '@/lib/api';
import { type Theme, useTheme } from '@/lib/theme';

/** Cloudflare Access meldet hier ab (Cookie der Anwendung und des Teams). */
const ABMELDEN = '/cdn-cgi/access/logout';

/** „kassierer.mueller@…“ → „KM“, „info@…“ → „IN“ */
export function initialen(email: string): string {
	const teile = (email.split('@')[0] ?? '').split(/[._-]+/).filter(Boolean);
	const buchstaben = teile.length > 1 ? teile[0][0] + teile[1][0] : (teile[0] ?? '?').slice(0, 2);
	return buchstaben.toUpperCase();
}

const THEME_ICONS = { system: Monitor, hell: Sun, dunkel: Moon } satisfies Record<Theme, unknown>;

export function ThemeWahl() {
	const [theme, setTheme] = useTheme();
	const ThemeIcon = THEME_ICONS[theme];
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="icon" aria-label="Darstellung wählen">
					<ThemeIcon />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				<DropdownMenuLabel>Darstellung</DropdownMenuLabel>
				<DropdownMenuRadioGroup value={theme} onValueChange={(t) => setTheme(t as Theme)}>
					<DropdownMenuRadioItem value="system">
						<Monitor /> System
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="hell">
						<Sun /> Hell
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="dunkel">
						<Moon /> Dunkel
					</DropdownMenuRadioItem>
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function Konto() {
	const stand = useJson<Ich>('/_/api/ich');
	const email = stand.zustand === 'fertig' ? stand.daten.email : '';
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="icon" className="rounded-full" aria-label="Konto">
					<Avatar>
						<AvatarFallback className="bg-primary/15 text-primary">
							{email ? initialen(email) : ''}
						</AvatarFallback>
					</Avatar>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-56">
				<DropdownMenuLabel className="font-normal">
					<div className="text-xs text-muted-foreground">Angemeldet als</div>
					<div className="truncate font-medium">{email || 'unbekannt'}</div>
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuItem asChild>
					<a href={ABMELDEN}>
						<LogOut /> Abmelden
					</a>
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
