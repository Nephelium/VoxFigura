/** On a static host, acquire isolation before mounting the editor so a reload cannot discard user input. */
export async function reloadForBrowserSynthesis(): Promise<boolean> {
  if (window.crossOriginIsolated || !window.isSecureContext || !('serviceWorker' in navigator)) return false;
  const workers = navigator.serviceWorker;
  const url = new URL(import.meta.env.BASE_URL + 'synthesis-isolation-sw.js', location.origin);
  const key = 'voxfigura.isolation-reload.' + url.pathname;
  const controlled = () => workers.controller?.scriptURL === url.href;
  let timeout: number | undefined;
  let listener: (() => void) | undefined;
  try {
    if (sessionStorage.getItem(key)) return false;
    const ready = new Promise<boolean>(resolve => {
      listener = () => { if (controlled()) resolve(true); };
      workers.addEventListener('controllerchange', listener);
      if (controlled()) resolve(true);
      else void workers.register(url).catch(() => resolve(false));
    });
    const acquired = await Promise.race([ready, new Promise<boolean>(resolve => {
      timeout = window.setTimeout(() => resolve(false), 6000);
    })]);
    if (!acquired) return false;
    sessionStorage.setItem(key, '1');
    location.reload();
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
    if (listener) workers.removeEventListener('controllerchange', listener);
  }
}
