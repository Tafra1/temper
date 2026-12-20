"""Capture d'écran de la régie avec des données factices réalistes, pour juger un habillage.
Usage : python3 tests/e2e/screenshot.py [habillage] [largeur]   (après `npx vite build`)"""
import json, subprocess, sys, time, urllib.parse, re, unicodedata
from playwright.sync_api import sync_playwright

SKIN = sys.argv[1] if len(sys.argv) > 1 else 'affiche'
WIDTH = int(sys.argv[2]) if len(sys.argv) > 2 else 430
PORT = 4174
REFUSAL = len(sys.argv) > 3 and sys.argv[3] == 'refus'
T0 = time.time()

def slug(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn').lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')

PALETTE = ['#b5523b', '#3b6fb5', '#5b8f4e', '#8a4fa3', '#c79a2e', '#2e8f8f', '#a34f6b']
def cover(title):
    h = sum(map(ord, title)); c1 = PALETTE[h % len(PALETTE)]; c2 = PALETTE[(h + 3) % len(PALETTE)]
    svg = (f"<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'>"
           f"<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#f6efe2'/><stop offset='.55' stop-color='{c1}'/><stop offset='1' stop-color='#1a1410'/></linearGradient></defs>"
           f"<rect width='300' height='300' fill='url(#g)'/><circle cx='{90 + h % 120}' cy='{110 + h % 70}' r='62' fill='{c2}'/>"
           f"<circle cx='{90 + h % 120}' cy='{98 + h % 70}' r='26' fill='#f1d9b8'/><rect x='0' y='236' width='300' height='22' fill='#111'/></svg>")
    return 'data:image/svg+xml,' + urllib.parse.quote(svg)

def item(title, artist, dur=258000):
    return {'id': slug(title + artist), 'type': 'track', 'name': title, 'uri': 'spotify:track:' + slug(title + artist),
            'duration_ms': dur, 'artists': [{'name': artist}], 'album': {'images': [{'url': cover(title)}, {'url': cover(title)}]}}

SUGG = {'suggestions': {
    'confort': [{'title': 'Get Lucky', 'artist': 'Daft Punk', 'why': 'Même tempo, groove disco-funk que la salle reconnaît', 'bpm': 121, 'bpmSource': 'mesure', 'onTarget': True}],
    'decouverte': [{'title': 'The Glow of Love', 'artist': 'Change', 'why': 'Disco italo-new-yorkais de 1980, voix de Luther Vandross', 'bpm': 119, 'bpmSource': 'mesure', 'onTarget': True}],
    'surprise': [{'title': 'Les Démons de minuit', 'artist': 'Images', 'why': 'Pont vers la variété française des années 80', 'bpm': 128, 'bpmSource': 'estimation', 'onTarget': None}],
}, 'tempo': {'current': 116, 'key': 'F♯m', 'window': {'min': 119, 'max': 126}}, 'model': 'x', 'ms': 1}

CATALOGUE = {t: a for t, a in [('Get Lucky', 'Daft Punk'), ('The Glow of Love', 'Change'), ('Les Démons de minuit', 'Images'), ('Aïcha', 'Khaled'), ("Let's Groove", 'Earth, Wind & Fire')]}

def handle(route, request):
    url = urllib.parse.urlparse(request.url)
    qs = urllib.parse.parse_qs(url.query)
    ok = lambda d: route.fulfill(status=200, content_type='application/json', body=json.dumps(d))
    if url.path.endswith('/api/suggest'): return ok(SUGG)
    if 'accounts.spotify.com' in request.url: return ok({'access_token': 't', 'expires_in': 3600})
    if url.path.endswith('/currently-playing'):
        if REFUSAL: return route.fulfill(status=403, content_type='text/plain', body='Check settings on https://developer.spotify.com/dashboard, the user may not be registered.')
        return ok({'item': item('Billie Jean', 'Michael Jackson', 294000), 'is_playing': True, 'progress_ms': 97000 + int((time.time() - T0) * 1000)})
    if url.path.endswith('/v1/search'):
        q = qs['q'][0]
        hits = [item(t, a) for t, a in CATALOGUE.items() if slug(t) in slug(q)]
        return ok({'tracks': {'items': hits[:3]}})
    return route.fulfill(status=204, body='')

queue = {'items': [
    {'id': 'q1', 'key': 'aicha|khaled', 'title': 'Aïcha', 'artist': 'Khaled', 'uri': 'spotify:track:a', 'image': cover('Aïcha'), 'source': 'human', 'addedBy': 'Sara', 'bpm': 85, 'bpmSource': 'mesure'},
    {'id': 'q2', 'key': 'let s groove|earth', 'title': "Let's Groove", 'artist': 'Earth, Wind & Fire', 'uri': 'spotify:track:b', 'image': cover("Let's Groove"), 'source': 'human', 'addedBy': 'Régie', 'bpm': 123, 'bpmSource': 'mesure'},
], 'streak': 0}

def ctrack(t, a): return {'id': slug(t + a), 'uri': 'spotify:track:' + slug(t + a), 'title': t, 'artist': a, 'image': cover(t), 'key': slug(t) + '|' + slug(a), 'durationMs': 240000}
carnet = {'loadedAt': 1, 'playlists': [
    {'id': 'p1', 'name': 'No Spain', 'tracks': [ctrack('Chan Chan', 'Buena Vista Social Club'), ctrack('La Vida Es Un Carnaval', 'Celia Cruz'), ctrack('Quimbara', 'Celia Cruz, Johnny Pacheco'), ctrack('El Cuarto de Tula', 'Buena Vista Social Club')]},
    {'id': 'p2', 'name': 'Le lycée', 'tracks': [ctrack("L'aventurier", 'Indochine')] * 1},
    {'id': 'p3', 'name': 'Sidi Réveillon', 'tracks': [ctrack('Ya Rayah', 'Rachid Taha')]},
    {'id': 'p4', 'name': 'Birthday éléphant blanc', 'tracks': [ctrack('Cola', 'CamelPhat, Elderbrook')]},
    {'id': 'p5', 'name': 'Congiura di Tangeri', 'tracks': [ctrack('Sarà perché ti amo', 'Ricchi E Poveri')]},
]}

carte = {'v': 1, 'artists': {
    'buena vista social club': {'name': 'Buena Vista Social Club', 'dz': {'id': 1, 'fans': 1, 'voisins': ['Compay Segundo', 'Rubén González', 'Ibrahím Ferrer', 'Omara Portuondo', 'Eliades Ochoa']},
                                'mb': {'type': 'Group', 'country': 'CU', 'area': 'Cuba', 'begin': '1996', 'tags': ['son cubano', 'latin', 'bolero']}},
    'celia cruz': {'name': 'Celia Cruz', 'dz': {'id': 2, 'fans': 1, 'voisins': ['Willie Colón', 'Tito Puente', 'Johnny Pacheco']},
                   'mb': {'type': 'Person', 'country': 'CU', 'area': 'Cuba', 'begin': '1925-10-21', 'tags': ['salsa', 'latin']}},
}, 'tracks': {
    slug('Chan Chan') + '|' + slug('Buena Vista Social Club'): {'facts': {'bpm': 83, 'key': 'Dm', 'rank': 833146, 'gain': -14.4, 'edition': 1997}, 'year': 1997},
    slug('La Vida Es Un Carnaval') + '|' + slug('Celia Cruz'): {'facts': {'bpm': 104, 'key': None, 'rank': 706975, 'gain': -13, 'edition': 2017}, 'year': 1998},
    slug('Quimbara') + '|' + slug('Celia Cruz, Johnny Pacheco'): {'facts': {'bpm': None, 'key': None, 'rank': 500000, 'gain': -10, 'edition': 2003}},
}}

server = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    time.sleep(2.5)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': WIDTH, 'height': 900}, device_scale_factor=2)
        ctx.add_init_script(f"""
            localStorage.setItem('spotify_token', 't'); localStorage.setItem('spotify_refresh', 'r');
            localStorage.setItem('spotify_expires', String(Date.now() + 3600e3));
            localStorage.setItem('dq_skin', {json.dumps(SKIN)});
            localStorage.setItem('dq_carnet_v1', {json.dumps(json.dumps(carnet))});
            localStorage.setItem('dq_carte_v1', {json.dumps(json.dumps(carte))});
            if (!localStorage.getItem('dq_queue_v1')) localStorage.setItem('dq_queue_v1', {json.dumps(json.dumps(queue))});
        """)
        page = ctx.new_page()
        page.route('**/api/suggest', handle)
        page.route('https://api.spotify.com/**', handle)
        page.route('https://accounts.spotify.com/**', handle)
        page.goto(f'http://localhost:{PORT}/')
        if REFUSAL:
            page.wait_for_selector('[data-refusal=allowlist]', timeout=15000)
        else:
            page.wait_for_selector('[data-slot=surprise]', timeout=15000)
            page.get_by_role('button', name='Monter', exact=True).click()
            page.wait_for_selector('[data-slot=surprise]', timeout=15000)
        if not REFUSAL:
            page.locator('[data-carnet-row="Chan Chan"] [role=button]').click()
        page.wait_for_timeout(600)
        out = f"/tmp/regie-{SKIN}-{WIDTH}{'-refus' if REFUSAL else ''}.png"
        page.screenshot(path=out, full_page=True)
        print(out)
        browser.close()
finally:
    server.terminate()
