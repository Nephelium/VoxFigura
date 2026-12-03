// Row-major order on the GPT Image sheets. Each atlas has an accent mask
// in its upper half and the corresponding dense-ink mask in its lower half.
export const surfaceArtworkRows = [
  ['home', 'assistant', 'main', 'ipa', 'm27', 'mixer', 'continuum'],
  ['dialect', 'arranger', 'studio', 'dock-toggle', 'history-undo', 'history-redo', 'quick-appearance'],
  ['fullscreen', 'settings', 'help', 'card-studio', 'ai-assistant', 'getting-started', 'user-guide'],
  ['technical-report', 'check-updates', 'about', 'sun', 'moon', 'github', 'appearance'],
  ['layout', 'engine', 'shortcuts', 'credits', 'research', 'stage', 'projectio'],
  ['storage', 'workspace-background', 'acknowledgments', 'phonetics-group', 'experiment-group', 'production-group', 'recent-tools'],
  ['model-matrix', 'card', 'volume', 'headphones', 'metronome', 'play', 'stop'],
] as const;

const cells = new Map<string, Record<string, string>>();
surfaceArtworkRows.forEach((row, y) => row.forEach((key, x) => {
  cells.set(key, {
    '--glyph-x': `${100 * x / 6}%`,
    '--glyph-tone-y': `${100 * y / 13}%`,
    '--glyph-ink-y': `${100 * (y + 7) / 13}%`,
  });
}));

export function artworkCell(key: string) {
  return cells.get(key);
}

// Native IconSvg names with the same meaning as a painted cell.
export const controlArtwork: Readonly<Record<string, string>> = {
  home: 'home', waveform: 'main', fullscreen: 'fullscreen', undo: 'history-undo', redo: 'history-redo',
  settings: 'settings', sun: 'sun', moon: 'moon', info: 'about', help: 'help', github: 'github',
  book: 'user-guide', layout: 'layout', 'hard-drive': 'storage', image: 'workspace-background',
  cpu: 'engine', palette: 'quick-appearance', sliders: 'mixer', volume: 'volume',
  play: 'play', stop: 'stop', ipa: 'ipa', reconstruct: 'm27', piano: 'arranger', dialect: 'dialect',
};
