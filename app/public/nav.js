// Draws the menu from nav-tree.js, filtered by who is logged in, and puts the
// current user and a logout button next to it.
//
// A module, not a plain script, because it imports the tree the server also
// imports. That is the whole reason there is only one copy of the rules.
import { NAV } from './nav-tree.js';

function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const darf = (eintrag, rolle) => !eintrag.rolle || eintrag.rolle === rolle;

// The file name of the page being viewed, so the right entry can be marked.
const aktuell = () => window.location.pathname.split('/').pop() || 'index.html';

function baum(rolle) {
  const hier = aktuell();
  const teile = [];

  for (const eintrag of NAV) {
    if (!darf(eintrag, rolle)) continue;

    if (eintrag.href) {
      const aktiv = eintrag.href === hier ? ' aktiv' : '';
      teile.push(`<li class="nav-blatt"><a class="nav-link${aktiv}" href="${esc(eintrag.href)}">${esc(eintrag.label)}</a></li>`);
      continue;
    }

    // A group whose children are all hidden is not drawn at all, rather than
    // drawn empty.
    const kinder = (eintrag.kinder ?? []).filter((k) => darf(k, rolle));
    if (kinder.length === 0) continue;

    // The group holding the current page is marked, not opened. Picking an
    // entry should put the menu away again, and a group that reopens itself on
    // the next page hangs over the very page you just asked for. Marking the
    // summary keeps the orientation the open group used to provide.
    const hierDrin = kinder.some((k) => k.href === hier);
    const liste = kinder.map((k) => {
      const aktiv = k.href === hier ? ' aktiv' : '';
      return `<li><a class="nav-link${aktiv}" href="${esc(k.href)}">${esc(k.label)}</a></li>`;
    }).join('');

    teile.push(`<li class="nav-gruppe">
      <details>
        <summary class="${hierDrin ? 'hier' : ''}">${esc(eintrag.label)}</summary>
        <ul>${liste}</ul>
      </details>
    </li>`);
  }

  return `<ul class="nav-baum">${teile.join('')}</ul>`;
}

async function boot() {
  const nav = document.querySelector('#nav');
  try {
    const r = await fetch('/api/me');
    // The page guard means this should not happen, but a cookie can expire between
    // the page loading and this call.
    if (!r.ok) { window.location.href = 'login.html'; return; }
    const ich = await r.json();

    const wer = ich.vorname ? `${ich.vorname} ${ich.name}` : ich.login;
    nav.innerHTML = `
      <img class="logo" src="logo.png" alt="">
      ${baum(ich.rolle)}
      <div class="nav-wer">
        <span class="wer-name">${esc(wer)}</span>
        <button class="about-nav" id="about-open" type="button">About</button>
        <button class="about-nav" id="abmelden" type="button">Abmelden</button>
      </div>`;

    document.querySelector('#abmelden').addEventListener('click', async () => {
      await fetch('/api/logout', { method: 'POST' });
      window.location.href = 'login.html';
    });

    // about.js binds to #about-open on load, and this button did not exist then.
    window.dispatchEvent(new CustomEvent('nav-bereit'));
  } catch {
    // fetch() rejects rather than resolving on a network blip, a pod restart
    // mid-request or a TLS error, none of which is the !r.ok branch above.
    // Left uncaught, #nav stays empty and nav-bereit never fires, so the page
    // sits there with no menu, no message and no way back except the URL bar.
    // No About button is drawn here, so nav-bereit stays undispatched too:
    // about.js would have nothing to bind to.
    nav.innerHTML = `
      <img class="logo" src="logo.png" alt="">
      <div class="nav-wer">
        <span class="nav-fehler">Navigation konnte nicht geladen werden.</span>
        <button class="about-nav" id="nav-neu-laden" type="button">Neu laden</button>
      </div>`;
    document.querySelector('#nav-neu-laden').addEventListener('click', () => window.location.reload());
  }
}

boot();
