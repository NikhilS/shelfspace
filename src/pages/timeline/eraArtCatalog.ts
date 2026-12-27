import {
  CANONICAL_TIMELINE_ERAS,
  HISTORICAL_ERAS,
  isEraNameChronologicallyPlausible,
} from '../../constants/temporalCatalog';
import {type Book} from '../../types';

export type HistoricalEpochId =
  | 'antiquity'
  | 'medieval'
  | 'early_modern'
  | 'nineteenth'
  | 'mid_twentieth'
  | 'contemporary';

export type HistoricalRegionId =
  'europe' | 'americas' | 'east_asia' | 'south_asia' | 'mena' | 'africa';

export type LandscapeBiomeId =
  | 'sandstone_mesa'
  | 'alpine_highland'
  | 'karst_mist'
  | 'pastoral_terrace'
  | 'granite_fjord'
  | 'coastal_headland'
  | 'verdant_delta';

export interface EraArtVariant {
  key: string;
  imageUrl: string;
  caption: string;
  atmosphere: string;
  epoch: HistoricalEpochId;
  region: HistoricalRegionId;
  subRegionHints?: readonly string[];
  minYear?: number;
  maxYear?: number;
}

export interface LandscapeBiomeSignature {
  id: LandscapeBiomeId;
  label: string;
  mesaStep: number;
  alpineRidge: number;
  karstSpire: number;
  duneWave: number;
  terraceStep: number;
  deltaFlat: number;
  contourDensity: number;
  fertility: number;
  landTintLight: readonly [number, number, number];
  landTintDark: readonly [number, number, number];
  lushTintLight: readonly [number, number, number];
  lushTintDark: readonly [number, number, number];
  riverDeepLight: readonly [number, number, number];
  riverMidLight: readonly [number, number, number];
  riverDeepDark: readonly [number, number, number];
  riverMidDark: readonly [number, number, number];
}

export const REGION_LABELS: Record<HistoricalRegionId, string> = {
  europe: 'Europe & Mediterranean',
  americas: 'The Americas',
  east_asia: 'East & Southeast Asia',
  south_asia: 'South Asia',
  mena: 'Middle East & North Africa',
  africa: 'Africa',
};

export const LANDSCAPE_BIOME_SIGNATURES: Record<
  LandscapeBiomeId,
  LandscapeBiomeSignature
> = {
  sandstone_mesa: {
    id: 'sandstone_mesa',
    label: 'Golden River Oasis & Mesas',
    mesaStep: 0.92,
    alpineRidge: 0.12,
    karstSpire: 0,
    duneWave: 0.68,
    terraceStep: 0.35,
    deltaFlat: 0,
    contourDensity: 2.55,
    fertility: 0.48,
    landTintLight: [0.91, 0.81, 0.65],
    landTintDark: [0.22, 0.155, 0.105],
    lushTintLight: [0.46, 0.64, 0.38],
    lushTintDark: [0.13, 0.25, 0.15],
    riverDeepLight: [0.11, 0.32, 0.44],
    riverMidLight: [0.22, 0.51, 0.6],
    riverDeepDark: [0.08, 0.21, 0.29],
    riverMidDark: [0.18, 0.4, 0.49],
  },
  alpine_highland: {
    id: 'alpine_highland',
    label: 'Emerald Alpine Highlands',
    mesaStep: 0.08,
    alpineRidge: 0.95,
    karstSpire: 0.1,
    duneWave: 0,
    terraceStep: 0.15,
    deltaFlat: 0,
    contourDensity: 3.3,
    fertility: 0.88,
    landTintLight: [0.76, 0.82, 0.72],
    landTintDark: [0.115, 0.165, 0.135],
    lushTintLight: [0.39, 0.58, 0.4],
    lushTintDark: [0.1, 0.22, 0.15],
    riverDeepLight: [0.12, 0.35, 0.38],
    riverMidLight: [0.25, 0.53, 0.55],
    riverDeepDark: [0.07, 0.22, 0.24],
    riverMidDark: [0.16, 0.4, 0.42],
  },
  karst_mist: {
    id: 'karst_mist',
    label: 'Misty Jade Karst & Bamboo',
    mesaStep: 0,
    alpineRidge: 0.32,
    karstSpire: 0.96,
    duneWave: 0,
    terraceStep: 0.2,
    deltaFlat: 0.08,
    contourDensity: 3.45,
    fertility: 0.92,
    landTintLight: [0.77, 0.85, 0.78],
    landTintDark: [0.095, 0.16, 0.15],
    lushTintLight: [0.36, 0.59, 0.46],
    lushTintDark: [0.09, 0.23, 0.19],
    riverDeepLight: [0.11, 0.36, 0.39],
    riverMidLight: [0.24, 0.56, 0.56],
    riverDeepDark: [0.07, 0.22, 0.25],
    riverMidDark: [0.15, 0.42, 0.43],
  },
  pastoral_terrace: {
    id: 'pastoral_terrace',
    label: 'Olive Groves & Pastoral Terraces',
    mesaStep: 0.15,
    alpineRidge: 0.18,
    karstSpire: 0,
    duneWave: 0.08,
    terraceStep: 0.85,
    deltaFlat: 0.12,
    contourDensity: 2.95,
    fertility: 0.86,
    landTintLight: [0.84, 0.84, 0.69],
    landTintDark: [0.16, 0.17, 0.115],
    lushTintLight: [0.47, 0.62, 0.37],
    lushTintDark: [0.13, 0.22, 0.13],
    riverDeepLight: [0.14, 0.37, 0.45],
    riverMidLight: [0.27, 0.55, 0.63],
    riverDeepDark: [0.08, 0.22, 0.28],
    riverMidDark: [0.18, 0.41, 0.48],
  },
  granite_fjord: {
    id: 'granite_fjord',
    label: 'Wooded Highlands & Granite Cliffs',
    mesaStep: 0.42,
    alpineRidge: 0.55,
    karstSpire: 0,
    duneWave: 0,
    terraceStep: 0.45,
    deltaFlat: 0,
    contourDensity: 3.15,
    fertility: 0.8,
    landTintLight: [0.79, 0.81, 0.74],
    landTintDark: [0.125, 0.145, 0.145],
    lushTintLight: [0.42, 0.56, 0.41],
    lushTintDark: [0.11, 0.2, 0.14],
    riverDeepLight: [0.12, 0.29, 0.41],
    riverMidLight: [0.24, 0.46, 0.58],
    riverDeepDark: [0.07, 0.18, 0.27],
    riverMidDark: [0.16, 0.34, 0.45],
  },
  coastal_headland: {
    id: 'coastal_headland',
    label: 'Verdant Coastal Headlands',
    mesaStep: 0.48,
    alpineRidge: 0.14,
    karstSpire: 0,
    duneWave: 0.14,
    terraceStep: 0.72,
    deltaFlat: 0.24,
    contourDensity: 2.75,
    fertility: 0.84,
    landTintLight: [0.81, 0.84, 0.74],
    landTintDark: [0.115, 0.15, 0.165],
    lushTintLight: [0.43, 0.61, 0.44],
    lushTintDark: [0.1, 0.21, 0.17],
    riverDeepLight: [0.1, 0.31, 0.46],
    riverMidLight: [0.23, 0.5, 0.65],
    riverDeepDark: [0.07, 0.19, 0.3],
    riverMidDark: [0.15, 0.38, 0.5],
  },
  verdant_delta: {
    id: 'verdant_delta',
    label: 'Botanical River Delta & Parklands',
    mesaStep: 0,
    alpineRidge: 0,
    karstSpire: 0,
    duneWave: 0.1,
    terraceStep: 0.35,
    deltaFlat: 0.88,
    contourDensity: 2.45,
    fertility: 0.96,
    landTintLight: [0.79, 0.88, 0.78],
    landTintDark: [0.095, 0.17, 0.15],
    lushTintLight: [0.38, 0.63, 0.45],
    lushTintDark: [0.1, 0.25, 0.17],
    riverDeepLight: [0.11, 0.39, 0.48],
    riverMidLight: [0.26, 0.6, 0.68],
    riverDeepDark: [0.07, 0.25, 0.31],
    riverMidDark: [0.17, 0.45, 0.52],
  },
};

function makeVariant(
  epoch: HistoricalEpochId,
  region: HistoricalRegionId,
  variantNum: number,
  caption: string,
  atmosphere: string,
  subRegionHints?: readonly string[],
  yearRange?: readonly [number | undefined, number | undefined],
): EraArtVariant {
  const key = `${epoch}-${region}-v${variantNum}`;
  const minYear = yearRange?.[0];
  const maxYear = yearRange?.[1];
  return {
    key,
    imageUrl: `/timeline-eras/${key}.webp`,
    caption,
    atmosphere,
    epoch,
    region,
    ...(subRegionHints ? {subRegionHints} : {}),
    ...(minYear !== undefined ? {minYear} : {}),
    ...(maxYear !== undefined ? {maxYear} : {}),
  };
}

/**
 * Curated matrix of 113 minimalist editorial line-art architectural vignettes
 * covering all 36 (HistoricalEpoch x HistoricalRegion) pairs plus era-specific
 * plates so every canonical historical era receives a distinct, historically faithful illustration.
 */
export const ERA_REGION_ART_MATRIX: Record<
  HistoricalEpochId,
  Record<HistoricalRegionId, readonly EraArtVariant[]>
> = {
  antiquity: {
    europe: [
      makeVariant(
        'antiquity',
        'europe',
        1,
        'Classical Colonnades & Ancient Headwaters',
        'Marble porticoes, olive-crowned hillsides, and the ancient Mediterranean.',
        ['greece', 'greek', 'athens', 'troy', 'homeric', 'aegean', 'sparta'],
        [-1500, 100],
      ),
      makeVariant(
        'antiquity',
        'europe',
        2,
        'Roman Aqueduct & Cypress Valley',
        'Multi-tiered stone arches striding across golden terraced valleys.',
        [
          'rome',
          'roman',
          'italy',
          'tuscan',
          'aurelius',
          'pompeii',
          'pax romana',
        ],
        [-300, 450],
      ),
      makeVariant(
        'antiquity',
        'europe',
        3,
        'Atlantic Standing Stones at Dawn',
        'Ancient megaliths keeping watch above heather-lined coastal inlets.',
        [
          'celtic',
          'britain',
          'ireland',
          'scotland',
          'gaul',
          'stonehenge',
          'iron age',
        ],
        [-4000, 100],
      ),
      makeVariant(
        'antiquity',
        'europe',
        4,
        'Paleolithic Cave Arch & Flint Hearth',
        'Limestone shelters, ochre silhouettes, and the earliest human hearths.',
        ['paleolithic', 'ice age', 'prehistory', 'hunter', 'cave'],
        [undefined, -8000],
      ),
      makeVariant(
        'antiquity',
        'europe',
        5,
        'Neolithic Timber Roundhouse & Grain Terraces',
        'Early agricultural villages, monolith stones, and terraced river valleys.',
        ['neolithic', 'agricultural', 'farming', 'settlement', 'village'],
        [-10500, -2400],
      ),
      makeVariant(
        'antiquity',
        'europe',
        6,
        'Hellenistic Lighthouse of Alexandria & Harbor Sails',
        'Tiered marble beacons, classical scrolls, and busy Mediterranean sea lanes.',
        ['hellenistic', 'alexander', 'alexandria', 'ptolemaic', 'pharos'],
        [-360, 120],
      ),
      makeVariant(
        'antiquity',
        'europe',
        7,
        'Roman Forum Triumphal Arch & Cypresses',
        'Civic stone arches, senatorial debate, and republic-era Mediterranean roads.',
        ['republic', 'caesar', 'cicero', 'senate', 'forum', 'punic'],
        [-220, 350],
      ),
      makeVariant(
        'antiquity',
        'europe',
        8,
        'Early Byzantine Domed Basilica & Arched Clerestory',
        'Pendentive cupolas, golden mosaics, and the transition into Late Antiquity.',
        [
          'late antiquity',
          'byzantium',
          'byzantine',
          'constantinople',
          'justinian',
        ],
        [260, 650],
      ),
    ],
    americas: [
      makeVariant(
        'antiquity',
        'americas',
        1,
        'Classic Maya Cenote Sanctuary',
        'Stepped limestone pyramids rising above emerald forest canopies and clear pools.',
      ),
      makeVariant(
        'antiquity',
        'americas',
        2,
        'Highland Valley of the Pyramids',
        'Volcanic stone avenues, terraced temples, and misty blue sierra horizons.',
      ),
    ],
    east_asia: [
      makeVariant(
        'antiquity',
        'east_asia',
        1,
        'Han Watchtower Over Karst Waters',
        'Timber eaves perched above emerald rivers and misty limestone pinnacles.',
      ),
      makeVariant(
        'antiquity',
        'east_asia',
        2,
        'Ancient Courtyard & Mountain Pines',
        'Terracotta-tiled halls, arched stone garden bridges, and pine-clad ridges.',
      ),
    ],
    south_asia: [
      makeVariant(
        'antiquity',
        'south_asia',
        1,
        'Mauryan Stupa & Lotus Terrace',
        'Carved sandstone gateways, domed sanctuaries, and sheltering banyan groves.',
      ),
      makeVariant(
        'antiquity',
        'south_asia',
        2,
        'Ancient Brick Monastic Courtyards',
        'Warm terracotta cloisters, stepped water tanks, and quiet scholarly colonnades.',
      ),
    ],
    mena: [
      makeVariant(
        'antiquity',
        'mena',
        1,
        'Nile Hypostyle Columns & Felucca',
        'Lotus-carved sandstone colonnades overlooking white sails and date palms.',
        ['egypt', 'nile', 'luxor', 'thebes', 'alexandria', 'pharaoh', 'amarna'],
        [-3200, 400],
      ),
      makeVariant(
        'antiquity',
        'mena',
        2,
        'Euphrates Ziggurat & Terraced Gardens',
        'Stepped mudbrick temples rising above winding rivers in ochre twilight.',
        [
          'babylon',
          'sumer',
          'mesopotamia',
          'iraq',
          'euphrates',
          'uruk',
          'assyria',
        ],
        [-3200, 200],
      ),
      makeVariant(
        'antiquity',
        'mena',
        3,
        'Rose-Stone Nabataean Canyon Facade',
        'Classical facades sculpted directly into sunlit desert sandstone cliffs.',
        ['petra', 'jordan', 'nabataean', 'jerusalem', 'judea', 'arabia'],
        [-1000, 400],
      ),
      makeVariant(
        'antiquity',
        'mena',
        4,
        'Neolithic Monolith Sanctuary of Göbekli Tepe',
        'Carved limestone T-pillars standing watch over early agricultural uplands.',
        [
          'neolithic',
          'gobekli',
          'catalhoyuk',
          'jericho',
          'prehistory',
          'levant',
          'agricultural',
        ],
        [-12000, -2800],
      ),
    ],
    africa: [
      makeVariant(
        'antiquity',
        'africa',
        1,
        'Kushite Sandstone Pyramids of Meroë',
        'Steep golden pyramids overlooking a palm-fringed bend of the ancient Nile.',
      ),
      makeVariant(
        'antiquity',
        'africa',
        2,
        'Aksumite Granite Stelae Highlands',
        'Carved monoliths standing proudly upon terraced Ethiopian mountain plateaus.',
      ),
    ],
  },
  medieval: {
    europe: [
      makeVariant(
        'medieval',
        'europe',
        1,
        'Abbey Cloisters & Illuminated Scriptoria',
        'Pointed stone arches, brass astrolabes, and chronicles copied by candlelight.',
        ['abbey', 'monastery', 'scholastic', 'high middle ages', 'crusade'],
        [900, 1450],
      ),
      makeVariant(
        'medieval',
        'europe',
        2,
        'Hilltop Walled Towers & Olive Valleys',
        'Ochre medieval watchtowers crowning sunlit terraced cypress hills.',
        ['italy', 'tuscany', 'dante', 'late middle ages', 'feudal', 'spain'],
        [1050, 1460],
      ),
      makeVariant(
        'medieval',
        'europe',
        3,
        'Nordic Timber Stave Church & Fjord',
        'Carved dragon-gable eaves beside a calm slate inlet and moored longship.',
        ['viking', 'norse', 'nordic', 'scandinavia', 'iceland', 'norway'],
        [750, 1150],
      ),
      makeVariant(
        'medieval',
        'europe',
        4,
        'Gothic Rose-Window Cathedral & Stone Market Bridge',
        'Flying buttresses, stained-glass rose windows, and bustling medieval river crossings.',
        [
          'gothic',
          'cathedral',
          'norman',
          'chaucer',
          'hundred years',
          'paris',
          'england',
        ],
        [1100, 1460],
      ),
      makeVariant(
        'medieval',
        'europe',
        5,
        'Carolingian Scriptorium Tower & Cloister Arch',
        'Rounded monastic stone arches and quiet scriptoria of the Early Middle Ages.',
        ['early middle ages', 'carolingian', 'charlemagne', 'anglo-saxon'],
        [550, 980],
      ),
    ],
    americas: [
      makeVariant(
        'medieval',
        'americas',
        1,
        'Andean Cloud-Ridge Stone Terraces',
        'Fitted granite agricultural tiers suspended among emerald peaks and mist.',
      ),
      makeVariant(
        'medieval',
        'americas',
        2,
        'Canyon Alcove Sandstone Dwellings',
        'Multi-story earthen towers sheltered beneath soaring golden mesa cliffs.',
      ),
    ],
    east_asia: [
      makeVariant(
        'medieval',
        'east_asia',
        1,
        'Heian Vermilion Pagoda & Maple Stream',
        'Curved timber bridges, mossy stone lanterns, and cedar-draped Kyoto hills.',
        ['japan', 'kyoto', 'heian', 'kamakura', 'nara', 'genji'],
      ),
      makeVariant(
        'medieval',
        'east_asia',
        2,
        'Song Scholars Pavilion & Moon Bridge',
        'Lakeside timber balconies and pale stone arches framed by shanshui mist.',
        [
          'china',
          'tang',
          'song',
          'yuan',
          'hangzhou',
          'chang',
          'korea',
          'goryeo',
        ],
      ),
      makeVariant(
        'medieval',
        'east_asia',
        3,
        'Angkor Lotus Towers & Jungle Moat',
        'Carved sandstone spires mirrored in tranquil cerulean lotus waters.',
        ['cambodia', 'angkor', 'khmer', 'vietnam', 'thailand', 'java', 'burma'],
      ),
    ],
    south_asia: [
      makeVariant(
        'medieval',
        'south_asia',
        1,
        'Chola Carved Temple & River Ghats',
        'Intricately tiered granite sanctuaries descending to palm-shaded waters.',
      ),
      makeVariant(
        'medieval',
        'south_asia',
        2,
        'Sandstone Geometric Stepwell (Baori)',
        'Symmetrical sandstone flights descending to cool shaded cerulean basins.',
      ),
    ],
    mena: [
      makeVariant(
        'medieval',
        'mena',
        1,
        'House of Wisdom Courtyard & Astrolabe',
        'Alternating horseshoe arches, tiled reflection fountains, and orange trees.',
      ),
      makeVariant(
        'medieval',
        'mena',
        2,
        'Mamluk Carved Domes & Minarets',
        'Sunlit limestone cupolas rising above rooftops and Nile palm groves.',
      ),
    ],
    africa: [
      makeVariant(
        'medieval',
        'africa',
        1,
        'Sahelian Manuscript Towers & River Pirogue',
        'Ochre earthen spires bristling with timber toron beams beside calm waters.',
      ),
      makeVariant(
        'medieval',
        'africa',
        2,
        'Great Zimbabwe Dry-Stone Enclosure',
        'Sweeping curved granite battlements nestled among boulders and acacias.',
      ),
    ],
  },
  early_modern: {
    europe: [
      makeVariant(
        'early_modern',
        'europe',
        1,
        'Renaissance Cupolas & Brass Armillary',
        'Terracotta domes, movable type, celestial instruments, and open seas.',
        ['renaissance', 'florence', 'italy', 'venice', 'medici', 'gutenberg'],
        [undefined, 1580],
      ),
      makeVariant(
        'early_modern',
        'europe',
        2,
        'Enlightenment Observatory & Rotunda',
        'Domed libraries, brass telescopes, and the age of reason and salons.',
        ['enlightenment', 'scientific', 'salon', 'age of reason', 'newton'],
        [1680, 1785],
      ),
      makeVariant(
        'early_modern',
        'europe',
        3,
        'Golden Age Stepped-Gable Canals',
        'Brick merchant facades, elm-shaded quays, and tall-masted vessels.',
        ['dutch', 'amsterdam', 'netherlands', 'baroque', 'mercantil', 'canal'],
        [1590, 1740],
      ),
      makeVariant(
        'early_modern',
        'europe',
        4,
        'Elizabethan Half-Timbered Playhouse & Gables',
        'Timber-framed open-air playhouses, leaded gables, and Tudor London print shops.',
        [
          'reformation',
          'elizabethan',
          'tudor',
          'shakespeare',
          'jacobean',
          'london',
        ],
        [1530, 1640],
      ),
      makeVariant(
        'early_modern',
        'europe',
        5,
        'Revolutionary Neoclassical Rotunda & Lantern Plaza',
        'Neoclassical civic domes, street lanterns, and the birth of constitutional republics.',
        [
          'age of revolutions',
          'french revolution',
          'bastille',
          'republic',
          '1789',
        ],
        [1765, undefined],
      ),
    ],
    americas: [
      makeVariant(
        'early_modern',
        'americas',
        1,
        'Colonial Harbor Wharf & Autumn Elms',
        'Georgian brick meetinghouses, cobblestone piers, and wooden schooners.',
        ['colonial', 'boston', 'new england', 'harbor', 'pilgrim', 'jamestown'],
        [undefined, 1775],
      ),
      makeVariant(
        'early_modern',
        'americas',
        2,
        'Baroque Andean Cloister Courtyard',
        'Carved stone arches, tiled fountains, and bougainvillea beneath blue peaks.',
        ['andes', 'peru', 'mexico', 'lima', 'spanish', 'latin', 'baroque'],
      ),
      makeVariant(
        'early_modern',
        'americas',
        3,
        'Independence Brick Hall & Bell Cupola',
        'Georgian brick civic halls, liberty steeples, and founding revolutionary debates.',
        [
          'revolution',
          'independence',
          'philadelphia',
          'constitution',
          'virginia',
        ],
        [1755, undefined],
      ),
    ],
    east_asia: [
      makeVariant(
        'early_modern',
        'east_asia',
        1,
        'Edo Castle Keep & Blossom Moat',
        'Tiered white-plaster eaves atop curved stone walls and weeping cherries.',
      ),
      makeVariant(
        'early_modern',
        'east_asia',
        2,
        'Suzhou Scholar Garden & Zigzag Bridge',
        'Upturned dark-tile pavilions, scholar rocks, and willow-draped ponds.',
      ),
    ],
    south_asia: [
      makeVariant(
        'early_modern',
        'south_asia',
        1,
        'Mughal Charbagh Pavilion & Reflecting Pool',
        'Red sandstone and marble cupolas mirrored between cypress avenues.',
      ),
      makeVariant(
        'early_modern',
        'south_asia',
        2,
        'Carved Jharokha Riverbank Palace',
        'Overhanging sandstone balconies and sweeping stone steps at golden dawn.',
      ),
    ],
    mena: [
      makeVariant(
        'early_modern',
        'mena',
        1,
        'Ottoman Domes Over the Golden Horn',
        'Cascading cupolas, pencil minarets, cypresses, and wooden caiques.',
      ),
      makeVariant(
        'early_modern',
        'mena',
        2,
        'Safavid Tiled Iwan & Arched Bridge',
        'Turquoise vaulting and multi-arched stone spans over plane-lined rivers.',
      ),
    ],
    africa: [
      makeVariant(
        'early_modern',
        'africa',
        1,
        'Gondar Highland Stone Battlements',
        'Crenellated royal turrets and timber balconies in sunlit emerald hills.',
      ),
      makeVariant(
        'early_modern',
        'africa',
        2,
        'Swahili Coast Coral Archways & Dhows',
        'Carved coastal doorways, palms, and lateen sails on turquoise water.',
      ),
    ],
  },
  nineteenth: {
    europe: [
      makeVariant(
        'nineteenth',
        'europe',
        1,
        'Victorian Conservatory & Stone Viaduct',
        'Glass botanical pavilions, railway arches, and gaslit riverbanks.',
        ['victorian', 'gilded age', 'london', 'britain', 'england'],
        [1855, 1902],
      ),
      makeVariant(
        'nineteenth',
        'europe',
        2,
        'Belle Époque Boulevard & Iron Span',
        'Limestone mansard facades, chestnut quays, and wrought-iron bridges.',
        [
          'belle époque',
          'belle epoque',
          'edwardian',
          'paris',
          'france',
          'vienna',
        ],
        [1885, undefined],
      ),
      makeVariant(
        'nineteenth',
        'europe',
        3,
        'Neoclassical River Embankment',
        'Grand ochre-and-ivory colonnades, granite parapets, and golden birches.',
        [
          'russia',
          'petersburg',
          'unification',
          'neoclassical',
          'germany',
          'italy',
        ],
        [1845, 1905],
      ),
      makeVariant(
        'nineteenth',
        'europe',
        4,
        'Regency Limestone Crescent & Harbor Frigate',
        'Curved Georgian terraces, tall-masted naval frigates, and early Romanticism.',
        ['regency', 'napoleon', 'austen', 'georgian', 'waterloo', 'bath'],
        [undefined, 1842],
      ),
      makeVariant(
        'nineteenth',
        'europe',
        5,
        'Industrial Brick Foundry & Canal Lock Bridge',
        'Arched brick textile mills, steam canal locks, and 19th-century industry.',
        [
          'industrial',
          'romantic',
          'dickens',
          'manchester',
          '1848',
          'antebellum',
        ],
        [1828, 1882],
      ),
    ],
    americas: [
      makeVariant(
        'nineteenth',
        'americas',
        1,
        'Mississippi Paddlewheel & Willow Landing',
        'Twin-stacked timber riverboats gliding past sunlit cypress riverbanks.',
        ['mississippi', 'twain', 'regency', 'frontier', 'riverboat'],
        [undefined, 1895],
      ),
      makeVariant(
        'nineteenth',
        'americas',
        2,
        'Western Canyon Timber Trestle',
        'Soaring railway bridges, steam locomotives, and distant blue peaks.',
        ['west', 'railroad', 'california', 'gold rush', 'canyon', 'gilded'],
        [1850, 1905],
      ),
      makeVariant(
        'nineteenth',
        'americas',
        3,
        'Gilded Age Brownstone Library Terrace',
        'Carved park archways, iron streetlamps, and golden autumn sycamores.',
        ['gilded age', 'new york', 'boston', 'brownstone', 'victorian'],
        [1870, 1905],
      ),
      makeVariant(
        'nineteenth',
        'americas',
        4,
        'Antebellum Columned Courthouse & Live Oak',
        'Pillared civic porticoes beneath draping live oaks during a nation divided.',
        [
          'antebellum',
          'civil war',
          'abolition',
          'reconstruction',
          'emancipation',
        ],
        [1825, 1878],
      ),
      makeVariant(
        'nineteenth',
        'americas',
        5,
        'Beaux-Arts Grand Terminal & Dawn Biplane',
        'Soaring glass-and-iron concourses welcoming the turn of the century and early flight.',
        [
          'edwardian',
          'belle époque',
          'belle epoque',
          'flight',
          'wright',
          '1900',
        ],
        [1895, undefined],
      ),
    ],
    east_asia: [
      makeVariant(
        'nineteenth',
        'east_asia',
        1,
        'Meiji Brick Clocktower & Canal Bridge',
        'Red-brick facades meeting dark timber townhouses along gaslit canals.',
      ),
      makeVariant(
        'nineteenth',
        'east_asia',
        2,
        'Jiangnan White-Walled Water Town',
        'Curved slate eaves, high stone bridges, lanterns, and quiet sampans.',
      ),
    ],
    south_asia: [
      makeVariant(
        'nineteenth',
        'south_asia',
        1,
        'Indo-Saracenic Clocktower & Banyan Walk',
        'Carved sandstone verandas, arched colonnades, and botanical pathways.',
      ),
      makeVariant(
        'nineteenth',
        'south_asia',
        2,
        'Himalayan Tea Terraces & Mountain Viaduct',
        'Cedar hill-station cottages overlooking arched stone rails and alpine mist.',
      ),
    ],
    mena: [
      makeVariant(
        'nineteenth',
        'mena',
        1,
        'Nile Dahabiya Beneath Limestone Citadel',
        'Twin lateen sails drifting past date palms and domed hilltops at dusk.',
      ),
      makeVariant(
        'nineteenth',
        'mena',
        2,
        'Levantine Stone Terrace & Cedar Hills',
        'Triple-arched limestone courtyards overlooking a cerulean port bay.',
      ),
    ],
    africa: [
      makeVariant(
        'nineteenth',
        'africa',
        1,
        'Cape Headland Lighthouse & Fynbos Gardens',
        'Whitewashed stone towers and terraced gardens beneath flat-topped peaks.',
      ),
      makeVariant(
        'nineteenth',
        'africa',
        2,
        'West African Palm Lagoon & Verandas',
        'Timber-shuttered coastal homes and hand-carved boats along calm waters.',
      ),
    ],
  },
  mid_twentieth: {
    europe: [
      makeVariant(
        'mid_twentieth',
        'europe',
        1,
        'Coastal Citadel Lighthouse & Radio Spire',
        'Stone harbor spans, coastal beacons, and wartime European horizons.',
        ['world war ii', 'wwii', 'blitz', 'd-day', 'normandy', 'holocaust'],
        [1938, 1955],
      ),
      makeVariant(
        'mid_twentieth',
        'europe',
        2,
        'Interwar Seine Quay & Bouquinistes',
        'Green riverside bookstalls, autumn plane trees, and timeless stone bridges.',
        ['jazz age', 'roaring twenties', 'lost generation', 'paris', '1920s'],
        [1918, 1938],
      ),
      makeVariant(
        'mid_twentieth',
        'europe',
        3,
        'Postwar Nordic Brick & Birch Library',
        'Clerestory timber halls beside quiet silver-birch canals.',
        ['postwar', 'decolonization', 'nordic', 'sweden', '1950', 'rebuilding'],
        [1945, 1965],
      ),
      makeVariant(
        'mid_twentieth',
        'europe',
        4,
        'Great War Stone Viaduct, Biplane & Meadow Poppies',
        'Arched stone viaducts, distant biplanes, and quiet poppies across 1914–1919 Europe.',
        [
          'world war i',
          'great war',
          'wwi',
          'russian revolution',
          '1914',
          '1917',
          '1918',
        ],
        [undefined, 1922],
      ),
      makeVariant(
        'mid_twentieth',
        'europe',
        5,
        'Weimar Bauhaus Glass Atelier & Streetcar',
        'Crisp modernist glass studios, streetcars, and 1930s interwar currents.',
        [
          'depression',
          '1930s',
          'weimar',
          'bauhaus',
          'spanish civil war',
          'berlin',
        ],
        [1926, 1939],
      ),
      makeVariant(
        'mid_twentieth',
        'europe',
        6,
        'Sixties European Cinema Marquee & Bistro Plane Tree',
        'New-Wave cinema canopies, café boulevards, and 1960s cultural ferment.',
        ['sixties', '1960', 'civil rights', 'new wave', 'prague', 'swinging'],
        [1958, 1972],
      ),
      makeVariant(
        'mid_twentieth',
        'europe',
        7,
        'Seventies Terraced Cultural Hall & River Footbridge',
        'Stepped concrete arts terraces and birch embankments of the 1970s.',
        ['1970s', 'seventies', 'post-industrial', 'detente', 'oil shock'],
        [1968, undefined],
      ),
    ],
    americas: [
      makeVariant(
        'mid_twentieth',
        'americas',
        1,
        'Jazz Age Art Deco Spires & Suspension Span',
        'Stepped limestone towers, steel cables, and gilded metropolitan avenues.',
        [
          'jazz age',
          'roaring twenties',
          'new york',
          'manhattan',
          'harlem',
          'chicago',
          'long island',
          'art deco',
        ],
        [1919, 1938],
      ),
      makeVariant(
        'mid_twentieth',
        'americas',
        2,
        'Space Age Launch Gantry & Parabolic Dish',
        'Orbital towers, radar dishes, and optimistic 1960s civic plazas.',
        [
          'sixties',
          'space',
          'apollo',
          'cold war',
          'nasa',
          'civil rights',
          '1960',
        ],
        [1957, 1974],
      ),
      makeVariant(
        'mid_twentieth',
        'americas',
        3,
        'Mid-Century Pacific Cantilever Pavilion',
        'Redwood, stone, and glass perched above cypress cliffs and sunlit surf.',
        [
          'postwar',
          'california',
          'pacific',
          'mid-century',
          '1950',
          'los angeles',
        ],
        [1945, 1968],
      ),
      makeVariant(
        'mid_twentieth',
        'americas',
        4,
        '1910s Four-Funnel Ocean Liner & Harbor Pier',
        'Transatlantic steam liners, signal beacons, and busy 1910s Atlantic harbors.',
        ['world war i', 'great war', 'wwi', '1914', '1918', 'atlantic'],
        [undefined, 1923],
      ),
      makeVariant(
        'mid_twentieth',
        'americas',
        5,
        '1930s Prairie Grain Elevator, Windmill & Truss Bridge',
        'Timber grain towers, farm windmills, and steel bridges across Dust Bowl plains.',
        ['depression', 'dust bowl', 'new deal', '1930s', 'prairie', 'midwest'],
        [1928, 1940],
      ),
      makeVariant(
        'mid_twentieth',
        'americas',
        6,
        '1940s Coastal Shipyard Crane & Signal Tower',
        'Harbor cantilever cranes, wartime coastal watchtowers, and Pacific convoys.',
        ['world war ii', 'wwii', 'home front', '1941', '1944', 'atomic'],
        [1938, 1947],
      ),
      makeVariant(
        'mid_twentieth',
        'americas',
        7,
        '1970s Geodesic Eco-Dome & Pine Overlook',
        'Triangular-lattice geodesic glass pavilions marking the 1970s environmental awakening.',
        ['1970s', 'seventies', 'environmental', 'watergate', 'post-industrial'],
        [1968, undefined],
      ),
    ],
    east_asia: [
      makeVariant(
        'mid_twentieth',
        'east_asia',
        1,
        'Interwar Bund Clocktower & Steel Bridge',
        'Stately riverfront stone towers and wooden junks at golden hour.',
        ['china', 'shanghai', 'hong kong', 'beijing', 'taiwan', 'manchuria'],
      ),
      makeVariant(
        'mid_twentieth',
        'east_asia',
        2,
        'Showa Hillside Town & Lantern Lane',
        'Wooden eaves, elevated steel rail spans, and warm riverside lanterns.',
        ['japan', 'tokyo', 'osaka', 'kyoto', 'hiroshima', 'nagasaki', 'showa'],
      ),
      makeVariant(
        'mid_twentieth',
        'east_asia',
        3,
        'Mid-Century Busan & Seoul Coastal Rooftops',
        'Curved tiled hillsides descending to cerulean harbors and sea mist.',
        ['korea', 'busan', 'seoul', 'pachinko', 'joseon'],
      ),
    ],
    south_asia: [
      makeVariant(
        'mid_twentieth',
        'south_asia',
        1,
        'Chandigarh Modernist Brise-Soleil Pavilion',
        'Sculpted concrete canopies, calm reflecting pools, and monsoon palms.',
        ['delhi', 'chandigarh', 'punjab', 'lahore', 'bengal', 'calcutta'],
        [1947, undefined],
      ),
      makeVariant(
        'mid_twentieth',
        'south_asia',
        2,
        'Mumbai Art Deco Seaside Promenade',
        'Curved pastel-ochre balconies sweeping along the golden Arabian Sea.',
        ['mumbai', 'bombay', 'arabian sea', 'maharashtra', 'goa', 'kerala'],
      ),
    ],
    mena: [
      makeVariant(
        'mid_twentieth',
        'mena',
        1,
        'Cosmopolitan Mediterranean Corniche',
        'Sunlit Art Deco limestone balconies, terracotta awnings, and calm sails.',
      ),
      makeVariant(
        'mid_twentieth',
        'mena',
        2,
        'Oasis Colonnade Courtyard Library',
        'Sandstone arcades, stepped water rills, cypresses, and golden cliffs.',
      ),
    ],
    africa: [
      makeVariant(
        'mid_twentieth',
        'africa',
        1,
        'Tropical Modernist University Pavilion',
        'Geometric sun-breaker screens shaded by flowering flamboyant canopies.',
      ),
      makeVariant(
        'mid_twentieth',
        'africa',
        2,
        'Highland Stone Railway & Rift Escarpment',
        'Terracotta platform canopies overlooking sunlit acacias and vast valleys.',
      ),
    ],
  },
  contemporary: {
    europe: [
      makeVariant(
        'contemporary',
        'europe',
        1,
        'Terraced Timber & Glass River Library',
        'Sunlit biophilic pavilions stepped gently into living garden banks.',
        ['2010s', 'digital age', 'contemporary', 'library', 'climate'],
        [2008, 2032],
      ),
      makeVariant(
        'contemporary',
        'europe',
        2,
        'Nordic Waterfront Cultural Pavilion',
        'Sculptural timber roofs, glowing bookshelves, and tranquil fjord spans.',
        [
          '2020s',
          'contemporary era',
          'nordic',
          'oslo',
          'copenhagen',
          'helsinki',
        ],
        [2012, 2035],
      ),
      makeVariant(
        'contemporary',
        'europe',
        3,
        '1980s Classical City Gate & Television Spire',
        'Neoclassical civic gates and radio spires witnessing the final Cold War decade.',
        [
          '1980s',
          'eighties',
          'late cold war',
          'berlin wall',
          'perestroika',
          'soviet',
        ],
        [1976, 1993],
      ),
      makeVariant(
        'contemporary',
        'europe',
        4,
        '1990s High-Speed Rail Viaduct & Glass Vault',
        'Glass rail vaults and high-speed crossings linking a newly connected 1990s Europe.',
        ['1990s', 'nineties', 'early web', 'post-soviet', 'globalization'],
        [1990, 2005],
      ),
      makeVariant(
        'contemporary',
        'europe',
        5,
        '2000s Undulating Gallery & Millennium Footbridge',
        'Curving sculptural galleries and millennium suspension footbridges.',
        ['2000s', 'early 21st', 'millennium', 'financial crisis', 'bilbao'],
        [1999, 2014],
      ),
      makeVariant(
        'contemporary',
        'europe',
        6,
        'Near-Future Offshore Wind Spires & Floating Botanical Pier',
        'Offshore wind arrays and floating marine glasshouses on mid-century seas.',
        ['near-future', '2030', 'future', 'renewable', '2040', '2050'],
        [2025, undefined],
      ),
    ],
    americas: [
      makeVariant(
        'contemporary',
        'americas',
        1,
        'Cable-Stayed Crossing & Glass Pavilions',
        'Connected skylines, translucent civic halls, and luminous waterfronts.',
        ['2000s', 'early 21st', 'new york', 'manhattan', 'brooklyn', 'chicago'],
        [1998, 2022],
      ),
      makeVariant(
        'contemporary',
        'americas',
        2,
        'Pacific Northwest Cedar Sanctuary',
        'Soaring timber and glass tucked among Douglas firs above misty sounds.',
        [
          '2020s',
          'contemporary era',
          'seattle',
          'pacific northwest',
          'oregon',
          'washington',
          'california',
          'vancouver',
        ],
        [2010, 2032],
      ),
      makeVariant(
        'contemporary',
        'americas',
        3,
        'Terracotta & Botanical Cultural Courtyard',
        'Warm brick terraces draped in greenery beneath misty mountain ridges.',
        [
          '2010s',
          'digital age',
          'mexico',
          'colombia',
          'bogota',
          'brazil',
          'argentina',
          'chile',
          'peru',
          'latin',
        ],
        [2005, 2030],
      ),
      makeVariant(
        'contemporary',
        'americas',
        4,
        '1980s Postmodern Skyline Tower & Cast-Iron Loft',
        'Pedimented postmodern towers, cast-iron avenues, and 1980s metropolitan life.',
        ['1980s', 'eighties', 'late cold war', 'wall street', 'reagan'],
        [1976, 1993],
      ),
      makeVariant(
        'contemporary',
        'americas',
        5,
        '1990s Research Campus Pavilion & Courtyard Dome',
        'Low-slung glass innovation halls and satellite courtyards at the dawn of the web.',
        [
          '1990s',
          'nineties',
          'early web',
          'internet',
          'globalization',
          'silicon',
        ],
        [1990, 2003],
      ),
      makeVariant(
        'contemporary',
        'americas',
        6,
        'Near-Future Vertical Forest Tower & Solar Skybridge',
        'Timber-and-glass botanical towers joined by curved solar transit skybridges.',
        ['near-future', '2030', 'future', '2040', '2050'],
        [2025, undefined],
      ),
    ],
    east_asia: [
      makeVariant(
        'contemporary',
        'east_asia',
        1,
        'Cedar-Lattice Pavilion & Bamboo Courtyard',
        'Serene modern woodwork beside moss streams and distant misty towers.',
      ),
      makeVariant(
        'contemporary',
        'east_asia',
        2,
        'Biophilic Sky-Garden Harbor Terraces',
        'Cascading foliage pavilions overlooking sleek pedestrian footbridges.',
      ),
    ],
    south_asia: [
      makeVariant(
        'contemporary',
        'south_asia',
        1,
        'Terracotta Jaali Pavilion & Monsoon Basin',
        'Perforated brickwork, blooming gulmohar trees, and sunlit courtyards.',
      ),
      makeVariant(
        'contemporary',
        'south_asia',
        2,
        'Cantilevered Backwater Timber Retreat',
        'Airy modern stone-and-wood decks hovering over palm-lined emerald hills.',
      ),
    ],
    mena: [
      makeVariant(
        'contemporary',
        'mena',
        1,
        'Waterfront Geometric Light-Dome Museum',
        'Floating latticework filtering sunlight onto calm turquoise lagoon galleries.',
      ),
      makeVariant(
        'contemporary',
        'mena',
        2,
        'Sculpted Sandstone Dune Cultural Library',
        'Shaded desert glass galleries nestled organically into golden wadis.',
      ),
    ],
    africa: [
      makeVariant(
        'contemporary',
        'africa',
        1,
        'Rammed-Earth Library & Baobab Canopy',
        'Sculptural earthen walls and floating timber shade canopies along red paths.',
      ),
      makeVariant(
        'contemporary',
        'africa',
        2,
        'Terraced Coastal Botanical Gallery',
        'Stone-and-timber pavilions framed by indigenous flora and ocean horizons.',
      ),
    ],
  },
};

const ERA_DESCRIPTION_BY_NAME = new Map<string, string>([
  ...HISTORICAL_ERAS.map(
    era => [era.eraName.toLowerCase(), era.description] as const,
  ),
  ...CANONICAL_TIMELINE_ERAS.map(
    era => [era.label.toLowerCase(), era.description] as const,
  ),
]);

const REGION_KEYWORDS: ReadonlyArray<{
  region: HistoricalRegionId;
  patterns: readonly string[];
}> = [
  {
    region: 'east_asia',
    patterns: [
      'japan',
      'tokyo',
      'kyoto',
      'osaka',
      'edo',
      'heian',
      'meiji',
      'showa',
      'china',
      'beijing',
      'shanghai',
      'hong kong',
      'taiwan',
      'han dynasty',
      'tang',
      'song dynasty',
      'ming',
      'qing',
      'qin',
      'suzhou',
      'guilin',
      'korea',
      'seoul',
      'busan',
      'vietnam',
      'saigon',
      'hanoi',
      'cambodia',
      'angkor',
      'thailand',
      'singapore',
      'indonesia',
      'philippines',
      'malaysia',
      'mongolia',
    ],
  },
  {
    region: 'south_asia',
    patterns: [
      'india',
      'mumbai',
      'bombay',
      'delhi',
      'calcutta',
      'kolkata',
      'bengaluru',
      'bangalore',
      'chennai',
      'kerala',
      'rajasthan',
      'jaipur',
      'varanasi',
      'punjab',
      'kashmir',
      'darjeeling',
      'chandigarh',
      'pakistan',
      'lahore',
      'karachi',
      'bangladesh',
      'dhaka',
      'sri lanka',
      'nepal',
      'himalaya',
      'mughal',
      'maurya',
      'gupta',
      'chola',
      'vedic',
      'partition',
    ],
  },
  {
    region: 'mena',
    patterns: [
      'egypt',
      'cairo',
      'alexandria',
      'nile',
      'mesopotamia',
      'babylon',
      'sumer',
      'iraq',
      'baghdad',
      'iran',
      'persia',
      'tehran',
      'isfahan',
      'safavid',
      'sassanid',
      'turkey',
      'istanbul',
      'constantinople',
      'ottoman',
      'syria',
      'damascus',
      'lebanon',
      'beirut',
      'levant',
      'jerusalem',
      'judea',
      'israel',
      'palestine',
      'jordan',
      'petra',
      'arabia',
      'mecca',
      'morocco',
      'algeria',
      'tunisia',
      'libya',
      'dubai',
      'abu dhabi',
      'abbasid',
      'islamic golden',
    ],
  },
  {
    region: 'africa',
    patterns: [
      'africa',
      'nigeria',
      'lagos',
      'ghana',
      'accra',
      'kenya',
      'nairobi',
      'ethiopia',
      'aksum',
      'gondar',
      'south africa',
      'cape town',
      'johannesburg',
      'apartheid',
      'zimbabwe',
      'mali',
      'timbuktu',
      'senegal',
      'tanzania',
      'zanzibar',
      'swahili',
      'congo',
      'rwanda',
      'kigali',
      'uganda',
      'nubia',
      'kush',
      'meroe',
      'sahel',
      'rift valley',
      'botswana',
    ],
  },
  {
    region: 'americas',
    patterns: [
      'united states',
      'u.s.',
      'usa',
      'america',
      'new york',
      'manhattan',
      'brooklyn',
      'long island',
      'harlem',
      'boston',
      'new england',
      'california',
      'san francisco',
      'los angeles',
      'seattle',
      'pacific northwest',
      'chicago',
      'mississippi',
      'texas',
      'virginia',
      'philadelphia',
      'washington',
      'civil war',
      'antebellum',
      'gilded age',
      'dust bowl',
      'roaring twenties',
      'jazz age',
      'canada',
      'toronto',
      'montreal',
      'mexico',
      'maya',
      'aztec',
      'teotihuacan',
      'peru',
      'inca',
      'andes',
      'brazil',
      'argentina',
      'colombia',
      'bogota',
      'chile',
      'cuba',
      'haiti',
      'caribbean',
      'latin america',
    ],
  },
  {
    region: 'europe',
    patterns: [
      'europe',
      'england',
      'britain',
      'united kingdom',
      'london',
      'scotland',
      'ireland',
      'dublin',
      'france',
      'paris',
      'italy',
      'rome',
      'roman',
      'florence',
      'venice',
      'tuscany',
      'greece',
      'greek',
      'athens',
      'troy',
      'homeric',
      'hellenistic',
      'spain',
      'madrid',
      'portugal',
      'germany',
      'berlin',
      'weimar',
      'austria',
      'vienna',
      'russia',
      'moscow',
      'st. petersburg',
      'petersburg',
      'soviet',
      'netherlands',
      'amsterdam',
      'dutch',
      'sweden',
      'norway',
      'denmark',
      'iceland',
      'viking',
      'nordic',
      'poland',
      'prague',
      'byzantium',
      'tudor',
      'elizabethan',
      'victorian',
      'regency',
      'edwardian',
      'belle epoque',
      'renaissance',
      'reformation',
      'mediterranean',
    ],
  },
];

/**
 * Classifies a cluster into one of 6 visual epochs using `yearMid` as the authoritative
 * chronological anchor so BCE/CE boundaries are strictly honored and anachronistic labels
 * can never pull a BCE era into 19th- or 20th-century artwork.
 */
export function classifyEpochFromYearAndLabel(
  yearMid: number,
  eraLabel?: string,
): HistoricalEpochId {
  const lower = (eraLabel || '').toLowerCase();

  // Strict chronological authority: BCE and Classical Antiquity (< 500 CE) ALWAYS map to antiquity
  if (yearMid < 500) {
    return 'antiquity';
  }
  if (yearMid < 1450) {
    if (yearMid >= 1420 && lower.includes('renaissance')) {
      return 'early_modern';
    }
    return 'medieval';
  }
  if (yearMid < 1800) {
    return 'early_modern';
  }
  if (yearMid < 1914) {
    if (yearMid >= 1910 && lower.includes('world war')) {
      return 'mid_twentieth';
    }
    return 'nineteenth';
  }
  if (yearMid < 1976) {
    return 'mid_twentieth';
  }
  return 'contemporary';
}

export function classifyCoordinatesToRegion(
  lat: number,
  lng: number,
): HistoricalRegionId {
  if (lng < -28) {
    return 'americas';
  }
  if (lng >= 94 && lat >= -14 && lat <= 56) {
    return 'east_asia';
  }
  if (lng >= 60 && lng < 94 && lat >= 4 && lat <= 38) {
    return 'south_asia';
  }
  if (lng >= -18 && lng < 60) {
    if (lat < 17) {
      return 'africa';
    }
    if (lat <= 35 || (lng >= 26 && lat <= 42)) {
      return 'mena';
    }
    return 'europe';
  }
  return 'europe';
}

function classifyTextToRegion(text: string): HistoricalRegionId | null {
  const lower = text.toLowerCase();
  for (const group of REGION_KEYWORDS) {
    for (const pattern of group.patterns) {
      if (lower.includes(pattern)) {
        return group.region;
      }
    }
  }
  return null;
}

const ALL_REGIONS: readonly HistoricalRegionId[] = [
  'europe',
  'americas',
  'east_asia',
  'south_asia',
  'mena',
  'africa',
];

/**
 * Ranks every historical region represented by a cluster's books in descending order of
 * geographic and textual evidence, ending with an epoch-native fallback region.
 */
export function rankRegionsForBooks(
  books: readonly Book[],
  eraLabel: string,
  epoch: HistoricalEpochId,
): HistoricalRegionId[] {
  const scores: Record<HistoricalRegionId, number> = {
    europe: 0,
    americas: 0,
    east_asia: 0,
    south_asia: 0,
    mena: 0,
    africa: 0,
  };

  for (const book of books) {
    const countries = book.geoMetadata?.countries;
    if (countries && countries.length > 0) {
      for (const country of countries) {
        let mappedRegion: HistoricalRegionId;
        switch (country.macroRegion) {
          case 'Europe':
            mappedRegion = 'europe';
            break;
          case 'North America':
          case 'Latin America & Caribbean':
            mappedRegion = 'americas';
            break;
          case 'East & Southeast Asia':
          case 'Oceania':
            mappedRegion = 'east_asia';
            break;
          case 'South & Central Asia':
            mappedRegion = 'south_asia';
            break;
          case 'Middle East & North Africa':
            mappedRegion = 'mena';
            break;
          case 'Sub-Saharan Africa':
            mappedRegion = 'africa';
            break;
          case 'Polar & High Seas':
          default:
            mappedRegion = classifyCoordinatesToRegion(
              country.coordinates.lat,
              country.coordinates.lng,
            );
            break;
        }
        scores[mappedRegion] += 3;
      }
    }

    const startY = book.temporalMetadata?.startYear;
    const endY = book.temporalMetadata?.endYear ?? startY;
    const rawEra = book.temporalMetadata?.eraName;
    const eraIsPlausible =
      typeof startY !== 'number' ||
      !rawEra ||
      isEraNameChronologicallyPlausible(rawEra, startY, endY ?? startY);
    const fallbackText = eraIsPlausible
      ? `${rawEra || ''} ${book.temporalMetadata?.rationale || ''} ${book.title}`
      : book.title;
    const byText = classifyTextToRegion(fallbackText);
    if (byText) {
      scores[byText] += 1.2;
    }
  }

  const labelRegion = classifyTextToRegion(eraLabel);
  if (labelRegion) {
    scores[labelRegion] += 0.8;
  }

  const ranked = ALL_REGIONS.filter(region => scores[region] > 0).sort(
    (a, b) => scores[b] - scores[a],
  );
  const defaultRegion: HistoricalRegionId =
    epoch === 'mid_twentieth' || epoch === 'contemporary'
      ? 'americas'
      : 'europe';

  if (ranked.length === 0) {
    return [defaultRegion];
  }
  return ranked;
}

/**
 * Inspects a cluster's books (geoMetadata coordinates & location names first, then
 * temporal rationale / eraName / title fallback) to infer the dominant historical region.
 */
export function resolveDominantRegionForBooks(
  books: readonly Book[],
  eraLabel: string,
  epoch: HistoricalEpochId,
): HistoricalRegionId {
  return rankRegionsForBooks(books, eraLabel, epoch)[0];
}

/**
 * Maps an era's (epoch, region) combination to a distinct 3D sculpted landscape biome
 * so scrolling down history genuinely traverses changing terrains and atmospheres.
 */
export function resolveLandscapeBiome(
  epoch: HistoricalEpochId,
  region: HistoricalRegionId,
): LandscapeBiomeId {
  if (
    (region === 'mena' && epoch !== 'contemporary') ||
    (region === 'africa' && epoch === 'antiquity')
  ) {
    return 'sandstone_mesa';
  }
  if (
    region === 'east_asia' &&
    (epoch === 'antiquity' ||
      epoch === 'medieval' ||
      epoch === 'early_modern' ||
      epoch === 'nineteenth')
  ) {
    return 'karst_mist';
  }

  switch (epoch) {
    case 'antiquity':
      // Avoid monochrome desert defaults outside MENA/Africa:
      // Classical Mediterranean & South Asia bloom with olive/cypress terraces; Americas rise into emerald highlands
      if (region === 'americas') {
        return 'alpine_highland';
      }
      return 'pastoral_terrace';
    case 'medieval':
      return 'alpine_highland';
    case 'early_modern':
      return 'pastoral_terrace';
    case 'nineteenth':
      return 'granite_fjord';
    case 'mid_twentieth':
      return 'coastal_headland';
    case 'contemporary':
    default:
      return 'verdant_delta';
  }
}

function pickUnusedFromPool(
  pool: readonly EraArtVariant[],
  rawHash: number,
  usedArtKeys: Set<string>,
): EraArtVariant | null {
  if (pool.length === 0) {
    return null;
  }
  const startIdx = rawHash % pool.length;
  for (let offset = 0; offset < pool.length; offset++) {
    const candidate = pool[(startIdx + offset) % pool.length];
    if (!usedArtKeys.has(candidate.key)) {
      return candidate;
    }
  }
  return null;
}

function filterChronologicalVariants(
  pool: readonly EraArtVariant[],
  yearMid: number | undefined,
): readonly EraArtVariant[] {
  if (yearMid === undefined) {
    return pool;
  }
  const matched = pool.filter(
    variant =>
      (variant.minYear === undefined || yearMid >= variant.minYear) &&
      (variant.maxYear === undefined || yearMid <= variant.maxYear),
  );
  return matched.length > 0 ? matched : pool;
}

/**
 * Selects a historically accurate, globally unique minimalist illustration for an era:
 * 1. Prefers chronologically exact + era/sub-region-matched unused plates from the era's primary region.
 * 2. Falls back to unused chronologically accurate plates from secondary regions actually present
 *    in the era's books (unlocking the full 113-plate catalog across multi-region eras).
 * 3. Falls back to any unused chronologically valid plate within the same epoch before ever repeating.
 */
export function selectEraRegionArtwork(
  epoch: HistoricalEpochId,
  region: HistoricalRegionId,
  eraIndex: number,
  clusterKey: number,
  artSeed: number,
  usedArtKeys: Set<string>,
  contextText = '',
  preferSubRegionMatch = true,
  previousArtKey: string | null = null,
  yearMid?: number,
  rankedRegions?: readonly HistoricalRegionId[],
): EraArtVariant {
  const lowerCtx = contextText.toLowerCase();
  const rawHash = Math.abs(
    Math.floor(
      Math.sin(
        (artSeed + 1) * 12.9898 + eraIndex * 78.233 + clusterKey * 0.17,
      ) * 43758.5453,
    ),
  );

  const orderedBookRegions: HistoricalRegionId[] = [];
  const seenRegions = new Set<HistoricalRegionId>();
  for (const r of [region, ...(rankedRegions ?? [])]) {
    if (!seenRegions.has(r)) {
      seenRegions.add(r);
      orderedBookRegions.push(r);
    }
  }

  // Pass 1 & 2: Try the era's primary region first, then any secondary regions represented in its books
  for (const candidateRegion of orderedBookRegions) {
    const regionPool = ERA_REGION_ART_MATRIX[epoch][candidateRegion];
    const chronoPool = filterChronologicalVariants(regionPool, yearMid);

    if (preferSubRegionMatch && lowerCtx.length > 0) {
      const hintMatched = chronoPool.filter(variant =>
        variant.subRegionHints?.some(hint => lowerCtx.includes(hint)),
      );
      const pickedHint = pickUnusedFromPool(hintMatched, rawHash, usedArtKeys);
      if (pickedHint) {
        return pickedHint;
      }
    }

    const pickedChrono = pickUnusedFromPool(chronoPool, rawHash, usedArtKeys);
    if (pickedChrono) {
      return pickedChrono;
    }
  }

  // Pass 3: Try any remaining unused chronologically valid plate in the same epoch
  const otherRegions = ALL_REGIONS.filter(r => !seenRegions.has(r));
  const otherChronoPool: EraArtVariant[] = [];
  for (const r of otherRegions) {
    otherChronoPool.push(
      ...filterChronologicalVariants(ERA_REGION_ART_MATRIX[epoch][r], yearMid),
    );
  }
  const pickedOtherChrono = pickUnusedFromPool(
    otherChronoPool,
    rawHash,
    usedArtKeys,
  );
  if (pickedOtherChrono) {
    return pickedOtherChrono;
  }

  // Pass 4: Try any remaining unused plate in the same epoch (relaxing tight sub-era year ranges)
  const fullEpochPool: EraArtVariant[] = [];
  for (const r of [...orderedBookRegions, ...otherRegions]) {
    fullEpochPool.push(...ERA_REGION_ART_MATRIX[epoch][r]);
  }
  const pickedAnyEpoch = pickUnusedFromPool(
    fullEpochPool,
    rawHash,
    usedArtKeys,
  );
  if (pickedAnyEpoch) {
    return pickedAnyEpoch;
  }

  // Pass 5 (only when an epoch has more buckets than its entire plate catalog, e.g. fixed Decade mode)
  const primaryPool = ERA_REGION_ART_MATRIX[epoch][region];
  const primaryChrono = filterChronologicalVariants(primaryPool, yearMid);
  if (previousArtKey) {
    const startIdx = rawHash % primaryChrono.length;
    for (let offset = 0; offset < primaryChrono.length; offset++) {
      const candidate =
        primaryChrono[(startIdx + offset) % primaryChrono.length];
      if (candidate.key !== previousArtKey) {
        return candidate;
      }
    }
    for (let offset = 0; offset < primaryPool.length; offset++) {
      const candidate = primaryPool[(startIdx + offset) % primaryPool.length];
      if (candidate.key !== previousArtKey) {
        return candidate;
      }
    }
  }
  return primaryChrono[rawHash % primaryChrono.length];
}

/**
 * Resolves a warm curatorial subtitle for a historical era from `HISTORICAL_ERAS`
 * or falls back gracefully to its archival vignette atmosphere copy.
 */
export function resolveEraNarrativeSummary(
  eraLabel: string,
  fallbackAtmosphere: string,
): string {
  const exact = ERA_DESCRIPTION_BY_NAME.get(eraLabel.toLowerCase());
  if (exact) {
    return exact;
  }
  return fallbackAtmosphere;
}
