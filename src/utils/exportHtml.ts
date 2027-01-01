import type { TournamentState } from '../types';

function escapeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function triggerHtmlDownload(htmlContent: string, filename: string) {
  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportFromCurrentStandaloneDocument(state: TournamentState): string {
  const clone = document.documentElement.cloneNode(true) as HTMLElement;
  const rootEl = clone.querySelector('#root');
  if (rootEl) {
    rootEl.innerHTML = '';
  }

  const existingStateScript = clone.querySelector('#kaai-embedded-state');
  if (existingStateScript) {
    existingStateScript.remove();
  }

  const snapshotId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const stateScript = document.createElement('script');
  stateScript.id = 'kaai-embedded-state';
  stateScript.textContent =
    `window.__KAAI_SNAPSHOT_ID__=${escapeJsonForInlineScript(snapshotId)};` +
    `window.__KAAI_INITIAL_STATE__=${escapeJsonForInlineScript(state)};`;

  const head = clone.querySelector('head');
  if (head) {
    head.appendChild(stateScript);
  } else {
    clone.insertBefore(stateScript, clone.firstChild);
  }

  return `<!doctype html>\n${clone.outerHTML}`;
}

export async function downloadStandaloneAppHtml(state: TournamentState): Promise<void> {
  const now = new Date();
  const dateStamp = now.toISOString().split('T')[0];
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const filename = `kaai-karate-tournament-${dateStamp}-${hh}${mm}.html`;

  const html = exportFromCurrentStandaloneDocument(state);
  triggerHtmlDownload(html, filename);
}
