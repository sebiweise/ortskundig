import { Fragment } from 'react';

import { markdown, type Inline } from '@/lib/markdown';

function Text({ teile }: { teile: Inline[] }) {
	return teile.map((t, i) =>
		t.art === 'fett' ? (
			<strong key={i}>{t.text}</strong>
		) : t.art === 'code' ? (
			<code key={i} className="rounded bg-muted px-1 py-0.5 text-[0.9em]">
				{t.text}
			</code>
		) : t.art === 'link' ? (
			<a
				key={i}
				href={t.ziel}
				target="_blank"
				rel="noreferrer"
				className="text-primary underline underline-offset-2"
			>
				{t.text}
			</a>
		) : (
			<Fragment key={i}>{t.text}</Fragment>
		)
	);
}

const GROESSE = {
	2: 'text-lg font-semibold mt-6',
	3: 'text-base font-semibold mt-5',
	4: 'font-medium mt-4',
	5: 'font-medium mt-4',
	6: 'font-medium mt-4'
} as const;

/** bericht.md als Text – ohne HTML aus der Datei. */
export function Bericht({ md }: { md: string }) {
	return (
		<article className="space-y-3 text-sm leading-relaxed">
			{markdown(md).map((b, i) => {
				if (b.art === 'ueberschrift') {
					const H = `h${b.ebene}` as const;
					return (
						<H key={i} className={GROESSE[b.ebene]}>
							<Text teile={b.inhalt} />
						</H>
					);
				}
				if (b.art === 'liste') {
					return (
						<ul key={i} className="list-disc space-y-1 pl-5">
							{b.punkte.map((p, j) => (
								<li key={j}>
									<Text teile={p} />
								</li>
							))}
						</ul>
					);
				}
				return (
					<p key={i}>
						<Text teile={b.inhalt} />
					</p>
				);
			})}
		</article>
	);
}
