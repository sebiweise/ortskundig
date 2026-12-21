import type { Feature, FeatureCollection, Geometry, Point } from 'geojson';
import L from 'leaflet';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
	CircleMarker,
	GeoJSON,
	LayerGroup,
	LayersControl,
	MapContainer,
	Marker,
	Polygon,
	Popup,
	TileLayer,
	Tooltip
} from 'react-leaflet';

import { Fuss, Kopf } from '@/components/Layout';
import { Fehler, Laedt } from '@/components/Status';
import { Button } from '@/components/ui/button';
import { dateiLink, jahresLink, ladeJson } from '@/lib/api';
import { cn } from '@/lib/utils';

interface Firma {
	name?: string;
	adresse?: string;
	kategorie?: string;
	bezirk?: string;
	prioritaet?: string;
	gespendet_zuletzt?: string;
}
type Firmen = FeatureCollection<Point, Firma>;
type Bezirke = FeatureCollection<Geometry, { bezirk: string }>;

const PRIO_FARBE: Record<string, string> = { A: '#c62828', B: '#ef6c00', C: '#1565c0' };
const OHNE_PRIO = '#37474f';
const DEUTSCHLAND: L.LatLngTuple = [51.16, 10.45];

/** Feste Farbe je Bezirk, in der sortierten Reihenfolge der Namen (goldener Winkel). */
function bezirkFarben(namen: string[]): (b?: string) => string {
	const farben = new Map(
		namen.map((n, i) => [n, `hsl(${Math.round((i * 137.5) % 360)}, 70%, 42%)`])
	);
	return (b) => (b && farben.get(b)) || '#777';
}

/** Außenringe aller Bezirksflächen als Löcher für die graue Abdeckung. */
function loecher(bezirke: Bezirke): L.LatLngTuple[][] {
	const aus: L.LatLngTuple[][] = [];
	for (const f of bezirke.features) {
		const g = f.geometry;
		const polys =
			g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
		for (const poly of polys) aus.push(poly[0].map(([lon, lat]) => [lat, lon]));
	}
	return aus;
}

/** Schild mit dem Bezirksnamen; Text über textContent, nie als HTML. */
function schild(name: string, farbe: string): L.DivIcon {
	const el = document.createElement('div');
	el.textContent = name;
	el.className = 'rounded border-2 bg-white px-1 text-center text-xs font-bold whitespace-nowrap';
	el.style.borderColor = farbe;
	el.style.color = farbe;
	return L.divIcon({ html: el, className: '', iconSize: undefined });
}

export function Karte({ liste, jahr }: { liste: string; jahr: string }) {
	const [daten, setDaten] = useState<{ firmen: Firmen; bezirke: Bezirke | null }>();
	const [fehler, setFehler] = useState<string>();
	const [faerbung, setFaerbung] = useState<'prioritaet' | 'bezirk'>('prioritaet');

	useEffect(() => {
		document.title = `Karte ${jahr}`;
		Promise.all([
			ladeJson<Firmen>(dateiLink(`${liste}/${jahr}/karte.geojson`)),
			ladeJson<Bezirke>(dateiLink(`${liste}/${jahr}/bezirke.geojson`)).catch(() => null)
		]).then(
			([firmen, bezirke]) => {
				setDaten({ firmen, bezirke: bezirke?.features?.length ? bezirke : null });
				if (bezirke?.features?.length && firmen.features.some((f) => f.properties?.bezirk))
					setFaerbung('bezirk');
			},
			(e: Error) => setFehler(e.message)
		);
	}, [liste, jahr]);

	const aufbereitet = useMemo(() => {
		if (!daten) return undefined;
		const { firmen, bezirke } = daten;
		const namen = bezirke
			? [...new Set(bezirke.features.map((f) => f.properties.bezirk))].sort((a, b) =>
					a.localeCompare(b, 'de', { numeric: true })
				)
			: [];
		const farbe = bezirkFarben(namen);
		const schilder = bezirke
			? namen.map((name) => {
					const teile = bezirke.features.filter((f) => f.properties.bezirk === name);
					const flaeche = teile.find((f) => f.geometry.type.includes('Polygon')) ?? teile[0];
					return { name, mitte: L.geoJSON(flaeche).getBounds().getCenter() };
				})
			: [];
		// Ausschnitt vorab berechnen: Die Karte startet direkt mit Ansicht, Ebenen kommen danach.
		const grenzen = L.latLngBounds([]);
		if (bezirke) grenzen.extend(L.geoJSON(bezirke).getBounds());
		for (const f of firmen.features) {
			const [lon, lat] = f.geometry.coordinates;
			grenzen.extend([lat, lon]);
		}
		return {
			namen,
			farbe,
			// Gelten die Bezirke auch für Firmen? Sonst sind sie nur Hintergrund.
			zugeordnet: !!bezirke && firmen.features.some((f) => f.properties?.bezirk),
			schilder,
			loecher: bezirke ? loecher(bezirke) : [],
			grenzen: grenzen.isValid() ? grenzen : undefined
		};
	}, [daten]);

	return (
		<div className="flex h-dvh flex-col">
			<Kopf>
				{aufbereitet?.zugeordnet && (
					<label className="flex items-center gap-2 text-sm">
						<span className="hidden text-muted-foreground sm:inline">Punkte färben nach</span>
						<select
							value={faerbung}
							onChange={(e) => setFaerbung(e.target.value as 'prioritaet' | 'bezirk')}
							className="h-8 rounded-md border bg-background px-2 text-sm shadow-xs"
						>
							<option value="bezirk">Bezirk</option>
							<option value="prioritaet">Priorität</option>
						</select>
					</label>
				)}
				<Button asChild variant="outline" size="sm">
					<a href={jahresLink(liste, jahr)}>
						<ArrowLeft /> Jahr {jahr}
					</a>
				</Button>
			</Kopf>
			<div className="relative min-h-0 flex-1">
				{fehler && (
					<div className="p-4">
						<Fehler titel="Kartendaten nicht ladbar" text={fehler} />
					</div>
				)}
				{!fehler && !aufbereitet && (
					<div className="p-4">
						<Laedt />
					</div>
				)}
				{daten && aufbereitet && (
					<MapContainer
						className="h-full w-full"
						{...(aufbereitet.grenzen
							? { bounds: aufbereitet.grenzen, boundsOptions: { padding: [20, 20] } }
							: { center: DEUTSCHLAND, zoom: 6 })}
					>
						<TileLayer
							url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
							maxZoom={19}
							attribution="© OpenStreetMap-Mitwirkende"
						/>
						<LayersControl position="topright" collapsed={false}>
							{daten.bezirke && (
								<LayersControl.Overlay checked name="Bezirke">
									<LayerGroup>
										<GeoJSON
											data={daten.bezirke}
											style={(f?: Feature<Geometry, { bezirk: string }>) =>
												f?.geometry.type.includes('Polygon')
													? {
															color: aufbereitet.farbe(f.properties.bezirk),
															weight: 1,
															fillOpacity: 0.18
														}
													: {
															color: aufbereitet.farbe(f?.properties.bezirk),
															weight: 5,
															opacity: 0.85
														}
											}
											onEachFeature={(f: Feature<Geometry, { bezirk: string }>, layer) =>
												layer.bindTooltip(`Bezirk ${f.properties.bezirk}`, { sticky: true })
											}
										/>
										{aufbereitet.schilder.map((s) => (
											<Marker
												key={s.name}
												position={s.mitte}
												icon={schild(s.name, aufbereitet.farbe(s.name))}
												interactive={false}
											/>
										))}
									</LayerGroup>
								</LayersControl.Overlay>
							)}
							{aufbereitet.loecher.length > 0 && (
								<LayersControl.Overlay checked={aufbereitet.zugeordnet} name="Außerhalb grau">
									<Polygon
										positions={[
											[
												[-85, -180],
												[-85, 180],
												[85, 180],
												[85, -180]
											],
											...aufbereitet.loecher
										]}
										pathOptions={{ stroke: false, fillColor: '#444', fillOpacity: 0.35 }}
										interactive={false}
									/>
								</LayersControl.Overlay>
							)}
							<LayersControl.Overlay checked name="Firmen">
								<LayerGroup>
									{daten.firmen.features.map((f, i) => {
										const p = f.properties ?? {};
										const [lon, lat] = f.geometry.coordinates;
										const fuellung =
											faerbung === 'bezirk'
												? aufbereitet.farbe(p.bezirk)
												: (PRIO_FARBE[(p.prioritaet ?? '').toUpperCase()] ?? OHNE_PRIO);
										return (
											<CircleMarker
												key={i}
												center={[lat, lon]}
												radius={6}
												pathOptions={{
													weight: 1,
													color: '#222',
													fillOpacity: 0.9,
													fillColor: fuellung
												}}
											>
												<Tooltip>{p.name}</Tooltip>
												<Popup>
													<FirmaInfo firma={p} />
												</Popup>
											</CircleMarker>
										);
									})}
								</LayerGroup>
							</LayersControl.Overlay>
						</LayersControl>
					</MapContainer>
				)}
				{aufbereitet && (
					<Legende
						eintraege={
							faerbung === 'bezirk'
								? aufbereitet.namen.map((n) => [n, aufbereitet.farbe(n)])
								: [
										...Object.entries(PRIO_FARBE).map(([p, f]): [string, string] => [
											`Priorität ${p}`,
											f
										]),
										['Ohne Priorität', OHNE_PRIO]
									]
						}
					/>
				)}
			</div>
			<Fuss className="max-w-none py-2" />
		</div>
	);
}

function FirmaInfo({ firma }: { firma: Firma }) {
	const zeilen: [string, string | undefined][] = [
		['Kategorie', firma.kategorie],
		['Bezirk', firma.bezirk],
		['Priorität', firma.prioritaet],
		['Zuletzt gespendet', firma.gespendet_zuletzt]
	];
	return (
		<div className="space-y-0.5 text-sm">
			{firma.name && <div className="font-semibold">{firma.name}</div>}
			{firma.adresse && <div>{firma.adresse}</div>}
			{zeilen
				.filter(([, v]) => v)
				.map(([k, v]) => (
					<div key={k}>
						<span className="text-muted-foreground">{k}:</span> {v}
					</div>
				))}
		</div>
	);
}

function Legende({ eintraege }: { eintraege: [string, string][] }) {
	if (!eintraege.length) return null;
	return (
		<div
			className={cn(
				'absolute bottom-6 left-2 z-[1000] max-h-[40%] overflow-auto rounded-lg border bg-card/95 p-2 text-xs shadow-sm'
			)}
		>
			{eintraege.map(([name, farbe]) => (
				<div key={name} className="flex items-center gap-2">
					<span
						className="size-3 rounded-full border border-black/40"
						style={{ background: farbe }}
					/>
					{name}
				</div>
			))}
		</div>
	);
}
