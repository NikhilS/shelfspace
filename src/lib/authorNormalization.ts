export type AuthorMatchReason =
  | 'Initials & Punctuation'
  | 'Diacritics & Casing'
  | 'Name Order & Co-Authors'
  | 'Initial Expansion'
  | 'Middle Name / Initial'
  | 'Spelling & Transliteration';

export interface ParsedSingleAuthor {
  givenTokens: string[];
  surnameTokens: string[];
  primarySurname: string;
  suffix?: string;
  personKey: string;
  hadMixedCase: boolean;
}

export interface ParsedAuthorCredits {
  isUnknown: boolean;
  people: ParsedSingleAuthor[];
  canonicalKey: string;
}

export interface AuthorPairMatch {
  tier: 1 | 2 | 3;
  confidence: number;
  reason: AuthorMatchReason;
}

const EXTENDED_LATIN_FOLD_MAP: Record<string, string> = {
  ł: 'l',
  Ł: 'L',
  ø: 'o',
  Ø: 'O',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  ß: 'ss',
  ẞ: 'SS',
  đ: 'd',
  Đ: 'D',
  ð: 'd',
  Ð: 'D',
  þ: 'th',
  Þ: 'TH',
  ı: 'i',
};

const EXTENDED_LATIN_REGEX = /[łŁøØæÆœŒßẞđĐðÐþÞı]/g;

const UNKNOWN_AUTHOR_SENTINELS = new Set([
  '',
  'unknown',
  'unknown author',
  'anonymous',
  'n a',
  'na',
  'none',
]);

const HONORIFIC_TOKENS = new Set([
  'sir',
  'dame',
  'lord',
  'lady',
  'dr',
  'doctor',
  'prof',
  'professor',
  'rev',
  'reverend',
  'md',
  'phd',
  'esq',
]);

const GENERATIONAL_SUFFIX_MAP: Record<string, string> = {
  jr: 'jr',
  junior: 'jr',
  sr: 'sr',
  senior: 'sr',
  ii: 'ii',
  iii: 'iii',
  iv: 'iv',
  fils: 'fils',
  pere: 'pere',
};

const NOBILIARY_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'di',
  'da',
  'dos',
  'das',
  'du',
  'des',
  'le',
  'la',
  'les',
  'von',
  'van',
  'der',
  'den',
  'ten',
  'ter',
  'al',
  'el',
  'ibn',
  'bin',
  'wa',
  'st',
  'saint',
]);

const NON_INITIAL_CONSONANT_WORDS = new Set([
  'st',
  'mc',
  'ng',
  'mr',
  'ms',
  'dr',
  'jr',
  'sr',
  'ii',
  'iii',
  'iv',
]);

/**
 * Folds non-NFD extended Latin/Slavic/Nordic characters, smart quotes, dashes,
 * and Unicode combining diacritics into clean ASCII-compatible letters while
 * preserving non-Latin scripts (Cyrillic, CJK, Arabic, Devanagari, etc.).
 */
export function foldAuthorOrthography(raw?: string): string {
  if (!raw) {
    return '';
  }
  return raw
    .replace(EXTENDED_LATIN_REGEX, ch => EXTENDED_LATIN_FOLD_MAP[ch] ?? ch)
    .replace(/[’‘ʼ`]/g, "'")
    .replace(/[–—−]/g, '-')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function stripRoleAnnotations(raw: string): string {
  return raw
    .replace(
      /\s*\((?:translator|trans\.?|editor|ed\.?|eds\.?|illustrator|illus\.?|foreword|introduction|afterword|adapter|narrator|author)\)\s*/gi,
      ' ',
    )
    .replace(
      /\s*\[(?:translator|trans\.?|editor|ed\.?|eds\.?|illustrator|author)\]\s*/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function isStandaloneSuffixOrDegreeSegment(segment: string): {
  kind: 'suffix' | 'degree' | 'none';
  normalized?: string;
} {
  const clean = foldAuthorOrthography(segment)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!clean) {
    return {kind: 'none'};
  }
  if (GENERATIONAL_SUFFIX_MAP[clean]) {
    return {kind: 'suffix', normalized: GENERATIONAL_SUFFIX_MAP[clean]};
  }
  if (clean === 'md' || clean === 'phd' || clean === 'esq' || clean === 'dds') {
    return {kind: 'degree'};
  }
  return {kind: 'none'};
}

function hasInitialLikeToken(segment: string): boolean {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  return tokens.some(tok => {
    const stripped = tok.replace(/\./g, '');
    return (
      stripped.length === 1 ||
      /^(?:[A-Za-z]\.){1,4}[A-Za-z]?$/.test(tok) ||
      (/^[A-Z]{2,4}$/.test(tok) && !GENERATIONAL_SUFFIX_MAP[tok.toLowerCase()])
    );
  });
}

function isLikelyLastFirstPair(left: string, right: string): boolean {
  const leftWords = foldAuthorOrthography(left)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const rightWords = foldAuthorOrthography(right)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (leftWords.length === 0 || rightWords.length === 0) {
    return false;
  }

  // Single-token surname before comma: "Wodehouse, P. G.", "Herbert, Frank"
  if (leftWords.length === 1) {
    return true;
  }

  // Particle surname before comma: "Le Guin, Ursula K.", "van der Meer, Jeff"
  if (leftWords.length <= 3 && NOBILIARY_PARTICLES.has(leftWords[0])) {
    return true;
  }

  // Two-token compound surname before comma when right side is 1 given name or has initials:
  // "García Márquez, Gabriel", "Vargas Llosa, Mario" (whereas "Neil Gaiman, Terry Pratchett" has 2 full words on both sides)
  if (
    leftWords.length === 2 &&
    (rightWords.length === 1 || hasInitialLikeToken(right))
  ) {
    return true;
  }

  return false;
}

function splitCoAuthorSegments(cleanedRaw: string): string[] {
  // 1. Split explicit multi-author connectors (&, and, ;, /, with)
  const primaryParts = cleanedRaw
    .split(/\s*(?:&|;|\/|\band\b|\bwith\b)\s*/i)
    .map(p => p.trim())
    .filter(Boolean);

  const commaResolved: string[] = [];

  for (const part of primaryParts) {
    if (!part.includes(',')) {
      commaResolved.push(part);
      continue;
    }

    const rawPieces = part
      .split(',')
      .map(p => p.trim())
      .filter(Boolean);

    // Re-attach trailing generational suffixes ("King, Martin Luther, Jr." or "Martin Luther King, Jr.")
    // and drop academic degrees ("Atul Gawande, M.D.")
    const mergedPieces: string[] = [];
    for (const piece of rawPieces) {
      const check = isStandaloneSuffixOrDegreeSegment(piece);
      if (check.kind === 'degree') {
        continue;
      }
      if (check.kind === 'suffix' && mergedPieces.length > 0) {
        // Attach to final piece after inversion check
        mergedPieces.push(`__SUFFIX__:${check.normalized}`);
      } else {
        mergedPieces.push(piece);
      }
    }

    const suffixTags = mergedPieces
      .filter(p => p.startsWith('__SUFFIX__:'))
      .map(p => p.slice('__SUFFIX__:'.length));
    const corePieces = mergedPieces.filter(p => !p.startsWith('__SUFFIX__:'));

    if (corePieces.length === 1) {
      const withSuffix = [corePieces[0], ...suffixTags].join(' ').trim();
      commaResolved.push(withSuffix);
    } else if (
      corePieces.length === 2 &&
      isLikelyLastFirstPair(corePieces[0], corePieces[1])
    ) {
      const inverted = [corePieces[1], corePieces[0], ...suffixTags]
        .join(' ')
        .trim();
      commaResolved.push(inverted);
    } else {
      corePieces.forEach((cp, idx) => {
        const attach =
          idx === corePieces.length - 1 && suffixTags.length > 0
            ? `${cp} ${suffixTags.join(' ')}`
            : cp;
        commaResolved.push(attach.trim());
      });
    }
  }

  // 2. Shared trailing surname expansion: "Arkady & Boris Strugatsky" -> ["Arkady Strugatsky", "Boris Strugatsky"]
  if (commaResolved.length === 2) {
    const firstTokens = commaResolved[0].split(/\s+/).filter(Boolean);
    const secondTokens = commaResolved[1].split(/\s+/).filter(Boolean);
    if (firstTokens.length === 1 && secondTokens.length >= 2) {
      const trailingSurname = secondTokens[secondTokens.length - 1];
      const firstFolded = foldAuthorOrthography(firstTokens[0]).toLowerCase();
      if (
        firstFolded.length >= 2 &&
        !NOBILIARY_PARTICLES.has(firstFolded) &&
        !HONORIFIC_TOKENS.has(firstFolded)
      ) {
        commaResolved[0] = `${commaResolved[0]} ${trailingSurname}`;
      }
    }
  }

  return commaResolved;
}

function segmentPersonTokens(rawPerson: string): {
  tokens: string[];
  suffix?: string;
  hadMixedCase: boolean;
} {
  const folded = foldAuthorOrthography(rawPerson).trim();
  const hasUpper = /[A-Z]/.test(folded);
  const hasLower = /[a-z]/.test(folded);
  const hadMixedCase = hasUpper && hasLower;

  // Preserve dots inside initial runs during initial whitespace split
  const roughTokens = folded
    .replace(/[^\p{L}\p{N}.'-]/gu, ' ')
    .split(/\s+/)
    .map(t => t.replace(/^[.'-]+|[ '-]+$/g, ''))
    .filter(Boolean);

  // Strip leading/trailing honorifics and extract trailing generational suffix
  let start = 0;
  while (
    start < roughTokens.length - 1 &&
    HONORIFIC_TOKENS.has(roughTokens[start].replace(/\./g, '').toLowerCase())
  ) {
    start++;
  }

  let end = roughTokens.length;
  let suffix: string | undefined;
  while (end > start + 1) {
    const tailClean = roughTokens[end - 1].replace(/\./g, '').toLowerCase();
    if (GENERATIONAL_SUFFIX_MAP[tailClean]) {
      // Only treat II/III/IV as generational suffix when uppercase or explicit jr/sr/fils/pere
      const rawTail = roughTokens[end - 1].replace(/\./g, '');
      if (tailClean === 'ii' || tailClean === 'iii' || tailClean === 'iv') {
        if (/^(?:II|III|IV)$/.test(rawTail) || !hadMixedCase) {
          suffix = GENERATIONAL_SUFFIX_MAP[tailClean];
          end--;
          continue;
        }
      } else {
        suffix = GENERATIONAL_SUFFIX_MAP[tailClean];
        end--;
        continue;
      }
    }
    if (tailClean === 'md' || tailClean === 'phd' || tailClean === 'esq') {
      end--;
      continue;
    }
    break;
  }

  const workingTokens = roughTokens.slice(start, end);
  const out: string[] = [];

  workingTokens.forEach((tok, idx) => {
    const isLastToken = idx === workingTokens.length - 1;
    const lowerNoDots = tok.replace(/\./g, '').toLowerCase();

    // 1. Dotted initial run: "P.G.", "P.G", "e.e.", "J.R.R." (excluding "St.")
    if (
      tok.includes('.') &&
      lowerNoDots !== 'st' &&
      /^(?:[\p{L}]\.){1,5}[\p{L}]?$/u.test(tok)
    ) {
      for (const ch of lowerNoDots) {
        out.push(ch);
      }
      return;
    }

    const stripped = tok.replace(/\./g, '');

    // 2. Non-final uppercase initial block in a mixed-case name: "PG" in "PG Wodehouse", "AA" in "AA Milne", "AS" in "AS Byatt"
    if (
      !isLastToken &&
      hadMixedCase &&
      /^[A-Z]{2,4}$/.test(stripped) &&
      !NON_INITIAL_CONSONANT_WORDS.has(lowerNoDots)
    ) {
      for (const ch of lowerNoDots) {
        out.push(ch);
      }
      return;
    }

    // 3. Non-final vowel-less 2..4 consonant cluster (even in lowercase "pg wodehouse" or ALL-CAPS "PG WODEHOUSE")
    if (
      !isLastToken &&
      /^[bcdfghjklmnpqrstvwxz]{2,4}$/i.test(stripped) &&
      !NON_INITIAL_CONSONANT_WORDS.has(lowerNoDots)
    ) {
      for (const ch of lowerNoDots) {
        out.push(ch);
      }
      return;
    }

    // 4. Collapse internal apostrophes between letters ("O'Brien" -> "obrien", "Thiong'o" -> "thiongo")
    // and split remaining punctuation/hyphens into clean alphanumeric tokens.
    const normalizedApos = stripped.replace(/([\p{L}])'([\p{L}])/gu, '$1$2');
    const subParts = normalizedApos
      .toLowerCase()
      .split(/[^a-z0-9\p{L}\p{N}]+/u)
      .filter(Boolean);
    out.push(...subParts);
  });

  return {tokens: out, suffix, hadMixedCase};
}

function parseSinglePerson(rawPerson: string): ParsedSingleAuthor | null {
  const {tokens, suffix, hadMixedCase} = segmentPersonTokens(rawPerson);
  if (tokens.length === 0) {
    return null;
  }

  if (tokens.length === 1) {
    return {
      givenTokens: [],
      surnameTokens: [tokens[0]],
      primarySurname: tokens[0],
      ...(suffix ? {suffix} : {}),
      personKey: suffix ? `${tokens[0]} ${suffix}` : tokens[0],
      hadMixedCase,
    };
  }

  // Group nobiliary particles immediately preceding the final surname ("ursula k le guin" -> surnameTokens: ["le", "guin"])
  let surnameStart = tokens.length - 1;
  while (
    surnameStart > 1 &&
    NOBILIARY_PARTICLES.has(tokens[surnameStart - 1])
  ) {
    surnameStart--;
  }

  const givenTokens = tokens.slice(0, surnameStart);
  const surnameTokens = tokens.slice(surnameStart);
  const primarySurname = surnameTokens.join(' ');
  const keyParts = [
    ...givenTokens,
    ...surnameTokens,
    ...(suffix ? [suffix] : []),
  ];

  return {
    givenTokens,
    surnameTokens,
    primarySurname,
    ...(suffix ? {suffix} : {}),
    personKey: keyParts.join(' '),
    hadMixedCase,
  };
}

/**
 * Parses an author credit string into structured single-author or co-author tokens
 * and computes its deterministic canonical `authorKey`.
 */
export function parseAuthorCredits(raw?: string | null): ParsedAuthorCredits {
  if (!raw || typeof raw !== 'string') {
    return {isUnknown: true, people: [], canonicalKey: ''};
  }

  const strippedRoles = stripRoleAnnotations(raw);
  const simpleCheck = foldAuthorOrthography(strippedRoles)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (UNKNOWN_AUTHOR_SENTINELS.has(simpleCheck)) {
    return {isUnknown: true, people: [], canonicalKey: ''};
  }

  const segments = splitCoAuthorSegments(strippedRoles);
  const people = segments
    .map(parseSinglePerson)
    .filter((p): p is ParsedSingleAuthor => p !== null);

  if (people.length === 0) {
    return {isUnknown: true, people: [], canonicalKey: ''};
  }

  const sortedPersonKeys =
    people.length === 1
      ? [people[0].personKey]
      : [...people.map(p => p.personKey)].sort();

  return {
    isUnknown: false,
    people,
    canonicalKey: sortedPersonKeys.join(' & '),
  };
}

/**
 * Computes the deterministic indexed `authorKey` stored on `/libraries/{id}/books/{bookId}`.
 * Returns `''` for empty or `'Unknown Author'` credits so `SPARSE_ANY` indexes skip unknown authors.
 */
export function computeAuthorCanonicalKey(raw?: string | null): string {
  return parseAuthorCredits(raw).canonicalKey;
}

export function jaroWinklerSimilarity(s1: string, s2: string): number {
  if (s1 === s2) {
    return 1;
  }
  const len1 = s1.length;
  const len2 = s2.length;
  if (len1 === 0 || len2 === 0) {
    return 0;
  }

  const matchDistance = Math.max(0, Math.floor(Math.max(len1, len2) / 2) - 1);
  const s1Matches = new Array<boolean>(len1).fill(false);
  const s2Matches = new Array<boolean>(len2).fill(false);

  let matches = 0;
  for (let i = 0; i < len1; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, len2);
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) {
        continue;
      }
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) {
    return 0;
  }

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < len1; i++) {
    if (!s1Matches[i]) {
      continue;
    }
    while (!s2Matches[k]) {
      k++;
    }
    if (s1[i] !== s2[k]) {
      transpositions++;
    }
    k++;
  }

  const jaro =
    (matches / len1 +
      matches / len2 +
      (matches - transpositions / 2) / matches) /
    3;

  let prefix = 0;
  const maxPrefix = Math.min(4, len1, len2);
  while (prefix < maxPrefix && s1[prefix] === s2[prefix]) {
    prefix++;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  const m = a.length;
  const n = b.length;
  if (m === 0) {
    return n;
  }
  if (n === 0) {
    return m;
  }

  let prev = Array.from({length: n + 1}, (_, j) => j);
  let curr = new Array<number>(n + 1);

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function normalizeSlavicTransliteration(token: string): string {
  return token
    .replace(/^tchekh/, 'chekh')
    .replace(/^fedor$/, 'fyodor')
    .replace(/^aleksandr$/, 'alexander')
    .replace(/^sergei$/, 'sergey')
    .replace(/oyevsky$/, 'oevsky')
    .replace(/oevskii$/, 'oevsky')
    .replace(/ayev$/, 'aev');
}

function areGivenTokensCompatible(
  a: string,
  b: string,
): {
  compatible: boolean;
  isInitialExpansion: boolean;
  isFuzzy: boolean;
} {
  if (a === b) {
    return {compatible: true, isInitialExpansion: false, isFuzzy: false};
  }
  if (a.length === 1 && b.length > 1 && b.startsWith(a)) {
    return {compatible: true, isInitialExpansion: true, isFuzzy: false};
  }
  if (b.length === 1 && a.length > 1 && a.startsWith(b)) {
    return {compatible: true, isInitialExpansion: true, isFuzzy: false};
  }
  const normA = normalizeSlavicTransliteration(a);
  const normB = normalizeSlavicTransliteration(b);
  if (normA === normB) {
    return {compatible: true, isInitialExpansion: false, isFuzzy: true};
  }
  if (
    a.length >= 4 &&
    b.length >= 4 &&
    (jaroWinklerSimilarity(normA, normB) >= 0.93 ||
      levenshteinDistance(normA, normB) <= 1)
  ) {
    return {compatible: true, isInitialExpansion: false, isFuzzy: true};
  }
  return {compatible: false, isInitialExpansion: false, isFuzzy: false};
}

function alignGivenTokenArrays(
  gA: readonly string[],
  gB: readonly string[],
): {
  aligned: boolean;
  hasInitialExpansion: boolean;
  hasOmittedMiddle: boolean;
  hasFuzzyGiven: boolean;
} {
  if (gA.length === 0 && gB.length === 0) {
    return {
      aligned: true,
      hasInitialExpansion: false,
      hasOmittedMiddle: false,
      hasFuzzyGiven: false,
    };
  }
  if (gA.length === 0 || gB.length === 0) {
    return {
      aligned: false,
      hasInitialExpansion: false,
      hasOmittedMiddle: false,
      hasFuzzyGiven: false,
    };
  }

  // First given token MUST align ("Stephen King" vs "Owen King" or "J. R. R. Tolkien" vs "Christopher Tolkien" fails immediately)
  const firstCheck = areGivenTokensCompatible(gA[0], gB[0]);
  if (!firstCheck.compatible) {
    return {
      aligned: false,
      hasInitialExpansion: false,
      hasOmittedMiddle: false,
      hasFuzzyGiven: false,
    };
  }

  if (gA.length === gB.length) {
    let hasInitialExpansion = firstCheck.isInitialExpansion;
    let hasFuzzyGiven = firstCheck.isFuzzy;
    for (let i = 1; i < gA.length; i++) {
      const check = areGivenTokensCompatible(gA[i], gB[i]);
      if (!check.compatible) {
        // Conflicting middle names or middle initials ("John A. Smith" vs "John B. Smith")
        return {
          aligned: false,
          hasInitialExpansion: false,
          hasOmittedMiddle: false,
          hasFuzzyGiven: false,
        };
      }
      if (check.isInitialExpansion) {
        hasInitialExpansion = true;
      }
      if (check.isFuzzy) {
        hasFuzzyGiven = true;
      }
    }
    return {
      aligned: true,
      hasInitialExpansion,
      hasOmittedMiddle: false,
      hasFuzzyGiven,
    };
  }

  // Ordered subsequence alignment when one omits middle initial(s) ("Ursula Le Guin" vs "Ursula K. Le Guin")
  const [shorter, longer] = gA.length < gB.length ? [gA, gB] : [gB, gA];
  let hasInitialExpansion = firstCheck.isInitialExpansion;
  let hasFuzzyGiven = firstCheck.isFuzzy;
  let longIdx = 1;

  for (let shortIdx = 1; shortIdx < shorter.length; shortIdx++) {
    let matched = false;
    while (longIdx < longer.length) {
      const check = areGivenTokensCompatible(
        shorter[shortIdx],
        longer[longIdx],
      );
      longIdx++;
      if (check.compatible) {
        if (check.isInitialExpansion) {
          hasInitialExpansion = true;
        }
        if (check.isFuzzy) {
          hasFuzzyGiven = true;
        }
        matched = true;
        break;
      }
    }
    if (!matched) {
      return {
        aligned: false,
        hasInitialExpansion: false,
        hasOmittedMiddle: false,
        hasFuzzyGiven: false,
      };
    }
  }

  return {
    aligned: true,
    hasInitialExpansion,
    hasOmittedMiddle: true,
    hasFuzzyGiven,
  };
}

function compareSingleParsedAuthors(
  pA: ParsedSingleAuthor,
  pB: ParsedSingleAuthor,
): AuthorPairMatch | null {
  // Generational suffix conflict veto ("Sr." vs "Jr.", "II" vs "III", "pere" vs "fils")
  if (pA.suffix && pB.suffix && pA.suffix !== pB.suffix) {
    return null;
  }
  if (
    (pA.suffix === 'fils' ||
      pA.suffix === 'pere' ||
      pB.suffix === 'fils' ||
      pB.suffix === 'pere') &&
    pA.suffix !== pB.suffix
  ) {
    return null;
  }

  const hasOneSidedSuffix = Boolean(pA.suffix) !== Boolean(pB.suffix);

  // Collapsed lowercase/ALL-CAPS vowel-bearing initial check: e.g. "as byatt" vs "A. S. Byatt"
  if (pA.primarySurname === pB.primarySurname) {
    const aAllSingle =
      pA.givenTokens.length >= 2 && pA.givenTokens.every(t => t.length === 1);
    const bAllSingle =
      pB.givenTokens.length >= 2 && pB.givenTokens.every(t => t.length === 1);
    if (
      aAllSingle &&
      pB.givenTokens.length === 1 &&
      !pB.hadMixedCase &&
      pA.givenTokens.join('') === pB.givenTokens[0]
    ) {
      return {tier: 1, confidence: 98, reason: 'Initials & Punctuation'};
    }
    if (
      bAllSingle &&
      pA.givenTokens.length === 1 &&
      !pA.hadMixedCase &&
      pB.givenTokens.join('') === pA.givenTokens[0]
    ) {
      return {tier: 1, confidence: 98, reason: 'Initials & Punctuation'};
    }
  }

  // Two-token Given/Surname order swap ("Liu Cixin" <-> "Cixin Liu")
  if (
    !hasOneSidedSuffix &&
    pA.givenTokens.length === 1 &&
    pA.surnameTokens.length === 1 &&
    pB.givenTokens.length === 1 &&
    pB.surnameTokens.length === 1 &&
    pA.givenTokens[0].length >= 2 &&
    pA.surnameTokens[0].length >= 2 &&
    pA.givenTokens[0] === pB.surnameTokens[0] &&
    pA.surnameTokens[0] === pB.givenTokens[0] &&
    pA.givenTokens[0] !== pA.surnameTokens[0]
  ) {
    return {tier: 3, confidence: 91, reason: 'Name Order & Co-Authors'};
  }

  // Check surname compatibility
  const exactSurname = pA.primarySurname === pB.primarySurname;
  const slavicSurnameMatch =
    !exactSurname &&
    normalizeSlavicTransliteration(pA.primarySurname) ===
      normalizeSlavicTransliteration(pB.primarySurname);

  // Compound surname partial match ("Gabriel García Márquez" where "garcia" landed in givenTokens on 3-token unhyphenated name vs "García-Márquez")
  const allTokensA = [...pA.givenTokens, ...pA.surnameTokens];
  const allTokensB = [...pB.givenTokens, ...pB.surnameTokens];
  if (!hasOneSidedSuffix && allTokensA.join(' ') === allTokensB.join(' ')) {
    return {tier: 1, confidence: 99, reason: 'Initials & Punctuation'};
  }

  const surnameFuzzy =
    !exactSurname &&
    !slavicSurnameMatch &&
    pA.primarySurname.length >= 5 &&
    pB.primarySurname.length >= 5 &&
    (jaroWinklerSimilarity(pA.primarySurname, pB.primarySurname) >= 0.92 ||
      levenshteinDistance(pA.primarySurname, pB.primarySurname) <= 1);

  if (!exactSurname && !slavicSurnameMatch && !surnameFuzzy) {
    return null;
  }

  const givenAlign = alignGivenTokenArrays(pA.givenTokens, pB.givenTokens);
  if (!givenAlign.aligned) {
    return null;
  }

  const minFirstGivenLen = Math.min(
    pA.givenTokens[0]?.length ?? 0,
    pB.givenTokens[0]?.length ?? 0,
  );
  const maxGivenCount = Math.max(pA.givenTokens.length, pB.givenTokens.length);

  // Fuzzy surname ONLY allowed when first given name is a full word >= 4 chars (never "J. Dostoevsky" + "J. Dostoyevsky" typo collisions on short names)
  if ((surnameFuzzy || slavicSurnameMatch) && minFirstGivenLen < 3) {
    return null;
  }

  if (surnameFuzzy || slavicSurnameMatch || givenAlign.hasFuzzyGiven) {
    return {
      tier: 3,
      confidence: slavicSurnameMatch ? 91 : 89,
      reason: 'Spelling & Transliteration',
    };
  }

  if (hasOneSidedSuffix) {
    return {
      tier: 3,
      confidence: 88,
      reason: 'Middle Name / Initial',
    };
  }

  if (givenAlign.hasInitialExpansion && !givenAlign.hasOmittedMiddle) {
    // Multi-token initial expansion ("P. G. Wodehouse" <-> "Pelham Grenville Wodehouse", "Richard P. Feynman" <-> "Richard Phillips Feynman")
    if (maxGivenCount >= 2) {
      return {tier: 2, confidence: 95, reason: 'Initial Expansion'};
    }
    // Single initial + surname ("F. Herbert" <-> "Frank Herbert") -> Tier 3 so AI verifies against shelf titles
    return {tier: 3, confidence: 89, reason: 'Initial Expansion'};
  }

  if (givenAlign.hasOmittedMiddle) {
    // Full first name + surname with omitted middle initial/name ("Ursula Le Guin" <-> "Ursula K. Le Guin")
    if (minFirstGivenLen >= 3) {
      return {tier: 2, confidence: 93, reason: 'Middle Name / Initial'};
    }
    // Single initial vs multi-initial ("P. Wodehouse" <-> "P. G. Wodehouse")
    return {tier: 3, confidence: 88, reason: 'Middle Name / Initial'};
  }

  return {tier: 1, confidence: 99, reason: 'Initials & Punctuation'};
}

/**
 * Compares two raw author strings and returns a tiered match classification,
 * or `null` when hard anti-false-positive vetoes reject the pair.
 */
export function compareAuthorCredits(
  rawA?: string | null,
  rawB?: string | null,
): AuthorPairMatch | null {
  if (!rawA || !rawB) {
    return null;
  }
  const trimmedA = rawA.trim();
  const trimmedB = rawB.trim();
  if (!trimmedA || !trimmedB) {
    return null;
  }

  const parsedA = parseAuthorCredits(trimmedA);
  const parsedB = parseAuthorCredits(trimmedB);
  if (parsedA.isUnknown || parsedB.isUnknown) {
    return null;
  }

  // Hard Veto: Solo author (1 person) vs Co-Author team (2+ people) NEVER merge
  if (parsedA.people.length !== parsedB.people.length) {
    return null;
  }

  if (parsedA.canonicalKey === parsedB.canonicalKey) {
    const foldedLowerA = foldAuthorOrthography(trimmedA)
      .toLowerCase()
      .replace(/\s+/g, ' ');
    const foldedLowerB = foldAuthorOrthography(trimmedB)
      .toLowerCase()
      .replace(/\s+/g, ' ');

    if (foldedLowerA === foldedLowerB) {
      return {tier: 1, confidence: 99, reason: 'Diacritics & Casing'};
    }
    const hasOrderOrDelimiterDiff =
      trimmedA.includes(',') !== trimmedB.includes(',') ||
      trimmedA.includes('&') !== trimmedB.includes('&') ||
      /\band\b/i.test(trimmedA) !== /\band\b/i.test(trimmedB);
    if (hasOrderOrDelimiterDiff) {
      return {tier: 1, confidence: 98, reason: 'Name Order & Co-Authors'};
    }
    return {tier: 1, confidence: 99, reason: 'Initials & Punctuation'};
  }

  if (parsedA.people.length === 1) {
    return compareSingleParsedAuthors(parsedA.people[0], parsedB.people[0]);
  }

  // Multi-author matching: find bijective pairing across co-authors
  const usedB = new Set<number>();
  let worstTier: 1 | 2 | 3 = 1;
  let minConfidence = 99;
  let primaryReason: AuthorMatchReason = 'Name Order & Co-Authors';

  for (const personA of parsedA.people) {
    let bestIdx = -1;
    let bestMatch: AuthorPairMatch | null = null;
    for (let j = 0; j < parsedB.people.length; j++) {
      if (usedB.has(j)) {
        continue;
      }
      const m =
        personA.personKey === parsedB.people[j].personKey
          ? ({
              tier: 1,
              confidence: 98,
              reason: 'Name Order & Co-Authors',
            } as const)
          : compareSingleParsedAuthors(personA, parsedB.people[j]);
      if (m && (!bestMatch || m.confidence > bestMatch.confidence)) {
        bestMatch = m;
        bestIdx = j;
      }
    }
    if (!bestMatch || bestIdx === -1) {
      return null;
    }
    usedB.add(bestIdx);
    if (bestMatch.tier > worstTier) {
      worstTier = bestMatch.tier;
      primaryReason = bestMatch.reason;
    }
    if (bestMatch.confidence < minConfidence) {
      minConfidence = bestMatch.confidence;
    }
  }

  return {
    tier: worstTier,
    confidence: minConfidence,
    reason: primaryReason,
  };
}

/**
 * Checks whether two author credits are compatible for book-level duplicate matching.
 */
export function areAuthorsCompatibleForBookDedupe(
  rawA?: string | null,
  rawB?: string | null,
): {compatible: boolean; isUnknownBoth: boolean; confidence: number} {
  const parsedA = parseAuthorCredits(rawA);
  const parsedB = parseAuthorCredits(rawB);
  if (parsedA.isUnknown && parsedB.isUnknown) {
    return {compatible: true, isUnknownBoth: true, confidence: 85};
  }
  if (parsedA.isUnknown || parsedB.isUnknown) {
    return {compatible: false, isUnknownBoth: false, confidence: 0};
  }
  const match = compareAuthorCredits(rawA, rawB);
  if (!match) {
    return {compatible: false, isUnknownBoth: false, confidence: 0};
  }
  return {
    compatible: true,
    isUnknownBoth: false,
    confidence: match.confidence,
  };
}

/**
 * Scores a display author spelling for bibliographic & editorial typography quality.
 */
export function scoreAuthorSpellingQuality(
  rawName: string,
  bookCount = 1,
): number {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return 0;
  }

  let score = 0;

  const hasUpper = /[A-Z\p{Lu}]/u.test(trimmed);
  const hasLower = /[a-z\p{Ll}]/u.test(trimmed);
  if (hasUpper && hasLower) {
    score += 25;
  } else if (hasUpper || hasLower) {
    score += 4;
  }

  // Penalize catalog-inverted "Last, First" forms unless it's a 2-author comma list
  if (trimmed.includes(',')) {
    const pieces = trimmed
      .split(',')
      .map(p => p.trim())
      .filter(Boolean);
    if (pieces.length === 2 && isLikelyLastFirstPair(pieces[0], pieces[1])) {
      score -= 18;
    }
  }

  // Reward preserved Unicode diacritics ("Stanisław Lem" > "Stanislaw Lem", "García Márquez" > "Garcia Marquez")
  if (Array.from(trimmed).some(ch => (ch.codePointAt(0) ?? 0) > 0x7f)) {
    score += 18;
  }

  // Initial punctuation & spacing typography: "P. G. " (+20) > "P.G." (+12) > "P G " (+4) > "PG " (0)
  if (/\b[\p{Lu}]\.\s+[\p{Lu}]\.\s+/u.test(trimmed)) {
    score += 20;
  } else if (/\b[\p{Lu}]\.\s+[\p{Lu}][\p{Ll}]/u.test(trimmed)) {
    score += 16;
  } else if (/\b[\p{Lu}]\.[\p{Lu}]\./u.test(trimmed)) {
    score += 12;
  } else if (/\b[\p{Lu}]\s+[\p{Lu}]\s+/u.test(trimmed)) {
    score += 4;
  }

  // Mild completeness bonus for middle initial or middle name
  const parsed = parseAuthorCredits(trimmed);
  const givenCount = parsed.people[0]?.givenTokens.length ?? 0;
  if (givenCount >= 2) {
    score += Math.min(12, (givenCount - 1) * 8);
  }

  // Shelf frequency tie-breaker
  score += Math.round(Math.log2(Math.max(1, bookCount) + 1) * 5 * 10) / 10;

  return score;
}

function formatEditorialInitialsIfUnpunctuated(rawName: string): string {
  const trimmed = rawName.trim();
  const hasUpper = /[A-Z]/.test(trimmed);
  const hasLower = /[a-z]/.test(trimmed);
  const mixedCase = hasUpper && hasLower;

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 2) {
    return trimmed;
  }

  let changed = false;
  const formatted: string[] = [];

  words.forEach((word, idx) => {
    const isLast = idx === words.length - 1;
    // Bare single letter initial: "P G Wodehouse" -> "P. G. Wodehouse"
    if (!isLast && /^[A-Za-z]$/.test(word)) {
      formatted.push(`${word.toUpperCase()}.`);
      changed = true;
      return;
    }
    // Tight dotted initials: "P.G." -> "P. G."
    if (/^(?:[A-Za-z]\.){2,4}$/.test(word)) {
      const letters = word
        .split('.')
        .filter(Boolean)
        .map(l => `${l.toUpperCase()}.`);
      formatted.push(letters.join(' '));
      changed = true;
      return;
    }
    // Collapsed uppercase or consonant initials: "PG" in "PG Wodehouse" -> "P. G."
    const lower = word.toLowerCase();
    if (
      !isLast &&
      !NON_INITIAL_CONSONANT_WORDS.has(lower) &&
      ((mixedCase && /^[A-Z]{2,4}$/.test(word)) ||
        /^[bcdfghjklmnpqrstvwxz]{2,4}$/i.test(word))
    ) {
      formatted.push(
        word
          .toUpperCase()
          .split('')
          .map(ch => `${ch}.`)
          .join(' '),
      );
      changed = true;
      return;
    }
    formatted.push(word);
  });

  return changed ? formatted.join(' ') : trimmed;
}

/**
 * Selects the best canonical author spelling from shelf variants, or synthesizes
 * proper period+space initial formatting (e.g. `"P. G. Wodehouse"`) when all
 * shelf variants lack periods (`"PG Wodehouse"` / `"P G Wodehouse"`).
 */
export function selectRecommendedCanonicalAuthor(
  variants: ReadonlyArray<{rawName: string; bookCount: number}>,
): {recommended: string; isSynthesized: boolean} {
  if (variants.length === 0) {
    return {recommended: '', isSynthesized: false};
  }

  const ranked = [...variants]
    .map(v => ({
      ...v,
      score: scoreAuthorSpellingQuality(v.rawName, v.bookCount),
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.bookCount - a.bookCount ||
        a.rawName.localeCompare(b.rawName),
    );

  const top = ranked[0];
  const editorial = formatEditorialInitialsIfUnpunctuated(top.rawName);
  const existingExact = variants.find(v => v.rawName.trim() === editorial);
  if (existingExact) {
    return {recommended: existingExact.rawName.trim(), isSynthesized: false};
  }
  if (
    editorial !== top.rawName.trim() &&
    scoreAuthorSpellingQuality(editorial, top.bookCount) > top.score
  ) {
    return {recommended: editorial, isSynthesized: true};
  }
  return {recommended: top.rawName.trim(), isSynthesized: false};
}
