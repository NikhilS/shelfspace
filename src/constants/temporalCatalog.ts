import type {
  DecisionAnswerPayload,
  DecisionChoiceAnswer,
  DecisionNoulAnswer,
} from '../schemas/decisions';

export interface HistoricalEraDefinition {
  id: string;
  eraName: string;
  description: string;
  minYear: number;
  maxYear: number;
  defaultStartYear: number;
  defaultEndYear: number;
}

export interface ChronologicalBucketDefinition {
  id: string;
  label: string;
  startYear: number;
  endYear: number;
}

export interface CanonicalTimelineEra {
  id: string;
  label: string;
  description: string;
  startYear: number;
  endYear: number;
  isOpenStart?: boolean;
  isOpenEnd?: boolean;
}

/**
 * Strictly contiguous, non-overlapping, factually accurate historical eras spanning
 * deep human prehistory through the 21st century. Every label is 100% unique so timeline
 * clusters never repeat era names or stretch into anachronistic multi-century ranges.
 */
export const CANONICAL_TIMELINE_ERAS: readonly CanonicalTimelineEra[] = [
  {
    id: 'paleolithic_dawn',
    label: 'Prehistory & Paleolithic Dawn',
    description:
      'Deep human prehistory, Ice Age migrations, and early hunter-gatherer cultures (before 10000 BCE)',
    startYear: -100000,
    endYear: -10001,
    isOpenStart: true,
  },
  {
    id: 'neolithic_world',
    label: 'Neolithic & Early Settlements',
    description:
      'Agricultural revolution, Catalhoyuk, Gobekli Tepe, and early river villages (10000–3001 BCE)',
    startYear: -10000,
    endYear: -3001,
  },
  {
    id: 'bronze_age',
    label: 'Bronze Age & Ancient Near East',
    description:
      'Sumer, Babylon, Old–New Kingdom Egypt, Indus Valley, Minoans, and Shang China (3000–1201 BCE)',
    startYear: -3000,
    endYear: -1201,
  },
  {
    id: 'iron_age_homeric',
    label: 'Iron Age & Homeric World',
    description:
      'Trojan mythos, Vedic India, Zhou China, Assyria, Phoenicia, and Archaic Greece (1200–511 BCE)',
    startYear: -1200,
    endYear: -511,
  },
  {
    id: 'classical_antiquity',
    label: 'Classical Greece & Persian Era',
    description:
      'Athenian democracy, Persian & Peloponnesian Wars, Achaemenid Persia, Warring States (510–324 BCE)',
    startYear: -510,
    endYear: -324,
  },
  {
    id: 'hellenistic_era',
    label: 'Hellenistic, Maurya & Qin Era',
    description:
      'Alexander and successors, Ptolemaic Alexandria, Mauryan Empire, Qin unification (323–147 BCE)',
    startYear: -323,
    endYear: -147,
  },
  {
    id: 'late_roman_republic',
    label: 'Late Roman Republic',
    description:
      'Punic aftermath, Cicero, Julius Caesar, Cleopatra, and early Han China (146–28 BCE)',
    startYear: -146,
    endYear: -28,
  },
  {
    id: 'imperial_rome_han',
    label: 'Roman Empire & Han Dynasty',
    description:
      'Pax Romana, Imperial Rome, Second Temple Judea, Silk Road, and Han Dynasty China (27 BCE–283 CE)',
    startYear: -27,
    endYear: 283,
  },
  {
    id: 'late_antiquity',
    label: 'Late Antiquity',
    description:
      'Decline of Western Rome, Early Byzantium, Gupta Golden Age, Sassanid Persia (284–599 CE)',
    startYear: 284,
    endYear: 599,
  },
  {
    id: 'early_middle_ages',
    label: 'Early Middle Ages & Tang Era',
    description:
      'Rise of Islam, Carolingian Europe, Tang Dynasty China, Nara Japan (600–799 CE)',
    startYear: 600,
    endYear: 799,
  },
  {
    id: 'viking_islamic_golden',
    label: 'Viking & Islamic Golden Age',
    description:
      'Abbasid Baghdad, Norse voyages, Heian court Japan, Angkor beginnings (800–1065 CE)',
    startYear: 800,
    endYear: 1065,
  },
  {
    id: 'high_middle_ages',
    label: 'High Middle Ages',
    description:
      'Norman Conquest, Crusades, Song China, Mali & Great Zimbabwe, scholasticism (1066–1299 CE)',
    startYear: 1066,
    endYear: 1299,
  },
  {
    id: 'late_middle_ages',
    label: 'Late Middle Ages',
    description:
      'Hundred Years War, Black Death, Dante & Chaucer, Yuan/early Ming China, Inca rise (1300–1449 CE)',
    startYear: 1300,
    endYear: 1449,
  },
  {
    id: 'renaissance',
    label: 'Renaissance & Age of Sail',
    description:
      'Medici Florence, Gutenberg, Leonardo, Ming voyages, early oceanic exploration (1450–1549 CE)',
    startYear: 1450,
    endYear: 1549,
  },
  {
    id: 'reformation_empires',
    label: 'Reformation & Early Empires',
    description:
      'Elizabethan England, Mughal Akbar, Ottoman zenith, Shakespeare, early Edo Japan (1550–1619 CE)',
    startYear: 1550,
    endYear: 1619,
  },
  {
    id: 'baroque_seventeenth',
    label: 'Baroque & Scientific Revolution',
    description:
      'Dutch Golden Age, Thirty Years War, Galileo & Newton, Louis XIV, Qing rise (1620–1699 CE)',
    startYear: 1620,
    endYear: 1699,
  },
  {
    id: 'enlightenment',
    label: 'Age of Enlightenment',
    description:
      '18th-century salons, scientific & philosophical Enlightenment, High Qing & Edo eras (1700–1774 CE)',
    startYear: 1700,
    endYear: 1774,
  },
  {
    id: 'age_of_revolutions',
    label: 'Age of Revolutions',
    description:
      'American, French, and Haitian Revolutions; birth of constitutional republics (1775–1799 CE)',
    startYear: 1775,
    endYear: 1799,
  },
  {
    id: 'regency_napoleonic',
    label: 'Regency & Napoleonic Era',
    description:
      'Napoleonic Wars, Regency Britain, Latin American independence, early Romanticism (1800–1836 CE)',
    startYear: 1800,
    endYear: 1836,
  },
  {
    id: 'early_victorian_antebellum',
    label: 'Romantic & Antebellum Era',
    description:
      'Industrial Revolution, 1848 Revolutions, Antebellum US, Abolitionism, early Victorian age (1837–1860 CE)',
    startYear: 1837,
    endYear: 1860,
  },
  {
    id: 'civil_war_unification',
    label: 'Civil War & Nation-Building',
    description:
      'American Civil War, emancipation, Reconstruction, Italian & German unification, Meiji Restoration (1861–1876 CE)',
    startYear: 1861,
    endYear: 1876,
  },
  {
    id: 'gilded_late_victorian',
    label: 'Victorian & Gilded Age',
    description:
      'High Victorian Empire, US Gilded Age & American West, Tsarist Russia, Meiji Japan (1877–1899 CE)',
    startYear: 1877,
    endYear: 1899,
  },
  {
    id: 'belle_epoque_edwardian',
    label: 'Belle Époque & Edwardian Era',
    description:
      'Turn-of-the-century Paris, Vienna & London, early modernism, dawn of flight (1900–1913 CE)',
    startYear: 1900,
    endYear: 1913,
  },
  {
    id: 'world_war_i',
    label: 'World War I & Revolution',
    description:
      'The Great War, Russian Revolution, collapse of empires, 1918 pandemic (1914–1919 CE)',
    startYear: 1914,
    endYear: 1919,
  },
  {
    id: 'roaring_twenties',
    label: 'Jazz Age & Roaring Twenties',
    description:
      'Harlem Renaissance, Lost Generation Paris, Weimar Republic, Prohibition (1920–1929 CE)',
    startYear: 1920,
    endYear: 1929,
  },
  {
    id: 'depression_interwar',
    label: 'Great Depression & 1930s',
    description:
      'Dust Bowl, New Deal, Spanish Civil War, interwar shadows across Europe & Asia (1930–1938 CE)',
    startYear: 1930,
    endYear: 1938,
  },
  {
    id: 'world_war_ii',
    label: 'World War II',
    description:
      'Second World War across Europe, Pacific & North Africa, Holocaust, Home Front (1939–1945 CE)',
    startYear: 1939,
    endYear: 1945,
  },
  {
    id: 'postwar_fifties',
    label: 'Postwar & Decolonization',
    description:
      'Post-1945 rebuilding, Partition of India, early Cold War, mid-century society (1946–1959 CE)',
    startYear: 1946,
    endYear: 1959,
  },
  {
    id: 'sixties_civil_rights',
    label: 'Sixties & Civil Rights Era',
    description:
      'Civil Rights Movement, Space Race, African independence, Vietnam, counterculture (1960–1969 CE)',
    startYear: 1960,
    endYear: 1969,
  },
  {
    id: 'seventies_detente',
    label: 'The 1970s & Post-Industrial Shift',
    description:
      'Watergate, oil shocks, environmental awakening, global cultural ferment (1970–1979 CE)',
    startYear: 1970,
    endYear: 1979,
  },
  {
    id: 'eighties_late_cold_war',
    label: 'The 1980s & Late Cold War',
    description:
      'Final Cold War decade, Solidarity, Perestroika, and fall of the Berlin Wall (1980–1991 CE)',
    startYear: 1980,
    endYear: 1991,
  },
  {
    id: 'nineties_millennium',
    label: 'The 1990s & Early Web Era',
    description:
      'Post-Soviet transitions, end of Apartheid, globalization, dawn of the internet (1992–1999 CE)',
    startYear: 1992,
    endYear: 1999,
  },
  {
    id: 'early_2000s',
    label: 'Early 21st Century (2000s)',
    description:
      'Turn of the millennium, post-9/11 world, 2008 financial crisis (2000–2009 CE)',
    startYear: 2000,
    endYear: 2009,
  },
  {
    id: 'twenty_tens',
    label: 'Digital Age (2010s)',
    description:
      'Smartphone era, Arab Spring, climate urgency, interconnected global society (2010–2019 CE)',
    startYear: 2010,
    endYear: 2019,
  },
  {
    id: 'contemporary_twenties',
    label: 'Contemporary Era (2020s)',
    description:
      'Present-day 2020s contemporary realism, current affairs, and modern life (2020–2029 CE)',
    startYear: 2020,
    endYear: 2029,
  },
  {
    id: 'near_future',
    label: 'Near-Future Earth',
    description:
      'Grounded near-future Earth projections in the mid-to-late 21st century (2030+ CE)',
    startYear: 2030,
    endYear: 2199,
    isOpenEnd: true,
  },
];

const MAX_MULTI_ERA_SLOTS_PER_BOOK = 12;

/**
 * Returns every canonical non-overlapping historical era overlapped by `[startYear, endYear]`.
 * Sweeping multi-millennia macro-histories overlapping >12 eras anchor cleanly to their
 * origin era so they enrich Multi-Era Journeys without flooding every bucket on the river.
 */
export function findOverlappingCanonicalEras(
  startYear: number,
  endYear: number = startYear,
): readonly CanonicalTimelineEra[] {
  const lo = Math.min(startYear, endYear);
  const hi = Math.max(startYear, endYear);

  const matches: CanonicalTimelineEra[] = [];
  for (const era of CANONICAL_TIMELINE_ERAS) {
    if (lo <= era.endYear && hi >= era.startYear) {
      matches.push(era);
    }
  }

  if (matches.length === 0) {
    return [
      lo < CANONICAL_TIMELINE_ERAS[0].startYear
        ? CANONICAL_TIMELINE_ERAS[0]
        : CANONICAL_TIMELINE_ERAS[CANONICAL_TIMELINE_ERAS.length - 1],
    ];
  }

  if (matches.length > MAX_MULTI_ERA_SLOTS_PER_BOOK) {
    return [matches[0]];
  }

  return matches;
}

export const HISTORICAL_ERAS: readonly HistoricalEraDefinition[] = [
  {
    id: 'prehistory_neolithic',
    eraName: 'Prehistory & Neolithic Era',
    description:
      'Early human prehistory, Ice Age, and Neolithic settlements before 3000 BCE',
    minYear: -100000,
    maxYear: -3001,
    defaultStartYear: -8000,
    defaultEndYear: -7900,
  },
  {
    id: 'ancient_mesopotamia_egypt',
    eraName: 'Bronze Age & Ancient Near East',
    description:
      'Sumer, Babylon, Old/Middle/New Kingdom Egypt, Bronze Age civilizations (3000–1200 BCE)',
    minYear: -3000,
    maxYear: -1201,
    defaultStartYear: -2000,
    defaultEndYear: -1900,
  },
  {
    id: 'homeric_iron_age',
    eraName: 'Iron Age & Homeric Antiquity',
    description:
      'Trojan War mythos, Iron Age Levant, Vedic India, Zhou China (1200–600 BCE)',
    minYear: -1200,
    maxYear: -511,
    defaultStartYear: -800,
    defaultEndYear: -750,
  },
  {
    id: 'classical_greece',
    eraName: 'Classical Greece',
    description:
      'Athenian democracy, Persian & Peloponnesian Wars, Socrates/Plato/Aristotle (510–323 BCE)',
    minYear: -510,
    maxYear: -323,
    defaultStartYear: -450,
    defaultEndYear: -390,
  },
  {
    id: 'hellenistic_maurya_qin',
    eraName: 'Hellenistic & Warring States Era',
    description:
      'Alexander the Great, Ptolemaic Egypt, Maurya India, Warring States & Qin China (323–146 BCE)',
    minYear: -323,
    maxYear: -146,
    defaultStartYear: -300,
    defaultEndYear: -220,
  },
  {
    id: 'late_roman_republic',
    eraName: 'Late Roman Republic',
    description:
      'Cicero, Julius Caesar, Spartacus, fall of the Roman Republic (146–27 BCE)',
    minYear: -146,
    maxYear: -27,
    defaultStartYear: -80,
    defaultEndYear: -27,
  },
  {
    id: 'roman_empire_han',
    eraName: 'Roman Empire & Han Dynasty',
    description:
      'Pax Romana, Imperial Rome, Second Temple Judea, Han Dynasty China (27 BCE–284 CE)',
    minYear: -27,
    maxYear: 284,
    defaultStartYear: 1,
    defaultEndYear: 100,
  },
  {
    id: 'late_antiquity',
    eraName: 'Late Antiquity',
    description:
      'Decline of Western Rome, Early Byzantium, Gupta India, Sassanid Persia (284–600 CE)',
    minYear: 284,
    maxYear: 600,
    defaultStartYear: 350,
    defaultEndYear: 450,
  },
  {
    id: 'early_middle_ages_tang',
    eraName: 'Early Middle Ages & Tang Era',
    description:
      'Rise of Islam, Carolingian Europe, Tang Dynasty China, Heian Japan beginnings (600–800 CE)',
    minYear: 600,
    maxYear: 800,
    defaultStartYear: 700,
    defaultEndYear: 790,
  },
  {
    id: 'viking_islamic_golden_age',
    eraName: 'Viking Age & Islamic Golden Age',
    description:
      'Norse expeditions, Abbasid Baghdad, Anglo-Saxon England, Heian court Japan (800–1066 CE)',
    minYear: 800,
    maxYear: 1066,
    defaultStartYear: 900,
    defaultEndYear: 1000,
  },
  {
    id: 'high_middle_ages',
    eraName: 'High Middle Ages',
    description:
      'Norman Conquest, Crusades, Song Dynasty China, scholasticism & chivalric romance (1066–1300)',
    minYear: 1066,
    maxYear: 1300,
    defaultStartYear: 1150,
    defaultEndYear: 1250,
  },
  {
    id: 'late_middle_ages',
    eraName: 'Late Middle Ages',
    description:
      'Hundred Years War, Black Death, Dante & Chaucer, Yuan/early Ming China, Mali Empire (1300–1450)',
    minYear: 1300,
    maxYear: 1450,
    defaultStartYear: 1340,
    defaultEndYear: 1420,
  },
  {
    id: 'renaissance',
    eraName: 'Italian & Northern Renaissance',
    description:
      'Medici Florence, Gutenberg, Leonardo, pre-Columbian & early Age of Sail (1450–1550)',
    minYear: 1450,
    maxYear: 1550,
    defaultStartYear: 1480,
    defaultEndYear: 1540,
  },
  {
    id: 'reformation_mughal_ming',
    eraName: 'Reformation & Early Empires',
    description:
      'Protestant Reformation, Ottoman & Mughal Empires, late Ming China, Spanish Americas (1517–1600)',
    minYear: 1517,
    maxYear: 1600,
    defaultStartYear: 1530,
    defaultEndYear: 1590,
  },
  {
    id: 'elizabethan_jacobean',
    eraName: 'Elizabethan & Jacobean Era',
    description:
      'Tudor/Stuart England, Shakespeare, Cervantes, early Edo/Tokugawa Japan (1558–1625)',
    minYear: 1558,
    maxYear: 1625,
    defaultStartYear: 1580,
    defaultEndYear: 1620,
  },
  {
    id: 'seventeenth_century_baroque',
    eraName: 'Seventeenth Century & Baroque Era',
    description:
      'Thirty Years War, English Civil War, Dutch Golden Age, Louis XIV, Qing transition (1620–1700)',
    minYear: 1620,
    maxYear: 1700,
    defaultStartYear: 1640,
    defaultEndYear: 1690,
  },
  {
    id: 'age_of_enlightenment',
    eraName: 'Age of Enlightenment',
    description:
      '18th-century salons, scientific & philosophical Enlightenment, High Qing & Edo eras (1700–1775)',
    minYear: 1700,
    maxYear: 1775,
    defaultStartYear: 1730,
    defaultEndYear: 1775,
  },
  {
    id: 'age_of_revolutions',
    eraName: 'Age of Revolutions',
    description:
      'American, French, and Haitian Revolutions; birth of constitutional republics (1775–1800)',
    minYear: 1775,
    maxYear: 1800,
    defaultStartYear: 1775,
    defaultEndYear: 1799,
  },
  {
    id: 'regency_napoleonic',
    eraName: 'Regency & Napoleonic Era',
    description:
      'Napoleonic Wars, Jane Austen Regency Britain, Latin American independence (1800–1830)',
    minYear: 1800,
    maxYear: 1830,
    defaultStartYear: 1803,
    defaultEndYear: 1825,
  },
  {
    id: 'antebellum_romantic_era',
    eraName: 'Romantic & Antebellum Era',
    description:
      'Industrial Revolution, Romanticism, 1848 Revolutions, Antebellum US, Abolitionism (1830–1860)',
    minYear: 1830,
    maxYear: 1860,
    defaultStartYear: 1835,
    defaultEndYear: 1860,
  },
  {
    id: 'american_civil_war_reconstruction',
    eraName: 'Civil War & Reconstruction',
    description:
      'American Civil War, emancipation, Reconstruction, Italian/German unification (1861–1877)',
    minYear: 1861,
    maxYear: 1877,
    defaultStartYear: 1861,
    defaultEndYear: 1877,
  },
  {
    id: 'victorian_gilded_meiji',
    eraName: 'Victorian & Gilded Age',
    description:
      'High/Late Victorian Empire, US Gilded Age & American West, Tsarist Russia, Meiji Japan (1837–1901)',
    minYear: 1837,
    maxYear: 1901,
    defaultStartYear: 1870,
    defaultEndYear: 1900,
  },
  {
    id: 'edwardian_belle_epoque',
    eraName: 'Belle Epoque & Edwardian Era',
    description:
      'Turn-of-the-century Paris/London/Vienna, early modernism, Mexican & 1905 revolutions (1900–1913)',
    minYear: 1900,
    maxYear: 1913,
    defaultStartYear: 1900,
    defaultEndYear: 1913,
  },
  {
    id: 'world_war_i',
    eraName: 'World War I & Russian Revolution',
    description:
      'The Great War, Western/Eastern fronts, 1917 Russian Revolution, 1918 pandemic (1914–1919)',
    minYear: 1914,
    maxYear: 1919,
    defaultStartYear: 1914,
    defaultEndYear: 1919,
  },
  {
    id: 'jazz_age_roaring_twenties',
    eraName: 'Jazz Age & Roaring Twenties',
    description:
      '1920s Harlem Renaissance, Lost Generation Paris, Weimar Republic, Prohibition (1920–1929)',
    minYear: 1920,
    maxYear: 1929,
    defaultStartYear: 1920,
    defaultEndYear: 1929,
  },
  {
    id: 'great_depression_interwar',
    eraName: 'Great Depression & Interwar 1930s',
    description:
      'Dust Bowl, New Deal, Spanish Civil War, rise of totalitarianism in Europe & Asia (1929–1939)',
    minYear: 1929,
    maxYear: 1939,
    defaultStartYear: 1930,
    defaultEndYear: 1939,
  },
  {
    id: 'world_war_ii',
    eraName: 'World War II',
    description:
      'Second World War across Europe, Pacific, North Africa, Holocaust, Home Front (1939–1945)',
    minYear: 1939,
    maxYear: 1945,
    defaultStartYear: 1939,
    defaultEndYear: 1945,
  },
  {
    id: 'postwar_decolonization',
    eraName: 'Postwar & Decolonization Era',
    description:
      'Post-1945 reconstruction, Partition of India, early Cold War, 1950s society (1945–1959)',
    minYear: 1945,
    maxYear: 1959,
    defaultStartYear: 1946,
    defaultEndYear: 1959,
  },
  {
    id: 'civil_rights_sixties',
    eraName: 'Sixties & Civil Rights Era',
    description:
      'Civil Rights Movement, Space Race, decolonization in Africa, Vietnam War, counterculture (1960–1969)',
    minYear: 1960,
    maxYear: 1969,
    defaultStartYear: 1960,
    defaultEndYear: 1969,
  },
  {
    id: 'late_cold_war_seventies_eighties',
    eraName: 'Late Cold War (1970s–1980s)',
    description:
      'Watergate, post-industrial 1970s, Latin American dictatorships, 1980s Cold War & fall of Berlin Wall (1970–1991)',
    minYear: 1970,
    maxYear: 1991,
    defaultStartYear: 1970,
    defaultEndYear: 1991,
  },
  {
    id: 'turn_of_millennium_nineties',
    eraName: 'Late 20th Century (1990s)',
    description:
      'Post-Soviet 1990s, early internet era, end of Apartheid, globalization (1990–1999)',
    minYear: 1990,
    maxYear: 1999,
    defaultStartYear: 1990,
    defaultEndYear: 1999,
  },
  {
    id: 'early_twenty_first_century',
    eraName: 'Early 21st Century (2000s–2010s)',
    description:
      'Post-9/11 world, 2008 financial crisis, smartphone & social media age (2000–2019)',
    minYear: 2000,
    maxYear: 2019,
    defaultStartYear: 2000,
    defaultEndYear: 2019,
  },
  {
    id: 'contemporary_era',
    eraName: 'Contemporary Era',
    description:
      'Present-day 2020s contemporary realism, current affairs, and modern life (2020–2029)',
    minYear: 2020,
    maxYear: 2029,
    defaultStartYear: 2020,
    defaultEndYear: 2029,
  },
  {
    id: 'near_future_earth',
    eraName: 'Near-Future Earth',
    description:
      'Grounded near-future Earth projections in the mid-to-late 21st century (2030–2099)',
    minYear: 2030,
    maxYear: 2150,
    defaultStartYear: 2035,
    defaultEndYear: 2085,
  },
];

function formatYearLabel(year: number): string {
  if (year < 0) {
    return `${Math.abs(year)} BCE`;
  }
  return `${year} CE`;
}

function buildChronologicalBuckets(): ChronologicalBucketDefinition[] {
  const buckets: ChronologicalBucketDefinition[] = [];

  // 1. Deep Antiquity: -10000 to -2001 in 500-year buckets (16 buckets)
  for (let y = -10000; y < -2000; y += 500) {
    const end = y + 499;
    buckets.push({
      id: `bce_${Math.abs(y)}_${Math.abs(end)}`,
      label: `${Math.abs(y)}–${Math.abs(end)} BCE`,
      startYear: y,
      endYear: end,
    });
  }

  // 2. Bronze & Iron Ages: -2000 to -501 in 100-year century buckets (15 buckets)
  for (let y = -2000; y < -500; y += 100) {
    const end = y + 99;
    buckets.push({
      id: `bce_${Math.abs(y)}_${Math.abs(end)}`,
      label: `${Math.abs(y)}–${Math.abs(end)} BCE`,
      startYear: y,
      endYear: end,
    });
  }

  // 3. Classical & Medieval: -500 to 1499 in 25-year quarter-century buckets (80 buckets)
  for (let y = -500; y < 1500; y += 25) {
    const end = y + 24;
    if (y < 0) {
      const endAbs = Math.abs(end);
      const id =
        end < 0
          ? `bce_${Math.abs(y)}_${endAbs}`
          : `bce_${Math.abs(y)}_ce_${end}`;
      buckets.push({
        id,
        label: `${formatYearLabel(y)} – ${formatYearLabel(end)}`,
        startYear: y,
        endYear: end,
      });
    } else {
      buckets.push({
        id: `ce_${y}_${end}`,
        label: `${y}–${end} CE`,
        startYear: y,
        endYear: end,
      });
    }
  }

  // 4. Early Modern through Near Future: 1500 to 2099 in exact 10-year decade buckets (60 buckets)
  for (let y = 1500; y < 2100; y += 10) {
    const end = y + 9;
    buckets.push({
      id: `decade_${y}s`,
      label: `${y}s (${y}–${end} CE)`,
      startYear: y,
      endYear: end,
    });
  }

  return buckets;
}

export const CHRONOLOGICAL_BUCKETS: readonly ChronologicalBucketDefinition[] =
  buildChronologicalBuckets();

const ERA_BY_ID = new Map<string, HistoricalEraDefinition>(
  HISTORICAL_ERAS.map(era => [era.id, era]),
);

const ERA_BY_NAME_LOWER = new Map<string, HistoricalEraDefinition>(
  HISTORICAL_ERAS.map(era => [era.eraName.toLowerCase(), era]),
);

interface EraKeywordRange {
  keywords: readonly string[];
  minYear: number;
  maxYear: number;
}

const ERA_KEYWORD_RANGES: readonly EraKeywordRange[] = [
  {
    keywords: [
      'prehistory',
      'neolithic',
      'paleolithic',
      'ice age',
      'stone age',
    ],
    minYear: -100000,
    maxYear: -2800,
  },
  {
    keywords: ['bronze age', 'sumer', 'babylon', 'ancient near east'],
    minYear: -3500,
    maxYear: -1100,
  },
  {
    keywords: ['iron age', 'homeric', 'trojan'],
    minYear: -1300,
    maxYear: -500,
  },
  {
    keywords: ['classical greece', 'peloponnesian'],
    minYear: -550,
    maxYear: -300,
  },
  {
    keywords: ['hellenistic', 'warring states', 'maurya', 'qin'],
    minYear: -475,
    maxYear: -100,
  },
  {
    keywords: ['roman republic'],
    minYear: -509,
    maxYear: -20,
  },
  {
    keywords: ['roman empire', 'pax romana', 'han dynasty'],
    minYear: -30,
    maxYear: 476,
  },
  {
    keywords: ['late antiquity', 'byzantium', 'gupta'],
    minYear: 250,
    maxYear: 650,
  },
  {
    keywords: [
      'middle ages',
      'medieval',
      'viking',
      'islamic golden',
      'tang era',
      'heian',
      'song dynasty',
      'crusades',
    ],
    minYear: 500,
    maxYear: 1500,
  },
  {
    keywords: [
      'renaissance',
      'reformation',
      'elizabethan',
      'jacobean',
      'tudor',
      'mughal',
    ],
    minYear: 1380,
    maxYear: 1660,
  },
  {
    keywords: [
      'baroque',
      'seventeenth century',
      '17th century',
      'enlightenment',
      '18th century',
      'age of revolutions',
    ],
    minYear: 1600,
    maxYear: 1815,
  },
  {
    keywords: [
      'regency',
      'napoleonic',
      'romantic',
      'antebellum',
      'civil war',
      'reconstruction',
      'victorian',
      'gilded',
      'meiji',
      'edwardian',
      'belle epoque',
      '19th century',
      'nineteenth',
    ],
    minYear: 1795,
    maxYear: 1918,
  },
  {
    keywords: [
      'world war',
      'jazz age',
      'roaring twenties',
      'great depression',
      'interwar',
      'postwar',
      'decolonization',
      'sixties',
      'civil rights',
      'cold war',
      '20th century',
      'twentieth',
    ],
    minYear: 1910,
    maxYear: 1999,
  },
  {
    keywords: [
      '1990s',
      '21st century',
      'twenty-first',
      'contemporary',
      'near-future',
      'millennium',
    ],
    minYear: 1988,
    maxYear: 2150,
  },
];

function lookupEraSpanForName(
  eraName: string,
): {minYear: number; maxYear: number} | null {
  const lower = eraName.trim().toLowerCase();
  if (!lower) {
    return null;
  }
  const exact = ERA_BY_NAME_LOWER.get(lower);
  if (exact) {
    return {minYear: exact.minYear, maxYear: exact.maxYear};
  }
  for (const entry of ERA_KEYWORD_RANGES) {
    if (entry.keywords.some(kw => lower.includes(kw))) {
      return {minYear: entry.minYear, maxYear: entry.maxYear};
    }
  }
  return null;
}

/**
 * Resolves the canonical historical era definition for an explicit chronological year range,
 * strictly respecting negative (BCE) vs. positive (CE) years.
 */
export function resolveCanonicalEraForYearRange(
  startYear: number,
  endYear: number = startYear,
): HistoricalEraDefinition {
  const lo = Math.min(startYear, endYear);
  const hi = Math.max(startYear, endYear);
  const mid = (lo + hi) * 0.5;

  let bestContain: HistoricalEraDefinition | null = null;
  let bestContainScore = Infinity;

  for (const era of HISTORICAL_ERAS) {
    if (mid >= era.minYear && mid <= era.maxYear) {
      const defaultMid = (era.defaultStartYear + era.defaultEndYear) * 0.5;
      const inDefault =
        mid >= era.defaultStartYear && mid <= era.defaultEndYear;
      const score = Math.abs(mid - defaultMid) - (inDefault ? 50 : 0);
      if (score < bestContainScore) {
        bestContainScore = score;
        bestContain = era;
      }
    }
  }

  if (bestContain) {
    return bestContain;
  }

  let nearest = HISTORICAL_ERAS[0];
  let nearestDist = Infinity;
  for (const era of HISTORICAL_ERAS) {
    const dist =
      mid < era.minYear
        ? era.minYear - mid
        : mid > era.maxYear
          ? mid - era.maxYear
          : 0;
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = era;
    }
  }
  return nearest;
}

/**
 * Validates whether an era label is chronologically compatible with `[startYear, endYear]`,
 * enforcing a strict BCE vs. CE boundary so anachronistic labels (such as Victorian at 2000 BCE
 * or Hellenistic at 7500 BCE) are rejected.
 */
export function isEraNameChronologicallyPlausible(
  eraName: string | null | undefined,
  startYear: number,
  endYear: number = startYear,
): boolean {
  if (!eraName || !eraName.trim()) {
    return false;
  }
  const span = lookupEraSpanForName(eraName);
  if (!span) {
    return true;
  }

  const lo = Math.min(startYear, endYear);
  const hi = Math.max(startYear, endYear);

  // Strict BCE / CE separation guard
  if (span.minYear >= 1 && hi < -25) {
    return false;
  }
  if (span.maxYear <= -100 && lo > 50) {
    return false;
  }

  const tolerance =
    span.minYear >= 1500
      ? 60
      : span.minYear >= 0
        ? 150
        : span.minYear >= -1500
          ? 280
          : 500;

  return hi >= span.minYear - tolerance && lo <= span.maxYear + tolerance;
}

/**
 * Returns `rawEraName` when it is chronologically plausible for `[startYear, endYear]`,
 * otherwise replaces anachronistic labels with the canonical historical era for those years.
 */
export function resolveSanitizedEraName(
  rawEraName: string | null | undefined,
  startYear: number,
  endYear: number = startYear,
): string {
  if (
    rawEraName &&
    rawEraName.trim() &&
    isEraNameChronologicallyPlausible(rawEraName, startYear, endYear)
  ) {
    return rawEraName.trim();
  }
  return resolveCanonicalEraForYearRange(startYear, endYear).eraName;
}

const BUCKET_BY_ID = new Map<string, ChronologicalBucketDefinition>(
  CHRONOLOGICAL_BUCKETS.map(b => [b.id, b]),
);

export const HISTORICAL_ERA_CRITERIA: Record<string, string> =
  Object.fromEntries(
    HISTORICAL_ERAS.map(era => [era.id, `${era.eraName}: ${era.description}`]),
  );

export const CHRONOLOGICAL_BUCKET_CRITERIA: Record<string, string> =
  Object.fromEntries(
    CHRONOLOGICAL_BUCKETS.map(bucket => [bucket.id, bucket.label]),
  );

export interface ResolvedTemporalDecision {
  id: string;
  isNonHistorical: boolean;
  startYear?: number;
  endYear?: number;
  eraName?: string;
  rationale?: string;
  confidence?: number;
}

function asNoul(
  answer: DecisionAnswerPayload | undefined,
): DecisionNoulAnswer | undefined {
  return answer?.type === 'noul' ? answer : undefined;
}

function asChoice(
  answer: DecisionAnswerPayload | undefined,
): DecisionChoiceAnswer | undefined {
  return answer?.type === 'choice' ? answer : undefined;
}

export function resolveTemporalFromDecisions(
  bookId: string,
  answers: Record<string, DecisionAnswerPayload>,
  prefix: string,
  options?: {includeConfidence?: boolean},
): ResolvedTemporalDecision {
  const nonHist = asNoul(answers[`${prefix}_non_hist`]);
  if (nonHist && nonHist.noul >= 0.55) {
    return {
      id: bookId,
      isNonHistorical: true,
      ...(options?.includeConfidence
        ? {confidence: Math.min(1, Math.max(0, nonHist.noul))}
        : {}),
    };
  }

  const eraChoice = asChoice(answers[`${prefix}_era`]);
  const startChoice = asChoice(answers[`${prefix}_start`]);
  const endChoice = asChoice(answers[`${prefix}_end`]);

  let resolvedEra =
    (eraChoice ? ERA_BY_ID.get(eraChoice.choice) : undefined) ??
    ERA_BY_ID.get('contemporary_era') ??
    HISTORICAL_ERAS[HISTORICAL_ERAS.length - 1];

  let startBucket = startChoice
    ? BUCKET_BY_ID.get(startChoice.choice)
    : undefined;
  let endBucket = endChoice ? BUCKET_BY_ID.get(endChoice.choice) : undefined;

  if (startBucket && endBucket && endBucket.startYear < startBucket.startYear) {
    const tmp = startBucket;
    startBucket = endBucket;
    endBucket = tmp;
  }

  let startYear = startBucket
    ? startBucket.startYear
    : resolvedEra.defaultStartYear;
  let endYear = endBucket
    ? endBucket.endYear
    : startBucket
      ? startBucket.endYear
      : resolvedEra.defaultEndYear;

  if (endYear < startYear) {
    const swapped = startYear;
    startYear = endYear;
    endYear = swapped;
  }

  if (endYear - startYear > 100) {
    endYear = startYear + 100;
  }

  startYear = Math.max(-10000, Math.min(2100, startYear));
  endYear = Math.max(startYear, Math.min(2100, endYear));

  const eraProb =
    eraChoice && ERA_BY_ID.has(eraChoice.choice)
      ? (eraChoice.probabilities[eraChoice.choice] ??
        eraChoice.confidence ??
        0.5)
      : 0.2;
  const startProb =
    startChoice && BUCKET_BY_ID.has(startChoice.choice)
      ? (startChoice.probabilities[startChoice.choice] ??
        startChoice.confidence ??
        0.5)
      : 0;

  // Enforce chronological consistency between independent era and year-bucket classifiers
  if (
    !isEraNameChronologicallyPlausible(resolvedEra.eraName, startYear, endYear)
  ) {
    if (startBucket && startProb > eraProb + 0.08) {
      resolvedEra = resolveCanonicalEraForYearRange(startYear, endYear);
    } else {
      startYear = resolvedEra.defaultStartYear;
      endYear = resolvedEra.defaultEndYear;
    }
  }

  const spanText =
    startYear === endYear
      ? formatYearLabel(startYear)
      : `${formatYearLabel(startYear)}–${formatYearLabel(endYear)}`;

  const histFactor = nonHist ? Math.max(0.5, 1 - nonHist.noul * 0.5) : 1;
  const calibratedConfidence = Math.min(1, Math.max(0, eraProb * histFactor));

  return {
    id: bookId,
    isNonHistorical: false,
    startYear,
    endYear,
    eraName: resolvedEra.eraName,
    rationale: `Set in the ${resolvedEra.eraName} (${spanText}).`,
    ...(options?.includeConfidence ? {confidence: calibratedConfidence} : {}),
  };
}
