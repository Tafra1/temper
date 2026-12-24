"""Essai simulé de la régie : un faux Spotify et un faux cerveau, un vrai navigateur.

Lance l'application construite (vite preview), remplace Spotify et /api/suggest par des
simulateurs, et déroule une soirée miniature avec des morceaux de 16 secondes :
  1. pilote automatique : une suite est proposée puis transmise à Spotify au dernier moment ;
  2. un titre inventé par le cerveau est remplacé par son remplaçant ;
  3. choix humains (carte, recherche, « juste après ») : ils passent avant la proposition ;
  4. un invité lance autre chose : la proposition déjà transmise est sautée, la suite est recalculée.

Usage : python3 tests/e2e/regie_sim.py   (après `npx vite build`)
"""
import json, re, subprocess, sys, time, unicodedata, urllib.parse
from playwright.sync_api import sync_playwright

PORT = 4173
DUR = 16000          # durée d'un morceau simulé (ms)
WINDOW = 8000        # fenêtre d'envoi à Spotify pour l'essai (ms)

def slug(s):
    s = unicodedata.normalize('NFD', s)
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn').lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')

class FakeSpotify:
    def __init__(self):
        self.registry = {}            # slug(titre) -> (titre, artiste)
        self.queue = []               # uris en file
        self.history = []             # [(titre, début, fin)]
        self.adds = []                # uris ajoutés, dans l'ordre
        self.skips = 0
        self.context_n = 0
        self.current = None
        self.started = 0.0
        self.play(('Billie Jean', 'Michael Jackson'))

    def item(self, title, artist):
        self.registry[slug(title)] = (title, artist)
        tid = slug(title + ' ' + artist)
        return {'id': tid, 'type': 'track', 'name': title, 'uri': f'spotify:track:{tid}',
                'duration_ms': DUR, 'artists': [{'name': artist}], 'album': {'images': []}}

    def play(self, pair):
        now = time.time()
        if self.current:
            self.history.append((self.current[0], self.started, now))
        self.current, self.started = pair, now

    def by_uri(self, uri):
        tid = uri.split(':')[-1]
        for title, artist in self.registry.values():
            if slug(title + ' ' + artist) == tid:
                return (title, artist)
        raise KeyError(uri)

    def advance(self):
        if self.queue:
            self.play(self.by_uri(self.queue.pop(0)))
        else:
            self.context_n += 1
            self.play((f'Contexte Spotify {self.context_n}', 'Radio'))

    def state(self):
        while (time.time() - self.started) * 1000 >= DUR:
            self.advance()
        return {'item': self.item(*self.current), 'is_playing': True,
                'progress_ms': int((time.time() - self.started) * 1000)}

    def search(self, q):
        if 'invente' in slug(q):
            return []
        m = re.match(r'track:(.+) artist:(.+)', q)
        if m:
            return [self.item(m.group(1).strip(), m.group(2).strip())]
        hits = [self.item(t, a) for s, (t, a) in list(self.registry.items()) if s and s in slug(q) or slug(q) in s]
        return hits[:6]

PLAYLISTS = {
    'pl1': ('No Spain', [('Chan Chan', 'Buena Vista Social Club'), ('Candela', 'Buena Vista Social Club'), ('Guantanamera', 'Celia Cruz')]),
    'pl2': ('Le lycée', [('Around the World', 'Daft Punk'), ('Hey Ya!', 'OutKast'), ('Seven Nation Army', 'The White Stripes')]),
    'pl3': ('Sidi Réveillon', [(f'Réveillon {i}', f'Groupe {i}') for i in range(1, 131)]),      # plus d'une page
    'pl4': ('Birthday éléphant blanc', [('Happy', 'Pharrell Williams'), ('Around the World', 'Daft Punk')]),
    'pl5': ('Congiura di Tangeri', [('Ya Rayah', 'Rachid Taha')]),
    'pl6': ('Sport', [('Eye of the Tiger', 'Survivor')]),
    'pl7': ('Podcasts du matin', []),
}

spot = FakeSpotify()
spot.registry[slug('Aïcha')] = ('Aïcha', 'Khaled')
suggest_calls = []
carte_calls = []
mb_calls = []

BPMS = {}                       # titre → tempo simulé

def fake_suggest(body):
    suggest_calls.append(body)
    base = body['current']['title'] if body.get('current') else 'rien'
    n = len(suggest_calls)
    base_bpm = BPMS.setdefault(base, 100)
    step = {'MONTER': 6, 'DESCENDRE': -6}.get(body['intention'], 0)
    window = {'MONTER': (3, 10), 'DESCENDRE': (-10, -3), 'STABLE': (-5, 5)}.get(body['intention'])
    def mk(slot, i):
        title = f'{slot.capitalize()} {n}.{i} après {base}'
        BPMS[title] = base_bpm + step
        return {'title': title, 'artist': f'Artiste {slot} {n}.{i}', 'why': f'Raison {slot} {n}',
                'bpm': base_bpm + step, 'bpmSource': 'mesure', 'onTarget': None if slot == 'surprise' or not window else True}
    out = {slot: [mk(slot, i) for i in (1, 2, 3)] for slot in ('confort', 'decouverte', 'surprise')}
    out['confort'][0] = {'title': f'Titre INVENTE {n}', 'artist': 'Personne', 'why': 'ne doit jamais apparaître', 'bpm': 120}
    anchor = body.get('anchorBpm') if body['intention'] == 'STABLE' else None
    centre = anchor or base_bpm
    tempo = {'current': base_bpm, 'key': 'Am', 'anchor': anchor, 'window': {'min': centre + window[0], 'max': centre + window[1]} if window else None}
    return {'suggestions': out, 'tempo': tempo, 'model': 'simulateur', 'ms': 1}

def handle(route, request):
    url, method = request.url, request.method
    path = urllib.parse.urlparse(url)
    qs = urllib.parse.parse_qs(path.query)
    ok = lambda data, status=200: route.fulfill(status=status, content_type='application/json', body=json.dumps(data))
    if path.path.endswith('/api/suggest'):
        return ok(fake_suggest(json.loads(request.post_data)))
    if path.path.endswith('/api/carte'):
        body = json.loads(request.post_data)
        carte_calls.append(body)
        return ok({
            'artists': {a: {'id': 1, 'fans': 10, 'voisins': [f'Voisin de {a}', 'Autre voisin']} for a in body.get('artists', [])},
            'tracks': [{**t, 'facts': {'bpm': 104, 'key': 'Am', 'meter': '4/4', 'rank': 650000, 'gain': -10, 'edition': 2005}} for t in body.get('tracks', [])],
            'mbArtists': {},
        })
    if 'musicbrainz.org' in url:
        mb_calls.append(url)
        q = qs['query'][0]
        if '/recording' in path.path:
            return ok({'recordings': [{'first-release-date': '2003-09-09'}, {'first-release-date': '2011'}]})
        name = re.search(r'artist:"(.+)"', q).group(1)
        return ok({'artists': [{'id': 'm1', 'name': name, 'type': 'Group', 'country': 'US', 'area': {'name': 'United States'},
                                'life-span': {'begin': '1992'}, 'tags': [{'name': 'hip hop', 'count': 9}, {'name': 'funk', 'count': 4}]}]})
    if 'accounts.spotify.com' in url:
        return ok({'access_token': 't', 'expires_in': 3600})
    if path.path.endswith('/me/player/currently-playing'):
        return ok(spot.state())
    if path.path.endswith('/me/player/queue') and method == 'POST':
        spot.state()
        uri = qs['uri'][0]
        spot.queue.append(uri); spot.adds.append(uri)
        return route.fulfill(status=204, body='')
    if path.path.endswith('/me/player/next') and method == 'POST':
        spot.skips += 1
        spot.advance()
        return route.fulfill(status=204, body='')
    if path.path.endswith('/v1/me/playlists'):
        return ok({'next': None, 'items': [
            {'id': pid, 'name': name, 'owner': {'display_name': 'Younes'},
             ('tracks' if pid == 'pl6' else 'items'): {'total': len(tracks)}}       # ancien et nouveau nom du champ
            for pid, (name, tracks) in PLAYLISTS.items()]})
    m = re.match(r'.*/v1/playlists/(\w+)/items$', path.path)
    if m:
        name, tracks = PLAYLISTS[m.group(1)]
        offset, limit = int(qs.get('offset', ['0'])[0]), int(qs.get('limit', ['100'])[0])
        field = 'track' if m.group(1) == 'pl2' else 'item'                          # ancien et nouveau nom du champ
        entries = [{'is_local': False, field: spot.item(t, a)} for t, a in tracks[offset:offset + limit]]
        if offset == 0:
            entries.insert(0, {'is_local': True, field: {'type': 'track', 'name': 'Fichier local', 'id': None, 'uri': 'spotify:local:x', 'artists': []}})
            entries.insert(0, {'is_local': False, field: {'type': 'episode', 'name': 'Un podcast', 'id': 'ep1', 'uri': 'spotify:episode:ep1'}})
            entries.insert(0, {'is_local': False, field: None})
        nxt = f'https://api.spotify.com/v1/playlists/{m.group(1)}/items?offset={offset + limit}&limit={limit}' if offset + limit < len(tracks) else None
        return ok({'next': nxt, 'total': len(tracks), 'items': entries})
    if path.path.endswith('/v1/search'):
        return ok({'tracks': {'items': spot.search(qs['q'][0])}})
    return route.fulfill(status=404, body='{}')

failures = []
def check(cond, label):
    print(('  ok   ' if cond else '  ÉCHEC ') + label)
    if not cond: failures.append(label)

def wait_for(pred, timeout=30, label=''):
    end = time.time() + timeout
    while time.time() < end:
        if pred(): return True
        page.wait_for_timeout(300)
    print(f'  (délai dépassé : {label})')
    return False

server = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    time.sleep(2.5)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': 430, 'height': 1400})
        ctx.add_init_script(f"""
            localStorage.setItem('spotify_token', 't'); localStorage.setItem('spotify_refresh', 'r');
            localStorage.setItem('spotify_expires', String(Date.now() + 3600e3));
            localStorage.setItem('dq_send_window_ms', '{WINDOW}');
            localStorage.setItem('dq_mb_interval_ms', '25');
        """)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        page.route('**/api/suggest', handle)
        page.route('**/api/carte', handle)
        page.route('https://musicbrainz.org/**', handle)
        page.route('https://api.spotify.com/**', handle)
        page.route('https://accounts.spotify.com/**', handle)
        spot.play(('Billie Jean', 'Michael Jackson'))     # le chronomètre démarre avec la page
        page.goto(f'http://localhost:{PORT}/')
        text = lambda: page.inner_text('body')

        T0 = time.time()
        stamp = lambda: f'{time.time() - T0:5.1f}s'
        queue_rows = lambda: page.eval_on_selector_all('[data-q]', 'els => els.map(e => [e.dataset.q, e.dataset.title])')
        cards = lambda: page.eval_on_selector_all('[data-slot]', 'els => els.map(e => [e.dataset.slot, e.dataset.title])')
        meta = lambda k: page.get_attribute('[data-now]', f'data-{k}')
        ready_for = lambda title: meta('base') == title and meta('sugg') == 'ok'
        def wait_new_track(timeout=24):
            """Attend le début du prochain morceau, pour agir hors de la fenêtre d'envoi."""
            start = spot.current[0]
            wait_for(lambda: spot.state() and spot.current[0] != start, timeout, 'morceau suivant')
            wait_for(lambda: meta('now') == spot.current[0], 6, 'affichage du morceau')
            return spot.current[0]

        print('0. Carnet : lecture des playlists sur Spotify')
        wait_for(lambda: meta('now') == 'Billie Jean', 10, 'morceau en cours')
        page.get_by_role('button', name='Choisir mes playlists').click()
        check(wait_for(lambda: '7 playlists trouvées' in text(), 8, 'liste des playlists'), 'la liste de mes playlists s’affiche')
        checked = page.eval_on_selector_all('[data-carnet=picker] input:checked', 'els => els.map(e => e.parentElement.innerText.split("\\n")[0])')
        check(sorted(checked) == sorted(['No Spain', 'Le lycée', 'Sidi Réveillon', 'Birthday éléphant blanc', 'Congiura di Tangeri']),
              f'les cinq playlists de la soirée sont cochées d’office ({len(checked)})')
        page.get_by_role('button', name=re.compile('Charger 5 playlists')).click()
        check(wait_for(lambda: 'CARNET DE LA SOIRÉE · 139 MORCEAUX' in text().upper(), 12, 'carnet chargé'),
              'le carnet est chargé : 139 morceaux (pages multiples, doublons internes, podcasts et fichiers locaux écartés)')
        page.get_by_role('button', name=re.compile('^Le lycée')).click()
        lycee = page.eval_on_selector_all('[data-carnet-row]', 'els => els.map(e => e.dataset.carnetRow)')
        check(lycee == ['Around the World', 'Hey Ya!', 'Seven Nation Army'], 'on feuillette une playlist')
        hey_line = lambda: page.get_attribute('[data-carnet-row="Hey Ya!"]', 'data-fiche-line') or ''
        check(wait_for(lambda: 'hip hop, funk' in hey_line() and '104 BPM' in hey_line() and '2003' in hey_line(), 40, 'fiche'),
              f'la fiche d’un morceau du carnet se remplit toute seule ({hey_line()})')
        check('États-Unis' in hey_line(), 'le pays est écrit en français')
        page.locator('[data-carnet-row="Hey Ya!"] [role=button]').click()
        fiche = page.inner_text('[data-fiche="Hey Ya!"]')
        check('Voisin de OutKast' in fiche and 'tonalité Am' in fiche and '7 sur 10' in fiche, 'la fiche dépliée donne voisins, tonalité et popularité')
        page.locator('[data-carnet-row="Hey Ya!"] [role=button]').click()
        check(all(len(c.get('artists', [])) <= 8 and len(c.get('tracks', [])) <= 6 for c in carte_calls), 'les fiches sont demandées au serveur par petits lots')
        check(not any('note' in c or 'played' in c for c in carte_calls), 'aucune de ces demandes ne passe par le cerveau')
        page.fill('[data-carnet=filter]', 'daft')
        page.wait_for_timeout(200)
        found = page.eval_on_selector_all('[data-carnet-row]', 'els => els.map(e => e.dataset.carnetRow)')
        check(found == ['Around the World'], 'le filtre cherche dans tout le carnet, sans doublon')
        page.fill('[data-carnet=filter]', '')
        stored = page.evaluate("JSON.parse(localStorage.getItem('dq_carnet_v1')).playlists.length")
        check(stored == 5, 'le carnet est gardé dans le navigateur')

        print('1. Démarrage et pilote automatique')
        check(wait_for(lambda: meta('now') == 'Billie Jean', 10, 'morceau en cours'), 'le morceau en cours est affiché')
        check(wait_for(lambda: any(r[0] == 'auto' for r in queue_rows()), 12, 'proposition auto'), 'une suite est proposée automatiquement')
        check('INVENTE' not in text(), 'le titre inventé par le cerveau n’apparaît nulle part')
        check([c[0] for c in cards()] == ['confort', 'decouverte', 'surprise'] and text().count('Raison ') >= 3, 'trois cartes, dans l’ordre, avec leur raison')
        tempo_attr = lambda k: page.get_attribute('[data-tempo]', f'data-{k}')
        check(tempo_attr('tempo') == '100' and tempo_attr('window') == '95-105', 'le tempo du point de départ et la cible « Stable » sont affichés (100 BPM, 95 à 105)')
        page.get_by_role('button', name='Monter', exact=True).click()
        check(wait_for(lambda: tempo_attr('window') == '103-110' and meta('sugg') == 'ok', 10, 'cible monter'), '« Monter » affiche sa cible : 103 à 110 BPM')
        shown_bpm = page.eval_on_selector_all('[data-bpm]', 'els => els.map(e => e.textContent)')
        check(len(shown_bpm) == 3 and all('106 BPM (+6)' in b for b in shown_bpm), f'chaque carte affiche son tempo et l’écart ({shown_bpm[:1]})')
        check(len(spot.adds) == 0, 'rien n’est transmis à Spotify trop tôt')
        check(wait_for(lambda: len(spot.adds) == 1, 14, 'envoi'), 'la suite est transmise à Spotify dans la fenêtre de fin de morceau')
        first_sent = spot.by_uri(spot.adds[0])[0]
        check(queue_rows()[0] == ['transmis', first_sent], 'la liste indique le morceau déjà transmis')
        now = wait_new_track()
        check(now == first_sent, f'Spotify enchaîne sur le morceau transmis ({first_sent})')
        check(len(spot.adds) == 1, 'un seul morceau transmis par enchaînement')

        print('2. Choix humains (en début de morceau)')
        check(wait_for(lambda: ready_for(now), 12, 'nouvelles suggestions'), 'les suggestions suivent le nouveau morceau')
        chosen = [c for c in cards() if c[0] == 'surprise'][0][1]
        page.locator('[data-slot=surprise]').get_by_role('button', name='À la suite').click()
        page.wait_for_timeout(300)
        check(queue_rows() == [['human', chosen]], 'le choix humain chasse la proposition automatique')
        check(wait_for(lambda: ready_for(chosen), 12, 'suite du choix'), 'les suggestions portent maintenant sur la suite de ce choix')
        page.fill('input[placeholder^="Titre"]', 'aicha')
        check(wait_for(lambda: 'Khaled' in text(), 8, 'recherche'), 'la recherche libre trouve un morceau')
        page.get_by_role('button', name='Juste après').last.click()
        page.wait_for_timeout(300)
        page.fill('input[placeholder^="Titre"]', '')
        check(queue_rows() == [['human', 'Aïcha'], ['human', chosen]], '« Juste après » place le morceau en tête de liste')
        page.locator('[data-q] button[title="Descendre dans la liste"]').first.click(); page.wait_for_timeout(200)
        check([r[1] for r in queue_rows()] == [chosen, 'Aïcha'], 'les flèches réordonnent la liste')
        page.locator('[data-q] button[title="Monter dans la liste"]').last.click(); page.wait_for_timeout(200)
        check([r[1] for r in queue_rows()] == ['Aïcha', chosen], 'et dans l’autre sens')
        page.locator('[data-carnet-row="Hey Ya!"]').get_by_role('button', name='À la suite').click(); page.wait_for_timeout(200)
        check([r[1] for r in queue_rows()] == ['Aïcha', chosen, 'Hey Ya!'], 'un morceau du carnet s’ajoute à la liste')
        hey = [r for r in page.eval_on_selector_all('[data-q]', 'els => els.map(e => [e.dataset.title, e.querySelector("button[title=Retirer]") ? 1 : 0])') if r[0] == 'Hey Ya!']
        page.locator('[data-q][data-title="Hey Ya!"] button[title="Retirer"]').click(); page.wait_for_timeout(200)
        check([r[1] for r in queue_rows()] == ['Aïcha', chosen], 'et se retire')
        check(len(spot.adds) == 1, 'rien n’a été transmis pendant ces manipulations')
        check(wait_new_track() == 'Aïcha', '« Aïcha » joue en premier')
        check(wait_new_track() == chosen, 'puis le second choix humain')
        check(any('suis sa direction' in (c.get('note') or '') for c in suggest_calls), 'après un choix humain, le cerveau reçoit « suis sa direction »')
        last = [c for c in suggest_calls if c['current']['title'] == chosen][-1]
        check([t['title'] for t in last['recent']][-1] == 'Aïcha', 'le cerveau connaît le chemin prévu avant ce choix')
        check(any(t['title'] == 'Billie Jean' for t in last['played']), 'et l’historique de la soirée')

        print('3. Un invité lance autre chose pendant qu’une proposition est déjà transmise')
        check(wait_for(lambda: any(r[0] == 'auto' for r in queue_rows()), 14, 'auto après humains'), 'la liste vide se remplit de nouveau toute seule')
        n_before = len(spot.adds)
        check(wait_for(lambda: len(spot.adds) == n_before + 1, 16, 'envoi auto'), 'la proposition automatique est transmise')
        stale = spot.by_uri(spot.adds[-1])[0]
        spot.registry[slug('Ya Rayah')] = ('Ya Rayah', 'Rachid Taha')
        spot.play(('Ya Rayah', 'Rachid Taha'))            # l’invité lance son morceau ; la file de Spotify garde le périmé
        check(wait_for(lambda: ready_for('Ya Rayah'), 12, 'suite recalculée'), 'la suite est recalculée à partir du morceau de l’invité')
        check(not any(r[1] == stale for r in queue_rows()), 'la proposition périmée disparaît de la liste')
        n_before = len(spot.adds)
        check(wait_for(lambda: len(spot.adds) == n_before + 1, 16, 'nouvelle suite transmise'), 'une nouvelle suite est transmise')
        fresh = spot.by_uri(spot.adds[-1])[0]
        check(fresh.endswith('après Ya Rayah'), f'elle part du morceau de l’invité ({fresh})')
        check(wait_for(lambda: spot.state() and spot.current[0] == fresh, 22, 'saut du périmé'), 'le morceau périmé est sauté, la nouvelle suite joue')
        played = [(t, round(end - start, 1)) for t, start, end in spot.history]
        stale_time = dict(played).get(stale)
        check(stale_time is not None and stale_time < 4, f'le périmé n’a joué que {stale_time} s')
        check(spot.skips == 1, 'un seul saut demandé à Spotify')

        print('4. Bouton « Passer » et pilote automatique coupé')
        wait_for(lambda: ready_for(fresh) and any(r[0] == 'auto' for r in queue_rows()), 12, 'auto prêt')
        planned = queue_rows()[0][1]
        page.get_by_role('button', name='Passer').click()
        check(wait_for(lambda: spot.current[0] == planned, 6, 'passer'), '« Passer » enchaîne tout de suite sur le morceau prévu')
        print('5. « Stable » garde un repère de tempo ; changer d’intention recalcule la suite prévue')
        wait_for(lambda: ready_for(planned) and any(r[0] == 'auto' for r in queue_rows()), 12, 'auto prêt')
        before = [r[1] for r in queue_rows() if r[0] == 'auto']
        page.get_by_role('button', name='Stable', exact=True).click()
        page.wait_for_timeout(150)
        check(not any(r[1] in before for r in queue_rows() if r[0] == 'auto'), 'la suite choisie pour « Monter » est écartée dès qu’on passe en « Stable »')
        check(wait_for(lambda: suggest_calls[-1]['intention'] == 'STABLE' and any(r[0] == 'auto' for r in queue_rows()), 12, 'suite stable'), 'une suite « Stable » la remplace')
        repere = BPMS[planned]
        n_before = len(spot.adds)
        wait_for(lambda: len(spot.adds) == n_before + 1, 18, 'envoi stable')
        check(wait_for(lambda: suggest_calls[-1]['intention'] == 'STABLE' and suggest_calls[-1].get('anchorBpm') == repere, 10, 'repère'),
              f'au morceau suivant, le cerveau reçoit le repère de tempo du passage ({repere} BPM)')
        check(tempo_attr('window') == f'{repere - 5}-{repere + 5}', 'et la cible reste centrée sur ce repère')

        page.get_by_role('button', name=re.compile('Pilote automatique')).click()
        page.wait_for_timeout(2500)
        check(not any(r[0] == 'auto' for r in queue_rows()), 'pilote coupé : plus de proposition automatique')

        check(not any('Contexte Spotify' in t for t, _ in played) and 'Contexte' not in spot.current[0],
              'Spotify n’a jamais joué un morceau de son propre choix')
        check(len(set(spot.adds)) == len(spot.adds), 'aucun morceau transmis deux fois')
        check(not errors, f'aucune erreur JavaScript ({errors[:2]})')
        page.screenshot(path='/tmp/regie.png', full_page=True)
        print('\nDéroulé simulé :')
        for t, d in played: print(f'   {d:5.1f} s  {t}')
        print('   en cours  ', spot.current[0])
        print('Appels au cerveau :', len(suggest_calls), '| ajouts à la file Spotify :', len(spot.adds))
        browser.close()
finally:
    server.terminate()

print('\nRÉSULTAT :', 'TOUT PASSE' if not failures else f'{len(failures)} ÉCHEC(S)')
sys.exit(1 if failures else 0)
