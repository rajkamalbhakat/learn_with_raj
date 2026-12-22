// ============================================================
//  Learn with Raj — app.js
//  Installing the site as an app on Android and iPhone
// ============================================================

const ua = navigator.userAgent;
// iPads say they are Macs, but no Mac has a touch screen
export const isApple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid      = /Android/.test(ua);
// Pages opened inside apps such as Instagram cannot be installed
const insideOtherApp = /FBAN|FBAV|Instagram|LinkedInApp|Snapchat|; wv\)/.test(ua);
export const isInstalled = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

navigator.serviceWorker?.register('/sw.js', { updateViaCache: 'none' }).catch(console.error);

// ── INSTALL HINT ──────────────────────────────────────────────
const hint = document.getElementById('install-hint');
let installPrompt = null; // Chrome's own install window, when Chrome allows it

function showHint() {
  hint.hidden = isInstalled || !(isApple || isAndroid) || localStorage.getItem('installHint') === 'closed';
}
function closeHint() {
  localStorage.setItem('installHint', 'closed');
  hint.hidden = true;
}

addEventListener('beforeinstallprompt', e => {
  if (isAndroid) e.preventDefault(); // our own hint asks instead
  installPrompt = e;
});
addEventListener('appinstalled', closeHint);

async function install() {
  if (installPrompt) {
    const prompt  = installPrompt;
    installPrompt = null; // it works only once
    prompt.prompt();
    if ((await prompt.userChoice).outcome === 'accepted') closeHint();
    return;
  }
  showSteps();
}

function showSteps() {
  const share = '<svg class="step-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3m-4 4 4-4 4 4M8 10H5v11h14V10h-3"/></svg>';
  const apple = `
    <h3>iPhone and iPad</h3>
    <ol class="steps">
      <li>Open <b>${location.host}</b> in Safari.</li>
      <li>Tap <b>Share</b> ${share}. If you don't see it, tap the menu button next to the address first.</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
      <li>If you see <b>Open as Web App</b>, keep it on. Then tap <b>Add</b>.</li>
    </ol>`;
  const android = `
    <h3>Android</h3>
    <ol class="steps">
      <li>Open <b>${location.host}</b> in Chrome.</li>
      <li>Tap the <b>⋮</b> menu at the top right.</li>
      <li>Tap <b>Install app</b> or <b>Add to Home screen</b>, then <b>Install</b>.</li>
    </ol>`;
  document.getElementById('modal-body').innerHTML = `
    <div class="modal-title">Get the app</div>
    <div class="modal-sub">It is free and needs no app store.${insideOtherApp ? ' You are inside another app now, so open the site in your browser first.' : ''}</div>
    ${isApple ? apple : isAndroid ? android : android + apple}
    <p class="steps-end">Then open it from its icon. You may need to log in once more there.</p>`;
  document.getElementById('auth-modal').classList.add('open');
}

document.querySelectorAll('.install-btn').forEach(b => {
  b.hidden = isInstalled;
  b.addEventListener('click', install);
});
document.getElementById('install-close').addEventListener('click', closeHint);
showHint();

// ── NEW VERSIONS ──────────────────────────────────────────────
// A phone can keep an installed app open for days, and an iPhone app has no refresh button. So when
// someone comes back to it, compare the site's files with the ones this page started with.
const CHECK_EVERY = 10 * 60_000;

async function siteVersion() {
  const files = performance.getEntriesByType('resource').map(r => new URL(r.name))
    .filter(u => u.origin === location.origin && /\.(js|css)$/.test(u.pathname) && u.pathname !== '/sw.js').map(u => u.pathname);
  const tags = await Promise.all([...new Set(['/', ...files])].sort().map(async path => {
    const res = await fetch(path, { method: 'HEAD', cache: 'no-store' });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return `${path} ${res.headers.get('etag')}`;
  }));
  return tags.join('\n');
}

if (isInstalled) {
  let started   = null;
  let lastCheck = Date.now();
  const remember = () => siteVersion().then(v => { started = v; }).catch(() => {});
  if (document.readyState === 'complete') remember(); else addEventListener('load', remember);

  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || Date.now() - lastCheck < CHECK_EVERY) return;
    lastCheck = Date.now();
    if (!started) return remember();
    try {
      // Ask first: a reload would lose a half-written note
      if (await siteVersion() !== started) document.getElementById('update-bar').hidden = false;
    } catch { /* offline: the next return checks again */ }
  });
  document.getElementById('update-btn').addEventListener('click', () => location.reload());
}
