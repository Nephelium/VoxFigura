import { afterEach, describe, expect, it, vi } from 'vitest';
import { findMathSpans } from '@/editions/hackathon/explore-math';
import { runKanshanChatTurn, type KanshanExploreSnapshot } from '@/editions/hackathon/kanshan-ai';
import { buildSourcePronunciation, formatSourceIpaForSynthesis } from '@/editions/hackathon/source-pronunciation';
import {
  findSourceSounds,
  normalizeSourceIpa,
  readModelSounds,
  validIpa,
  type ZhihuHit,
} from '@/editions/hackathon/zhihu-content';
import {
  appendAuthor, parseAuthorEntries, rankZhihuAuthors, readZhihuPreferences, refreshAuthorEntries, storeZhihuPreferences,
} from '@/editions/hackathon/zhihu-author-preferences';
import { readZhihuAuthorIdentity, type ZhihuAuthorIdentity } from '@/editions/hackathon/zhihu-author-identity.mjs';
import { hasBlockedKeyword, readZhihuKeywords, splitZhihuEntries } from '@/editions/hackathon/zhihu-keyword-preferences.mjs';
import { ZHIHU_EXPLORE_KEYWORD_POOL } from '@/editions/hackathon/zhihu-keyword-pool.mjs';
import { EXPLORE_CASES, RANDOM_ZHIHU_KEYWORDS } from '@/editions/hackathon/cases';
import { createSearchJitterMap, rankAndDiversifyZhihuHits } from '@/editions/hackathon/zhihu-search-ranking';
import suan from '@/editions/hackathon/recordings/suan.json';
import swan from '@/editions/hackathon/recordings/swan.json';
import physicalSuan from '@/editions/hackathon/recordings/suan-physical.json';
import physicalSwan from '@/editions/hackathon/recordings/swan-physical.json';
import rest from '@/data/jd2-rest.json';

afterEach(() => vi.unstubAllGlobals());

describe('Explore recording tracks', () => {
  it.each([
    { name: '算', neural: suan, physical: physicalSuan, vowelSec: 0.4, neuralRestingSec: 0.64, physicalRestingSec: 0.64 },
    { name: 'swan', neural: swan, physical: physicalSwan, vowelSec: 0.54, neuralRestingSec: 1.04, physicalRestingSec: 0.9 },
  ])('keeps the $name recording clock and rest pose when switching algorithms', ({ neural, physical, vowelSec, neuralRestingSec, physicalRestingSec }) => {
    const { animation, acoustics } = physical;
    const indexAt = (sec: number) => Math.round(sec * animation.fps);
    expect(animation.frames.map(frame => frame.t)).toEqual(neural.animation.frames.map(frame => frame.t));
    expect(animation.part_sizes).toEqual(neural.animation.part_sizes);
    expect(acoustics.frames).toHaveLength(animation.frames.length);
    expect(acoustics.frames.every(frame => frame.transfer_db.length === acoustics.frequency_hz.length)).toBe(true);
    expect(animation.frames[indexAt(vowelSec)].pts).not.toEqual(neural.animation.frames[indexAt(vowelSec)].pts);
    expect(acoustics.frames[indexAt(vowelSec)].transfer_db).not.toEqual(neural.acoustics.frames[indexAt(vowelSec)].transfer_db);
    expect(animation.frames[indexAt(physicalRestingSec)].pts).toEqual(rest.animation.frames[0].pts);
    expect(neural.animation.frames[indexAt(neuralRestingSec)].pts).toEqual(rest.animation.frames[0].pts);
  });

  it('aligns static case poseA/poseB and prewarm swan frames with M33 Vox2Tract-Lite reconstruction', async () => {
    const { readFileSync } = await import('node:fs');
    const swanCase = EXPLORE_CASES.find(item => item.id === 'swan');
    expect(swanCase).toBeDefined();
    expect(swanCase!.poseA.LP).toBeGreaterThan(0.45);
    expect(swanCase!.poseB.JA).toBeLessThan(swanCase!.poseA.JA - 1.0);
    expect(swanCase!.poseB.TCY).toBeLessThan(swanCase!.poseA.TCY - 0.3);

    const prewarmSuan = JSON.parse(readFileSync('public/prewarm/suan_mandarin.json', 'utf8'));
    const prewarmSwan = JSON.parse(readFileSync('public/prewarm/swan_english.json', 'utf8'));
    expect(prewarmSuan.source_badge).toContain('Vox2Tract-Lite');
    expect(prewarmSwan.source_badge).toContain('Vox2Tract-Lite');
    expect(prewarmSuan.geometry_frames).toHaveLength(suan.animation.frames.length);
    expect(prewarmSwan.geometry_frames).toHaveLength(swan.animation.frames.length);
  });
});

describe('Explore annotations', () => {
  it('keeps complete bracketed and double-slash transcriptions with tone and stress', () => {
    const source = '对比 [t͡sʰ]、[swan⁵¹]、//ˈswɒn//、[1]。英语拼写 [swan]。';
    expect(findSourceSounds(source).map(sound => sound.ipa)).toEqual(['t͡sʰ', 'swan⁵¹', 'ˈswɒn', 'swan']);
    expect(readModelSounds(JSON.stringify([
      { quote: 'swɒn', ipa: 'swɒn' },
      { quote: '[swan]', ipa: '[swɒn]' },
      { quote: '//ˈswɒn//', ipa: '//ˈswɒn//' },
      { quote: '不存在', ipa: 'a' },
      { quote: '[1]', ipa: '1' },
    ]), source)).toEqual([{ quote: '[swan]', ipa: 'swɒn' }, { quote: '//ˈswɒn//', ipa: 'ˈswɒn' }]);
    const clip = buildSourcePronunciation('swan⁵¹.ˈswɒn', 'JD2', 'voice', 165);
    const [first, second] = clip.syllable_order.map(id => clip.syllables[id]);
    expect(first.ipa).toEqual(['s', 'w', 'a', 'n']);
    expect(first.tone_levels).toBe('51');
    expect(second.ipa).toEqual(['s', 'w', 'ɒ', 'n']);
    expect(first.end_smp).toBe(second.start_smp);
    expect(second.end_smp).toBe(clip.end_smp);
  });

  it('scales each phone in ŋ̊ars, including the trill, with reader speed', () => {
    const widths = [0.75, 1, 1.6].map(scale => {
      const clip = buildSourcePronunciation('ŋ̊ars', 'JD2', 'voice', 165, scale);
      const syllable = clip.syllables[clip.syllable_order[0]];
      expect(syllable.ipa).toContain('r');
      return syllable.segments.map(segment => segment.end_smp - segment.start_smp);
    });
    widths[1].forEach((normal, i) => {
      expect(widths[0][i]).toBeLessThan(normal);
      expect(widths[2][i]).toBeGreaterThan(normal);
    });
  });

  it('recognizes native LaTeX delimiters and Zhihu excerpts with their delimiters removed', () => {
    const tex = String.raw`R_{\text{glot}} \gg R_{\text{supra}}`;
    const spans = findMathSpans(String.raw`关键事实：${tex}。 \(x^2\) 成本 $20。 $$\frac{1}{2}$$`);
    expect(spans.map(({ tex, display }) => [tex, display])).toEqual([
      [tex, false], ['x^2', false], [String.raw`\frac{1}{2}`, true],
    ]);
  });

  it('recognizes Greek-script IPA symbols (θ, β, χ), small caps, and tone sandhi while skipping citation tags & uppercase acronyms', () => {
    expect(validIpa('θɪŋk')).toBe(true);
    expect(validIpa('aβa')).toBe(true);
    expect(validIpa('χa')).toBe(true);
    expect(validIpa('ᴀɪɴ')).toBe(true);
    expect(validIpa('J')).toBe(false);
    expect(validIpa('D')).toBe(false);
    expect(validIpa('M')).toBe(false);
    expect(validIpa('A')).toBe(false);
    expect(validIpa('C')).toBe(false);
    expect(validIpa('1a')).toBe(false);

    const prose = '英语齿擦音 [θ] 与 /θɪŋk/，西班牙语 [β]，德语 [χ]，参考 [PDF]、[API]、[F1]、[VOT]。';
    expect(findSourceSounds(prose).map(sound => sound.ipa)).toEqual(['θ', 'θɪŋk', 'β', 'χ']);

    const bibliography = [
      '[1]马重奇.海峡两岸闽南方言指示代词比较研究[J].闽台文化研究,2021(03):62-73.',
      '[4]郑艺芳.闽南方言与普通话名量词比较研究[D].山东大学,2016.',
      'Southern Hokkien: An Introduction <Volume One>[M].国立台湾大学出版中心:2014.',
      '[11]张淑敏.华语与闽南语差比句的句法表现[A].论文集[C].参考[EB/OL]与[1a]。',
    ].join('\n');
    expect(findSourceSounds(bibliography)).toEqual([]);

    const sandhiText = '闽南语漳浦话阳平调值为213，变调后类似阳去调33，如：时间 sî-kan /si²¹³-³³ kan⁵⁵/。';
    expect(findSourceSounds(sandhiText).map(sound => sound.ipa)).toEqual(['si²¹³-³³ kan⁵⁵']);
    expect(normalizeSourceIpa('si²¹³-³³ kan⁵⁵')).toBe('si³³ kan⁵⁵');
    const clip = buildSourcePronunciation('si²¹³-³³ kan⁵⁵', 'JD2', 'voice', 165);
    expect(clip.syllable_order).toHaveLength(2);
    expect(clip.syllables[clip.syllable_order[0]].tone_levels).toBe('33');
    expect(clip.syllables[clip.syllable_order[1]].tone_levels).toBe('55');

    expect(readModelSounds(JSON.stringify([{ quote: 'th', ipa: '[θ]' }]), '英语 th 发音')).toEqual([
      { quote: 'th', ipa: 'θ' },
    ]);
  });

  it('unifies Zhihu Explore IPA delimiter & pause behavior with Speech Synthesis (. = 0 ms, space = 0 ms, (.) = 80 ms, ,/|/(..) = 180 ms, ‖/(...) = 350 ms)', () => {
    expect(validIpa('pʰa, tʰa')).toBe(true);
    expect(validIpa('pʰa.ɕi')).toBe(true);
    expect(validIpa('pʰa tʰa')).toBe(true);

    // Tight dot and middle dot = 0 ms continuous syllable break (no hard disconnect)
    const tightDot = buildSourcePronunciation('pʰa.ɕi', 'JD2', 'voice', 165);
    expect(tightDot.syllable_order).toHaveLength(2);
    expect(tightDot.syllables.source_2.start_smp - tightDot.syllables.source_1.end_smp).toBe(0);

    const midDot = buildSourcePronunciation('pʰa · tʰa', 'JD2', 'voice', 165);
    expect(midDot.syllable_order).toHaveLength(2);
    expect(midDot.syllables.source_2.start_smp - midDot.syllables.source_1.end_smp).toBe(0);

    // Space = 0 ms continuous transition (no awkward mid-phrase hiccup)
    const spaced = buildSourcePronunciation('pʰa tʰa', 'JD2', 'voice', 165);
    expect(spaced.syllable_order).toHaveLength(2);
    expect(spaced.syllables.source_2.start_smp - spaced.syllables.source_1.end_smp).toBe(0);

    // extIPA short pause (.) = 80 ms
    const shortPause = buildSourcePronunciation('pʰa (.) tʰa', 'JD2', 'voice', 165);
    expect(shortPause.syllables.source_2.start_smp - shortPause.syllables.source_1.end_smp).toBe(Math.round(80 * 48));

    // Comma / minor break = 180 ms; IPA major break `‖` / extIPA `(...)` = 350 ms
    const comma = buildSourcePronunciation('pʰa, tʰa', 'JD2', 'voice', 165);
    expect(comma.syllables.source_2.start_smp - comma.syllables.source_1.end_smp).toBe(Math.round(180 * 48));

    const major = buildSourcePronunciation('pʰa ‖ tʰa', 'JD2', 'voice', 165);
    expect(major.syllables.source_2.start_smp - major.syllables.source_1.end_smp).toBe(Math.round(350 * 48));

    // Contiguous tone-marked narrow IPA splits automatically at 0 ms
    const toned = buildSourcePronunciation('kʰɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩', 'JD2', 'voice', 165);
    expect(toned.syllable_order).toHaveLength(4);
    expect(toned.syllables.source_2.start_smp - toned.syllables.source_1.end_smp).toBe(0);

    // Single non-vowel consonants pad cleanly to aCa for unified neural prosody synthesis,
    // while vowels, syllabic consonants, and multi-phone strings pass through verbatim.
    expect(formatSourceIpaForSynthesis('ŋ')).toBe('aŋa');
    expect(formatSourceIpaForSynthesis('pʰ')).toBe('apʰa');
    expect(formatSourceIpaForSynthesis('a')).toBe('a');
    expect(formatSourceIpaForSynthesis('sˤren')).toBe('sˤren');
    const padded = buildSourcePronunciation(formatSourceIpaForSynthesis('ŋ'), 'JD2', 'voice', 165);
    expect(padded.syllables.source_1.ipa).toEqual(['a', 'ŋ', 'a']);
    expect(padded.syllables.source_1.overrides.pressure.length).toBeGreaterThan(0);
    expect(padded.syllables.source_1.overrides.glottis[0]?.preset).toBe('modal');
  });

});

describe('Zhihu author preferences', () => {
  const hit = (id: string, author: string, authorIdentity?: ZhihuAuthorIdentity): ZhihuHit => ({
    id, author, authorIdentity, title: author, voteupCount: null, type: 'answer', origin: 'search', url: '', summary: '',
  });
  const avatar = 'v2-' + 'a'.repeat(32);
  const profile = 'https://www.zhihu.com/people/test-author';

  it('requires profile links for new entries and canonicalizes duplicates', () => {
    const { entries, invalid } = parseAuthorEntries(
      'Alice，乙；https://zhihu.com/people/test-author/answers?utm_source=test\n作者 = https://www.zhihu.com/people/test-author、https://www.zhihu.com.evil.test/people/spoof、https://www.zhihu.com/question/123',
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: '作者', profileUrl: profile });
    expect(invalid).toEqual(['Alice', '乙', 'https://www.zhihu.com.evil.test/people/spoof', 'https://www.zhihu.com/question/123']);
  });

  it('stably promotes preferred authors and gives blocking precedence', () => {
    const hits = ['普通甲', '乙', '普通丙', 'ＡＬＩＣＥ', '屏蔽乙'].map(author => hit(author, author));
    expect(rankZhihuAuthors(hits, {
      preferred: [{ name: 'alice' }, { name: '乙' }, { name: '屏蔽乙' }], blocked: [{ name: '屏蔽乙' }],
    }).map(item => item.author)).toEqual(['乙', 'ＡＬＩＣＥ', '普通甲', '普通丙']);
  });

  it('follows a stable account ID after a rename and excludes the old nickname’s new owner', () => {
    const entry = { name: '旧名', accountId: 'account-1', profileUrl: profile, avatarKey: avatar };
    const homonym = hit('1', '旧名', { name: '旧名', accountId: 'account-2', avatarKey: avatar });
    const renamed = hit('2', '新名', { name: '新名', accountId: 'account-1', profileUrl: 'https://www.zhihu.com/people/new-profile' });
    expect(rankZhihuAuthors([homonym, renamed], { preferred: [entry], blocked: [] }).map(item => item.id)).toEqual(['2', '1']);
    expect(rankZhihuAuthors([homonym, renamed], { preferred: [], blocked: [entry] }).map(item => item.id)).toEqual(['1']);
    expect(refreshAuthorEntries([entry], [renamed])[0]).toMatchObject({ name: '新名', profileUrl: renamed.authorIdentity?.profileUrl });
  });

  it('uses a profile or confirmed CDN avatar when the search payload has no account ID', () => {
    const previous = hit('1', '原昵称', readZhihuAuthorIdentity({
      AuthorName: '原昵称', AuthorProfileUrl: profile, AuthorAvatar: 'https://picx.zhimg.com/50/' + avatar + '_l.jpg?source=search',
    }));
    const renamed = hit('2', '新昵称', readZhihuAuthorIdentity({
      AuthorName: '新昵称', AuthorAvatar: 'https://pic1.zhimg.com/' + avatar + '_s.jpg',
    }));
    const blocked = refreshAuthorEntries(parseAuthorEntries('原昵称 = ' + profile).entries, [previous]);
    expect(blocked[0]).toMatchObject({ name: '原昵称', profileUrl: profile, avatarKey: avatar });
    expect(rankZhihuAuthors([renamed], { preferred: [], blocked })).toEqual([]);
    const linked = hit('3', '新昵称', { name: '新昵称', profileUrl: profile });
    expect(rankZhihuAuthors([linked], { preferred: [], blocked: [{ name: '', profileUrl: profile }] })).toEqual([]);
    expect(readZhihuAuthorIdentity({
      AuthorName: '知乎用户', AuthorAvatar: 'https://picx.zhimg.com/' + avatar + '.jpg',
    })).toEqual({ name: '' });
  });

  it('preserves nickname matching for legacy preferences', () => {
    const hits = [
      hit('1', '同名', { name: '同名', accountId: 'id-1', avatarKey: avatar }),
      { ...hit('2', '同名', { name: '同名', accountId: 'id-2', avatarKey: avatar }), voteupCount: 85 },
    ];
    const nickname = [{ name: '同名' }];
    expect(rankZhihuAuthors(hits, { preferred: [], blocked: nickname })).toEqual([]);
    expect(rankZhihuAuthors(hits, { preferred: nickname, blocked: [] })).toEqual([hits[1], hits[0]]);
    expect(appendAuthor(nickname, hits[0].authorIdentity!)).toHaveLength(2);
    expect(rankZhihuAuthors(hits, { preferred: [], blocked: [{ name: '旧名', avatarKey: avatar }] })).toEqual(hits);
  });

  it('loads old author lists and persists author identities and keywords together', () => {
    const data = new Map([['vocalcut.explore.author-preferences.v1', JSON.stringify({ preferred: ['旧名单'], blocked: [] })]]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key),
      setItem: (key: string, value: string) => data.set(key, value),
    });
    expect(readZhihuPreferences()).toMatchObject({ preferred: [{ name: '旧名单' }], keywords: { preferred: [], blocked: [] } });
    const next = {
      preferred: [], blocked: [{ name: '旧名', profileUrl: profile, avatarKey: avatar }],
      keywords: { preferred: ['古音'], blocked: ['营销'] },
    };
    expect(storeZhihuPreferences(next)).toBe(true);
    expect(readZhihuPreferences()).toMatchObject(next);
  });
});

describe('Zhihu keyword preferences', () => {
  it('deduplicates equivalent keywords and matches them inside a topic or excerpt', () => {
    const keywords = readZhihuKeywords(splitZhihuEntries('ＡＩ、ai，拼音；多语　语音\n多语 语音'));
    expect(keywords).toEqual(['ＡＩ', '拼音', '多语　语音']);
    expect(hasBlockedKeyword('多语  语音的比较', keywords)).toBe(true);
    expect(hasBlockedKeyword('试试看 AI 合成', keywords)).toBe(true);
    expect(hasBlockedKeyword('汉字的读音', keywords)).toBe(false);
  });
});

const snapshot: KanshanExploreSnapshot = {
  mode: 'single', compareLayout: 'side', overlayFocusSide: 'A',
  wordLabel: '算', ipaLabel: '[swan]', compareLabelB: '', compareIpaB: '', morphPct: 0,
  metricsA: null, metricsB: null, tractParams: null, glottisParams: null,
  activeZhihuTitle: '', activeZhihuUrl: '', activeZhihuExcerpt: '', activeProjectLyrics: '', activeProjectIpa: '',
};
const options = {
  history: [], userText: '查声道资料', apiKey: 'test', baseUrl: 'https://example.test', model: 'test',
  getSnapshot: () => snapshot, getZhihuHeaders: () => ({}), signal: new AbortController().signal,
};

describe('Kanshan tool results', () => {
  it('runs both textual DSML search calls and synthesizes a clean final reply', async () => {
    const requests: Record<string, any>[] = [];
    const dsml = [
      '< | | DSML | | calls>',
      ...['VTL', 'Tract2Vox-Lite'].flatMap(query => [
        '< | | DSML | | invoke name="search_project_knowledge">',
        `< | | DSML | | parameter name="query" string="true">${query}</ | | DSML | | parameter>`,
        '</ | | DSML | | invoke>',
      ]),
      '</ | | DSML | | calls>',
    ].join('\n');
    const queries: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/explore/repo-search')) {
        queries.push(new URL(url, 'https://example.test').searchParams.get('q')!);
        return Response.json({ ok: true, results: [{ path: 'docs/ARCHITECTURE.md', line: 1, snippet: 'VTL' }] });
      }
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ choices: [{ message: { content: requests.length === 1 ? dsml : '**VTL** 求解声道。' } }] });
    });
    expect((await runKanshanChatTurn(options)).reply).toBe('**VTL** 求解声道。');
    expect(queries).toEqual(['VTL', 'Tract2Vox-Lite']);
    expect(requests[1].tools).toBeUndefined();
    expect(requests[1].messages.at(-1).content).toContain('docs/ARCHITECTURE.md');
    expect(JSON.stringify(requests[1].messages)).not.toContain('DSML');
  });

  it('forwards structured tool results and the provider continuation together', async () => {
    const requests: Record<string, any>[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ choices: [{ message: requests.length === 1 ? {
        content: null, reasoning_content: 'opaque test continuation',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_explore_live_state', arguments: '{}' } }],
      } : { content: '最终答复' } }] });
    });
    const result = await runKanshanChatTurn(options);
    expect(result.reply).toBe('最终答复');
    expect(requests[1].messages.at(-2).reasoning_content).toBe('opaque test continuation');
    expect(requests[1].messages.at(-1).tool_call_id).toBe('call_1');
    expect(result.continuation.messages.map(message => message.role)).toEqual(['assistant', 'tool', 'assistant']);
  });

  it('applies user personal blocked author and keyword preferences inside Kanshan search_zhihu tool', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.startsWith('/api/zhihu/search')) {
        return Response.json({
          ok: true,
          source: 'zhihu-local-cli',
          items: [
            { Title: '屏蔽营销文章', Url: 'https://www.zhihu.com/question/1/answer/10', AuthorName: '普通甲', ContentText: '营销推广内容' },
            { Title: '被屏蔽答主回答', Url: 'https://www.zhihu.com/question/1/answer/11', AuthorName: '屏蔽乙', ContentText: '正常语音内容' },
            { Title: '正常语音学讨论', Url: 'https://www.zhihu.com/question/1/answer/12', AuthorName: '答主丙', ContentText: '讲解 [θ] 齿擦音' },
          ],
        });
      }
      if (requestsSeen === 0) {
        requestsSeen++;
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{ id: 'call_s', type: 'function', function: { name: 'search_zhihu', arguments: '{"query":"齿擦音"}' } }],
            },
          }],
        });
      }
      return Response.json({ choices: [{ message: { content: '仅保留正常讨论。' } }] });
    });
    let requestsSeen = 0;
    const capturedBodies: string[] = [];
    const origFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.body) capturedBodies.push(String(init.body));
      return origFetch(url, init);
    });
    const res = await runKanshanChatTurn({
      ...options,
      getPreferences: () => ({
        preferred: [],
        blocked: [{ name: '屏蔽乙' }],
        keywords: { preferred: [], blocked: ['营销'] },
      }),
    });
    expect(res.reply).toBe('仅保留正常讨论。');
    expect(capturedBodies[1]).toContain('正常语音学讨论');
    expect(capturedBodies[1]).not.toContain('屏蔽营销文章');
    expect(capturedBodies[1]).not.toContain('被屏蔽答主回答');
  });
});

describe('Zhihu shared keyword pool and gentle randomized search ranking', () => {
  const makeHit = (id: string, author: string, votes: number, title = id): ZhihuHit => ({
    id, title, author, authorIdentity: { name: author }, voteupCount: votes,
    type: 'answer', origin: 'search', url: `https://www.zhihu.com/question/1/answer/${id}`, summary: title,
  });

  it('keeps server and frontend keyword pools synchronized and deduplicated', () => {
    expect(RANDOM_ZHIHU_KEYWORDS).toEqual([...ZHIHU_EXPLORE_KEYWORD_POOL]);
    expect(new Set(ZHIHU_EXPLORE_KEYWORD_POOL).size).toBe(ZHIHU_EXPLORE_KEYWORD_POOL.length);
  });

  it('preserves preferred-first & blocked filtering while gently diversifying order per search', () => {
    const hits = [
      makeHit('1', '甲', 100, '核心回答 1'),
      makeHit('2', '乙', 90, '核心回答 2'),
      makeHit('3', '丙', 80, '屏蔽词营销'),
      makeHit('4', '推荐作者', 50, '推荐作者回答'),
      makeHit('5', '丁', 70, '核心回答 5'),
      makeHit('6', '屏蔽作者', 200, '屏蔽作者回答'),
    ];
    const prefs = {
      preferred: [{ name: '推荐作者' }],
      blocked: [{ name: '屏蔽作者' }],
      keywords: { preferred: [], blocked: ['营销'] },
    };

    let seed = 1337;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const map1 = createSearchJitterMap(hits, { rng });
    const ranked1 = rankAndDiversifyZhihuHits(hits, prefs, map1);
    expect(ranked1[0].id).toBe('4'); // Preferred author always stays on top
    expect(ranked1.map(h => h.id)).not.toContain('3'); // Blocked keyword excluded
    expect(ranked1.map(h => h.id)).not.toContain('6'); // Blocked author excluded
    // Stable for the same jitter map
    expect(rankAndDiversifyZhihuHits(hits, prefs, map1).map(h => h.id)).toEqual(ranked1.map(h => h.id));

    // Explicit re-shuffle with previousIds & preferences guarantees a different ordering even with filtering & preferred buckets
    const map2 = createSearchJitterMap(hits, { previousIds: ranked1.map(h => h.id), preferences: prefs, rng });
    const ranked2 = rankAndDiversifyZhihuHits(hits, prefs, map2);
    expect(ranked2[0].id).toBe('4');
    expect(ranked2.map(h => h.id)).not.toEqual(ranked1.map(h => h.id));
    expect(new Set(ranked2.map(h => h.id))).toEqual(new Set(ranked1.map(h => h.id)));

    // Verify variety across repeated searches
    const orders = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const m = createSearchJitterMap(hits, { rng });
      orders.add(rankAndDiversifyZhihuHits(hits, prefs, m).map(h => h.id).join(','));
    }
    expect(orders.size).toBeGreaterThan(1);
  });
});
