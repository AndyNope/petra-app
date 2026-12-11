#!/usr/bin/env python3
"""Baut die georeferenzierte PETRA-Flughafenkarte aus OpenStreetMap-Daten.

Erzeugt aus einem einmaligen OSM-Auszug (ODbL) drei Dateien:

  frontend/public/map.svg               Karte, 1 SVG-Einheit = 1 Meter, Norden oben
  frontend/src/data/airportMap.js       Projektion + Standplatz-Koordinaten (Frontend)
  backend/config/stand_coordinates.php  Standplatz-Koordinaten (Backend-Sortierung)
  frontend/src/data/airportRoads.json   OSM-Strassennetz fuer Positionsschaetzungen

Die Projektion ist eine lokale Tangentialebene mit The Circle als Fixpunkt:

  x = (lon - ORIGIN_LON) * M_PER_DEG_LON - MIN_X
  y = MAX_Y - (lat - ORIGIN_LAT) * M_PER_DEG_LAT

Damit laesst sich jede GPS-Position ohne externen Kartendienst auf der Karte
einzeichnen. Ueber die Kartenausdehnung (ca. 3 km) liegt der Fehler unter 1 m.

Aufruf:
  python3 tools/build_airport_map.py            # nutzt tools/osm-cache, laedt Fehlendes
  python3 tools/build_airport_map.py --refresh  # OSM-Auszug neu laden
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(__file__).resolve().parent / 'osm-cache'
SVG_OUT = ROOT / 'frontend' / 'public' / 'map.svg'
JS_OUT = ROOT / 'frontend' / 'src' / 'data' / 'airportMap.js'
PHP_OUT = ROOT / 'backend' / 'config' / 'stand_coordinates.php'
ROADS_OUT = ROOT / 'frontend' / 'src' / 'data' / 'airportRoads.json'
CATALOG = ROOT / 'frontend' / 'src' / 'data' / 'standCatalog.json'

# Fixpunkt: The Circle (gleicher Punkt wie der GPS-Geofence der App).
ORIGIN_LAT = 47.4504539
ORIGIN_LON = 8.5652724
EARTH_RADIUS = 6371000.0
M_PER_DEG_LAT = EARTH_RADIUS * math.pi / 180
M_PER_DEG_LON = M_PER_DEG_LAT * math.cos(math.radians(ORIGIN_LAT))

# Kartenausschnitt in Metern relativ zum Fixpunkt (Ost/Nord positiv).
MIN_X, MAX_X = -2350.0, 1150.0
MIN_Y, MAX_Y = -1320.0, 1900.0
WIDTH = MAX_X - MIN_X
HEIGHT = MAX_Y - MIN_Y

ZONES = {
    'E': 'Echo', 'F': 'Foxtrot', 'H': 'Hotel', 'I': 'India', 'A': 'Alpha', 'B': 'Bravo',
    'C': 'Charlie', 'D': 'Delta', 'T': 'Tango', 'G': 'Golf', 'P': 'Papa', 'W': 'Whisky',
}

# OSM fuehrt die Kennung H14 doppelt. Laut AOP-Karte lautet die Reihe von West nach
# Ost H16, H15, H14, H13 - das oestliche der beiden Objekte ist daher H13.
OSM_RELABEL = {('way', 1583931766): 'H13'}

# Staende ohne eigene OSM-Geometrie. `estimated` kennzeichnet hergeleitete Positionen;
# sie werden auf der Karte gestrichelt dargestellt.
MANUAL_STANDS: dict[str, dict] = {
    'W51': {
        'lat': 47.4525943, 'lon': 8.5482097, 'estimated': True,
        'source': 'AOP-Karte: nordoestlich von W52, gleicher Versatz wie W53->W52',
    },
    'B31': {
        'lat': 47.4520367, 'lon': 8.5600326, 'estimated': True,
        'source': 'AOP-Karte: oestlich von B33; Versatz wie OSM-Gates B33->B31',
    },
}

OVERPASS_URL = 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
USER_AGENT = 'petra-app-map-builder/1.0 (one-off airport map build; github.com/AndyNope/petra-app)'
DOWNLOAD_BBOX = '47.432,8.530,47.474,8.584'
QUERIES = {
    'stands': 'node["aeroway"="parking_position"];way["aeroway"="parking_position"];',
    'aeroway': 'way["aeroway"];relation["aeroway"];',
    'buildings': 'way["building"];relation["building"];',
    'highways': 'way["highway"];',
    'land': 'way["landuse"];relation["landuse"];way["natural"];relation["natural"];way["waterway"];way["leisure"];',
    'misc': 'node["place"];node["tourism"="viewpoint"];',
}


# ---------------------------------------------------------------- OSM-Daten

def download(name: str) -> None:
    out_mode = 'center tags' if name == 'stands' else 'geom'
    query = f'[out:json][timeout:120][bbox:{DOWNLOAD_BBOX}];\n({QUERIES[name]});\nout {out_mode};\n'
    body = urllib.parse.urlencode({'data': query}).encode()
    for attempt in range(1, 5):
        request = urllib.request.Request(OVERPASS_URL, data=body, headers={'User-Agent': USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=240) as response:
                payload = response.read()
            json.loads(payload)['elements']
        except Exception as error:  # noqa: BLE001 - jeder Fehler fuehrt zum naechsten Versuch
            print(f'  {name}: Versuch {attempt} fehlgeschlagen ({error})', file=sys.stderr)
            time.sleep(15)
            continue
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        (CACHE_DIR / f'{name}.json').write_bytes(payload)
        print(f'  {name}: {len(payload) // 1024} KB geladen')
        time.sleep(5)
        return
    raise SystemExit(f'OSM-Daten "{name}" konnten nicht geladen werden.')


def load(name: str, refresh: bool) -> dict:
    path = CACHE_DIR / f'{name}.json'
    if refresh or not path.exists():
        download(name)
    return json.loads(path.read_text())


# ---------------------------------------------------------------- Geometrie

def project(lat: float, lon: float) -> tuple[float, float]:
    """WGS84 -> Kartenkoordinaten (Meter, Ursprung links oben)."""
    return ((lon - ORIGIN_LON) * M_PER_DEG_LON - MIN_X, MAX_Y - (lat - ORIGIN_LAT) * M_PER_DEG_LAT)


def geometry_points(geometry: list) -> list[tuple[float, float]]:
    return [project(point['lat'], point['lon']) for point in geometry]


def bbox_of(points) -> tuple[float, float, float, float]:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return min(xs), min(ys), max(xs), max(ys)


def touches_map(points, margin: float = 0.0) -> bool:
    x0, y0, x1, y1 = bbox_of(points)
    return x1 >= -margin and x0 <= WIDTH + margin and y1 >= -margin and y0 <= HEIGHT + margin


def signed_area(ring) -> float:
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1])) / 2


def centroid(ring) -> tuple[float, float]:
    area = signed_area(ring)
    if abs(area) < 1e-6:
        return (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring))
    cx = cy = 0.0
    for a, b in zip(ring, ring[1:] + ring[:1]):
        cross = a[0] * b[1] - b[0] * a[1]
        cx += (a[0] + b[0]) * cross
        cy += (a[1] + b[1]) * cross
    return (cx / (6 * area), cy / (6 * area))


def point_in_ring(point, ring) -> bool:
    x, y = point
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def simplify(points, tolerance: float):
    """Douglas-Peucker (iterativ)."""
    if len(points) < 3:
        return list(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        ax, ay = points[first]
        bx, by = points[last]
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        worst, index = 0.0, -1
        for i in range(first + 1, last):
            px, py = points[i]
            distance = (abs(dy * (px - ax) - dx * (py - ay)) / length) if length else math.hypot(px - ax, py - ay)
            if distance > worst:
                worst, index = distance, i
        if worst > tolerance:
            keep[index] = True
            stack.append((first, index))
            stack.append((index, last))
    return [p for p, k in zip(points, keep) if k]


def assemble_rings(ways: list[list]) -> list[list]:
    """Fuegt Weg-Teilstuecke einer Multipolygon-Relation zu geschlossenen Ringen."""
    segments = [list(w) for w in ways if len(w) >= 2]
    rings = []
    while segments:
        ring = segments.pop()
        while ring[0] != ring[-1]:
            for i, segment in enumerate(segments):
                if segment[0] == ring[-1]:
                    ring.extend(segment[1:])
                elif segment[-1] == ring[-1]:
                    ring.extend(reversed(segment[:-1]))
                else:
                    continue
                segments.pop(i)
                break
            else:
                break
        if ring[0] == ring[-1] and len(ring) >= 4:
            rings.append(ring[:-1])
    return rings


def clip_line(points, margin: float = 80.0) -> list[list]:
    """Zerlegt eine Linie in Teilstuecke, die den Kartenausschnitt beruehren."""
    def inside(p):
        return -margin <= p[0] <= WIDTH + margin and -margin <= p[1] <= HEIGHT + margin

    runs, current = [], []
    for i, point in enumerate(points):
        if inside(point):
            if not current and i > 0:
                current.append(points[i - 1])
            current.append(point)
        elif current:
            current.append(point)
            runs.append(current)
            current = []
    if current:
        runs.append(current)
    return [run for run in runs if len(run) >= 2]


# ---------------------------------------------------------------- SVG-Pfade

def number(value: int) -> str:
    """Dezimeter-Ganzzahl -> kompakte Meterangabe."""
    text = f'{value / 10:.1f}'
    return text[:-2] if text.endswith('.0') else text


def path_data(points, closed: bool) -> str:
    quantized = []
    for x, y in points:
        q = (round(x * 10), round(y * 10))
        if not quantized or quantized[-1] != q:
            quantized.append(q)
    if closed and len(quantized) > 1 and quantized[0] == quantized[-1]:
        quantized.pop()
    if len(quantized) < (3 if closed else 2):
        return ''
    parts = [f'M{number(quantized[0][0])} {number(quantized[0][1])}l']
    previous = quantized[0]
    first = True
    for q in quantized[1:]:
        for delta in (q[0] - previous[0], q[1] - previous[1]):
            text = number(delta)
            parts.append(text if first or text.startswith('-') else ' ' + text)
            first = False
        previous = q
    if closed:
        parts.append('z')
    return ''.join(parts)


class Layer:
    def __init__(self) -> None:
        self.parts: list[str] = []
        self.points = 0

    def add_polygon(self, outer, inners=(), tolerance: float = 0.6) -> None:
        ring = simplify(outer + [outer[0]], tolerance)[:-1]
        if len(ring) < 3 or abs(signed_area(ring)) < 4:
            return
        if signed_area(ring) < 0:
            ring.reverse()
        data = path_data(ring, True)
        if not data:
            return
        self.parts.append(data)
        self.points += len(ring)
        for inner in inners:
            hole = simplify(inner + [inner[0]], tolerance)[:-1]
            if len(hole) < 3:
                continue
            if signed_area(hole) > 0:
                hole.reverse()
            hole_data = path_data(hole, True)
            if hole_data:
                self.parts.append(hole_data)
                self.points += len(hole)

    def add_line(self, points, tolerance: float = 0.5) -> None:
        for run in clip_line(points):
            line = simplify(run, tolerance)
            data = path_data(line, False)
            if data:
                self.parts.append(data)
                self.points += len(line)

    def svg(self, css_class: str) -> str:
        if not self.parts:
            return ''
        return f'<path class="{css_class}" d="{"".join(self.parts)}"/>'


def escape(text: str) -> str:
    return text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')


# ---------------------------------------------------------------- Kartenaufbau

GREEN_LANDUSE = {'grass', 'meadow', 'farmland', 'orchard', 'allotments', 'plant_nursery', 'village_green',
                 'recreation_ground', 'greenfield', 'flowerbed'}
GREEN_NATURAL = {'scrub', 'grassland', 'heath', 'wetland'}
GREEN_LEISURE = {'park', 'garden', 'pitch', 'golf_course', 'playground'}
ROAD_CLASSES = {
    'motorway': 'motorway', 'motorway_link': 'motorway',
    'trunk': 'major', 'trunk_link': 'major', 'primary': 'major', 'primary_link': 'major',
    'secondary': 'major', 'secondary_link': 'major', 'tertiary': 'major', 'tertiary_link': 'major',
    'unclassified': 'minor', 'residential': 'minor', 'living_street': 'minor',
    'service': 'service',
}
TERMINAL_LABELS = {
    'Dock A': 'Dock A', 'Dock B/D': 'Dock B', 'Dock E': 'Dock E', 'Airside Center': 'Airside Center',
    'Terminal 1': 'Terminal 1', 'Terminal 2': 'Terminal 2', 'General Aviation Center': 'GAC',
}


def element_polygons(element) -> list[tuple[list, list]]:
    """Liefert (aussenring, innenringe) fuer geschlossene Wege und Multipolygone."""
    if element['type'] == 'way':
        points = geometry_points(element.get('geometry', []))
        if len(points) >= 4 and points[0] == points[-1]:
            return [(points[:-1], [])]
        return []
    if element['type'] == 'relation':
        outers = assemble_rings([geometry_points(m['geometry']) for m in element['members']
                                 if m['type'] == 'way' and m.get('role') != 'inner' and m.get('geometry')])
        inners = assemble_rings([geometry_points(m['geometry']) for m in element['members']
                                 if m['type'] == 'way' and m.get('role') == 'inner' and m.get('geometry')])
        result = []
        for outer in outers:
            holes = [inner for inner in inners if point_in_ring(inner[0], outer)]
            result.append((outer, holes))
        return result
    return []


def collect_stands(stands_data) -> tuple[dict, list[str]]:
    """Standplatz-ID -> (lat, lon) fuer alle Staende des PETRA-Katalogs."""
    catalog = {ref for refs in json.loads(CATALOG.read_text()).values() for ref in refs}
    found: dict[str, list] = {}
    for element in stands_data['elements']:
        tags = element.get('tags', {})
        if tags.get('aeroway') != 'parking_position':
            continue
        ref = OSM_RELABEL.get((element['type'], element['id']), tags.get('ref') or '')
        ref = ref.replace(' ', '').upper()
        if not re.fullmatch(r'[A-Z]\d{2}', ref) or ref[0] not in ZONES:
            continue
        lat = element.get('lat') or element['center']['lat']
        lon = element.get('lon') or element['center']['lon']
        found.setdefault(ref, []).append((lat, lon))

    stands, notes = {}, []
    for ref, positions in sorted(found.items()):
        if ref not in catalog:
            continue
        if len(positions) > 1:
            notes.append(f'{ref}: {len(positions)} OSM-Objekte mit gleicher Kennung, erstes verwendet')
        stands[ref] = {'lat': positions[0][0], 'lon': positions[0][1], 'estimated': False}
    for ref, manual in MANUAL_STANDS.items():
        if ref in catalog and ref not in stands:
            stands[ref] = {'lat': manual['lat'], 'lon': manual['lon'], 'estimated': bool(manual.get('estimated'))}
            notes.append(f'{ref}: hergeleitet ({manual["source"]})')
    missing = sorted(catalog - set(stands))
    if missing:
        notes.append('Katalog-Stände ohne Koordinate: ' + ', '.join(missing))
    extra = sorted(set(found) - catalog)
    if extra:
        notes.append('OSM-Stände ausserhalb des Katalogs (nicht dargestellt): ' + ', '.join(extra))
    return dict(sorted(stands.items())), notes


def place_labels(stands: dict, box_w: float, box_h: float) -> dict:
    """Schiebt ueberlappende Standschilder auseinander (max. 16 m vom Standpunkt)."""
    positions = {ref: list(project(s['lat'], s['lon'])) for ref, s in stands.items()}
    anchors = {ref: tuple(p) for ref, p in positions.items()}
    refs = list(positions)
    gap = 1.0
    for _ in range(120):
        moved = False
        for i, a in enumerate(refs):
            for b in refs[i + 1:]:
                pa, pb = positions[a], positions[b]
                overlap_x = box_w + gap - abs(pa[0] - pb[0])
                overlap_y = box_h + gap - abs(pa[1] - pb[1])
                if overlap_x <= 0 or overlap_y <= 0:
                    continue
                moved = True
                if overlap_y <= overlap_x:
                    shift = overlap_y / 2 * (1 if pa[1] >= pb[1] else -1)
                    pa[1] += shift
                    pb[1] -= shift
                else:
                    shift = overlap_x / 2 * (1 if pa[0] >= pb[0] else -1)
                    pa[0] += shift
                    pb[0] -= shift
        for ref in refs:
            ax, ay = anchors[ref]
            dx, dy = positions[ref][0] - ax, positions[ref][1] - ay
            distance = math.hypot(dx, dy)
            if distance > 16:
                positions[ref] = [ax + dx / distance * 16, ay + dy / distance * 16]
        if not moved:
            break
    return {ref: (anchors[ref], tuple(positions[ref])) for ref in refs}


def boxes_overlap(a, b) -> bool:
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def place_zone_labels(stands: dict, stand_boxes: list, blockers: list) -> dict:
    """Sucht pro Zone eine freie Stelle fuer den Zonennamen nahe der Standgruppe."""
    result = {}
    placed: list = []
    for letter, name in ZONES.items():
        members = [project(s['lat'], s['lon']) for ref, s in stands.items() if ref[0] == letter]
        if not members:
            continue
        cx = sum(p[0] for p in members) / len(members)
        cy = sum(p[1] for p in members) / len(members)
        half_w, half_h = len(name) * 13.5 + 8, 17
        best = None
        for dy in (0, -45, 45, -90, 90, -135, 135, -180, 180):
            for dx in (0, -70, 70, -140, 140, -210, 210):
                x, y = cx + dx, cy + dy
                box = (x - half_w, y - half_h, x + half_w, y + half_h)
                if box[0] < 20 or box[1] < 20 or box[2] > WIDTH - 20 or box[3] > HEIGHT - 20:
                    continue
                score = math.hypot(dx, dy)
                score += 2000 * sum(boxes_overlap(box, other) for other in placed)
                score += 900 * sum(boxes_overlap(box, other) for other in blockers)
                score += 70 * sum(boxes_overlap(box, other) for other in stand_boxes)
                if best is None or score < best[0]:
                    best = (score, x, y, box)
        if best:
            result[letter] = (best[1], best[2])
            placed.append(best[3])
    return result


def build(refresh: bool) -> None:
    data = {name: load(name, refresh) for name in QUERIES}
    timestamp = max(d.get('osm3s', {}).get('timestamp_osm_base', '') for d in data.values())

    layers = {name: Layer() for name in (
        'airport', 'green', 'forest', 'water', 'stream', 'apron', 'taxiway', 'runway', 'taxiline',
        'road-motorway', 'road-major', 'road-minor', 'road-service', 'tunnel',
        'building', 'airport-building', 'terminal',
    )}
    labels: list[tuple] = []
    seen: set[tuple[str, int]] = set()

    def fresh(element) -> bool:
        key = (element['type'], element['id'])
        if key in seen:
            return False
        seen.add(key)
        return True

    aerodrome_rings: list[list] = []
    for element in data['aeroway']['elements']:
        if element.get('tags', {}).get('aeroway') == 'aerodrome':
            for outer, _ in element_polygons(element):
                aerodrome_rings.append(outer)
                layers['airport'].add_polygon(outer, tolerance=1.5)

    def in_airport(point) -> bool:
        return any(point_in_ring(point, ring) for ring in aerodrome_rings)

    # Flaechen: Gruen, Wald, Wasser
    for element in data['land']['elements']:
        tags = element.get('tags', {})
        if not fresh(element):
            continue
        if tags.get('waterway') in {'stream', 'river', 'canal', 'ditch'} and element['type'] == 'way':
            if tags.get('tunnel') in {'yes', 'culvert'}:
                continue
            points = geometry_points(element['geometry'])
            if touches_map(points):
                layers['stream'].add_line(points, 1.0)
            continue
        if tags.get('landuse') == 'forest' or tags.get('natural') == 'wood':
            target = 'forest'
        elif tags.get('natural') == 'water' or tags.get('landuse') == 'basin':
            target = 'water'
        elif (tags.get('landuse') in GREEN_LANDUSE or tags.get('natural') in GREEN_NATURAL
              or tags.get('leisure') in GREEN_LEISURE):
            target = 'green'
        else:
            continue
        for outer, inners in element_polygons(element):
            if touches_map(outer):
                layers[target].add_polygon(outer, inners, 1.0)

    # Flugbetriebsflaechen
    runway_labels = []
    for element in data['aeroway']['elements']:
        tags = element.get('tags', {})
        kind = tags.get('aeroway')
        if kind in {'aerodrome', 'parking_position'} or not fresh(element):
            continue
        if kind in {'apron', 'helipad'}:
            for outer, inners in element_polygons(element):
                if touches_map(outer):
                    layers['apron'].add_polygon(outer, inners, 0.6)
        elif kind == 'taxiway' and element['type'] == 'way':
            points = geometry_points(element['geometry'])
            if touches_map(points):
                layers['taxiway'].add_line(points, 0.6)
                layers['taxiline'].add_line(points, 0.6)
        elif kind == 'runway' and element['type'] == 'way':
            points = geometry_points(element['geometry'])
            if not touches_map(points):
                continue
            ref = tags.get('ref', '')
            if tags.get('width') and ref and '/' in ref and not ref.startswith('H'):
                layers['runway'].add_line(points, 0.3)
                runway_labels.append((ref, points))
            else:
                layers['taxiway'].add_line(points, 0.6)
        elif kind in {'terminal', 'hangar', 'tower'}:
            target = 'terminal' if kind == 'terminal' else 'airport-building'
            for outer, inners in element_polygons(element):
                if not touches_map(outer):
                    continue
                layers[target].add_polygon(outer, inners, 0.5)
                label = TERMINAL_LABELS.get(tags.get('name', ''))
                if label:
                    cx, cy = centroid(outer)
                    x0, y0, x1, y1 = bbox_of(outer)
                    if 0 < cx < WIDTH and 0 < cy < HEIGHT:
                        labels.append((cx, cy, label, 'm-lbl-building', x1 - x0, y1 - y0, outer))

    # Gebaeude
    for element in data['buildings']['elements']:
        tags = element.get('tags', {})
        if not fresh(element):
            continue
        for outer, inners in element_polygons(element):
            if not touches_map(outer):
                continue
            target = 'airport-building' if in_airport(centroid(outer)) else 'building'
            layers[target].add_polygon(outer, inners, 0.5)

    # Strassen
    for element in data['highways']['elements']:
        tags = element.get('tags', {})
        road_class = ROAD_CLASSES.get(tags.get('highway'))
        if not road_class or element['type'] != 'way' or not fresh(element):
            continue
        points = geometry_points(element['geometry'])
        if not touches_map(points) or tags.get('area') == 'yes':
            continue
        airside = in_airport(points[len(points) // 2])
        if road_class == 'service' and not airside and tags.get('service') in {'parking_aisle', 'driveway', 'alley',
                                                                             'drive-through'}:
            continue
        if tags.get('tunnel') in {'yes', 'building_passage'} or tags.get('covered') == 'yes':
            if airside or road_class != 'service':
                layers['tunnel'].add_line(points, 0.6)
            continue
        layers[f'road-{road_class}'].add_line(points, 0.6 if road_class == 'service' else 0.8)

    stands, stand_notes = collect_stands(data['stands'])
    box_w, box_h = 21.0, 11.0
    placements = place_labels(stands, box_w, box_h)

    # --- SVG zusammensetzen
    svg: list[str] = []
    georef = {
        'origin': {'label': 'The Circle', 'latitude': ORIGIN_LAT, 'longitude': ORIGIN_LON},
        'metersPerUnit': 1,
        'metersPerDegreeLatitude': round(M_PER_DEG_LAT, 4),
        'metersPerDegreeLongitude': round(M_PER_DEG_LON, 4),
        'originX': -MIN_X,
        'originY': MAX_Y,
        'formula': 'x = (lon - originLon) * metersPerDegreeLongitude + originX; '
                   'y = originY - (lat - originLat) * metersPerDegreeLatitude',
        'source': 'OpenStreetMap contributors, ODbL 1.0',
        'osmTimestamp': timestamp,
    }
    svg.append(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH:g} {HEIGHT:g}" '
        f'role="img" aria-labelledby="m-title m-desc">'
    )
    svg.append('<title id="m-title">Flughafen Zürich · Standplatzkarte</title>')
    svg.append(
        '<desc id="m-desc">Georeferenzierte Karte der Vorfeld-Standplätze. 1 Einheit = 1 Meter, Norden oben, '
        'Fixpunkt The Circle. Kartendaten © OpenStreetMap-Mitwirkende (ODbL). '
        'Nicht für sicherheitskritische Zwecke.</desc>'
    )
    svg.append(f'<metadata id="m-georef">{escape(json.dumps(georef, ensure_ascii=False))}</metadata>')
    svg.append('<style>' + STYLE + '</style>')
    svg.append(f'<defs><clipPath id="m-clip"><rect width="{WIDTH:g}" height="{HEIGHT:g}"/></clipPath></defs>')
    svg.append('<g id="m-base" clip-path="url(#m-clip)">')
    svg.append(f'<rect class="m-land" width="{WIDTH:g}" height="{HEIGHT:g}"/>')
    for name in ('airport', 'green', 'forest', 'water'):
        svg.append(layers[name].svg(f'm-{name}'))
    svg.append(layers['stream'].svg('m-stream'))
    svg.append(layers['apron'].svg('m-apron'))
    svg.append(layers['taxiway'].svg('m-taxiway'))
    svg.append(layers['runway'].svg('m-runway'))
    svg.append(layers['taxiline'].svg('m-taxiline'))
    svg.append(layers['runway'].svg('m-runway-mark'))
    for name in ('service', 'minor', 'major', 'motorway'):
        svg.append(layers[f'road-{name}'].svg(f'm-road-case m-{name}-case'))
    for name in ('service', 'minor', 'major', 'motorway'):
        svg.append(layers[f'road-{name}'].svg(f'm-road m-{name}'))
    svg.append(layers['building'].svg('m-building'))
    svg.append(layers['airport-building'].svg('m-airport-building'))
    svg.append(layers['terminal'].svg('m-terminal'))
    svg.append(layers['tunnel'].svg('m-tunnel'))

    # Beschriftungen
    svg.append('<g id="m-labels">')
    for ref, points in runway_labels:
        (x0, y0), (x1, y1) = points[0], points[-1]
        angle = math.degrees(math.atan2(y1 - y0, x1 - x0))
        if angle > 90:
            angle -= 180
        elif angle < -90:
            angle += 180
        for fraction in (0.3, 0.7):
            px, py = x0 + (x1 - x0) * fraction, y0 + (y1 - y0) * fraction
            if 60 < px < WIDTH - 60 and 60 < py < HEIGHT - 60:
                svg.append(
                    f'<text class="m-lbl-runway" transform="translate({px:.0f} {py:.0f}) rotate({angle:.1f})" '
                    f'dy="10">PISTE {escape(ref)}</text>'
                )
    stand_boxes = [(label[0] - box_w / 2, label[1] - box_h / 2, label[0] + box_w / 2, label[1] + box_h / 2)
                   for _, label in placements.values()]
    blockers = [bbox_of(outer) for *_, outer in labels]
    blockers += [(cx - len(label) * 5 - 6, cy - 12, cx + len(label) * 5 + 6, cy + 12) for cx, cy, label, *_ in labels]
    for letter, (x, y) in place_zone_labels(stands, stand_boxes, blockers).items():
        svg.append(f'<text class="m-lbl-zone" x="{x:.0f}" y="{y:.0f}" dy="11">{escape(ZONES[letter].upper())}</text>')
    for cx, cy, label, css_class, *_ in labels:
        svg.append(f'<text class="{css_class}" x="{cx:.0f}" y="{cy:.0f}" dy="5">{escape(label)}</text>')
    for element in data['misc']['elements']:
        tags = element.get('tags', {})
        if element['type'] == 'node' and tags.get('name') == 'Butzenbüel':
            x, y = project(element['lat'], element['lon'])
            svg.append(f'<text class="m-lbl-place" x="{x:.0f}" y="{y:.0f}" dy="26">Butzenbüel</text>')
    ox, oy = project(ORIGIN_LAT, ORIGIN_LON)
    svg.append(
        f'<g id="m-fixpoint" transform="translate({ox:.1f} {oy:.1f})">'
        '<circle class="m-fix-ring" r="9"/><circle class="m-fix-dot" r="2.6"/>'
        '<path class="m-fix-cross" d="M-14 0H-9M9 0H14M0-14V-9M0 9V14"/>'
        '<text class="m-lbl-place" y="-18">The Circle · Fixpunkt</text></g>'
    )
    svg.append('</g>')
    svg.append('</g>')

    # Standplaetze
    svg.append('<g id="m-stands">')
    leaders = []
    for ref, (anchor, label) in placements.items():
        if math.hypot(label[0] - anchor[0], label[1] - anchor[1]) > 2.5:
            leaders.append(f'M{anchor[0]:.1f} {anchor[1]:.1f}L{label[0]:.1f} {label[1]:.1f}')
    if leaders:
        svg.append(f'<path class="m-stand-leader" d="{"".join(leaders)}"/>')
    for ref, (anchor, label) in placements.items():
        css_class = 'm-stand m-stand-est' if stands[ref]['estimated'] else 'm-stand'
        svg.append(
            f'<g class="{css_class}" data-stand="{ref}" transform="translate({label[0]:.1f} {label[1]:.1f})">'
            f'<rect x="{-box_w / 2:g}" y="{-box_h / 2:g}" width="{box_w:g}" height="{box_h:g}" rx="3.2"/>'
            f'<text y="2.9">{ref}</text></g>'
        )
    svg.append('</g>')

    # Kartenrahmen: Titel, Massstab, Nordpfeil, Quellenangabe (in der App ausgeblendet)
    scale_x, scale_y = 70, HEIGHT - 70
    svg.append('<g id="m-chrome">')
    svg.append(
        '<g transform="translate(40 40)"><rect class="m-panel" width="760" height="118" rx="18"/>'
        '<text class="m-title" x="30" y="56">Flughafen Zürich · Standplätze</text>'
        '<text class="m-subtitle" x="30" y="92">Georeferenziert · 1 Einheit = 1 m · Fixpunkt The Circle</text></g>'
    )
    svg.append(
        f'<g transform="translate({scale_x} {scale_y})"><rect class="m-panel" x="-24" y="-52" width="560" height="84" rx="14"/>'
        '<path class="m-scale" d="M0 0V-12M0 0H500M250 0V-8M500 0V-12"/>'
        '<text class="m-scale-text" x="0" y="-22">0</text><text class="m-scale-text" x="250" y="-22">250</text>'
        '<text class="m-scale-text" x="500" y="-22">500 m</text></g>'
    )
    svg.append(
        f'<g transform="translate({WIDTH - 110} 110)"><circle class="m-panel" r="56"/>'
        '<path class="m-north" d="M0-40L16 22L0 10L-16 22Z"/><text class="m-north-text" y="46">N</text></g>'
    )
    svg.append(
        f'<text class="m-credit" x="{WIDTH - 24:g}" y="{HEIGHT - 24:g}">Kartendaten © OpenStreetMap-Mitwirkende (ODbL) · '
        f'Stand {timestamp[:10]} · Nicht für sicherheitskritische Zwecke</text>'
    )
    svg.append('</g>')
    svg.append('</svg>')

    SVG_OUT.parent.mkdir(parents=True, exist_ok=True)
    SVG_OUT.write_text('\n'.join(part for part in svg if part) + '\n', encoding='utf-8')

    write_js(stands)
    write_php(stands)
    write_roads(data['highways'])

    total_points = sum(layer.points for layer in layers.values())
    print(f'map.svg: {SVG_OUT.stat().st_size / 1024:.0f} KB, {total_points} Stützpunkte, OSM-Stand {timestamp}')
    for name, layer in layers.items():
        print(f'  {name:18s} {len(layer.parts):5d} Teile {layer.points:6d} Punkte')
    print(f'Standplätze: {len(stands)} ({sum(1 for s in stands.values() if s["estimated"])} geschätzt)')
    for note in stand_notes:
        print('  Hinweis:', note)


def write_roads(highways: dict) -> None:
    tunnel_ids = {29187193, 29187195}
    # Internal links without access=no: Tango apron, tunnel roundabout and Golf.
    internal_links = {875704884, 1117144529, 1434845896, 715182998, 715182999}
    restricted = [
        way for way in highways['elements']
        if way['type'] == 'way' and way.get('tags', {}).get('highway') == 'service'
        and (way.get('tags', {}).get('access') == 'no' or way['id'] in internal_links)
        and not any(way.get('tags', {}).get(key) == 'no' for key in ('motor_vehicle', 'motorcar'))
        and way.get('tags', {}).get('area') != 'yes'
    ]
    apron_nodes = {node for way in restricted if way['id'] in tunnel_ids for node in way.get('nodes', [])}
    apron_ways = set()
    while True:
        connected = [way for way in restricted if way['id'] not in apron_ways
                     and apron_nodes.intersection(way.get('nodes', []))]
        if not connected:
            break
        for way in connected:
            apron_ways.add(way['id'])
            apron_nodes.update(way.get('nodes', []))
    points: dict[int, tuple[float, float]] = {}
    edges = []
    for way in highways['elements']:
        tags = way.get('tags', {})
        nodes, geometry = way.get('nodes', []), way.get('geometry', [])
        if (way['type'] != 'way' or way['id'] not in apron_ways or tags.get('area') == 'yes'
                or tags.get('motor_vehicle') == 'no'
                or tags.get('motorcar') == 'no' or len(nodes) != len(geometry) or len(nodes) < 2):
            continue
        projected = geometry_points(geometry)
        if not touches_map(projected, 100):
            continue
        points.update(zip(nodes, projected))
        direction = tags.get('oneway', '')
        if not direction and tags.get('junction') == 'roundabout':
            direction = 'yes'
        if direction not in {'', 'yes', '1', 'true', '-1', 'no', '0', 'false'}:
            continue
        for a, b in zip(nodes, nodes[1:]):
            if a == b:
                continue
            edges.append((a, b, -1 if direction == '-1' else 1 if direction in {'yes', '1', 'true'} else 0,
                          50 if way['id'] in tunnel_ids else 30))

    indexes = {node: i for i, node in enumerate(points)}
    data = {
        'nodes': [[round(x, 2), round(y, 2)] for x, y in points.values()],
        'edges': [[indexes[a], indexes[b], direction, speed] for a, b, direction, speed in edges],
    }
    ROADS_OUT.write_text(json.dumps(data, separators=(',', ':')) + '\n', encoding='utf-8')


def write_js(stands: dict) -> None:
    lines = [
        '// AUTOMATISCH ERZEUGT von tools/build_airport_map.py — nicht von Hand bearbeiten.',
        '// Kartendaten © OpenStreetMap-Mitwirkende, Open Database License (ODbL).',
        '',
        'export const MAP_PROJECTION = {',
        "  originLabel: 'The Circle',",
        f'  originLatitude: {ORIGIN_LAT},',
        f'  originLongitude: {ORIGIN_LON},',
        f'  metersPerDegreeLatitude: {M_PER_DEG_LAT:.4f},',
        f'  metersPerDegreeLongitude: {M_PER_DEG_LON:.4f},',
        f'  originX: {-MIN_X:g},',
        f'  originY: {MAX_Y:g},',
        f'  width: {WIDTH:g},',
        f'  height: {HEIGHT:g},',
        '}',
        '',
        '// Standplatz -> [Breitengrad, Längengrad]; hergeleitete Positionen sind markiert.',
        'export const STAND_COORDINATES = {',
    ]
    for ref, stand in stands.items():
        note = '  // hergeleitet' if stand['estimated'] else ''
        lines.append(f"  {ref}: [{stand['lat']:.7f}, {stand['lon']:.7f}],{note}")
    lines.append('}')
    lines.append('')
    JS_OUT.parent.mkdir(parents=True, exist_ok=True)
    JS_OUT.write_text('\n'.join(lines), encoding='utf-8')


def write_php(stands: dict) -> None:
    lines = [
        '<?php',
        'declare(strict_types=1);',
        '',
        '// AUTOMATISCH ERZEUGT von tools/build_airport_map.py — nicht von Hand bearbeiten.',
        '// Kartendaten © OpenStreetMap-Mitwirkende, Open Database License (ODbL).',
        '// Standplatz => [Breitengrad, Längengrad]',
        'return [',
    ]
    for ref, stand in stands.items():
        lines.append(f"    '{ref}' => [{stand['lat']:.7f}, {stand['lon']:.7f}],")
    lines.append('];')
    lines.append('')
    PHP_OUT.write_text('\n'.join(lines), encoding='utf-8')


STYLE = """
#m-base text,#m-stands text,#m-chrome text{font-family:Inter,"Helvetica Neue",Arial,sans-serif;text-anchor:middle}
.m-land{fill:#eef0f3}
.m-airport{fill:#e4e7ec}
.m-green{fill:#d9ecd3}
.m-forest{fill:#bfdcbb}
.m-water{fill:#a8d2f1}
.m-stream{fill:none;stroke:#a8d2f1;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
.m-apron{fill:#d5d9e0}
.m-taxiway{fill:none;stroke:#c9ced7;stroke-width:24;stroke-linecap:round;stroke-linejoin:round}
.m-runway{fill:none;stroke:#7d8590;stroke-width:60;stroke-linecap:butt;stroke-linejoin:round}
.m-runway-mark{fill:none;stroke:#fff;stroke-width:2.2;stroke-dasharray:30 26;opacity:.85}
.m-taxiline{fill:none;stroke:#e3b622;stroke-width:.75;vector-effect:non-scaling-stroke;stroke-linejoin:round;opacity:.8}
.m-road-case,.m-road{fill:none;stroke-linecap:round;stroke-linejoin:round}
.m-road-case{stroke:#bfc5cf}
.m-road{stroke:#fff}
.m-service-case{stroke-width:6.4}.m-service{stroke-width:4.6}
.m-minor-case{stroke-width:9}.m-minor{stroke-width:7}
.m-major-case{stroke-width:13}.m-major{stroke-width:10.6}
.m-motorway-case{stroke-width:17;stroke:#e0a21a}.m-motorway{stroke-width:13.6;stroke:#fbd874}
.m-tunnel{fill:none;stroke:#8a93a0;stroke-width:3.4;stroke-dasharray:9 7;stroke-linecap:round;opacity:.75}
.m-building{fill:#e2ded5;stroke:#cdc8bc;stroke-width:.5}
.m-airport-building{fill:#c6ccd6;stroke:#a7afbd;stroke-width:.6}
.m-terminal{fill:#9aa6ba;stroke:#74829a;stroke-width:.8}
.m-lbl-runway{font-size:30px;font-weight:800;fill:#fff;letter-spacing:3px;opacity:.92}
.m-lbl-zone{font-size:30px;font-weight:800;fill:#475569;letter-spacing:5px;opacity:.55;stroke:#fff;stroke-width:5;stroke-opacity:.6;paint-order:stroke;stroke-linejoin:round}
.m-lbl-building{font-size:17px;font-weight:700;fill:#1e293b;stroke:#fff;stroke-width:4;paint-order:stroke;stroke-linejoin:round}
.m-lbl-place{font-size:15px;font-weight:700;fill:#334155;stroke:#fff;stroke-width:4;paint-order:stroke;stroke-linejoin:round}
.m-fix-ring{fill:#fff;stroke:#0f172a;stroke-width:2.2}
.m-fix-dot{fill:#0f172a}
.m-fix-cross{stroke:#0f172a;stroke-width:2;stroke-linecap:round}
.m-stand-leader{fill:none;stroke:#be123c;stroke-width:.7;opacity:.6}
.m-stand rect{fill:#fff1f3;stroke:#e11d48;stroke-width:1}
.m-stand text{font-size:7.6px;font-weight:800;fill:#9f1239}
.m-stand-est rect{stroke-dasharray:2.4 1.8;fill:#fff}
.m-panel{fill:#fff;fill-opacity:.94;stroke:#cbd5e1;stroke-width:1.5}
.m-title{font-size:42px;font-weight:800;fill:#0f172a;text-anchor:start !important}
.m-subtitle{font-size:23px;font-weight:500;fill:#475569;text-anchor:start !important}
.m-scale{fill:none;stroke:#0f172a;stroke-width:3.5}
.m-scale-text{font-size:22px;font-weight:700;fill:#0f172a}
.m-north{fill:#0f172a}
.m-north-text{font-size:22px;font-weight:800;fill:#0f172a}
.m-credit{font-size:17px;font-weight:600;fill:#334155;stroke:#fff;stroke-width:5;paint-order:stroke;text-anchor:end !important}
""".replace('\n', '')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--refresh', action='store_true', help='OSM-Auszug neu von der Overpass-API laden')
    build(parser.parse_args().refresh)
