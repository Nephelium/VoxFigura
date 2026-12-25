/**
 * Seoul Korean strict narrow-IPA G2P engine aligned with the VoxFigura Core 1.0.0 (M33)
 * Seoul Corpus training manifold (252-vocab strict narrow IPA, 43 Korean phones).
 *
 * Implements Korean Standard Pronunciation Regulations (표준발음법) with phonological
 * alternation & idiom references from Kyubyong/g2pK (Apache-2.0), plus optional
 * dictionary-guided lexical tensification lookup via `ko-mfa-v2` (CC BY 4.0).
 *
 * Narrow Seoul M33 realizations:
 *   - Vowels: `ㅏ→ɐ`, `ㅓ→ʌ`, `ㅗ→o`, `ㅜ→u`, `ㅡ→ɯ`, `ㅣ→i`, `ㅐ/ㅔ→e̞`, split glides `j/w/ɰ`.
 *   - Stops/Affricates: plain voiceless (`p/t/k/tɕ`, covering word-initial lenis and
 *     fortis without U+0348 diacritic), aspirated (`pʰ/tʰ/kʰ/tɕʰ`), intervocalic/post-sonorant
 *     lenis voicing (`b/d/ɡ/dʑ`), and unreleased 7-coda (`p̚/t̚/k̚`).
 *   - Fricatives/Sonorants: `s`, palatalized `ɕ` before `i/j/wi`, `h/ɦ/hʷ/ç`,
 *     `m/n/ɲ/ŋ` (never `ɲ` before `wi`), flap `ɾ` vs coda/geminate `l`.
 */
import type { ReadingRow } from './text-readings.ts';

export type KoreanLexicon = ReadonlyMap<string, readonly string[]>;

const HANGUL_ONLY_RE = /^[\uac00-\ud7a3]+$/u;
export const isHangulRun = (value: string): boolean => HANGUL_ONLY_RE.test(value);

export function normalizeKoreanWord(word: string): string {
  const clean = (word || '').normalize('NFC').trim();
  return HANGUL_ONLY_RE.test(clean) ? clean : '';
}

const L_LIST = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const V_LIST = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
const T_LIST = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];

const L_IDX: Record<string, number> = Object.fromEntries(L_LIST.map((ch, i) => [ch, i]));
const V_IDX: Record<string, number> = Object.fromEntries(V_LIST.map((ch, i) => [ch, i]));
const T_IDX: Record<string, number> = Object.fromEntries(T_LIST.map((ch, i) => [ch, i]));

const LENIS_TO_FORTIS: Readonly<Record<string, string>> = {
  'ㄱ': 'ㄲ', 'ㄷ': 'ㄸ', 'ㅂ': 'ㅃ', 'ㅅ': 'ㅆ', 'ㅈ': 'ㅉ',
};

const VOICELESS_FORTIS_ONSET_RE = /^(?:p͈|t͈|k͈|s͈|ɕ͈|tɕ͈|tɕ(?!ʰ)|[pk](?!ʰ)|t(?!ɕ|ʰ))/u;
const SONORANT_OR_OPEN_CODA = new Set(['', 'ㄴ', 'ㄹ', 'ㅁ', 'ㅇ']);

/** Standard Korean Pronunciation Regulations & Apache-2.0 g2pK lexical overrides. */
const LEXICAL_WORD_OVERRIDES: Readonly<Record<string, string>> = {
  // Sino-Korean n-assimilation of ㄹ
  '의견란': '의견난', '임진란': '임진난', '생산량': '생산냥', '결단력': '결딴녁',
  '공권력': '공꿘녁', '동원령': '동원녕', '상견례': '상견녜', '횡단로': '횡단노',
  '이원론': '이원논', '입원료': '이붠뇨', '구근류': '구근뉴',
  // ㄹ + ㄷ/ㅅ/ㅈ Sino-Korean tensification
  '갈등': '갈뜽', '발동': '발똥', '절도': '절또', '말살': '말쌀',
  '불소': '불쏘', '일시': '일씨', '갈증': '갈쯩', '물질': '물찔',
  '발전': '발쩐', '몰상식': '몰쌍식', '불세출': '불쎄출',
  '발생': '발쌩', '필수': '필쑤', '결심': '결씸', '결정': '결쩡',
  '절대': '절때', '일정': '일쩡', '실제': '실쩨', '실수': '실쑤',
  '질서': '질써', '활동': '활똥', '열심': '열씸', '열심히': '열씨미',
  // Compound tensification
  '문고리': '문꼬리', '눈동자': '눈똥자', '신바람': '신빠람', '산새': '산쌔',
  '손재주': '손째주', '길가': '길까', '물동이': '물똥이', '발바닥': '발빠닥',
  '굴속': '굴쏙', '술잔': '술짠', '바람결': '바람껼', '그믐달': '그믐딸',
  '아침밥': '아침빱', '잠자리': '잠짜리', '강가': '강까', '초승달': '초승딸',
  '등불': '등뿔', '창살': '창쌀', '강줄기': '강쭐기',
  // High-frequency Sino-Korean & compound tensifications
  '성격': '성껵', '효과': '효꽈', '교과': '교꽈', '교과서': '교꽈서',
  '문법': '문뻡', '문자': '문짜', '한자': '한짜', '사건': '사껀',
  '조건': '조껀', '김밥': '김빱', '비빔밥': '비빔빱', '초밥': '초빱',
  '손등': '손뜽', '산불': '산뿔', '물고기': '물꼬기', '인기': '인끼',
  '여권': '여꿘', '인권': '인꿘', '정권': '정꿘', '주권': '주꿘',
  '눈빛': '눈삗', '불빛': '불삗', '별빛': '별삗', '달빛': '달삗',
  '햇빛': '해삗',
  // n-insertion compounds
  '솜이불': '솜니불', '홑이불': '혼니불', '막일': '망닐', '삯일': '상닐',
  '맨입': '맨닙', '꽃잎': '꼰닙', '내복약': '내봉냑', '색연필': '생년필',
  '직행열차': '지캥녈차', '늑막염': '능망념', '콩엿': '콩녇', '담요': '담뇨',
  '눈요기': '눈뇨기', '영업용': '영엄뇽', '식용유': '시굥뉴', '국민윤리': '궁민뉼리',
  '밤윳': '밤뉻', '이죽이죽': '이중니죽', '야금야금': '야금냐금', '검열': '검녈',
  '욜랑욜랑': '욜랑뇰랑', '금융': '금늉', '들일': '들릴', '솔잎': '솔립',
  '설익다': '설릭따', '물약': '물략', '불여우': '불려우', '서울역': '서울력',
  '물엿': '물렫', '휘발유': '휘발류', '유들유들': '유들류들', '한일': '한닐',
  '옷입다': '온닙따', '서른여섯': '서른녀섣', '먹은엿': '머근녇', '할일': '할릴',
  '잘입다': '잘립따', '스물여섯': '스물려섣', '먹을엿': '머글렫', '송별연': '송벼련',
  '한여름': '한녀름', '나뭇잎': '나문닙', '깻잎': '깬닙', '베갯잇': '베갠닏',
  '도리깻열': '도리깬녈', '뒷윷': '뒨뉻',
  // Sai-siot compounds
  '냇가': '내까', '샛길': '새낄', '빨랫돌': '빨래똘', '콧등': '코뜽',
  '깃발': '기빨', '대팻밥': '대패빱', '햇살': '해쌀', '뱃속': '배쏙',
  '뱃전': '배쩐', '고갯짓': '고개찓', '콧날': '콘날', '아랫니': '아랜니',
  '툇마루': '퇸마루', '뱃머리': '밴머리',
  // ㄹ-ending tensifications
  '할걸': '할껄', '할밖에': '할빠께', '할세라': '할쎄라', '할수록': '할쑤록',
  '할지라도': '할찌라도', '할지언정': '할찌언정', '할진대': '할찐대',
  // High-frequency verb & stem irregulars
  '맛있다': '마싣따', '맛있어': '마시써', '맛있어요': '마시써요', '맛있는': '마신는',
  '멋있다': '머싣따', '멋있어': '머시써', '멋있어요': '머시써요', '멋있는': '머신는',
  '앉다': '안따', '앉고': '안꼬', '앉지': '안찌', '앉게': '안께',
  '얹다': '언따', '얹고': '언꼬', '얹지': '언찌',
  '닮다': '담따', '닮고': '담꼬', '닮지': '담찌',
  '젊다': '점따', '젊고': '점꼬', '젊지': '점찌',
  '삶다': '삼따', '삶고': '삼꼬', '삶지': '삼찌',
  '굶다': '굼따', '굶고': '굼꼬', '굶지': '굼찌',
  '넓다': '널따', '넓고': '널꼬', '넓지': '널찌',
  '신다': '신따', '신고': '신꼬', '안다': '안따', '안고': '안꼬',
  '감다': '감따', '감고': '감꼬', '남다': '남따', '남고': '남꼬',
  '넘다': '넘따', '넘고': '넘꼬', '심다': '심따', '심고': '심꼬',
  '삼다': '삼따', '삼고': '삼꼬',
  '읽고': '일꼬', '읽게': '일께', '읽거나': '일꺼나',
  '맑고': '말꼬', '맑게': '말께', '밝고': '발꼬', '밝게': '발께',
  '늙고': '늘꼬', '늙게': '늘께', '붉고': '불꼬', '굵고': '굴꼬',
  '여덟': '여덜',
};

const PREFIX_STEM_OVERRIDES: ReadonlyArray<readonly [string, string]> = [
  ['결단력', '결딴녁'], ['공권력', '공꿘녁'], ['동원령', '동원녕'],
  ['상견례', '상견녜'], ['횡단로', '횡단노'], ['이원론', '이원논'],
  ['입원료', '이붠뇨'], ['구근류', '구근뉴'], ['의견란', '의견난'],
  ['임진란', '임진난'], ['생산량', '생산냥'], ['몰상식', '몰쌍식'],
  ['불세출', '불쎄출'], ['교과서', '교꽈서'], ['비빔밥', '비빔빱'],
  ['아침밥', '아침빱'], ['물고기', '물꼬기'], ['손재주', '손째주'],
  ['발바닥', '발빠닥'], ['눈동자', '눈똥자'], ['신바람', '신빠람'],
  ['초승달', '초승딸'], ['그믐달', '그믐딸'], ['바람결', '바람껼'],
  ['강줄기', '강쭐기'], ['서울역', '서울력'], ['나뭇잎', '나문닙'],
  ['한여름', '한녀름'], ['색연필', '생년필'], ['직행열차', '지캥녈차'],
  ['휘발유', '휘발류'], ['식용유', '시굥뉴'], ['영업용', '영엄뇽'],
  ['맛있', '마싣'], ['멋있', '머싣'], ['열심히', '열씨미'],
  ['갈등', '갈뜽'], ['발동', '발똥'], ['발생', '발쌩'], ['발전', '발쩐'],
  ['갈증', '갈쯩'], ['물질', '물찔'], ['결심', '결씸'], ['결정', '결쩡'],
  ['절대', '절때'], ['실수', '실쑤'], ['필수', '필쑤'], ['질서', '질써'],
  ['활동', '활똥'], ['성격', '성껵'], ['효과', '효꽈'], ['문법', '문뻡'],
  ['문자', '문짜'], ['한자', '한짜'], ['사건', '사껀'], ['조건', '조껀'],
  ['김밥', '김빱'], ['꽃잎', '꼰닙'], ['깻잎', '깬닙'], ['금융', '금늉'],
  ['검열', '검녈'], ['담요', '담뇨'], ['막일', '망닐'], ['맨입', '맨닙'],
  ['할일', '할릴'], ['솔잎', '솔립'], ['물약', '물략'], ['콧날', '콘날'],
  ['콧등', '코뜽'], ['햇살', '해쌀'], ['뱃속', '배쏙'], ['깃발', '기빨'],
  ['냇가', '내까'], ['샛길', '새낄'], ['아랫니', '아랜니'], ['뱃머리', '밴머리'],
  ['할수록', '할쑤록'], ['할지라도', '할찌라도'], ['할지언정', '할찌언정'],
  ['할밖에', '할빠께'], ['할걸', '할껄'],
];

const SINGLE_LIAISON: Readonly<Record<string, string>> = {
  'ㄱ': 'ㄱ', 'ㄲ': 'ㄲ', 'ㄴ': 'ㄴ', 'ㄷ': 'ㄷ', 'ㄹ': 'ㄹ', 'ㅁ': 'ㅁ',
  'ㅂ': 'ㅂ', 'ㅅ': 'ㅅ', 'ㅆ': 'ㅆ', 'ㅈ': 'ㅈ', 'ㅊ': 'ㅊ', 'ㅋ': 'ㅋ',
  'ㅌ': 'ㅌ', 'ㅍ': 'ㅍ',
};

const DOUBLE_LIAISON: Readonly<Record<string, readonly [string, string]>> = {
  'ㄳ': ['ㄱ', 'ㅆ'], 'ㄵ': ['ㄴ', 'ㅈ'], 'ㄺ': ['ㄹ', 'ㄱ'], 'ㄻ': ['ㄹ', 'ㅁ'],
  'ㄼ': ['ㄹ', 'ㅂ'], 'ㄽ': ['ㄹ', 'ㅆ'], 'ㄾ': ['ㄹ', 'ㅌ'], 'ㄿ': ['ㄹ', 'ㅍ'],
  'ㅄ': ['ㅂ', 'ㅆ'],
};

const CODA_NEUTRALIZE: Readonly<Record<string, string>> = {
  'ㄲ': 'ㄱ', 'ㅋ': 'ㄱ', 'ㄳ': 'ㄱ', 'ㄺ': 'ㄱ',
  'ㅅ': 'ㄷ', 'ㅆ': 'ㄷ', 'ㅈ': 'ㄷ', 'ㅊ': 'ㄷ', 'ㅌ': 'ㄷ', 'ㅎ': 'ㄷ',
  'ㅍ': 'ㅂ', 'ㅄ': 'ㅂ', 'ㄿ': 'ㅂ',
  'ㄵ': 'ㄴ', 'ㄶ': 'ㄴ',
  'ㄻ': 'ㅁ',
  'ㄼ': 'ㄹ', 'ㄽ': 'ㄹ', 'ㄾ': 'ㄹ', 'ㅀ': 'ㄹ',
};

const SEOUL_M33_VOWEL: Readonly<Record<string, readonly string[]>> = {
  'ㅏ': ['ɐ'],
  'ㅐ': ['e̞'],
  'ㅑ': ['j', 'ɐ'],
  'ㅒ': ['j', 'e̞'],
  'ㅓ': ['ʌ'],
  'ㅔ': ['e̞'],
  'ㅕ': ['j', 'ʌ'],
  'ㅖ': ['j', 'e̞'],
  'ㅗ': ['o'],
  'ㅘ': ['w', 'ɐ'],
  'ㅙ': ['w', 'e̞'],
  'ㅚ': ['w', 'e̞'],
  'ㅛ': ['j', 'o'],
  'ㅜ': ['u'],
  'ㅝ': ['w', 'ʌ'],
  'ㅞ': ['w', 'e̞'],
  'ㅟ': ['w', 'i'],
  'ㅠ': ['j', 'u'],
  'ㅡ': ['ɯ'],
  'ㅢ': ['ɰ', 'i'],
  'ㅣ': ['i'],
};

const SEOUL_M33_CODA: Readonly<Record<string, string>> = {
  '': '',
  'ㄱ': 'k̚',
  'ㄷ': 't̚',
  'ㅂ': 'p̚',
  'ㄴ': 'n',
  'ㅁ': 'm',
  'ㅇ': 'ŋ',
  'ㄹ': 'l',
};

const VOICED_LEFT_PHONES = new Set(['ɐ', 'ʌ', 'o', 'u', 'ɯ', 'i', 'e̞', 'm', 'n', 'ɲ', 'ŋ', 'l', 'ɾ']);

function decomposeHangulWord(word: string): [string, string, string][] {
  const out: [string, string, string][] = [];
  for (const ch of word) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code < 0 || code > 11171) continue;
    out.push([L_LIST[Math.floor(code / 588)], V_LIST[Math.floor((code % 588) / 28)], T_LIST[code % 28]]);
  }
  return out;
}

/**
 * Extract lexical tensification indices from a matching dictionary prefix stem
 * so inflected OOV forms (e.g. `출신이에요`, `성격이`) preserve dictionary fortis onsets
 * while still applying phonological liaison/voicing cleanly across the suffix boundary.
 */
function findDictionaryPrefixTensifyHints(word: string, dictionary?: KoreanLexicon): Set<number> | undefined {
  if (!dictionary?.size || word.length < 3) return undefined;
  const maxPrefix = Math.min(word.length - 1, 16);
  for (let len = maxPrefix; len >= 2; len--) {
    const prefix = word.slice(0, len);
    const readings = dictionary.get(prefix);
    if (!readings?.length) continue;
    const sylIpas = readings[0].trim().split(/\s+/u);
    if (sylIpas.length !== len) continue;
    const origSyls = decomposeHangulWord(prefix);
    let hints: Set<number> | undefined;
    for (let i = 1; i < len; i++) {
      if (
        origSyls[i][0] in LENIS_TO_FORTIS
        && SONORANT_OR_OPEN_CODA.has(origSyls[i - 1][2])
        && VOICELESS_FORTIS_ONSET_RE.test(sylIpas[i])
      ) {
        if (!hints) hints = new Set<number>();
        hints.add(i);
      }
    }
    if (hints?.size) return hints;
  }
  return undefined;
}

/** Apply Korean Standard Pronunciation Regulations (표준발음법) on decomposed Hangul Jamo. */
export function applyKoreanPhonologyHangul(
  word: string,
  options?: { tensifyIndices?: ReadonlySet<number>; isStandaloneParticle?: boolean },
): [string, string, string][] {
  let work = word;
  let useExternalHints = true;
  if (Object.hasOwn(LEXICAL_WORD_OVERRIDES, word)) {
    work = LEXICAL_WORD_OVERRIDES[word];
    useExternalHints = false;
  } else {
    for (const [srcStem, dstStem] of PREFIX_STEM_OVERRIDES) {
      if (srcStem.length === dstStem.length && work.includes(srcStem)) {
        work = work.replaceAll(srcStem, dstStem);
      }
    }
  }

  const syls = decomposeHangulWord(work);
  const n = syls.length;

  if (useExternalHints && options?.tensifyIndices?.size) {
    for (const i of options.tensifyIndices) {
      if (i > 0 && i < n && syls[i][0] in LENIS_TO_FORTIS) {
        const prevT = syls[i - 1][2];
        if (prevT !== 'ㅎ' && prevT !== 'ㄶ' && prevT !== 'ㅀ') {
          syls[i][0] = LENIS_TO_FORTIS[syls[i][0]];
        }
      }
    }
  }

  // Stem-specific `밟-` / `넓죽/넓둥` (Rule 10.1)
  for (let i = 0; i < n; i++) {
    if (syls[i][0] === 'ㅂ' && syls[i][1] === 'ㅏ' && syls[i][2] === 'ㄼ') {
      const nxtL = i + 1 < n ? syls[i + 1][0] : '';
      if (nxtL !== 'ㅇ' && nxtL !== 'ㅎ') syls[i][2] = 'ㅂ';
    } else if (syls[i][0] === 'ㄴ' && syls[i][1] === 'ㅓ' && syls[i][2] === 'ㄼ' && i + 1 < n) {
      if ((syls[i + 1][0] === 'ㅈ' || syls[i + 1][0] === 'ㅉ' || syls[i + 1][0] === 'ㄷ' || syls[i + 1][0] === 'ㄸ') && syls[i + 1][1] === 'ㅜ') {
        syls[i][2] = 'ㅂ';
      }
    }
  }

  // Step 1: Vowel simplification (Rules 5.1 - 5.4)
  for (let i = 0; i < n; i++) {
    const [l, v] = syls[i];
    if ((l === 'ㅈ' || l === 'ㅉ' || l === 'ㅊ') && v === 'ㅕ') {
      syls[i][1] = 'ㅓ';
    } else if ((l === 'ㅈ' || l === 'ㅉ' || l === 'ㅊ') && v === 'ㅑ') {
      syls[i][1] = 'ㅏ';
    } else if (v === 'ㅖ' && l !== 'ㅇ' && l !== 'ㄹ') {
      syls[i][1] = 'ㅔ';
    } else if (v === 'ㅢ' && l !== 'ㅇ') {
      syls[i][1] = 'ㅣ';
    } else if (v === 'ㅢ' && l === 'ㅇ' && i > 0) {
      syls[i][1] = 'ㅣ';
    } else if (v === 'ㅢ' && l === 'ㅇ' && n === 1 && options?.isStandaloneParticle) {
      syls[i][1] = 'ㅔ';
    }
  }

  // Step 2: Palatalization (구개음화, Rule 17)
  for (let i = 0; i < n - 1; i++) {
    const t = syls[i][2];
    const nl = syls[i + 1][0];
    const nv = syls[i + 1][1];
    if (nl === 'ㅇ' && (nv === 'ㅣ' || nv === 'ㅕ')) {
      if (t === 'ㄷ') {
        syls[i][2] = '';
        syls[i + 1][0] = 'ㅈ';
        if (nv === 'ㅕ') syls[i + 1][1] = 'ㅓ';
      } else if (t === 'ㅌ') {
        syls[i][2] = '';
        syls[i + 1][0] = 'ㅊ';
        if (nv === 'ㅕ') syls[i + 1][1] = 'ㅓ';
      } else if (t === 'ㄾ') {
        syls[i][2] = 'ㄹ';
        syls[i + 1][0] = 'ㅊ';
        if (nv === 'ㅕ') syls[i + 1][1] = 'ㅓ';
      }
    } else if (nl === 'ㅎ' && (nv === 'ㅣ' || nv === 'ㅕ') && t === 'ㄷ') {
      syls[i][2] = '';
      syls[i + 1][0] = 'ㅊ';
      if (nv === 'ㅕ') syls[i + 1][1] = 'ㅓ';
    }
  }

  // Step 3: ㅎ deletion before vowel (Rule 12.4) & Liaison (Rules 13-14)
  for (let i = 0; i < n - 1; i++) {
    const t = syls[i][2];
    if (!t || syls[i + 1][0] !== 'ㅇ') continue;
    if (t === 'ㅎ') {
      syls[i][2] = '';
    } else if (t === 'ㄶ') {
      syls[i][2] = '';
      syls[i + 1][0] = 'ㄴ';
    } else if (t === 'ㅀ') {
      syls[i][2] = '';
      syls[i + 1][0] = 'ㄹ';
    } else if (Object.hasOwn(SINGLE_LIAISON, t)) {
      syls[i][2] = '';
      syls[i + 1][0] = SINGLE_LIAISON[t];
    } else if (Object.hasOwn(DOUBLE_LIAISON, t)) {
      const [keepT, moveL] = DOUBLE_LIAISON[t];
      syls[i][2] = keepT;
      syls[i + 1][0] = moveL;
    }
  }

  // Step 4: ㅎ Aspiration Coalescence (거센소리되기, Rule 12)
  for (let i = 0; i < n - 1; i++) {
    const t = syls[i][2];
    const nl = syls[i + 1][0];
    if (nl === 'ㅎ') {
      if (t === 'ㄱ' || t === 'ㄲ' || t === 'ㅋ' || t === 'ㄳ') {
        syls[i][2] = '';
        syls[i + 1][0] = 'ㅋ';
      } else if (t === 'ㄺ') {
        syls[i][2] = 'ㄹ';
        syls[i + 1][0] = 'ㅋ';
      } else if (t === 'ㄷ' || t === 'ㅌ' || t === 'ㅅ' || t === 'ㅆ') {
        syls[i][2] = '';
        syls[i + 1][0] = 'ㅌ';
      } else if (t === 'ㅈ' || t === 'ㅊ') {
        syls[i][2] = '';
        syls[i + 1][0] = 'ㅊ';
      } else if (t === 'ㄵ') {
        syls[i][2] = 'ㄴ';
        syls[i + 1][0] = 'ㅊ';
      } else if (t === 'ㅂ' || t === 'ㅍ' || t === 'ㅄ') {
        syls[i][2] = '';
        syls[i + 1][0] = 'ㅍ';
      } else if (t === 'ㄼ' || t === 'ㄿ') {
        syls[i][2] = 'ㄹ';
        syls[i + 1][0] = 'ㅍ';
      }
    } else if (t === 'ㅎ' || t === 'ㄶ' || t === 'ㅀ') {
      const rem = t === 'ㅎ' ? '' : t === 'ㄶ' ? 'ㄴ' : 'ㄹ';
      if (nl === 'ㄱ') {
        syls[i][2] = rem;
        syls[i + 1][0] = 'ㅋ';
      } else if (nl === 'ㄷ') {
        syls[i][2] = rem;
        syls[i + 1][0] = 'ㅌ';
      } else if (nl === 'ㅈ') {
        syls[i][2] = rem;
        syls[i + 1][0] = 'ㅊ';
      } else if (nl === 'ㅅ') {
        syls[i][2] = rem;
        syls[i + 1][0] = 'ㅆ';
      } else if (nl === 'ㄴ' && t === 'ㅎ') {
        syls[i][2] = 'ㄴ';
      }
    }
  }

  // Step 5: Coda Neutralization & Double-Coda Reduction (Rules 9-11)
  for (let i = 0; i < n; i++) {
    const t = syls[i][2];
    if (Object.hasOwn(CODA_NEUTRALIZE, t)) {
      syls[i][2] = CODA_NEUTRALIZE[t];
    }
  }

  // Step 6: Nasalization & Liquidization (Rules 18-20)
  for (let i = 0; i < n - 1; i++) {
    let t = syls[i][2];
    let nl = syls[i + 1][0];
    if (nl === 'ㄹ' && (t === 'ㄱ' || t === 'ㄷ' || t === 'ㅂ' || t === 'ㅁ' || t === 'ㅇ')) {
      syls[i + 1][0] = 'ㄴ';
      nl = 'ㄴ';
    }
    if (nl === 'ㄴ' || nl === 'ㅁ') {
      if (t === 'ㄱ') syls[i][2] = 'ㅇ';
      else if (t === 'ㄷ') syls[i][2] = 'ㄴ';
      else if (t === 'ㅂ') syls[i][2] = 'ㅁ';
    }
    t = syls[i][2];
    nl = syls[i + 1][0];
    if (t === 'ㄴ' && nl === 'ㄹ') {
      syls[i][2] = 'ㄹ';
    } else if (t === 'ㄹ' && nl === 'ㄴ') {
      syls[i + 1][0] = 'ㄹ';
    }
  }

  // Step 7: Post-Obstruent Tensification (Rule 23)
  for (let i = 0; i < n - 1; i++) {
    const t = syls[i][2];
    const nl = syls[i + 1][0];
    if ((t === 'ㄱ' || t === 'ㄷ' || t === 'ㅂ') && Object.hasOwn(LENIS_TO_FORTIS, nl)) {
      syls[i + 1][0] = LENIS_TO_FORTIS[nl];
    }
  }

  // Final post-coalescence glide simplification (e.g., 갇혀 -> 가처)
  for (let i = 0; i < n; i++) {
    if ((syls[i][0] === 'ㅈ' || syls[i][0] === 'ㅉ' || syls[i][0] === 'ㅊ') && syls[i][1] === 'ㅕ') {
      syls[i][1] = 'ㅓ';
    }
  }

  return syls;
}

/** Convert pronounced Hangul syllables into exact Seoul Corpus M33 strict narrow IPA. */
export function hangulSyllablesToSeoulM33Ipa(syls: readonly [string, string, string][], prevPhone = ''): string[] {
  const out: string[] = [];
  let left = prevPhone;

  for (const [l, v, t] of syls) {
    const vPhones = SEOUL_M33_VOWEL[v] ?? ['ɐ'];
    const isPalatalV = vPhones[0] === 'i' || vPhones[0] === 'j';
    const isPalatalSibV = isPalatalV || (vPhones.length === 2 && vPhones[0] === 'w' && vPhones[1] === 'i');
    const isRoundedV = vPhones[0] === 'u' || vPhones[0] === 'o' || vPhones[0] === 'w';
    const voicedLeft = VOICED_LEFT_PHONES.has(left);

    let onset = '';
    switch (l) {
      case 'ㅇ': onset = ''; break;
      case 'ㄱ': onset = voicedLeft ? 'ɡ' : 'k'; break;
      case 'ㄲ': onset = 'k'; break;
      case 'ㅋ': onset = 'kʰ'; break;
      case 'ㄷ': onset = voicedLeft ? 'd' : 't'; break;
      case 'ㄸ': onset = 't'; break;
      case 'ㅌ': onset = 'tʰ'; break;
      case 'ㅂ': onset = voicedLeft ? 'b' : 'p'; break;
      case 'ㅃ': onset = 'p'; break;
      case 'ㅍ': onset = 'pʰ'; break;
      case 'ㅈ': onset = voicedLeft ? 'dʑ' : 'tɕ'; break;
      case 'ㅉ': onset = 'tɕ'; break;
      case 'ㅊ': onset = 'tɕʰ'; break;
      case 'ㅅ': onset = isPalatalSibV ? 'ɕ' : 's'; break;
      case 'ㅆ': onset = isPalatalSibV ? 'ɕ' : 's'; break;
      case 'ㄴ': onset = isPalatalV ? 'ɲ' : 'n'; break;
      case 'ㅁ': onset = 'm'; break;
      case 'ㄹ': onset = left === 'l' ? 'l' : 'ɾ'; break;
      case 'ㅎ':
        onset = isRoundedV ? 'hʷ' : isPalatalV ? 'ç' : voicedLeft ? 'ɦ' : 'h';
        break;
    }

    const coda = SEOUL_M33_CODA[t] ?? '';
    const phones: string[] = [];
    if (onset) phones.push(onset);
    phones.push(...vPhones);
    if (coda) phones.push(coda);

    out.push(phones.join(''));
    left = phones[phones.length - 1] ?? '';
  }

  return out;
}

/**
 * Convert a contiguous pure-Hangul word into 1:1 syllable-aligned Seoul M33 strict narrow IPA.
 * Prefers exact built-in dictionary lookup when `dictionary` is provided, falling back smoothly
 * to prefix-guided lexical hints + full Korean Standard Pronunciation Regulations.
 */
export function koreanWordToNarrowIpaSyllables(
  rawWord: string,
  options?: { dictionary?: KoreanLexicon; prevPhone?: string },
): { syllables: string[]; variants: string[][] } | null {
  const word = normalizeKoreanWord(rawWord);
  if (!word) return null;

  const chars = [...word];
  const dictReadings = options?.dictionary?.get(word);
  if (dictReadings?.length) {
    const validVariants: string[][] = [];
    for (const reading of dictReadings) {
      const syls = reading.trim().split(/\s+/u).filter(Boolean);
      if (syls.length === chars.length) {
        validVariants.push(syls);
      }
    }
    if (validVariants.length > 0) {
      return { syllables: validVariants[0], variants: validVariants };
    }
  }

  const tensifyIndices = findDictionaryPrefixTensifyHints(word, options?.dictionary);
  const pronounced = applyKoreanPhonologyHangul(word, { tensifyIndices });
  const syllables = hangulSyllablesToSeoulM33Ipa(pronounced, options?.prevPhone ?? '');
  return { syllables, variants: [syllables] };
}

/**
 * Seoul Korean Accentual Phrase (AP) high-onset initials (Jun 1993/2000 `THLH`):
 * fortis (`ㄲ/ㄸ/ㅃ/ㅆ/ㅉ`), aspirated (`ㅋ/ㅌ/ㅍ/ㅊ`), and fricatives (`ㅅ/ㅎ`) trigger `+H` AP-initial tone.
 */
const KO_AP_HIGH_ONSET_JAMO = new Set(['ㄲ', 'ㄸ', 'ㅃ', 'ㅆ', 'ㅉ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅊ', 'ㅅ', 'ㅎ']);
const KO_AP_HIGH_ONSET_IPA_RE = /^(?:p͈|t͈|k͈|s͈|ɕ͈|tɕ͈|pʰ|tʰ|kʰ|tɕʰ|s|ɕ|h|ç|ɦ)/u;

/** Determine whether a Korean phonological word (AP) begins with a `+H` triggering laryngeal onset. */
export function isKoreanApHighOnset(
  rawWord: string,
  options?: { dictionary?: KoreanLexicon; firstSylIpa?: string },
): boolean {
  const word = normalizeKoreanWord(rawWord);
  if (word) {
    const dictReadings = options?.dictionary?.get(word);
    if (dictReadings?.length) {
      const firstSyl = dictReadings[0].trim().split(/\s+/u)[0] ?? '';
      if (firstSyl && KO_AP_HIGH_ONSET_IPA_RE.test(firstSyl)) return true;
    }
    const syls = applyKoreanPhonologyHangul(word);
    if (syls.length > 0 && KO_AP_HIGH_ONSET_JAMO.has(syls[0][0])) return true;
    return false;
  }
  const ipa = (options?.firstSylIpa ?? '').trim();
  return Boolean(ipa && KO_AP_HIGH_ONSET_IPA_RE.test(ipa));
}

/**
 * Compute Jun (1993/2000) Seoul Korean AP `THLH` tone sequence (`'H' | 'L'`) per syllable,
 * aligned 1:1 with `train_text2prosody_core22.py` (`TONE_UNIV_H=13 / TONE_UNIV_L=15`).
 */
export function computeKoreanApTones(
  rawWord: string,
  syllableCount?: number,
  options?: { dictionary?: KoreanLexicon; firstSylIpa?: string },
): Array<'H' | 'L'> {
  const norm = normalizeKoreanWord(rawWord);
  const n = Math.max(0, syllableCount ?? [...norm].length);
  if (n === 0) return [];
  const initHigh = isKoreanApHighOnset(rawWord, options);
  const firstTone: 'H' | 'L' = initHigh ? 'H' : 'L';
  if (n === 1) return [firstTone];
  if (n === 2) return [firstTone, 'H'];
  if (n === 3) return initHigh ? ['H', 'L', 'H'] : ['L', 'H', 'H'];
  if (n === 4) return [firstTone, 'H', 'L', 'H'];
  return [firstTone, 'H', ...new Array<'L'>(n - 3).fill('L'), 'H'];
}

/** Convert a Hangul word into per-syllable `ReadingRow[]` tagged with `language: 'ko'` & `prosodyLangHint: 'ko'`. */
export function reviewKoreanWord(
  rawWord: string,
  options?: { dictionary?: KoreanLexicon; prevPhone?: string },
): ReadingRow[] | null {
  const word = normalizeKoreanWord(rawWord);
  if (!word) return null;
  const res = koreanWordToNarrowIpaSyllables(word, options);
  if (!res || !res.syllables.length) return null;
  const chars = [...word];
  return chars.map((ch, idx) => {
    const choices: string[] = [];
    for (const variant of res.variants) {
      const sylIpa = variant[idx];
      if (sylIpa && !choices.includes(sylIpa)) choices.push(sylIpa);
    }
    const primary = choices[0] ?? res.syllables[idx] ?? 'ɐ';
    return {
      word: ch,
      ipa: primary,
      choices: choices.length ? choices : [primary],
      pause: 0,
      language: 'ko',
      prosodyLangHint: 'ko',
      sourceWord: word,
      syllableIndex: idx,
      syllableCount: chars.length,
    };
  });
}

// Keep unused-import guard clean for `L_IDX` / `V_IDX` / `T_IDX` if future composition helpers are added.
export { L_IDX, V_IDX, T_IDX };
