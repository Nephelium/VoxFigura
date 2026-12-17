import { currentLocale, t, withLocaleParam } from '@/i18n';

export interface WebMirrorSwitchInfo {
  currentKind: 'github' | 'server';
  currentLabel: string;
  targetKind: 'github' | 'server';
  targetLabel: string;
  targetUrl: string;
  statusLabel: string;
  compactStatusLabel: string;
  slowHint: string;
}

export const SERVER_WEB_APP_URL = 'https://www.phonetictoolbox.com/voxfigura/app/';
export const GITHUB_PAGES_APP_URL = 'https://nephelium.github.io/VoxFigura/app/';

export function isGitHubPagesHost(hostname?: string): boolean {
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).trim().toLowerCase();
  return host === 'nephelium.github.io' || host.endsWith('.github.io');
}

function decorateMirrorUrl(baseUrl: string): string {
  const loc = currentLocale.value;
  const hasExplicitLangParam =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('lang');
  return loc !== 'zh-CN' || hasExplicitLangParam ? withLocaleParam(baseUrl, loc) : baseUrl;
}

export function resolveAlternateWebMirror(hostname?: string): WebMirrorSwitchInfo {
  if (isGitHubPagesHost(hostname)) {
    return {
      currentKind: 'github',
      currentLabel: t('mirror.githubLabel'),
      targetKind: 'server',
      targetLabel: t('mirror.serverLabel'),
      targetUrl: decorateMirrorUrl(SERVER_WEB_APP_URL),
      statusLabel: t('mirror.toServerStatus'),
      compactStatusLabel: t('mirror.toServerCompact'),
      slowHint: t('mirror.toServerHint'),
    };
  }
  return {
    currentKind: 'server',
    currentLabel: t('mirror.serverLabel'),
    targetKind: 'github',
    targetLabel: t('mirror.githubLabel'),
    targetUrl: decorateMirrorUrl(GITHUB_PAGES_APP_URL),
    statusLabel: t('mirror.toGithubStatus'),
    compactStatusLabel: t('mirror.toGithubCompact'),
    slowHint: t('mirror.toGithubHint'),
  };
}
