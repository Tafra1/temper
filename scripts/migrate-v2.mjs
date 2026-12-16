/**
 * scripts/migrate-v2.mjs
 * Migration catalogue Disquaire v2 :
 * - Supprime Tycho (IDs 6-10)
 * - Déplace Parcels T2D→T1A/decouverte
 * - Déplace Breakbot T3→T1A/decouverte
 * - Déplace Daft Punk soft T4/T6→T1A/confort
 * - Enrichit T1A, T1B, T3 (nouveau), T4, T5
 * - Met à jour TERRITORY_NAMES T3
 *
 * Usage : node scripts/migrate-v2.mjs
 */

import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const PATH  = join(__dir, '../src/data/tracks.js');

const { TRACKS, TERRITORY_NAMES } = await import('../src/data/tracks.js');

// ── IDs à supprimer ───────────────────────────────────────────────────────────
const REMOVE_IDS = new Set([6, 7, 8, 9, 10]); // Tycho

// ── Tracks à déplacer ─────────────────────────────────────────────────────────
const MOVES = {
  // Parcels T2D/surprise → T1A/decouverte
  'Overnight':         { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  'Withorwithoutyou':  { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  'Tieduprightnow':    { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  'Comewhatever':      { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  'Lightenup':         { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  // Breakbot T3/surprise → T1A/decouverte
  'Baby I\'m Yours':   { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  'Get Lost':          { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  'Fantasy':           { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  'Easy':              { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  'One Out Of Two':    { territoire: 'T1A', couche: 'decouverte', mode: 'neutre' },
  // Daft Punk soft T6/T4 → T1A/confort
  'Instant Crush':     { territoire: 'T1A', couche: 'confort',    mode: 'neutre' },
  'Something About Us':{ territoire: 'T1A', couche: 'confort',    mode: 'neutre' },
  'Within':            { territoire: 'T1A', couche: 'confort',    mode: 'neutre' },
};

// ── Nouveaux morceaux ─────────────────────────────────────────────────────────
let nextId = 651;
const N = () => nextId++;
const mk = (title, artist, territoire, couche, energie, mode = null) => {
  const modeMap = { T1A:'neutre', T1B:'chaud', T2A:'chaud', T2B:'chaud', T2D:'froid', T3:'neutre', T4:'neutre', T5:'chaud', T6:'froid' };
  return {
    id: N(), title, artist, territoire, couche,
    energie, bpm: null, key: null,
    mode: mode ?? modeMap[territoire],
    pays: null, decennie: null, langue: null, sous_genre: [], popularite: null,
  };
};

const NEW_TRACKS = [

  // ── T1A — Chill / électronique organique ───────────────────────────────────
  // The Whitest Boy Alive — confort
  mk('Burning',           'The Whitest Boy Alive', 'T1A', 'confort', 4),
  mk('Courage',           'The Whitest Boy Alive', 'T1A', 'confort', 4),
  mk('Golden Cage',       'The Whitest Boy Alive', 'T1A', 'confort', 3),
  mk('1517',              'The Whitest Boy Alive', 'T1A', 'confort', 3),

  // Metronomy — confort
  mk('The Look',             'Metronomy', 'T1A', 'confort', 5),
  mk('Everything Goes My Way','Metronomy', 'T1A', 'confort', 4),
  mk('Summer',               'Metronomy', 'T1A', 'confort', 4),
  mk('Trouble',              'Metronomy', 'T1A', 'confort', 4),

  // Polo & Pan — confort
  mk('Canopée',          'Polo & Pan', 'T1A', 'confort', 4),
  mk('Plage Isolée',     'Polo & Pan', 'T1A', 'confort', 3),
  mk('Ani Kuni',         'Polo & Pan', 'T1A', 'confort', 5),
  mk('Feel Good',        'Polo & Pan', 'T1A', 'confort', 4),

  // L'Impératrice — confort
  mk('Là-haut',              "L'Impératrice", 'T1A', 'confort', 5),
  mk('Peur des filles',      "L'Impératrice", 'T1A', 'confort', 5),
  mk('Vanille Fraise',       "L'Impératrice", 'T1A', 'confort', 4),
  mk('Agitations tropicales',"L'Impératrice", 'T1A', 'confort', 5),

  // Miel de Montagne — decouverte
  mk('Volume 1',    'Miel de Montagne', 'T1A', 'decouverte', 3),
  mk('Pamplemousse','Miel de Montagne', 'T1A', 'decouverte', 3),
  mk('Moutarde',    'Miel de Montagne', 'T1A', 'decouverte', 3),

  // Novo Amor — decouverte
  mk('Birthplace',  'Novo Amor', 'T1A', 'decouverte', 2),
  mk('State Lines', 'Novo Amor', 'T1A', 'decouverte', 2),
  mk('Anchor',      'Novo Amor', 'T1A', 'decouverte', 2),
  mk('Holland',     'Novo Amor', 'T1A', 'decouverte', 3),

  // Frank Ocean — decouverte (max 2 dans tracks)
  mk('Thinkin Bout You', 'Frank Ocean', 'T1A', 'decouverte', 3),
  mk('Pink + White',     'Frank Ocean', 'T1A', 'decouverte', 3),

  // Cigarettes After Sex — decouverte (max 1)
  mk('Apocalypse', 'Cigarettes After Sex', 'T1A', 'decouverte', 2),

  // ── T1B — Groove chaud / Afro / Monde ─────────────────────────────────────
  // Orchestre Baobab — confort
  mk('Coumba',      'Orchestre Baobab', 'T1B', 'confort', 5),
  mk('Utru Horas',  'Orchestre Baobab', 'T1B', 'confort', 4),
  mk('Bul Ma Le',   'Orchestre Baobab', 'T1B', 'confort', 5),

  // Fela Kuti — confort
  mk('Water No Get Enemy', 'Fela Kuti', 'T1B', 'confort', 6),
  mk('Lady',               'Fela Kuti', 'T1B', 'confort', 5),
  mk('Zombie',             'Fela Kuti', 'T1B', 'confort', 6),

  // Manu Dibango — confort
  mk('Soul Makossa', 'Manu Dibango', 'T1B', 'confort', 6),
  mk('Abele Dance',  'Manu Dibango', 'T1B', 'confort', 6),
  mk('New Bell',     'Manu Dibango', 'T1B', 'confort', 5),

  // Salif Keita — confort
  mk('Folon',   'Salif Keita', 'T1B', 'confort', 5),
  mk('Mandjou', 'Salif Keita', 'T1B', 'confort', 5),
  mk('Bolon',   'Salif Keita', 'T1B', 'confort', 4),

  // Youssou N'Dour — confort
  mk('7 Seconds',  "Youssou N'Dour", 'T1B', 'confort', 5),
  mk("Immigrés",   "Youssou N'Dour", 'T1B', 'confort', 5),
  mk('Set',        "Youssou N'Dour", 'T1B', 'confort', 6),

  // Miriam Makeba — confort
  mk('Pata Pata',        'Miriam Makeba', 'T1B', 'confort', 6),
  mk('Malaika',          'Miriam Makeba', 'T1B', 'confort', 4),
  mk('A Piece of Ground','Miriam Makeba', 'T1B', 'confort', 5),

  // Cesária Évora — decouverte
  mk('Sodade',         'Cesária Évora', 'T1B', 'decouverte', 3),
  mk('Besame Mucho',   'Cesária Évora', 'T1B', 'decouverte', 4),
  mk('Angola',         'Cesária Évora', 'T1B', 'decouverte', 3),

  // Hugh Masekela — decouverte
  mk('Grazing in the Grass', 'Hugh Masekela', 'T1B', 'decouverte', 5),
  mk('Stimela',              'Hugh Masekela', 'T1B', 'decouverte', 5),
  mk('Bring Him Back Home',  'Hugh Masekela', 'T1B', 'decouverte', 4),

  // Mulatu Astatke — decouverte
  mk('Yegelle Tezeta', 'Mulatu Astatke', 'T1B', 'decouverte', 4),
  mk('Tezeta',         'Mulatu Astatke', 'T1B', 'decouverte', 4),
  mk('Munaye',         'Mulatu Astatke', 'T1B', 'decouverte', 5),

  // Seu Jorge — decouverte
  mk('Burguesinha', 'Seu Jorge', 'T1B', 'decouverte', 4),
  mk('Tive Razão',  'Seu Jorge', 'T1B', 'decouverte', 4),
  mk('Oração',      'Seu Jorge', 'T1B', 'decouverte', 3),

  // Gilberto Gil — decouverte
  mk('Aquele Abraço',       'Gilberto Gil', 'T1B', 'decouverte', 5),
  mk('Expresso 2222',       'Gilberto Gil', 'T1B', 'decouverte', 5),
  mk('Toda Menina Baiana',  'Gilberto Gil', 'T1B', 'decouverte', 6),

  // Caetano Veloso — decouverte
  mk('Sozinho',              'Caetano Veloso', 'T1B', 'decouverte', 4),
  mk('Cucurrucucú Paloma',   'Caetano Veloso', 'T1B', 'decouverte', 3),
  mk('Tigresa',              'Caetano Veloso', 'T1B', 'decouverte', 5),

  // Toots and the Maytals — decouverte
  mk('Pressure Drop',   'Toots and the Maytals', 'T1B', 'decouverte', 6),
  mk('Funky Kingston',  'Toots and the Maytals', 'T1B', 'decouverte', 6),
  mk('Monkey Man',      'Toots and the Maytals', 'T1B', 'decouverte', 6),

  // ── T3 — Pop / R&B / Culturel 80s-2020s ───────────────────────────────────
  // ── Confort ──────────────────────────────────────────────────────────────
  // Michael Jackson
  mk('Billie Jean',                   'Michael Jackson', 'T3', 'confort', 7),
  mk('Thriller',                      'Michael Jackson', 'T3', 'confort', 7),
  mk("Don't Stop 'Til You Get Enough",'Michael Jackson', 'T3', 'confort', 7),
  mk('Rock With You',                 'Michael Jackson', 'T3', 'confort', 6),

  // Prince
  mk('When Doves Cry', 'Prince', 'T3', 'confort', 6),
  mk('Kiss',           'Prince', 'T3', 'confort', 7),
  mk('Purple Rain',    'Prince', 'T3', 'confort', 5),

  // Madonna
  mk('Like a Prayer',    'Madonna', 'T3', 'confort', 7),
  mk('Vogue',            'Madonna', 'T3', 'confort', 7),
  mk('Material Girl',    'Madonna', 'T3', 'confort', 6),
  mk("Papa Don't Preach",'Madonna', 'T3', 'confort', 6),

  // George Michael
  mk('Careless Whisper', 'George Michael', 'T3', 'confort', 5),
  mk('Faith',            'George Michael', 'T3', 'confort', 7),
  mk('Father Figure',    'George Michael', 'T3', 'confort', 5),

  // Whitney Houston
  mk('I Wanna Dance with Somebody', 'Whitney Houston', 'T3', 'confort', 7),
  mk('Greatest Love of All',        'Whitney Houston', 'T3', 'confort', 5),
  mk('So Emotional',                'Whitney Houston', 'T3', 'confort', 6),

  // Lauryn Hill
  mk('Killing Me Softly',    'Lauryn Hill', 'T3', 'confort', 5),
  mk('Doo Wop (That Thing)', 'Lauryn Hill', 'T3', 'confort', 6),
  mk('Ex-Factor',            'Lauryn Hill', 'T3', 'confort', 5),

  // D'Angelo
  mk('Brown Sugar',               "D'Angelo", 'T3', 'confort', 5),
  mk('Untitled (How Does It Feel)',"D'Angelo", 'T3', 'confort', 5),
  mk('Lady',                       "D'Angelo", 'T3', 'confort', 5),

  // Alicia Keys
  mk("Fallin'",        'Alicia Keys', 'T3', 'confort', 5),
  mk('No One',         'Alicia Keys', 'T3', 'confort', 6),
  mk("If I Ain't Got You", 'Alicia Keys', 'T3', 'confort', 5),

  // Beyoncé
  mk('Crazy in Love', 'Beyoncé', 'T3', 'confort', 7),
  mk('Halo',          'Beyoncé', 'T3', 'confort', 6),
  mk('Irreplaceable', 'Beyoncé', 'T3', 'confort', 6),

  // Usher
  mk('Yeah!',          'Usher', 'T3', 'confort', 7),
  mk('Burn',           'Usher', 'T3', 'confort', 6),
  mk('U Got It Bad',   'Usher', 'T3', 'confort', 5),

  // Earth Wind & Fire
  mk('September',           'Earth, Wind & Fire', 'T3', 'confort', 8),
  mk('Boogie Wonderland',   'Earth, Wind & Fire', 'T3', 'confort', 7),
  mk("Let's Groove",        'Earth, Wind & Fire', 'T3', 'confort', 7),

  // Kool & The Gang
  mk('Celebration',   'Kool & The Gang', 'T3', 'confort', 7),
  mk('Get Down on It','Kool & The Gang', 'T3', 'confort', 7),
  mk('Jungle Boogie', 'Kool & The Gang', 'T3', 'confort', 7),

  // Jamiroquai
  mk('Virtual Insanity', 'Jamiroquai', 'T3', 'confort', 6),
  mk('Cosmic Girl',      'Jamiroquai', 'T3', 'confort', 7),
  mk('Use the Force',    'Jamiroquai', 'T3', 'confort', 6),
  mk('Deeper Underground','Jamiroquai', 'T3', 'confort', 7),

  // TLC
  mk('No Scrubs',    'TLC', 'T3', 'confort', 6),
  mk('Waterfalls',   'TLC', 'T3', 'confort', 6),
  mk('Creep',        'TLC', 'T3', 'confort', 5),

  // Boyz II Men
  mk('End of the Road',       'Boyz II Men', 'T3', 'confort', 5),
  mk('I\'ll Make Love to You','Boyz II Men', 'T3', 'confort', 5),
  mk('Motownphilly',          'Boyz II Men', 'T3', 'confort', 6),

  // Blackstreet
  mk('No Diggity',          'Blackstreet', 'T3', 'confort', 6),
  mk('Before I Let You Go', 'Blackstreet', 'T3', 'confort', 5),
  mk("Don't Leave Me",      'Blackstreet', 'T3', 'confort', 5),

  // Destiny's Child
  mk('Say My Name', "Destiny's Child", 'T3', 'confort', 6),
  mk('Bootylicious', "Destiny's Child", 'T3', 'confort', 7),
  mk('Survivor',     "Destiny's Child", 'T3', 'confort', 6),

  // Justin Timberlake
  mk('Cry Me a River',  'Justin Timberlake', 'T3', 'confort', 6),
  mk('Rock Your Body',  'Justin Timberlake', 'T3', 'confort', 7),
  mk('SexyBack',        'Justin Timberlake', 'T3', 'confort', 7),

  // Nelly Furtado
  mk("I'm Like a Bird", 'Nelly Furtado', 'T3', 'confort', 5),
  mk('Promiscuous',      'Nelly Furtado', 'T3', 'confort', 7),
  mk('Maneater',         'Nelly Furtado', 'T3', 'confort', 7),

  // Rihanna early
  mk('Umbrella',               'Rihanna', 'T3', 'confort', 7),
  mk("Don't Stop the Music",   'Rihanna', 'T3', 'confort', 7),
  mk('Pon de Replay',          'Rihanna', 'T3', 'confort', 7),

  // Kylie Minogue
  mk("Can't Get You Out of My Head", 'Kylie Minogue', 'T3', 'confort', 7),
  mk('Spinning Around',              'Kylie Minogue', 'T3', 'confort', 7),
  mk('Slow',                         'Kylie Minogue', 'T3', 'confort', 6),

  // Phil Collins
  mk('In the Air Tonight',   'Phil Collins', 'T3', 'confort', 5),
  mk('Another Day in Paradise','Phil Collins','T3', 'confort', 5),
  mk('Easy Lover',           'Phil Collins', 'T3', 'confort', 6),

  // Simply Red
  mk('If You Don\'t Know Me by Now', 'Simply Red', 'T3', 'confort', 5),
  mk('Stars',                        'Simply Red', 'T3', 'confort', 5),
  mk('Something Got Me Started',     'Simply Red', 'T3', 'confort', 6),

  // ── T3 Découverte ─────────────────────────────────────────────────────────
  // Mary J. Blige
  mk('Real Love',      'Mary J. Blige', 'T3', 'decouverte', 7),
  mk('Family Affair',  'Mary J. Blige', 'T3', 'decouverte', 7),
  mk('Be Without You', 'Mary J. Blige', 'T3', 'decouverte', 6),

  // Missy Elliott
  mk('Get Ur Freak On', 'Missy Elliott', 'T3', 'decouverte', 7),
  mk('Work It',         'Missy Elliott', 'T3', 'decouverte', 7),
  mk('Lose Control',    'Missy Elliott', 'T3', 'decouverte', 7),

  // 50 Cent
  mk('In Da Club',    '50 Cent', 'T3', 'decouverte', 7),
  mk('P.I.M.P.',      '50 Cent', 'T3', 'decouverte', 7),
  mk('21 Questions',  '50 Cent', 'T3', 'decouverte', 6),

  // Jay-Z
  mk('Hard Knock Life (Ghetto Anthem)', 'Jay-Z', 'T3', 'decouverte', 7),
  mk('99 Problems',                     'Jay-Z', 'T3', 'decouverte', 7),
  mk('Empire State of Mind',            'Jay-Z', 'T3', 'decouverte', 7),

  // Outkast
  mk('Hey Ya!',          'Outkast', 'T3', 'decouverte', 7),
  mk('The Way You Move', 'Outkast', 'T3', 'decouverte', 7),
  mk('Ms. Jackson',      'Outkast', 'T3', 'decouverte', 6),

  // A Tribe Called Quest
  mk('Can I Kick It?',      'A Tribe Called Quest', 'T3', 'decouverte', 6),
  mk('Electric Relaxation', 'A Tribe Called Quest', 'T3', 'decouverte', 5),
  mk('Scenario',            'A Tribe Called Quest', 'T3', 'decouverte', 7),

  // Gnarls Barkley
  mk('Crazy',         'Gnarls Barkley', 'T3', 'decouverte', 6),
  mk('Going On',      'Gnarls Barkley', 'T3', 'decouverte', 5),
  mk('Smiley Faces',  'Gnarls Barkley', 'T3', 'decouverte', 6),

  // Ne-Yo
  mk('So Sick',         'Ne-Yo', 'T3', 'decouverte', 5),
  mk('Closer',          'Ne-Yo', 'T3', 'decouverte', 7),
  mk('Miss Independent','Ne-Yo', 'T3', 'decouverte', 7),

  // Ciara
  mk('Goodies',  'Ciara', 'T3', 'decouverte', 7),
  mk('1, 2 Step','Ciara', 'T3', 'decouverte', 8),
  mk('Promise',  'Ciara', 'T3', 'decouverte', 6),

  // Ashanti
  mk('Always on Time', 'Ashanti', 'T3', 'decouverte', 6),
  mk('Foolish',        'Ashanti', 'T3', 'decouverte', 5),
  mk('Rock Wit U',     'Ashanti', 'T3', 'decouverte', 6),

  // Black Eyed Peas
  mk('Where Is the Love?',   'Black Eyed Peas', 'T3', 'decouverte', 6),
  mk("Let's Get It Started", 'Black Eyed Peas', 'T3', 'decouverte', 8),
  mk('I Gotta Feeling',      'Black Eyed Peas', 'T3', 'decouverte', 8),

  // Gwen Stefani
  mk('Hollaback Girl',       'Gwen Stefani', 'T3', 'decouverte', 7),
  mk('What You Waiting For?','Gwen Stefani', 'T3', 'decouverte', 7),
  mk('Rich Girl',            'Gwen Stefani', 'T3', 'decouverte', 6),

  // Maroon 5
  mk('This Love',         'Maroon 5', 'T3', 'decouverte', 6),
  mk('She Will Be Loved', 'Maroon 5', 'T3', 'decouverte', 5),
  mk('Moves Like Jagger', 'Maroon 5', 'T3', 'decouverte', 7),

  // Coldplay early
  mk('Yellow',       'Coldplay', 'T3', 'decouverte', 5),
  mk('The Scientist','Coldplay', 'T3', 'decouverte', 4),
  mk('Fix You',      'Coldplay', 'T3', 'decouverte', 4),

  // Phoenix
  mk('1901',         'Phoenix', 'T3', 'decouverte', 6),
  mk('Lisztomania',  'Phoenix', 'T3', 'decouverte', 6),
  mk('Entertainment','Phoenix', 'T3', 'decouverte', 6),

  // Vampire Weekend
  mk('A-Punk',                  'Vampire Weekend', 'T3', 'decouverte', 7),
  mk('Oxford Comma',            'Vampire Weekend', 'T3', 'decouverte', 6),
  mk('Cape Cod Kwassa Kwassa',  'Vampire Weekend', 'T3', 'decouverte', 6),

  // The Strokes (soft)
  mk('Last Nite',          'The Strokes', 'T3', 'decouverte', 6),
  mk('Someday',            'The Strokes', 'T3', 'decouverte', 6),
  mk('You Only Live Once', 'The Strokes', 'T3', 'decouverte', 6),

  // Cyndi Lauper
  mk('Girls Just Want to Have Fun', 'Cyndi Lauper', 'T3', 'decouverte', 7),
  mk('Time After Time',             'Cyndi Lauper', 'T3', 'decouverte', 5),
  mk('True Colors',                 'Cyndi Lauper', 'T3', 'decouverte', 5),

  // Nelly
  mk('Hot in Herre', 'Nelly', 'T3', 'decouverte', 8),
  mk('Dilemma',      'Nelly', 'T3', 'decouverte', 7),
  mk('Just a Dream', 'Nelly', 'T3', 'decouverte', 6),

  // Ja Rule
  mk('Always on Time', 'Ja Rule', 'T3', 'decouverte', 6),
  mk('Livin\' It Up',  'Ja Rule', 'T3', 'decouverte', 7),
  mk('Mesmerize',      'Ja Rule', 'T3', 'decouverte', 6),

  // ── T3 Surprise (jamais autopilot) ────────────────────────────────────────
  // The Smiths
  mk('There Is a Light That Never Goes Out', 'The Smiths', 'T3', 'surprise', 4),
  mk('How Soon Is Now?',                     'The Smiths', 'T3', 'surprise', 5),
  mk('This Charming Man',                    'The Smiths', 'T3', 'surprise', 6),

  // The Beatles
  mk('Let It Be',      'The Beatles', 'T3', 'surprise', 5),
  mk('Come Together',  'The Beatles', 'T3', 'surprise', 6),
  mk('Hey Jude',       'The Beatles', 'T3', 'surprise', 5),
  mk('Blackbird',      'The Beatles', 'T3', 'surprise', 4),

  // The Rolling Stones
  mk('Paint It Black',         'The Rolling Stones', 'T3', 'surprise', 6),
  mk('Sympathy for the Devil', 'The Rolling Stones', 'T3', 'surprise', 6),
  mk('Gimme Shelter',          'The Rolling Stones', 'T3', 'surprise', 6),

  // Led Zeppelin
  mk('Stairway to Heaven', 'Led Zeppelin', 'T3', 'surprise', 5),
  mk('Kashmir',            'Led Zeppelin', 'T3', 'surprise', 6),
  mk('Whole Lotta Love',   'Led Zeppelin', 'T3', 'surprise', 8),

  // Britney Spears (SURPRISE_ONLY)
  mk('Toxic',                  'Britney Spears', 'T3', 'surprise', 8),
  mk('Baby One More Time',     'Britney Spears', 'T3', 'surprise', 7),
  mk('Oops!... I Did It Again','Britney Spears', 'T3', 'surprise', 7),

  // Backstreet Boys (SURPRISE_ONLY)
  mk('I Want It That Way', 'Backstreet Boys', 'T3', 'surprise', 6),
  mk('Everybody',          'Backstreet Boys', 'T3', 'surprise', 7),
  mk('Larger Than Life',   'Backstreet Boys', 'T3', 'surprise', 7),

  // Jefferson Airplane
  mk('Somebody to Love', 'Jefferson Airplane', 'T3', 'surprise', 6),
  mk('White Rabbit',     'Jefferson Airplane', 'T3', 'surprise', 5),
  mk('Volunteers',       'Jefferson Airplane', 'T3', 'surprise', 6),

  // The Zombies
  mk('Time of the Season', 'The Zombies', 'T3', 'surprise', 5),
  mk("She's Not There",    'The Zombies', 'T3', 'surprise', 6),
  mk('This Will Be Our Year','The Zombies', 'T3', 'surprise', 5),

  // ── T4 — House accessible / entrée piste ──────────────────────────────────
  // Sofi Tukker — confort
  mk('Best Friend', 'Sofi Tukker', 'T4', 'confort', 7),
  mk('Drinkee',     'Sofi Tukker', 'T4', 'confort', 7),
  mk('Purple Hat',  'Sofi Tukker', 'T4', 'confort', 8),

  // Kungs — confort
  mk('This Girl',     'Kungs', 'T4', 'confort', 7),
  mk('Clap Your Hands','Kungs', 'T4', 'confort', 7),
  mk('Be Right Here', 'Kungs', 'T4', 'confort', 6),

  // Bob Sinclar — confort
  mk('World Hold On',    'Bob Sinclar', 'T4', 'confort', 7),
  mk('Love Generation',  'Bob Sinclar', 'T4', 'confort', 7),
  mk('Rock This Party',  'Bob Sinclar', 'T4', 'confort', 8),

  // Martin Solveig — confort
  mk('Hello',       'Martin Solveig', 'T4', 'confort', 7),
  mk('Big in Japan','Martin Solveig', 'T4', 'confort', 7),
  mk('Intoxicated', 'Martin Solveig', 'T4', 'confort', 7),

  // Calvin Harris house — confort
  mk('Feel So Close',   'Calvin Harris', 'T4', 'confort', 7),
  mk('We Found Love',   'Calvin Harris', 'T4', 'confort', 7),
  mk('Summer',          'Calvin Harris', 'T4', 'confort', 8),

  // Michael Calfan — decouverte
  mk('Treasured Soul',      'Michael Calfan', 'T4', 'decouverte', 7),
  mk('Resurrection',        'Michael Calfan', 'T4', 'decouverte', 8),
  mk('Nobody Does It Better','Michael Calfan', 'T4', 'decouverte', 7),

  // CamelPhat — decouverte
  mk('Cola',        'CamelPhat', 'T4', 'decouverte', 7),
  mk('Rabbit Hole', 'CamelPhat', 'T4', 'decouverte', 7),
  mk('Panic Room',  'CamelPhat', 'T4', 'decouverte', 7),

  // ── T5 — House peak / danse ────────────────────────────────────────────────
  // Dom Dolla — confort
  mk('Take It',        'Dom Dolla', 'T5', 'confort', 8),
  mk('San Frandisco',  'Dom Dolla', 'T5', 'confort', 8),
  mk('Miracle Maker',  'Dom Dolla', 'T5', 'confort', 8),

  // John Summit — confort
  mk('La Danza',     'John Summit', 'T5', 'confort', 9),
  mk('Deep End',     'John Summit', 'T5', 'confort', 8),
  mk('Where You Are','John Summit', 'T5', 'confort', 8),

  // Cloonee — decouverte
  mk('Baby',          'Cloonee', 'T5', 'decouverte', 8),
  mk('Falling for You','Cloonee', 'T5', 'decouverte', 8),
  mk('Step into My World','Cloonee','T5','decouverte', 8),

  // Mau P — decouverte
  mk('Drugs From Amsterdam', 'Mau P', 'T5', 'decouverte', 9),
  mk('Your Mind Is Dirty',   'Mau P', 'T5', 'decouverte', 9),
  mk('Gimme That Bounce',    'Mau P', 'T5', 'decouverte', 9),

  // Patrick Topping — decouverte
  mk('Forget',           'Patrick Topping', 'T5', 'decouverte', 8),
  mk('Be Sharp Say Nowt','Patrick Topping', 'T5', 'decouverte', 8),
  mk('Turbo',            'Patrick Topping', 'T5', 'decouverte', 9),

  // Green Velvet — decouverte
  mk('Flash',       'Green Velvet', 'T5', 'decouverte', 8),
  mk('La La Land',  'Green Velvet', 'T5', 'decouverte', 8),
  mk('Shake & Pop', 'Green Velvet', 'T5', 'decouverte', 9),

  // Fedde Le Grand — decouverte
  mk('Put Your Hands Up for Detroit','Fedde Le Grand', 'T5', 'decouverte', 8),
  mk('So Much Love',                 'Fedde Le Grand', 'T5', 'decouverte', 7),
  mk('Back & Forth',                 'Fedde Le Grand', 'T5', 'decouverte', 8),

  // ARTBAT — decouverte
  mk('Upperground', 'ARTBAT', 'T5', 'decouverte', 7),
  mk('Flame',       'ARTBAT', 'T5', 'decouverte', 7),
  mk('Genesis',     'ARTBAT', 'T5', 'decouverte', 8),
];

console.log(`\n📀  Disquaire — Migration v2`);
console.log(`   Tracks à supprimer : ${REMOVE_IDS.size} (Tycho)`);
console.log(`   Tracks à déplacer  : ${Object.keys(MOVES).length}`);
console.log(`   Nouveaux morceaux  : ${NEW_TRACKS.length}`);

// ── Apply mutations ───────────────────────────────────────────────────────────
const mutated = TRACKS
  .filter(t => !REMOVE_IDS.has(t.id))
  .map(t => {
    const move = MOVES[t.title];
    if (move && (
      (t.artist === 'Parcels' && t.territoire === 'T2D') ||
      (t.artist === 'Breakbot' && t.territoire === 'T3') ||
      (t.artist === 'Daft Punk' && (t.territoire === 'T4' || t.territoire === 'T6'))
    )) {
      return { ...t, ...move };
    }
    return t;
  });

const final = [...mutated, ...NEW_TRACKS];

// ── New TERRITORY_NAMES ───────────────────────────────────────────────────────
const NEW_TERRITORY_NAMES = {
  ...TERRITORY_NAMES,
  T3: 'Pop / R&B — 80s-2020s',
};

// ── Serialize ─────────────────────────────────────────────────────────────────
function ser(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string')  return JSON.stringify(v);
  if (typeof v === 'number')  return String(v);
  if (Array.isArray(v))       return JSON.stringify(v);
  return String(v);
}

const rows = final.map(t =>
  `  { id:${String(t.id).padEnd(3)}, ` +
  `title:${JSON.stringify(t.title).padEnd(55)}, ` +
  `artist:${JSON.stringify(t.artist).padEnd(42)}, ` +
  `territoire:${JSON.stringify(t.territoire)}, ` +
  `couche:${JSON.stringify(t.couche).padEnd(14)}, ` +
  `energie:${String(t.energie ?? 5).padEnd(2)}, ` +
  `bpm:${String(t.bpm ?? 'null').padEnd(4)}, ` +
  `key:${ser(t.key).padEnd(6)}, ` +
  `mode:${JSON.stringify(t.mode).padEnd(9)}, ` +
  `pays:${ser(t.pays).padEnd(5)}, ` +
  `decennie:${String(t.decennie ?? 'null').padEnd(5)}, ` +
  `langue:${ser(t.langue).padEnd(15)}, ` +
  `sous_genre:${JSON.stringify(t.sous_genre ?? []).padEnd(50)}, ` +
  `popularite:${ser(t.popularite)} }`
);

const tnEntries = Object.entries(NEW_TERRITORY_NAMES)
  .map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`).join('\n');

const output =
`// Disquaire — Catalogue complet (v2)
// Schema : { id, title, artist, territoire, couche, energie(1-10), bpm, key, mode,
//            pays(ISO), decennie, langue, sous_genre[], popularite(1-10) }

export const TERRITORY_NAMES = {
${tnEntries}
};

export const TRACKS = [
${rows.join(',\n')}
];
`;

writeFileSync(PATH, output);

const t1a = final.filter(t => t.territoire === 'T1A').length;
const t1b = final.filter(t => t.territoire === 'T1B').length;
const t3  = final.filter(t => t.territoire === 'T3').length;
const t4  = final.filter(t => t.territoire === 'T4').length;
const t5  = final.filter(t => t.territoire === 'T5').length;

console.log(`\n✅  Migration terminée → ${final.length} morceaux total`);
console.log(`\n📊  Par territoire :`);
console.log(`    T1A : ${t1a}   T1B : ${t1b}   T3 : ${t3}   T4 : ${t4}   T5 : ${t5}`);
