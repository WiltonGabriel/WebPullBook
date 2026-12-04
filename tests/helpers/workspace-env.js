import fs from 'node:fs';
import { installDomGlobals } from './dom-env.js';

export const WORKSPACE_HTML_URL = new URL('../../src/workspace/workspace.html', import.meta.url);
export const MANIFEST_JSON_URL = new URL('../../manifest.json', import.meta.url);

export function registerWorkspaceTestHooks(beforeEach, afterEach) {
  let restoreDom;
  let prevLocalStorage;
  let prevChrome;
  let prevWindow;

  beforeEach(() => {
    restoreDom = installDomGlobals();
    prevLocalStorage = globalThis.localStorage;
    prevChrome = globalThis.chrome;
    prevWindow = globalThis.window;
  });

  afterEach(() => {
    globalThis.localStorage = prevLocalStorage;
    globalThis.chrome = prevChrome;
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
    restoreDom();
  });
}

export function mountRealWorkspaceBody() {
  const html = fs.readFileSync(WORKSPACE_HTML_URL, 'utf8');
  const match = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  globalThis.document.body.innerHTML = match ? match[1] : html;
}
