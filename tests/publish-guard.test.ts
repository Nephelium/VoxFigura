import { describe, expect, it } from 'vitest';

type Violation = { rule: string; message: string };
type GuardModule = {
  loadAllowlist: () => Record<string, unknown>;
  validateFileEntry: (
    relPath: string,
    sizeBytes: number | undefined,
    allowlist: Record<string, unknown>,
  ) => { ok: boolean; violations: Violation[] };
  scanTextForSecrets: (text: string, relPath: string) => Violation[];
  scanAddedLinesForLeaks: (addedLines: string[], relPath: string) => Violation[];
};

const guardUrl = new URL('../scripts/check-git-publish-guard.mjs', import.meta.url).href;
const guard = (await import(guardUrl)) as GuardModule;

describe('publish allowlist guard', () => {
  const allowlist = guard.loadAllowlist();

  it('rejects submission files, internal drafts, website dir, and blocked extensions', () => {
    const blockedPaths = [
      'docs/submission/VoxFigura-产品说明计划书.pdf',
      'docs/submission/VoxFigura-产品说明计划书.docx',
      'docs/submission/演示视频录制分镜清单.md',
      'docs/random-draft.md',
      'docs/screenshots/notes.md',
      'docs/specs/ui-preview.html',
      'docs/OPEN_QUESTIONS.md',
      'website/web-locations.conf',
      'website/media/hd/raw.wav',
      'website/index-v1-backup.html',
      'AGENTS.md',
      '.env.local',
      'foo/bar.pdf',
      'foo/bar.docx',
      'foo/demo.mp4',
      'engine/model_bundle/speakers/private.spk.json',
      'recordings/private-take.wav',
      'src/components/phonetic-card/recordings/private-take.wav',
      'src/editions/hackathon/recordings/private-take.wav',
    ];

    for (const p of blockedPaths) {
      const res = guard.validateFileEntry(p, 1024, allowlist);
      expect(res.ok, `${p} should be blocked`).toBe(false);
    }
  });

  it('rejects unallowlisted files over 2 MiB and accepts allowlisted large files', () => {
    const tooBig = guard.validateFileEntry('src/data/unexpected-blob.json', 3 * 1024 * 1024, allowlist);
    expect(tooBig.ok).toBe(false);
    expect(tooBig.violations.some((v) => v.rule === 'max_file_bytes')).toBe(true);

    const allowlistedBig = guard.validateFileEntry(
      'assets/web-synthesis/Tract2Vox-Lite.onnx',
      29 * 1024 * 1024,
      allowlist,
    );
    expect(allowlistedBig.ok).toBe(true);
  });

  it('accepts allowlisted public docs, screenshots, source files, and dictionary archives', () => {
    const validPaths = [
      'docs/ARCHITECTURE.md',
      'docs/specs/02-ui-spec.md',
      'docs/media/screenshots/01-home.webp',
      'docs/media/continuum-neural-demo.mp4',
      'src/main.ts',
      'public/vocal-tract/assets/ja-accent-v1/0.tsv.gz',
      'engine/reference_library/recordings/main-T001.wav',
      '.env.example',
      'website/index.html',
      'website/editions/figura-site.js',
    ];

    for (const p of validPaths) {
      const res = guard.validateFileEntry(p, 1024, allowlist);
      expect(res.ok, `${p} should pass: ${JSON.stringify(res.violations)}`).toBe(true);
    }
  });

  it('detects synthetic secrets and machine-local user paths in content scans', () => {
    const fakeSecret = 'sk-' + 'a'.repeat(24);
    const secretHits = guard.scanTextForSecrets(`const k = "${fakeSecret}";`, 'src/example.ts');
    expect(secretHits.some((h) => h.rule === 'api_token')).toBe(true);

    const fakeLocalPath = ['C:', 'Users', 'demo', 'project', 'file.txt'].join('\\');
    const leakHits = guard.scanAddedLinesForLeaks([`const p = "${fakeLocalPath}";`], 'src/example.ts');
    expect(leakHits.some((h) => h.rule === 'local_machine_path')).toBe(true);
  });
});
