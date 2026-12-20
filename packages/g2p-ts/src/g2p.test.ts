import { describe, expect, it } from 'vitest';
import {
  HISTORICAL_CHINESE_SCHEMES,
  analyzeJapaneseAccent,
  arpaToIpaSyllables,
  convertText,
  createDraft,
  extractChunkOnlyPause,
  foldZhTradToSimp,
  zhScriptFallbackChars,
  zhScriptFallbackWords,
  japaneseKanjiReadingsFor,
  japaneseReadingsFor,
  jyutpingToNarrowIpa,
  loadCantoneseDictionary,
  loadCmu,
  loadHistoricalChineseDictionary,
  looksLikeBareIpaToken,
  lookupHistoricalCharDetails,
  lookupHistoricalChineseHanRun,
  mappingStandards,
  narrowJapaneseMoraIpa,
  parseCmu,
  parseLanguageBracketTag,
  planReading,
  readNumberedScore,
  reviewKana,
  reviewRomaji,
  reviewText,
  romajiToHiragana,
  spanishWordToNarrowIpaSyllables,
  splitIpaSpanTokens,
  type HistoricalChineseSchemeId,
} from './index.ts';
import { applyBeijing2075ToneSandhi, beijing2075Transcription, buildBeijing2075LexiconData } from './beijing-2075.ts';

describe('@vocalcut/g2p pure runtime', () => {
  it('supports the four supported Mandarin transcription standards', () => {
    expect(mappingStandards).toHaveLength(4);
    for (const std of mappingStandards) {
      const tokens = convertText('算', std);
      expect(tokens[0]?.kind).toBe('mapped');
      if (tokens[0]?.kind === 'mapped') {
        expect(tokens[0].value.length).toBeGreaterThan(0);
        expect(tokens[0].value).not.toBe('?');
      }
    }
  });

  it('loads CMUdict, kana dictionary, and reviews mixed text', async () => {
    const cmu = await loadCmu();
    expect(cmu.has('swan')).toBe(true);
    const ja = await japaneseReadingsFor('さくら');
    expect(ja.has('さくら')).toBe(true);
    const rows = reviewText('算 swan さくら', 'Standard Chinese (Beijing)', cmu, new Map(), ja);
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(rows[0]?.language).toBe('zh');
    expect(rows[1]?.language).toBe('en');
    expect(rows[2]?.language).toBe('ja');
  });

  it('parses numbered score dynamics p-fff and 《1p 2 3》ff priority', () => {
    const parsed = readNumberedScore('《1p》 《2fff》 《1p 2 3》ff', 'C3', 120, false, 3);
    expect('score' in parsed).toBe(true);
    if ('score' in parsed) {
      const pitched = parsed.score.notes.filter((n) => n.midi !== null);
      expect(pitched).toHaveLength(5);
      expect(pitched[0]?.dynamic).toBe(-1); // p
      expect(pitched[1]?.dynamic).toBe(3);  // fff
      expect(pitched[2]?.dynamic).toBe(-1); // inner p wins over outer ff
      expect(pitched[3]?.dynamic).toBe(2);  // ff inherited from group
      expect(pitched[4]?.dynamic).toBe(2);  // ff inherited from group
    }
  });

  it('analyzes Japanese pitch accent offline via compact sharded dictionary', async () => {
    const arigatou = await analyzeJapaneseAccent('ありがとう');
    expect(arigatou.dictionaryHits).toBeGreaterThan(0);
    expect(arigatou.moras.map((m) => m.tone)).toEqual(['L', 'H↘', 'L', 'L', 'L']);
    expect(arigatou.moras[1].pitchSt).toBeGreaterThan(arigatou.moras[0].pitchSt);
    expect(arigatou.moras[1].pitchSt).toBeGreaterThan(arigatou.moras[2].pitchSt);

    const sentence = await analyzeJapaneseAccent('今日はいい天気ですね');
    expect(sentence.dictionaryHits).toBeGreaterThanOrEqual(4);
    expect(sentence.moras.length).toBeGreaterThanOrEqual(8);
    expect(sentence.moras[0].tone).toBe('H↘'); // 今日 (1型)
    expect(sentence.moras[1].tone).toBe('L');
    expect(sentence.moras[2].tone).toBe('L'); // は attaches to 今日
    expect(sentence.moras.map((m) => m.ipa)).toEqual([
      'kʲjo̞', 'o̞', 'ɰᵝä', 'i', 'i', 'te̞', 'ŋ̩', 'kʲi', 'de̞', 'sɯ̈ᵝ', 'ne̞',
    ]);
  });

  it('transcribes Tokyo Japanese narrow IPA allophony, yoon glides, centralized u, devoicing, and MFA dictionary output', async () => {
    // High-vowel devoicing: utterance-final unaccented です, inter-voiceless すき / きって, but not すすむ (fric+V+fric)
    const desu = await analyzeJapaneseAccent('天気です。');
    expect(desu.moras.map((m) => m.ipa)).toEqual(['te̞', 'ŋ̩', 'kʲi', 'de̞', 'sɯ̥̈ᵝ']);

    const suki = await analyzeJapaneseAccent('好き');
    expect(suki.moras.map((m) => m.ipa)).toEqual(['sɯ̥̈ᵝ', 'kʲi']);

    const kitte = await analyzeJapaneseAccent('切手');
    expect(kitte.moras.map((m) => m.ipa)).toEqual(['kʲi̥', 't̚', 'te̞']);

    expect(reviewKana('すすむ').map((r) => r.ipa)).toEqual(['sɯ̈ᵝ', 'sɯ̈ᵝ', 'mɯ̈ᵝ']);

    // Palatal yoon rows take /j/ glide (き/ぎ/に/ひ/び/ぴ/み/り + extended てゅ/でゅ/ふゅ/ゔゅ),
    // labiovelar yoon rows take /ɰᵝ/ glide (くぁ/ぐぁ), while alveolopalatal sibilants (し/じ/ち) stay glide-free.
    expect(reviewKana('きょうりゅうひゃくにょうびょうぴょんみゃく').map((r) => r.ipa)).toEqual([
      'kʲjo̞', 'o̞', 'ɾʲjɯ̈ᵝ', 'ɯ̈ᵝ', 'çjä', 'kɯ̈ᵝ', 'ɲjo̞', 'o̞', 'bʲjo̞', 'o̞', 'pʲjo̞', 'm̩', 'mʲjä', 'kɯ̈ᵝ',
    ]);
    expect(reviewKana('しゃ しゅ しょ ちゃ ちゅ ちょ じゃ じゅ じょ').map((r) => r.ipa)).toEqual([
      'ɕä', 'ɕɯ̈ᵝ', 'ɕo̞', 't͡ɕä', 't͡ɕɯ̈ᵝ', 't͡ɕo̞', 'd͡ʑä', 'd͡ʑɯ̈ᵝ', 'd͡ʑo̞',
    ]);
    // Unspaced ちゅちょ triggers Tokyo high-vowel devoicing between voiceless affricates
    expect(reviewKana('ちゅちょ').map((r) => r.ipa)).toEqual(['t͡ɕɯ̥̈ᵝ', 't͡ɕo̞']);
    expect(reviewKana('ぎょ てゅ でゅ ふゅ くぁ ぐぉ').map((r) => r.ipa)).toEqual([
      'ɡʲjo̞', 'tʲjɯ̈ᵝ', 'dʲjɯ̈ᵝ', 'ɸʲjɯ̈ᵝ', 'kʷɰᵝä', 'ɡʷɰᵝo̞',
    ]);

    // Initial/post-nasal affricate [d͡z, d͡ʑ] vs intervocalic fricative [z, ʑ]
    expect(reviewKana('ざっし').map((r) => r.ipa)).toEqual(['d͡zä', 'ɕ', 'ɕi']);
    expect(reviewKana('かんじ').map((r) => r.ipa)).toEqual(['kä', 'ɲ̩', 'd͡ʑi']);
    expect(reviewKana('かぜ').map((r) => r.ipa)).toEqual(['kä', 'ze̞']);
    expect(reviewKana('かじ').map((r) => r.ipa)).toEqual(['kä', 'ʑi']);

    // 6-way moraic nasal assimilation: m̩ / n̩ / ɲ̩ / ŋ̩ / ɰ̩̃ / ɴ̩
    expect(reviewKana('しんぶん').map((r) => r.ipa)).toEqual(['ɕi', 'm̩', 'bɯ̈ᵝ', 'ɴ̩']);
    expect(reviewKana('あんない').map((r) => r.ipa)).toEqual(['ä', 'n̩', 'nä', 'i']);
    expect(reviewKana('でんわ').map((r) => r.ipa)).toEqual(['de̞', 'ɰ̩̃', 'ɰᵝä']);
    expect(reviewKana('てんき').map((r) => r.ipa)).toEqual(['te̞', 'ŋ̩', 'kʲi']);

    // MFA v3.0.0 Japanese dictionary entries are normalized to narrow Tokyo IPA & helper is idempotent
    const ja = await japaneseReadingsFor('さくら');
    expect(ja.get('さくら')?.[0]).toEqual(['sä', 'kɯ̈ᵝ', 'ɾä']);
    expect(narrowJapaneseMoraIpa('co')).toBe('kʲjo̞');
    expect(narrowJapaneseMoraIpa('ɟa')).toBe('ɡʲjä');
    expect(narrowJapaneseMoraIpa('ɲo')).toBe('ɲjo̞');
    expect(narrowJapaneseMoraIpa('ço')).toBe('çjo̞');
    expect(narrowJapaneseMoraIpa('bʲɨ')).toBe('bʲjɯ̈ᵝ');
    expect(narrowJapaneseMoraIpa('ɕo')).toBe('ɕo̞');
    expect(narrowJapaneseMoraIpa('ɡwa')).toBe('ɡʷɰᵝä');
    expect(narrowJapaneseMoraIpa('tsɯ̥')).toBe('t͡sɯ̥̈ᵝ');
    expect(narrowJapaneseMoraIpa('sɨ̥')).toBe('sɯ̥̈ᵝ');
    for (const raw of ['co', 'ci', 'ɟi', 'ɟo', 'wa', 'ɡwa', 'tsɯ̥', 'kʲo̞', 'kʲjo̞', 'ɯᵝ̥', 'ɯ̥̈ᵝ', 'ɰ̩̃', 'ɲo', 'ɕɨ̥']) {
      const once = narrowJapaneseMoraIpa(raw);
      expect(narrowJapaneseMoraIpa(once)).toBe(once);
    }
  });

  it('transcribes narrow English aspiration on fortis stops /p, t, k/ and /t͡ʃʰ/', async () => {
    const cmu = await loadCmu();
    const reviewEn = (word: string) =>
      reviewText(word, 'Standard Chinese (Beijing)', cmu, new Map()).map((r) => r.ipa);

    // Voiceless affricate /t͡ʃʰ/ & /s/+stop de-aspiration from user screenshot (`bitch, speech, switch`)
    expect(reviewEn('bitch')).toEqual(['ˈbɪt͡ʃʰ']);
    expect(reviewEn('speech')).toEqual(['ˈspit͡ʃʰ']);
    expect(reviewEn('switch')).toEqual(['ˈswɪt͡ʃʰ']);
    expect(reviewEn('church')).toEqual(['ˈt͡ʃʰɝt͡ʃʰ']);
    expect(reviewEn('teacher')).toEqual(['ˈtʰi', 't͡ʃʰɚ']);

    // Stressed / word-initial onset stops + stop-sonorant clusters aspirate
    expect(reviewEn('paper')).toEqual(['ˈpʰeɪ', 'pɚ']);
    expect(reviewEn('apart')).toEqual(['ə', 'ˈpʰɑɹ̠ʷtʰ']);
    expect(reviewEn('potato')).toEqual(['pʰə', 'ˈtʰeɪ', 'ˌtʰoʊ']);
    expect(reviewEn('campus')).toEqual(['ˈkʰæm', 'pəs']);
    expect(reviewEn('please')).toEqual(['ˈpʰliz']);
    expect(reviewEn('tree')).toEqual(['ˈtʰɹ̠ʷi']);
    expect(reviewEn('clean')).toEqual(['ˈkʰlin']);
    expect(reviewEn('queen')).toEqual(['ˈkʰwin']);
    expect(reviewEn('participate')).toEqual(['pʰɑɹ̠ʷ', 'ˈtʰɪ', 'sə', 'ˌpʰeɪtʰ']);
    expect(reviewEn('cat')).toEqual(['ˈkʰætʰ']);

    // The /s/-cluster remains unaspirated even when the final coda is aspirated.
    expect(reviewEn('stop')).toEqual(['ˈstɑpʰ']);
    expect(reviewEn('spring')).toEqual(['ˈspɹ̠ʷɪŋ']);
    expect(reviewEn('sky')).toEqual(['ˈskaɪ']);
    expect(reviewEn('extra')).toEqual(['ˈɛk', 'stɹ̠ʷə']);
    expect(reviewEn('dispute')).toEqual(['dɪ', 'ˈspjutʰ']);
    expect(reviewEn('happy')).toEqual(['ˈhæ', 'pi']);
    expect(arpaToIpaSyllables('T S UW0 N AA1 M IY0')).toEqual(['tsu', 'ˈnɑ', 'mi']);

    // Direct CMUdict plural & inflected suffix fallbacks ending in /t͡ʃʰ/
    expect(reviewEn('speeches')).toEqual(['ˈspi', 't͡ʃʰəz']);
    const miniCmu = parseCmu('SWITCH  S W IH1 CH\nPITCH  P IH1 CH\n');
    expect(
      reviewText('switches pitched', 'Standard Chinese (Beijing)', miniCmu, new Map()).map((r) => r.ipa),
    ).toEqual(['ˈswɪt͡ʃʰ', 'ɪz', 'ˈpʰɪt͡ʃʰtʰ']);
  });

  it('marks only generated English sentence endings, across pauses and reading variants', () => {
    const cmu = parseCmu('STOP  S T AA1 P\nBACK  B AE1 K\nBACK(2)  B EH1 K\nEIGHT  EY1 T\nST  S T');
    const read = (text: string, splitEnglishSyllables = true) =>
      reviewText(text, 'Standard Chinese (Beijing)', cmu, new Map(), undefined, { splitEnglishSyllables });
    expect(read('Stop, stop; stop back! “Stop”\nback').map(r => r.ipa))
      .toEqual(['ˈstɑp', 'ˈstɑp', 'ˈstɑp', 'ˈbækʰ', 'ˈstɑpʰ', 'ˈbækʰ']);
    expect(read('back?')[0].choices).toEqual(['ˈbækʰ', 'ˈbɛkʰ']);
    expect(read('stop 88', false).map(r => r.ipa)).toEqual(['ˈstɑp', 'ˈeɪt', 'ˈeɪtʰ']);
    expect(read('back中文')[0].ipa).toBe('ˈbæk');
    expect(read('St. back')[0].ipa).toBe('st');
    expect(read('[bæk̚]。')[0].ipa).toBe('bæk̚');
    expect(reviewText('back!', 'Standard Chinese (Beijing)', cmu, new Map([['back', ['bæk̚']]]))[0].ipa).toBe('bæk̚');
  });

  it('splits tone-marked IPA syllables automatically, treats IPA . and space/‿ as 0 ms, extIPA (.) as 80 ms, |/(..)/, as 180 ms, ‖/(...)/outside-. as 350 ms, and supports timed pauses', () => {
    const read = (text: string) => reviewText(text, 'Standard Chinese (Beijing)', new Map(), new Map());

    // Space inside [...] keeps 0 ms continuous coarticulation (phraseEnd=false, no sentence split)
    const spaced = read('[ˈnɔməl ˈvɔɪs]');
    expect(spaced.map((r) => ({ ipa: r.ipa, pause: r.pause, phraseEnd: Boolean(r.phraseEnd) }))).toEqual([
      { ipa: 'ˈnɔməl', pause: 0, phraseEnd: false },
      { ipa: 'ˈvɔɪs', pause: 0, phraseEnd: false },
    ]);

    // Spaced tone-marked IPA (both bracketed and bare) flows continuously with 0 ms gap
    for (const sample of ['[kʰɛ˥ ɕin˥ tɕjəʊ˦˩ xaʊ˨˩]', 'kʰɛ˥ ɕin˥ tɕjəʊ˦˩ xaʊ˨˩']) {
      const rows = read(sample);
      expect(rows.map((r) => ({ ipa: r.ipa, pause: r.pause, phraseEnd: Boolean(r.phraseEnd) })), sample).toEqual([
        { ipa: 'kʰɛ˥', pause: 0, phraseEnd: false },
        { ipa: 'ɕin˥', pause: 0, phraseEnd: false },
        { ipa: 'tɕjəʊ˦˩', pause: 0, phraseEnd: false },
        { ipa: 'xaʊ˨˩', pause: 0, phraseEnd: false },
      ]);
    }

    // Phonemic `/` is NOT a pause marker (0 ms both inside and outside IPA brackets)
    for (const sample of ['[ˈnɔməl / ˈvɔɪs]', '[ˈnɔməl] / [ˈvɔɪs]']) {
      expect(read(sample).map((r) => ({ ipa: r.ipa, pause: r.pause, phraseEnd: Boolean(r.phraseEnd) })), sample).toEqual([
        { ipa: 'ˈnɔməl', pause: 0, phraseEnd: false },
        { ipa: 'ˈvɔɪs', pause: 0, phraseEnd: false },
      ]);
    }

    // IPA syllable break `.` and middle dot `·` inside [...] stay 0 ms everywhere (tight, spaced, trailing)
    for (const sample of ['[ˈnɔ.məl]', '[ɹi.ækt]', '[ɹi . ækt]', '[ˈnɔməl. ˈvɔɪs]', '[ˈnɔməl·ˈvɔɪs]']) {
      const rows = read(sample);
      expect(rows.every((r) => r.pause === 0 && !r.phraseEnd), sample).toBe(true);
      expect(rows).toHaveLength(2);
    }

    // extIPA short pause `(.)` -> 80 ms without resetting sentence prosody
    for (const sample of ['[ˈnɔməl (.) ˈvɔɪs]', '[ˈnɔməl(.)ˈvɔɪs]', '[ˈnɔməl] (.) [ˈvɔɪs]']) {
      expect(read(sample).map((r) => ({ ipa: r.ipa, pause: r.pause, phraseEnd: Boolean(r.phraseEnd) })), sample).toEqual([
        { ipa: 'ˈnɔməl', pause: 80, phraseEnd: false },
        { ipa: 'ˈvɔɪs', pause: 0, phraseEnd: false },
      ]);
    }
    expect(read('你好(.)世界').map((r) => ({ word: r.word, pause: r.pause, phraseEnd: Boolean(r.phraseEnd) }))).toEqual([
      { word: '你', pause: 0, phraseEnd: false },
      { word: '好', pause: 80, phraseEnd: false },
      { word: '世', pause: 0, phraseEnd: false },
      { word: '界', pause: 0, phraseEnd: false },
    ]);

    // Contiguous tone-marked narrow IPA splits cleanly into 4 toned syllables with 0 ms gaps
    expect(read('[kʰɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩]').map((r) => ({ ipa: r.ipa, pause: r.pause }))).toEqual([
      { ipa: 'kʰɛ˥', pause: 0 },
      { ipa: 'ɕin˥', pause: 0 },
      { ipa: 'tɕjəʊ˦˩', pause: 0 },
      { ipa: 'xaʊ˨˩', pause: 0 },
    ]);

    // Superscript tones and parenthesized sandhi contours also split cleanly without breaking inside a contour
    expect(read('[jɜu¹¹jɜt⁴⁵]').map((r) => r.ipa)).toEqual(['jɜu¹¹', 'jɜt⁴⁵']);
    expect(read('[a˧˧(˦˥˦꜓꜓)b˥]').map((r) => r.ipa)).toEqual(['a˧˧(˦˥˦꜓꜓)', 'b˥']);
    expect(read('[a˧˧(˦˥˦꜓꜓)(.)b˥]').map((r) => ({ ipa: r.ipa, pause: r.pause }))).toEqual([
      { ipa: 'a˧˧(˦˥˦꜓꜓)', pause: 80 },
      { ipa: 'b˥', pause: 0 },
    ]);

    // IPA major group `‖`, extIPA long pause `(...)` / `(…)`, and outside-bracket `.` -> 350 ms + phraseEnd
    for (const sample of [
      '[ˈnɔməl]. [ˈvɔɪs]',
      '[ˈnɔməl ‖ ˈvɔɪs]',
      '[ˈnɔməl (...) ˈvɔɪs]',
      '[ˈnɔməl(…)ˈvɔɪs]',
    ]) {
      const rows = read(sample);
      expect(rows.map((r) => ({ ipa: r.ipa, pause: r.pause, phraseEnd: Boolean(r.phraseEnd) })), sample).toEqual([
        { ipa: 'ˈnɔməl', pause: 350, phraseEnd: true },
        { ipa: 'ˈvɔɪs', pause: 0, phraseEnd: false },
      ]);
    }

    // Comma, IPA minor group `|`, and extIPA medium pause `(..)` -> 180 ms phrase pause
    for (const sample of ['[ˈnɔməl, ˈvɔɪs]', '[ˈnɔməl | ˈvɔɪs]', '[ˈnɔməl (..) ˈvɔɪs]', '[ˈnɔməl(..)ˈvɔɪs]']) {
      expect(read(sample)[0], sample).toMatchObject({ pause: 180, phraseEnd: true });
    }

    // extIPA timed pauses: exact milliseconds, clamped at 5000 ms, without colliding with 不(2)/桜(0)
    expect(read('[pʰa (1.3 sec) tʰa]')[0]).toMatchObject({ pause: 1300, explicitTimedPause: true, phraseEnd: true });
    expect(read('[pʰa (0.5s) tʰa]')[0]).toMatchObject({ pause: 500, explicitTimedPause: true, phraseEnd: true });
    expect(read('[pʰa (250ms) tʰa]')[0]).toMatchObject({ pause: 250, explicitTimedPause: true, phraseEnd: true });
    expect(read('[pʰa (80ms) tʰa]')[0]).toMatchObject({ pause: 80, explicitTimedPause: true });
    expect(Boolean(read('[pʰa (80ms) tʰa]')[0]?.phraseEnd)).toBe(false);
    expect(read('[pʰa (0.6) tʰa]')[0]).toMatchObject({ pause: 600, explicitTimedPause: true, phraseEnd: true });
    expect(read('[pʰa (9s) tʰa]')[0]).toMatchObject({ pause: 5000, explicitTimedPause: true, phraseEnd: true });
    expect(read('你好(0.5s)世界')[1]).toMatchObject({ word: '好', pause: 500, explicitTimedPause: true, phraseEnd: true });
    expect(read('这道题不(2)对').map((r) => ({ word: r.word, pause: r.pause }))).toEqual([
      { word: '这', pause: 0 },
      { word: '道', pause: 0 },
      { word: '题', pause: 0 },
      { word: '不', pause: 0 },
      { word: '对', pause: 0 },
    ]);

    // Linking arc `‿` remains 0 ms linked liaison whether tight, spaced, or outside brackets
    for (const sample of ['[ˈnɔməl‿ˈvɔɪs]', '[ˈnɔməl ‿ ˈvɔɪs]', '[ˈnɔməl] ‿ [ˈvɔɪs]']) {
      const linked = read(sample);
      expect(linked.map((r) => ({ ipa: r.ipa, pause: r.pause, linkedToNext: Boolean(r.linkedToNext) })), sample).toEqual([
        { ipa: 'ˈnɔməl', pause: 0, linkedToNext: true },
        { ipa: 'ˈvɔɪs', pause: 0, linkedToNext: false },
      ]);
    }

    expect(extractChunkOnlyPause('[ (.) ]')).toEqual({ durationMs: 80, phraseEnd: false, timed: false, isQuestion: false });
    expect(extractChunkOnlyPause('[ (1.3 sec) ]')).toEqual({ durationMs: 1300, phraseEnd: true, timed: true, isQuestion: false });
    expect(extractChunkOnlyPause('[ . ]')).toBeNull();
    expect(extractChunkOnlyPause('.')).toEqual({ durationMs: 350, phraseEnd: true, timed: false, isQuestion: false });
    expect(extractChunkOnlyPause('‖')).toEqual({ durationMs: 350, phraseEnd: true, timed: false, isQuestion: false });

    // Orphan diacritic after space attaches cleanly without adding a pause
    expect(read('[a ◌̹]')).toMatchObject([{ ipa: 'a̹', pause: 0 }]);

    // Non-IPA Chinese/English spaces stay 0 ms
    const miniCmu = parseCmu('NORMAL  N AO1 R M AH0 L\nVOICE  V OY1 S\n');
    const enRows = reviewText('normal voice', 'Standard Chinese (Beijing)', miniCmu, new Map());
    expect(enRows.every((r) => r.pause === 0)).toBe(true);
    const zhRows = reviewText('你 好', 'Standard Chinese (Beijing)', miniCmu, new Map());
    expect(zhRows.every((r) => r.pause === 0)).toBe(true);
  });

  it('supports Japanese romaji, Kanji reading lookup, and singing mode disabling high-vowel devoicing', async () => {
    expect(romajiToHiragana('sakura')).toBe('さくら');
    expect(romajiToHiragana('kitte')).toBe('きって');
    expect(romajiToHiragana('matcha')).toBe('まっちゃ');
    expect(romajiToHiragana('shimbun')).toBe('しんぶん');
    expect(romajiToHiragana("shin'ai")).toBe('しんあい');
    expect(romajiToHiragana('konnichiwa')).toBe('こんにちわ');
    expect(romajiToHiragana('tōkyō')).toBe('とーきょー');
    expect(romajiToHiragana('world')).toBeNull();

    // Singing mode disables Tokyo high-vowel devoicing while speech mode preserves it
    expect(reviewKana('すき', undefined, { singing: false }).map((r) => r.ipa)).toEqual(['sɯ̥̈ᵝ', 'kʲi']);
    expect(reviewKana('すき', undefined, { singing: true }).map((r) => r.ipa)).toEqual(['sɯ̈ᵝ', 'kʲi']);
    expect(reviewRomaji('suki kitte', undefined, { singing: true }).map((r) => r.ipa)).toEqual([
      'sɯ̈ᵝ', 'kʲi', 'kʲi', 't̚', 'te̞',
    ]);

    // Japanese Kanji offline lookup + primaryLang='ja' routing in reviewText
    const jaKanji = await japaneseKanjiReadingsFor('今日は好き');
    const rows = reviewText('今日は好き sakura', 'Standard Chinese (Beijing)', new Map(), new Map(), undefined, {
      primaryLang: 'ja',
      singing: true,
      jaKanji,
    });
    expect(rows.every((r) => r.language === 'ja')).toBe(true);
    expect(rows.map((r) => r.ipa)).toEqual(['kʲjo̞', 'o̞', 'ɰᵝä', 'sɯ̈ᵝ', 'kʲi', 'sä', 'kɯ̈ᵝ', 'ɾä']);
  });

  it('supports Cantonese Jyutping/Hanzi narrow IPA, Spanish orthographic narrow allophony, and primary/secondary language disambiguation', async () => {
    // Cantonese Jyutping -> narrow HK Cantonese IPA (unreleased -p̚/-t̚/-k̚, lax ɪ/ʊ)
    expect(jyutpingToNarrowIpa('gwong2')).toBe('kʷɔːŋ˧˥');
    expect(jyutpingToNarrowIpa('jat1')).toBe('jɐt̚˥');
    expect(jyutpingToNarrowIpa('sing1')).toBe('sɪŋ˥˥');
    expect(jyutpingToNarrowIpa('m4')).toBe('m̩˨˩');

    const yueRows = reviewText('我愛你 gwong2', 'Standard Chinese (Beijing)', new Map(), new Map(), undefined, {
      primaryLang: 'yue',
    });
    expect(yueRows.map((r) => r.language)).toEqual(['yue', 'yue', 'yue', 'yue']);
    expect(yueRows.map((r) => r.ipa)).toEqual(['ŋɔː˩˧', 'ɔːi˧˧', 'nei˩˧', 'kʷɔːŋ˧˥']);

    // Spanish orthographic G2P -> narrow IPA (intervocalic spirantization β̞/ð̞/ɣ̞, trill r vs tap ɾ, stress, Castilian θ choice)
    const corazon = spanishWordToNarrowIpaSyllables('corazón');
    expect(corazon?.syllables).toEqual(['ko', 'ɾa', 'ˈson']);
    expect(corazon?.castilian).toEqual(['ko', 'ɾa', 'ˈθon']);
    expect(spanishWordToNarrowIpaSyllables('todo')?.syllables).toEqual(['ˈto', 'ð̞o']);
    expect(spanishWordToNarrowIpaSyllables('saber')?.syllables).toEqual(['sa', 'ˈβ̞eɾ']);
    expect(spanishWordToNarrowIpaSyllables('perro')?.syllables).toEqual(['ˈpe', 'ro']);
    expect(spanishWordToNarrowIpaSyllables('niño')?.syllables).toEqual(['ˈni', 'ɲo']);

    // Primary + Secondary disambiguation: ja primary + en secondary
    const cmu = await loadCmu();
    const jaEnRows = reviewText('sakura world', 'Standard Chinese (Beijing)', cmu, new Map(), undefined, {
      primaryLang: 'ja',
      secondaryLang: 'en',
      singing: true,
    });
    expect(jaEnRows.map((r) => r.language)).toEqual(['ja', 'ja', 'ja', 'en']);

    // SVP English ARPAbet extras (AX, DX, Q)
    expect(arpaToIpaSyllables('DH AX')).toEqual(['ðə']);
    expect(arpaToIpaSyllables('B AH1 DX ER0')).toEqual(['ˈbʌ', 'ɾɚ']);
  });

  it('loads offline Rime Cantonese + Unicode Unihan dictionary with polyphone and Simplified Chinese support', async () => {
    const yueLexicon = await loadCantoneseDictionary();
    expect(yueLexicon.chars.size).toBeGreaterThan(30000);
    expect(yueLexicon.words.size).toBeGreaterThan(25000);

    const reviewYue = (text: string) =>
      reviewText(text, 'Standard Chinese (Beijing)', new Map(), new Map(), undefined, {
        primaryLang: 'yue',
        yueLexicon,
      }).map((r) => r.ipa);

    // Polyphone disambiguation: 音乐/音樂 (ngok6) vs 快乐/快樂 (lok6), 银行/銀行 (hong4)
    expect(reviewYue('音樂')).toEqual(['jɐm˥˥', 'ŋɔːk̚˨']);
    expect(reviewYue('音乐')).toEqual(['jɐm˥˥', 'ŋɔːk̚˨']);
    expect(reviewYue('快樂')).toEqual(['faːi˧˧', 'lɔːk̚˨']);
    expect(reviewYue('银行')).toEqual(['ŋɐn˨˩', 'hɔːŋ˨˩']);

    // Simplified characters that collide with archaic Kangxi radicals inherit living HK Cantonese readings
    expect(reviewYue('广州')).toEqual(['kʷɔːŋ˧˥', 't͡sɐu˥˥']);
    expect(reviewYue('工厂')).toEqual(['kʊŋ˥˥', 't͡sʰɔːŋ˧˥']);
    expect(reviewYue('树叶')).toEqual(['syː˨˨', 'jiːp̚˨']);
  });

  it('distinguishes retracted zhi/chi/shi/ri rime (ɹ̠̩) from dental zi/ci/si (ɹ̩) in Standard Chinese (Beijing) while keeping all 4 standards intact', () => {
    expect(mappingStandards).toHaveLength(4);
    expect(createDraft().standard).toBe('UntPhesoca宽');
    const broad = reviewText('知吃诗日字词四', 'Standard Chinese (Beijing)', new Map(), new Map()).map((r) => r.ipa);
    expect(broad).toEqual(['tʃ̺ɹ̠̩˥', 'tʃ̺ʰɹ̠̩˥', 'ʃ̺ɹ̠̩˥', 'ɹ̺˥˩', 'tsɹ̩˥˩', 'tsʰɹ̩˧˥', 'sɹ̩˥˩']);
    const narrow = reviewText('知吃诗日字词四', 'Standard Chinese (Beijing)严', new Map(), new Map()).map((r) => r.ipa);
    expect(narrow).toEqual(['tʃ̺ɹ̠̩˥', 'tʃ̺ʰɹ̠̩˥', 'ʃ̺ɹ̠̩˥', 'ɹ̺ɹ̠̩˥˩', 'tsɹ̩˥˩', 'tsʰɹ̩˧˥', 'sɹ̩˥˩']);
  });

  it('loads all 21 historical Chinese schemes cleanly and keeps dormant beijing-2075 rules intact', async () => {
    const schemeIds: HistoricalChineseSchemeId[] = [
      'pboc',
      'sagart2019-oc',
      'schuessler-oc',
      'wangli-oc',
      'lifangkuei-oc',
      'zhengzhang-oc',
      'schuessler-lhan',
      'unt',
      'msoeg',
      'polyhedron',
      'polyhedron-2014',
      'zhengzhang',
      'panwuyun',
      'wangli',
      'karlgren',
      'high-tang',
      'mid-tang',
      'n-song',
      'mongol',
      'zhongyuan',
      'onp',
    ];
    expect(HISTORICAL_CHINESE_SCHEMES).toHaveLength(21);
    expect(HISTORICAL_CHINESE_SCHEMES.map((s) => s.id)).toEqual(schemeIds);

    const lexicons = await Promise.all(schemeIds.map((id) => loadHistoricalChineseDictionary(id)));
    const byId = Object.fromEntries(lexicons.map((l) => [l.schemeId, l])) as Record<
      HistoricalChineseSchemeId,
      (typeof lexicons)[number]
    >;

    // Dormant UntPhesoca《2075 年北京话音系（草）》rule module remains intact on disk for future use
    const bj2075 = buildBeijing2075LexiconData();
    expect(bj2075.chars.size).toBeGreaterThan(20000);
    expect(beijing2075Transcription('bo', 1)).toBe('pʊ˥');
    expect(beijing2075Transcription('ju', 1)).toBe('t͡ɕˢøʏ̯˥');
    expect(beijing2075Transcription('ji', 1)).toBe('t͡si̞˥');
    expect(beijing2075Transcription('zi', 1)).toBe('t͡sɘʴ˥');
    expect(beijing2075Transcription('hua', 1, '花', true)).toBe('χwɵɻ˥');
    expect(applyBeijing2075ToneSandhi(['n̩˨˩̰', 'χʌɔ̯˨˩̰'])).toEqual(['n̩˧˦', 'χʌɔ̯˨˩̰']);
    expect(applyBeijing2075ToneSandhi(['sɪɹ̃˥˧', 't͡sɜɛ̯˥˧'])).toEqual(['sɪɹ̃˥', 't͡sɜɛ̯˥˧']);

    const qieyunIds: HistoricalChineseSchemeId[] = [
      'unt', 'msoeg', 'polyhedron', 'polyhedron-2014', 'zhengzhang', 'panwuyun', 'wangli', 'karlgren',
      'high-tang', 'mid-tang', 'n-song', 'mongol', 'zhongyuan', 'onp',
    ];
    for (const sid of qieyunIds) {
      const lex = byId[sid];
      expect(lex.positions.size, `${sid} positions`).toBeGreaterThanOrEqual(3800);
      expect(lex.chars.size, `${sid} chars`).toBeGreaterThan(20000);
      expect(lex.words.size, `${sid} words`).toBeGreaterThan(1000);
      for (const ch of ['天', '地', '人', '风', '風', '月', '白', '日', '间', '閒', '云', '雲', '为', '爲', '发', '發', '一', '不', '剑', '魂', '倘', '你', '着', '韩', '烹', '勾']) {
        const details = lookupHistoricalCharDetails(ch, lex);
        expect(details.length, `${lex.schemeId} char ${ch}`).toBeGreaterThan(0);
      }
      for (const reading of lex.readings.values()) {
        expect(reading.ipa).not.toContain('g');
        expect(reading.ipa).not.toContain('\n');
      }
    }

    // Qieyun + Tang/Song entering coda unreleased checks
    for (const sid of ['unt', 'msoeg', 'polyhedron', 'polyhedron-2014', 'zhengzhang', 'panwuyun', 'wangli', 'karlgren', 'high-tang', 'mid-tang', 'n-song'] as const) {
      const enteringDay = lookupHistoricalCharDetails('日', byId[sid])[0]?.ipa ?? '';
      expect(enteringDay, `${sid} entering 日`).toMatch(/[ptkq]̚[˥˦˧˨˩]+$/u);
    }

    // Tone system checks: unt/msoeg/polyhedron-2014/zhengzhang/wangli/karlgren use 8-tone yin-yang split,
    // polyhedron (2022) uses L19 tones (平˧/˨ 上˥/˦ 去˦˩/˨˩ 入˧/˨),
    // panwuyun preserves 4 tones (平˧ 上˧˥ 去˥˩ 入˧) with U+A70A normalized to ˧
    const pan = byId.panwuyun;
    expect(lookupHistoricalCharDetails('天', pan)[0]?.ipa.endsWith('˧')).toBe(true);
    expect(lookupHistoricalCharDetails('上', pan)[0]?.ipa.endsWith('˧˥')).toBe(true);
    expect(lookupHistoricalCharDetails('地', pan)[0]?.ipa.endsWith('˥˩')).toBe(true);
    expect(lookupHistoricalCharDetails('日', pan)[0]?.ipa.endsWith('˧')).toBe(true);
    expect(lookupHistoricalCharDetails('日', pan)[0]?.ipa).not.toContain('\uA70A');

    for (const sid of ['unt', 'msoeg', 'polyhedron-2014', 'zhengzhang', 'wangli', 'karlgren'] as const) {
      const lex = byId[sid];
      // 透母清平 '天' -> ˦, 並母濁入 '白' -> ˨, 定母濁去 '地' -> ˨˩
      expect(lookupHistoricalCharDetails('天', lex)[0]?.ipa.endsWith('˦'), `${sid} 天`).toBe(true);
      expect(lookupHistoricalCharDetails('白', lex)[0]?.ipa.endsWith('˨'), `${sid} 白`).toBe(true);
      expect(lookupHistoricalCharDetails('地', lex)[0]?.ipa.endsWith('˨˩'), `${sid} 地`).toBe(true);
    }

    // msoeg preserves raw 上ʔ/去h in extraNote while synthesis IPA strips ʔ/h and uses Chao 8 tones
    const msoegRising = lookupHistoricalCharDetails('上', byId.msoeg)[0];
    expect(msoegRising?.ipa).toBe('dʑɯɑɴ˨˥');
    expect(msoegRising?.extraNote).toBe('原生：dʑɯɑɴʔ');

    // polyhedron (2022 Col H + L19–L22 updates) vs polyhedron-2014 (Col G + early tutorial)
    const poly22White = lookupHistoricalCharDetails('白', byId.polyhedron)[0];
    expect(poly22White?.ipa).toBe('bɯ̯ak̚˨');
    expect(poly22White?.extraNote).toBe('古韻羅馬字：brak');
    expect(lookupHistoricalCharDetails('吾', byId.polyhedron)[0]?.ipa).toBe('ɴo˧');
    expect(lookupHistoricalCharDetails('古', byId.polyhedron)[0]?.ipa).toBe('qo˥');
    expect(lookupHistoricalCharDetails('雲', byId.polyhedron)[0]?.ipa).toBe('ɰʉn˧');
    expect(lookupHistoricalCharDetails('常', byId.polyhedron)[0]?.ipa).toBe('dʑɨ̯ɑŋ˨');
    expect(lookupHistoricalCharDetails('船', byId.polyhedron)[0]?.ipa).toBe('ʑɥɛn˨');
    expect(lookupHistoricalCharDetails('侯', byId.polyhedron)[0]?.ipa).toBe('ʁu˨');
    expect(lookupHistoricalCharDetails('酒', byId.polyhedron)[0]?.ipa).toBe('tsɨ̯ʉ˥');
    expect(lookupHistoricalCharDetails('天', byId.polyhedron)[0]?.ipa).toBe('tʰen˧');
    expect(lookupHistoricalCharDetails('地', byId.polyhedron)[0]?.ipa).toBe('di˨˩');

    const poly14White = lookupHistoricalCharDetails('白', byId['polyhedron-2014'])[0];
    expect(poly14White?.ipa).toBe('bɯɐk̚˨');
    expect(poly14White?.extraNote).toBe('古韻羅馬字：brak');
    expect(lookupHistoricalCharDetails('吾', byId['polyhedron-2014'])[0]?.ipa).toBe('ŋo˦');
    expect(lookupHistoricalCharDetails('古', byId['polyhedron-2014'])[0]?.ipa).toBe('ko˦˥');
    expect(lookupHistoricalCharDetails('雲', byId['polyhedron-2014'])[0]?.ipa).toBe('ɥʉn˦');
    expect(lookupHistoricalCharDetails('常', byId['polyhedron-2014'])[0]?.ipa).toBe('dʑjɑŋ˨');
    expect(lookupHistoricalCharDetails('船', byId['polyhedron-2014'])[0]?.ipa).toBe('ʑɥɛn˨');
    expect(lookupHistoricalCharDetails('侯', byId['polyhedron-2014'])[0]?.ipa).toBe('ɦɯu˨');
    expect(lookupHistoricalCharDetails('酒', byId['polyhedron-2014'])[0]?.ipa).toBe('tsjɯu˦˥');

    // Post-Qieyun checks: mongol (untoned + 'Phags-pa note), zhongyuan (4-tone Chao bars + 又讀), onp (Chao tones, bare ʔ, 注音)
    for (const reading of byId.mongol.readings.values()) {
      expect(reading.ipa).not.toMatch(/[˥˦˧˨˩]/u);
    }
    expect(lookupHistoricalCharDetails('天', byId.mongol)[0]?.extraNote.startsWith('八思巴字：')).toBe(true);

    const zhongyuanNotes = [...byId.zhongyuan.readings.values()].map((r) => r.extraNote);
    expect(zhongyuanNotes.some((n) => n.startsWith('又讀：'))).toBe(true);
    expect(lookupHistoricalCharDetails('天', byId.zhongyuan)[0]?.ipa).toMatch(/˧$/u);
    expect(lookupHistoricalCharDetails('火', byId.zhongyuan)[0]?.ipa).toMatch(/˨˩˦$/u);

    for (const reading of byId.onp.readings.values()) {
      expect(reading.ipa).toMatch(/[˥˦˧˨˩]/u);
      expect(reading.ipa).not.toContain('ʔ̚');
    }
    const onpSun = lookupHistoricalCharDetails('日', byId.onp)[0];
    expect(onpSun?.ipa).toContain('ʔ');
    expect(onpSun?.extraNote.startsWith('注音：')).toBe(true);

    // Char-table Old Chinese & Later Han schemes (CC BY 4.0)
    const pboc = byId.pboc;
    expect(pboc.chars.size).toBeGreaterThan(12000);
    expect(lookupHistoricalCharDetails('關', pboc).map((d) => d.ipa)).toContain('kˤron');
    expect(lookupHistoricalCharDetails('关', pboc).map((d) => d.ipa)).toContain('kˤron');
    expect(lookupHistoricalCharDetails('雎', pboc).map((d) => d.ipa)).toContain('tsʰa');
    expect(lookupHistoricalCharDetails('火', pboc).map((d) => d.ipa)).toContain('w̥ˤajʔ');
    const pbocLu = lookupHistoricalCharDetails('慮', pboc)[0];
    expect(pbocLu?.ipa.startsWith('C.')).toBe(false);
    expect(pbocLu?.extraNote).toContain('原生：C.ra');
    for (const r of pboc.readings.values()) {
      expect(r.ipa).not.toContain('g');
    }

    const sagart = byId['sagart2019-oc'];
    expect(sagart.chars.size).toBeGreaterThanOrEqual(350);
    expect(lookupHistoricalCharDetails('上', sagart).map((d) => d.ipa)).toContain('daŋʔs');

    const wangliOc = byId['wangli-oc'];
    expect(wangliOc.chars.size).toBeGreaterThan(20000);
    expect(lookupHistoricalCharDetails('上', wangliOc).map((d) => d.ipa)).toContain('ʑiaŋ˧˥');
    expect(lookupHistoricalCharDetails('以', wangliOc).map((d) => d.ipa)).toContain('ʎə˧˥');
    expect(lookupHistoricalCharDetails('来', wangliOc).map((d) => d.ipa)).toContain('lə˧');
    expect(lookupHistoricalCharDetails('逢', wangliOc).map((d) => d.ipa)).toContain('bioŋ˧');
    expect(lookupHistoricalCharDetails('丰', wangliOc).map((d) => d.ipa)).toContain('pʰiuŋ˧');
    expect(lookupHistoricalCharDetails('隰', wangliOc).map((d) => d.ipa)).toContain('ziəp̚˧');
    expect(lookupHistoricalCharDetails('苌', wangliOc).map((d) => d.ipa)).toContain('diaŋ˧');
    expect(lookupHistoricalCharDetails('楚', wangliOc).map((d) => d.ipa)).toContain('tʃʰia˧˥');
    expect(lookupHistoricalCharDetails('月', wangliOc).map((d) => d.ipa)).toContain('ŋiwat̚˧');
    expect(lookupHistoricalCharDetails('雪', wangliOc).map((d) => d.ipa)).toContain('siwat̚˧');
    expect(lookupHistoricalCharDetails('端', wangliOc).map((d) => d.ipa)).toContain('twan˧');
    expect(lookupHistoricalCharDetails('丹', wangliOc).map((d) => d.ipa)).toContain('tan˧');

    const lfk = byId['lifangkuei-oc'];
    expect(lfk.chars.size).toBeGreaterThan(20000);
    expect(lookupHistoricalCharDetails('上', lfk).map((d) => d.ipa)).toContain('djaŋʔ');
    expect(lookupHistoricalCharDetails('以', lfk).map((d) => d.ipa)).toContain('rjəɡʔ');
    expect(lookupHistoricalCharDetails('来', lfk).map((d) => d.ipa)).toContain('ləɡ');
    expect(lookupHistoricalCharDetails('逢', lfk).map((d) => d.ipa)).toContain('bjuŋ');
    expect(lookupHistoricalCharDetails('丰', lfk).map((d) => d.ipa)).toContain('pʰjəŋʷ');
    expect(lookupHistoricalCharDetails('隰', lfk).map((d) => d.ipa)).toContain('zjəp̚');
    expect(lookupHistoricalCharDetails('苌', lfk).map((d) => d.ipa)).toContain('drjaŋ');
    expect(lookupHistoricalCharDetails('楚', lfk).map((d) => d.ipa)).toContain('tsʰrjaɡʔ');
    expect(lookupHistoricalCharDetails('瑛', lfk).map((d) => d.ipa)).toContain('ʔjaŋ');
    expect(lookupHistoricalCharDetails('月', lfk).map((d) => d.ipa)).toContain('ŋʷjat̚');
    expect(lookupHistoricalCharDetails('雪', lfk).map((d) => d.ipa)).toContain('sjuat̚');
    expect(lookupHistoricalCharDetails('端', lfk).map((d) => d.ipa)).toContain('tuan');
    expect(lookupHistoricalCharDetails('丹', lfk).map((d) => d.ipa)).toContain('tan');
    expect(lookupHistoricalCharDetails('亂', lfk).map((d) => d.ipa)).toContain('luanh');
    expect(lookupHistoricalCharDetails('爛', lfk).map((d) => d.ipa)).toContain('lanh');
    expect(lookupHistoricalCharDetails('出', lfk).map((d) => d.ipa)).toContain('tʰjuət̚');

    const zzOc = byId['zhengzhang-oc'];
    expect(zzOc.chars.size).toBeGreaterThan(20000);
    expect(zzOc.readings.size).toBeGreaterThan(25000);
    expect(lookupHistoricalCharDetails('木', zzOc).map((d) => d.ipa)).toContain('moːk̚');
    expect(lookupHistoricalCharDetails('六', zzOc).map((d) => d.ipa)).toContain('ruk̚');
    expect(lookupHistoricalCharDetails('平', zzOc).map((d) => d.ipa)).toContain('breŋ');
    expect(lookupHistoricalCharDetails('身', zzOc).map((d) => d.ipa)).toContain('l̥jin');
    expect(lookupHistoricalCharDetails('大', zzOc).map((d) => d.ipa)).toContain('daːt̚s');
    expect(lookupHistoricalCharDetails('祭', zzOc).map((d) => d.ipa)).toContain('tsat̚s');

    const ocm = byId['schuessler-oc'];
    expect(ocm.chars.size).toBeGreaterThan(3800);
    const ocmShang = lookupHistoricalCharDetails('上', ocm).map((d) => d.ipa);
    expect(ocmShang).toContain('daŋʔ');
    expect(ocmShang).toContain('daŋh');
    expect(ocmShang.some((ipa) => ipa.includes('ŋ̊'))).toBe(false);
    expect(lookupHistoricalCharDetails('水', ocm).map((d) => d.ipa)).toContain('l̥uiʔ');
    const ocmFire = lookupHistoricalCharDetails('火', ocm);
    expect(ocmFire.map((d) => d.ipa)).toContain('m̥əiʔ');
    expect(ocmFire.find((d) => d.ipa === 'm̥əiʔ')?.extraNote).toContain('(A類)');
    const ocmChe = lookupHistoricalCharDetails('車', ocm).map((d) => d.ipa);
    expect(ocmChe).toContain('kl̥a');
    expect(ocmChe).not.toContain('kʰla');
    const ocmChang = lookupHistoricalCharDetails('唱', ocm);
    expect(ocmChang.map((d) => d.ipa)).toContain('kl̥aŋh');
    expect(ocmChang[0]?.extraNote).toContain('*k-hlaŋh');
    expect(ocmChang[0]?.extraNote).not.toContain('→');
    expect(lookupHistoricalCharDetails('白', ocm).map((d) => d.ipa)).toContain('brak̚');

    const lhan = byId['schuessler-lhan'];
    expect(lhan.chars.size).toBeGreaterThan(3900);
    expect(lookupHistoricalCharDetails('天', lhan).map((d) => d.ipa)).toContain('tʰen˧');
    const lhanShang = lookupHistoricalCharDetails('上', lhan).map((d) => d.ipa);
    expect(lhanShang).toContain('dʑɑŋ˧˥');
    expect(lhanShang).toContain('dʑɑŋ˥˩');

    // Compound word disambiguation: 行 (walk 平) vs 德行 (conduct 去) vs 一目十行 (row 唐平)
    const untWalk = reviewText('行', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      primaryLang: 'ltc',
      ltcLexicon: byId.unt,
    })[0]?.ipa;
    const untConduct = reviewText('德行', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      primaryLang: 'ltc',
      ltcLexicon: byId.unt,
    })[1]?.ipa;
    const untRow = reviewText('一目十行', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      primaryLang: 'ltc',
      ltcLexicon: byId.unt,
    })[3]?.ipa;
    expect(untWalk).toBe('ʁaˤŋ˨');
    expect(untConduct).toBe('ʁaˤŋ˨˩');
    expect(untRow).toBe('ʁɑŋ˨');

    // Mandarin tone sandhi must NOT touch ltc rows (e.g. two rising/entering syllables 不上 remain intact)
    const poemRows = reviewText('【中古】白日依山尽', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      ltcLexicon: byId.unt,
    });
    expect(poemRows.every((r) => r.language === 'ltc' && r.prosodyLangHint === 'ipa')).toBe(true);

    // Strict missing-character marking: uncovered characters in Schuessler OCM never silently fall back to Modern Mandarin
    const missingOcmRows = reviewText('【许思莱上古】隰有苌楚', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      ltcLexicon: byId['schuessler-oc'],
    });
    expect(missingOcmRows.map((r) => r.ipa)).toEqual(['sləp̚', 'wəʔ', '', 'tsʰraʔ']);
    expect(missingOcmRows.every((r) => r.language === 'ltc' && r.prosodyLangHint === 'ipa')).toBe(true);
    expect(missingOcmRows[2]?.missingInLexicon).toBe(true);
    expect(missingOcmRows[2]?.missingSchemeId).toBe('schuessler-oc');
    expect(missingOcmRows[0]?.missingInLexicon).toBeUndefined();

    // Personal historical override resolves missing character cleanly without setting missingInLexicon
    const overriddenOcmRows = reviewText('【许思莱上古】隰有苌楚', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      ltcLexicon: byId['schuessler-oc'],
      personalByLang: { ltc: new Map([['苌', ['draŋ']]]) },
    });
    expect(overriddenOcmRows.map((r) => r.ipa)).toEqual(['sləp̚', 'wəʔ', 'draŋ', 'tsʰraʔ']);
    expect(overriddenOcmRows.some((r) => r.missingInLexicon)).toBe(false);

    // PBOC covers all 4 characters of 隰有苌楚 with zero missing
    const pbocPoemRows = reviewText('【上古】隰有苌楚', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      ltcLexicon: byId.pboc,
    });
    expect(pbocPoemRows.map((r) => r.ipa)).toEqual(['sləp̚', 'wəʔ', 'draŋ', 'tsʰraʔ']);
    expect(pbocPoemRows.some((r) => r.missingInLexicon)).toBe(false);

    // Sagart 2019 (281 core Swadesh list) strictly marks uncovered characters as missing without Mandarin fallback
    const sagartMissingRows = reviewText('【沙加尔】隰上', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      ltcLexicon: byId['sagart2019-oc'],
    });
    expect(sagartMissingRows[0]?.missingInLexicon).toBe(true);
    expect(sagartMissingRows[0]?.missingSchemeId).toBe('sagart2019-oc');
    expect(sagartMissingRows[0]?.ipa).toBe('');
    expect(sagartMissingRows[1]?.missingInLexicon).toBeUndefined();
    expect(sagartMissingRows[1]?.ipa).toBe('daŋʔs');

    // Standalone external `ltc` personal book (options.ltcLexicon undefined) resolves covered chars and marks uncovered chars missing
    const externalLtcRows = reviewText('甲乙', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      initialLanguageTag: 'ltc',
      personalByLang: { ltc: new Map([['甲', ['kˤap̚']]]) },
    });
    expect(externalLtcRows.map((r) => r.ipa)).toEqual(['kˤap̚', '']);
    expect(externalLtcRows[0]?.language).toBe('ltc');
    expect(externalLtcRows[0]?.missingInLexicon).toBeUndefined();
    expect(externalLtcRows[1]?.language).toBe('ltc');
    expect(externalLtcRows[1]?.missingInLexicon).toBe(true);
    expect(externalLtcRows[1]?.prosodyLangHint).toBe('ipa');
  });

  it('handles both browser-decompressed plain TSV and raw gzipped .tsv.gz fetch responses in loadHistoricalChineseDictionary', async () => {
    const { gzipSync } = await import('node:zlib');
    const tables: Record<string, string> = {
      'positions.tsv.gz': 'pos_id\tdesc\tfanqie\tinitial\tfinal\tdivision\tkaihe\tchongniu\ttone\tqingzhuo\n1\t並二庚入\t傍陌切\t並\t庚\t二\t開\t\t入\t全濁\n',
      'chars.tsv.gz': 'char\ttrad_origin\tpos_ids\n白\t白\t1\n',
      'words.tsv.gz': 'word\tpos_ids\n',
      'schemes/unt.tsv.gz': 'pos_id\tipa\textra_note\n1\tb̙aˤk̚˨\t\n',
      'char-schemes/pboc.tsv.gz': 'char\ttrad_origin\tipa\tdesc\textra_note\n关\t關\tkˤron\t上古 · PBOC\t\n',
    };
    const origWindow = (globalThis as { window?: unknown }).window;
    const origFetch = globalThis.fetch;
    try {
      (globalThis as { window?: unknown }).window = {};
      for (const mode of ['plain', 'gzip'] as const) {
        const baseUrl = `https://example.invalid/mock-mc-${mode}-${Date.now()}/`;
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          const url = String(input);
          const rel = url.slice(baseUrl.length);
          const tsv = tables[rel];
          if (tsv === undefined) return new Response('Not found', { status: 404 });
          const body = mode === 'gzip' ? new Uint8Array(gzipSync(Buffer.from(tsv, 'utf8'))) : tsv;
          return new Response(body, { status: 200 });
        }) as typeof fetch;

        const lex = await loadHistoricalChineseDictionary('unt', baseUrl);
        expect(lookupHistoricalCharDetails('白', lex)[0]?.ipa, `browser unt ${mode} response`).toBe('b̙aˤk̚˨');

        const pbocLex = await loadHistoricalChineseDictionary('pboc', baseUrl);
        expect(lookupHistoricalCharDetails('关', pbocLex)[0]?.ipa, `browser pboc ${mode} response`).toBe('kˤron');
      }
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
      globalThis.fetch = origFetch;
    }
  });

  it('folds Traditional/variant Chinese to Simplified cleanly and parses Trad/Simp bracket tags identically', () => {
    expect(foldZhTradToSimp('鄭張上古 老國音 佳木斯話 廣州白話 蘇州閒話 臺灣閩南語')).toBe(
      '郑张上古 老国音 佳木斯话 广州白话 苏州闲话 台湾闽南语',
    );
    expect(foldZhTradToSimp('爲什麼裡裏')).toBe('为什么里里');
    // Simplified fixed points remain invariant and idempotent
    expect(foldZhTradToSimp('么着干台里后广发')).toBe('么着干台里后广发');
    expect(foldZhTradToSimp(foldZhTradToSimp('鄭張尚芳擬音（嚴式）'))).toBe('郑张尚芳拟音（严式）');

    expect(parseLanguageBracketTag('【漢語】')).toBe('zh');
    expect(parseLanguageBracketTag('【粵語】')).toBe('yue');
    expect(parseLanguageBracketTag('【廣東話】')).toBe('yue');
    expect(parseLanguageBracketTag('【英語】')).toBe('en');
    expect(parseLanguageBracketTag('【日語】')).toBe('ja');
    expect(parseLanguageBracketTag('【韓語】')).toBe('ko');
    expect(parseLanguageBracketTag('【切韻】')).toBe('ltc');
    expect(parseLanguageBracketTag('【廣韻】')).toBe('ltc');
    expect(parseLanguageBracketTag('【鄭張上古】')).toBe('ltc');
    expect(parseLanguageBracketTag('【老國音】')).toBe('ltc');
    expect(parseLanguageBracketTag('【國際音標】')).toBe('ipa');
    expect(parseLanguageBracketTag('【自動】')).toBe('auto');
  });

  it('falls back across Simplified and Traditional variants while preserving original chars', () => {
    expect(zhScriptFallbackChars('间')).toContain('間');
    expect(zhScriptFallbackChars('發')).toContain('发');
    expect(zhScriptFallbackChars('髮')).toContain('发');
    expect(zhScriptFallbackWords('间绝')).toContain('間絕');

    const rows = reviewText(
      '间绝颜妆发𪚥',
      'UntPhesoca宽',
      new Map(),
      new Map(),
      undefined,
      {
        primaryLang: 'zh',
        personalByLang: {
          zh: new Map([
            ['間', ['tɕiɛn˥˥']],
            ['絕', ['tɕyɛ˧˥']],
            ['顏', ['iɛn˧˥']],
            ['妝', ['ʈʂuɑŋ˥˥']],
            ['發', ['fa˥˥']],
            ['髮', ['fa˥˩']],
            ['间', ['kɑn˥˥']],
          ]),
        },
      },
    );

    const words = rows.map((row) => row.word);
    expect(words).toEqual(['间', '绝', '颜', '妆', '发', '𪚥']);

    // Exact match '间' stays ahead of fallback '間'
    expect(rows[0].ipa).toBe('kɑn˥˥');
    expect(rows[1].ipa).toBe('tɕyɛ˧˥');
    expect(rows[2].ipa).toBe('iɛn˧˥');
    expect(rows[3].ipa).toBe('ʈʂuɑŋ˥˥');
    expect(rows[4].choices).toContain('fa˥˥');
    expect(rows[4].choices).toContain('fa˥˩');
    expect(rows[5].ipa).toBe('');
    expect(rows[5].choices).toEqual([]);
  });

  it('preserves NFC vowel nuclei, compressed labial ᵝ, and nasal release ⁿ in planReading & bare IPA tokenization', () => {
    const catalogWithAsp = ['p', 't', 'tʰ', 'a', 'ã', 'ɯ', 'ɯᵝ', 'n', 'β'];
    const catalogPlain = ['p', 't', 'a', 'ã', 'ɯ', 'ɯᵝ', 'n', 'β'];

    const planNas = planReading(
      { word: 'pã', language: 'ipa', ipa: 'pã˨˧˩', choices: ['pã˨˧˩'], pause: 0 },
      catalogWithAsp,
    );
    expect(planNas.units).toHaveLength(2);
    expect(planNas.units[1].symbol).toBe('ã');
    expect(planNas.units[1].nucleus).toBe(true);
    expect(planNas.units[1].tone).toEqual([2, 3, 1]);

    const planComp = planReading(
      { word: 'u', language: 'ja', ipa: 'ɯᵝ', choices: ['ɯᵝ'], pause: 0 },
      catalogWithAsp,
    );
    expect(planComp.units.map((u) => u.symbol)).toEqual(['ɯᵝ']);
    expect(planComp.approximate).toBe(false);

    const planNasalRelWithAsp = planReading(
      { word: 't', language: 'ipa', ipa: 'tʰⁿa', choices: ['tʰⁿa'], pause: 0 },
      catalogWithAsp,
    );
    expect(planNasalRelWithAsp.units.map((u) => u.symbol)).toEqual(['tʰⁿ', 'a']);
    expect(planNasalRelWithAsp.units[0].aspirated).toBe(true);

    const planNasalRelPlain = planReading(
      { word: 't', language: 'ipa', ipa: 'tʰⁿa', choices: ['tʰⁿa'], pause: 0 },
      catalogPlain,
    );
    expect(planNasalRelPlain.units.map((u) => u.symbol)).toEqual(['tⁿ', 'a']);
    expect(planNasalRelPlain.units[0].aspirated).toBe(true);

    const planLenConflict = planReading(
      { word: 'a', language: 'ipa', ipa: 'aː̆', choices: ['aː̆'], pause: 0 },
      catalogPlain,
    );
    expect(planLenConflict.units[0].length).toBe(1);
    const planLongCap = planReading(
      { word: 'a', language: 'ipa', ipa: 'aːː', choices: ['aːː'], pause: 0 },
      catalogPlain,
    );
    expect(planLongCap.units[0].length).toBeLessThanOrEqual(2.4);

    // Positive bare-IPA tokens vs accented Latin orthography (negative regressions)
    for (const bare of ['tã', 'pã', 'ȵiã˨˧˩', 'a\u0303', 'ḛ', 'ȏ']) {
      expect(looksLikeBareIpaToken(bare)).toBe(true);
    }
    for (const latin of ['corazón', 'mañana', 'café', 'über', 'naïve', 'São', 'coração', 'résumé', 'garçon', 'Pokémon']) {
      expect(looksLikeBareIpaToken(latin)).toBe(false);
    }
    expect(splitIpaSpanTokens('t◌ᶣ ɯ◌ᵝ')).toEqual(['[tᶣ]', '[ɯᵝ]']);

    // Bidirectional affricate family equivalence & tie-bar normalization in planReading (even when 1-char stops exist in catalog)
    for (const [ipa, catalog] of [
      ['ȶɕa', ['t', 'd', 'ʈ', 'ɖ', 'ɕ', 't͡ɕ', 'a']],
      ['ȶɕa', ['t', 'd', 'ɕ', 'tɕ', 'a']],
      ['ȡʑa', ['d', 'ʑ', 'd͡ʑ', 'a']],
      ['ʈʂa', ['ʈ', 't', 'ʂ', 'tʂ', 'a']],
      ['tʂa', ['t', 'ʂ', 'ʈʂ', 'a']],
      ['t͡ɕa', ['t', 'ɕ', 'tɕ', 'a']],
    ] as const) {
      const plan = planReading({ word: 'x', language: 'ipa', ipa, choices: [ipa], pause: 0 }, [...catalog]);
      expect(plan.missing).toEqual([]);
      expect(plan.units).toHaveLength(2);
    }

    // Extended IPA / retroflex lateral / Sinological affricate bare tokens
    for (const extTok of ['ꭧa', 'ꭦa', 'ꞎa', '𝼅a']) {
      expect(looksLikeBareIpaToken(extTok)).toBe(true);
    }
  });

  it('applies UntPhesoca erhua rules with built-in non-erhua lexicon and per-pair split/merge overrides', () => {
    // Backward compatibility: default erhuaMode ('off') keeps single characters
    expect(reviewText('花儿', 'UntPhesoca宽', new Map(), new Map()).map((r) => r.word)).toEqual(['花', '儿']);

    // erhuaMode: 'unt' applies UntPhesoca broad/narrow erhua across all four Mandarin standards
    const huaBroad = reviewText('花儿', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' });
    expect(huaBroad).toHaveLength(1);
    expect(huaBroad[0].word).toBe('花儿');
    expect(huaBroad[0].ipa).toBe('xwɐɚ˥');
    expect(huaBroad[0].erhua).toBe(true);
    expect(huaBroad[0].erhuaPairKey).toBe('花#0');

    const huaNarrow = reviewText('花儿', 'UntPhesoca严', new Map(), new Map(), undefined, { erhuaMode: 'unt' });
    expect(huaNarrow).toHaveLength(1);
    expect(huaNarrow[0].ipa).toBe('x̞ʷwɐɻ˕˥');

    const huaBjBroad = reviewText('花儿', 'Standard Chinese (Beijing)', new Map(), new Map(), undefined, { erhuaMode: 'unt' });
    expect(huaBjBroad.map((r) => [r.word, r.ipa])).toEqual([['花儿', 'xwɐɚ˥']]);
    const huaBjNarrow = reviewText('花儿', 'Standard Chinese (Beijing)严', new Map(), new Map(), undefined, { erhuaMode: 'unt' });
    expect(huaBjNarrow.map((r) => [r.word, r.ipa])).toEqual([['花儿', 'x̞ʷwɐɻ˕˥']]);

    // Explicit split override splits merged erhua into two independent characters while keeping toggle metadata
    const huaSplit = reviewText('花儿', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      erhuaMode: 'unt',
      erhuaOverrides: { '花#0': false },
    });
    expect(huaSplit.map((r) => [r.word, r.ipa, r.erhua, r.erhuaSplitPart])).toEqual([
      ['花', 'xwa˥', false, 'base'],
      ['儿', 'ɚ˧˥', false, 'suffix'],
    ]);
    expect(huaSplit[0].erhuaMergedIpa).toBe('xwɐɚ˥');

    // Built-in non-erhua lexicon keeps independent-morpheme 儿 split by default (Simplified & Traditional)
    for (const nonErhua of ['女儿', '女兒', '婴儿', '幼兒', '孤儿', '健儿', '胎儿', '宠儿', '少儿', '新生儿', '安琪儿', '香奈儿']) {
      const rows = reviewText(nonErhua, 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' });
      expect(rows.map((r) => r.word).slice(-2), nonErhua).toEqual(Array.from(nonErhua).slice(-2));
      expect(rows.at(-1)?.erhua, nonErhua).toBe(false);
    }

    // Mid-word non-erhua contexts vs standalone erhua
    expect(reviewText('花儿乐队', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' }).map((r) => r.word))
      .toEqual(['花', '儿', '乐', '队']);
    expect(reviewText('托儿所', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' }).map((r) => r.word))
      .toEqual(['托', '儿', '所']);
    expect(reviewText('当托儿', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' }).map((r) => r.word))
      .toEqual(['当', '托儿']);

    // 儿-initial compound words stay split, while mustErhuaWords win boundary collisions
    expect(reviewText('普通话儿化', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' }).map((r) => r.word))
      .toEqual(['普', '通', '话', '儿', '化']);
    expect(reviewText('我的儿子', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' }).map((r) => r.word))
      .toEqual(['我', '的', '儿', '子']);
    expect(reviewText('这儿化了', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' }).map((r) => r.word))
      .toEqual(['这儿', '化', '了']);

    // User can still force-merge a non-erhua word via override
    const forcedMerge = reviewText('女儿', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      erhuaMode: 'unt',
      erhuaOverrides: { '女#0': true },
    });
    expect(forcedMerge.map((r) => [r.word, r.ipa, r.erhua])).toEqual([['女儿', 'nyɚ˨˩˦', true]]);

    // Unsupported UntPhesoca erhua combinations (er2/io/er1) never merge or emit pair keys
    for (const unsupported of ['二儿', '哟儿', '儿儿']) {
      const rows = reviewText(unsupported, 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' });
      expect(rows, unsupported).toHaveLength(2);
      expect(rows[0].erhuaPairKey, unsupported).toBeUndefined();
    }

    // Inline parenthetical pinyin override before 儿 combines cleanly with UntPhesoca erhua
    const kongEr = reviewText('空(kong4)儿', 'UntPhesoca宽', new Map(), new Map(), undefined, { erhuaMode: 'unt' });
    expect(kongEr.map((r) => [r.word, r.ipa, r.erhua])).toEqual([['空儿', 'kʰʊ̃˞˥˩', true]]);

    // Shared occurrence counters preserve per-occurrence overrides across split sentences
    const counters = new Map<string, number>();
    const s1 = reviewText('买花儿', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      erhuaMode: 'unt',
      erhuaOverrides: { '花#1': false },
      erhuaPairCounters: counters,
    });
    const s2 = reviewText('看花儿', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      erhuaMode: 'unt',
      erhuaOverrides: { '花#1': false },
      erhuaPairCounters: counters,
    });
    expect(s1.map((r) => r.word)).toEqual(['买', '花儿']);
    expect(s2.map((r) => r.word)).toEqual(['看', '花', '儿']);
  });
});
