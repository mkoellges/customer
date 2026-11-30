// The About window. Loaded on all six pages, the welcome page included, which is
// why it fetches /api/meta itself rather than relying on a page script: the
// welcome page has none.
//
// /api/meta touches no database, so this stays harmless there.

function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const ROWS = [
  ['Version', 'version'],
  ['Commit', 'commit'],
  ['Gebaut', 'buildDate'],
  ['Node', 'node'],
  ['Stage', 'stage'],
  ['Pod', 'hostname'],
];

let backdrop = null;
let opener = null;

function close() {
  if (!backdrop) return;
  backdrop.remove();
  backdrop = null;
  document.removeEventListener('keydown', onKey);
  if (opener) opener.focus();
}

function onKey(e) {
  if (e.key === 'Escape') close();
}

async function open(button) {
  if (backdrop) return;
  opener = button;

  let meta;
  try {
    const r = await fetch('/api/meta');
    if (!r.ok) throw new Error(`meta antwortete ${r.status}`);
    meta = await r.json();
  } catch (err) {
    // Better an honest row saying what went wrong than an empty window.
    meta = { version: 'unbekannt', commit: 'unbekannt', buildDate: 'unbekannt',
             node: 'unbekannt', stage: 'unbekannt', hostname: err.message };
  }

  const rows = ROWS.map(([label, key]) =>
    `<div class="about-k">${esc(label)}</div>`
    + `<div class="about-v">${esc(meta[key] ?? 'unbekannt')}</div>`).join('');

  backdrop = document.createElement('div');
  backdrop.className = 'about-backdrop';
  backdrop.innerHTML = `
    <div class="about-panel" role="dialog" aria-modal="true" aria-label="About Personally">
      <h2 class="about-title">Personally</h2>
      <div class="about-author">Autor <span>Manfred Köllges</span></div>
      <div class="about-grid">${rows}</div>
      <button class="act about-close" type="button">Schließen</button>
    </div>`;

  // A click on the backdrop closes; a click inside the panel must not.
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  backdrop.querySelector('.about-close').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  backdrop.querySelector('.about-close').focus();
}

// The button is drawn by nav.js, which finishes after this file has loaded, so
// binding happens on its signal as well as immediately. Binding twice is
// harmless: only one of the two calls finds the button.
function bindAbout() {
  const btn = document.querySelector('#about-open');
  if (btn) btn.addEventListener('click', (e) => open(e.currentTarget));
}
window.addEventListener('nav-bereit', bindAbout);
bindAbout();
