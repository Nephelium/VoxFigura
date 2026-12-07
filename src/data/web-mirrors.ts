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

export function resolveAlternateWebMirror(hostname?: string): WebMirrorSwitchInfo {
  if (isGitHubPagesHost(hostname)) {
    return {
      currentKind: 'github',
      currentLabel: 'GitHub Pages 镜像',
      targetKind: 'server',
      targetLabel: '国内服务器版',
      targetUrl: SERVER_WEB_APP_URL,
      statusLabel: '网速慢？切国内服务器版',
      compactStatusLabel: '切国内版',
      slowHint: '当前为 GitHub Pages 镜像，若访问或拉取模型较慢，请切换到国内服务器版（同时支持知乎登录）。',
    };
  }
  return {
    currentKind: 'server',
    currentLabel: '国内服务器版',
    targetKind: 'github',
    targetLabel: 'GitHub Pages 镜像',
    targetUrl: GITHUB_PAGES_APP_URL,
    statusLabel: '网速慢？切 GitHub 镜像',
    compactStatusLabel: '切 GitHub 端',
    slowHint: '当前为国内服务器版，若访问或拉取模型较慢，请切换到 GitHub Pages 镜像。',
  };
}
