import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');

function readRepo(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('Switching tracks preserves active playback across Studio views', () => {
  it('StudioArrangerView selectPart preserves active playback by default and scopes renderVoice lifetime to the playing part', () => {
    const src = readRepo('src/components/studio/StudioArrangerView.vue');

    const selectPartStart = src.indexOf('function selectPart(');
    expect(selectPartStart).toBeGreaterThan(-1);
    const selectPartBody = src.slice(selectPartStart, selectPartStart + 1600);

    // Track switch must only stop playback when explicitly requested (e.g. destructive delete/import)
    expect(selectPartBody).toContain('opts?: { stopPlayback?: boolean }');
    expect(selectPartBody).toContain('if (shouldStop) {');
    expect(selectPartBody).toContain('if (shouldStop || !playingNow) {');
    expect(selectPartBody).toContain('if (!preserveRange) {');

    // Clicking a track row in the track list calls selectPart(row.part) without stopPlayback
    expect(src).toContain('@click="selectPart(row.part)"');

    // Single-voice audition streaming must validate against the playing part, not reactive active.value
    const renderVoiceStart = src.indexOf('async function renderVoice(');
    expect(renderVoiceStart).toBeGreaterThan(-1);
    const renderVoiceHead = src.slice(renderVoiceStart, renderVoiceStart + 3200);
    expect(renderVoiceHead).toContain('const signature = renderSignature(part);');
    expect(renderVoiceHead).toContain('parts.value.includes(part) && signature === renderSignature(part)');
    expect(renderVoiceHead).toContain('voicePlaybackPartId.value = part.id;');

    // Reconstructed vocal stop button remains accessible after switching away from the reconstructed track
    expect(src).toContain("v-if=\"active.reconstructedRef || voicePlaybackSource === 'audio-reconstruct'\"");
  });

  it('StudioStageView chooseTrack and clip click selection do not stop playback until drag begins', () => {
    const src = readRepo('src/components/studio/StudioStageView.vue');

    const chooseTrackStart = src.indexOf('function chooseTrack(');
    expect(chooseTrackStart).toBeGreaterThan(-1);
    const chooseTrackBody = src.slice(chooseTrackStart, chooseTrackStart + 650);
    expect(chooseTrackBody).not.toContain('stopTransport()');

    const moveStart = src.indexOf('function startClipMove(');
    expect(moveStart).toBeGreaterThan(-1);
    const moveBeforeOnMove = src.slice(moveStart, src.indexOf('const onMove = (ev: PointerEvent)', moveStart));
    expect(moveBeforeOnMove).not.toContain('stopTransport()');

    const onMoveStart = src.indexOf('const onMove = (ev: PointerEvent)', moveStart);
    const onMoveHead = src.slice(onMoveStart, onMoveStart + 350);
    expect(onMoveHead).toContain('hasDragged = true;');
    expect(onMoveHead).toContain('stopTransport();');
  });

  it('StudioArrangerView supports opening .vcproj projects directly and restores saved v2 arrangements reliably', () => {
    const src = readRepo('src/components/studio/StudioArrangerView.vue');

    // Dedicated Open Project button + unified score/project input both accept .vcproj
    expect(src).toContain('accept=".vcproj,.json"');
    expect(src).toContain('accept=".vcproj,.mid,.midi,.vsqx,.svp"');
    expect(src).toContain("t('studio.arranger.ui.openProject')");
    expect(src).toContain('await openVcProjectFile(file)');

    // Exporting flushes pending debounced arrangement edits first
    const exportStart = src.indexOf('function openArrangerExport(');
    expect(exportStart).toBeGreaterThan(-1);
    const exportHead = src.slice(exportStart, exportStart + 180);
    expect(exportHead).toContain('flushProjectArrangementPersist();');

    // Restoring imported .vcproj locates any saved v2 arrangement key, cancels stale persistTimer, and prevents watcher clobber
    expect(src).toContain('function findProjectArrangementClipId()');
    const restoreStart = src.indexOf('function restoreImportedProject()');
    expect(restoreStart).toBeGreaterThan(-1);
    const restoreBody = src.slice(restoreStart, restoreStart + 1200);
    expect(restoreBody).toContain('window.clearTimeout(persistTimer)');
    expect(restoreBody).toContain('lastRestoredRevision = store.revision.value;');
    expect(restoreBody).toContain('knownExternalStamp = clipSignatureStamp(store.project.value.clips[id]);');
  });
});
