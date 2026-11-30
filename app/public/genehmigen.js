// Open requests with two buttons each. Deliberately not built on app.js: this is
// not a maintenance grid. There is no form, the only actions are two decisions,
// and rows leave the list once decided.

const datum = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
});
const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function melde(kind, text) {
  const box = document.querySelector('#notice');
  box.className = `notice ${kind}`;
  box.textContent = text;
  box.hidden = false;
  box.scrollIntoView({ block: 'nearest' });
  if (kind === 'ok') setTimeout(() => { box.hidden = true; }, 2500);
}

async function call(url, options) {
  const r = await fetch(url, options);
  if (r.status === 204) return null;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Fehler ${r.status}`);
  return body;
}

async function zeichne() {
  const m = await call('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${esc(m.stage)}</span> · `
    + `Node <span class="node">${esc(m.hostname)}</span>`;

  const offen = await call('/api/urlaub/offen');
  if (offen.length === 0) {
    document.querySelector('#offen').innerHTML =
      '<tbody><tr><td>Keine offenen Anträge.</td></tr></tbody>';
    return;
  }

  const zeilen = offen.map((r) => {
    const rest = r.rest_danach === null ? 'kein Anspruch' : `${r.rest_danach} Tage`;
    const warnung = r.rest_danach !== null && r.rest_danach < 0
      ? ' <span class="c-warn-text">überzieht</span>' : '';
    return `<tr>
      <td>${esc(r.name)}, ${esc(r.vorname)}</td>
      <td>${esc(r.abteilung)}</td>
      <td>${datum.format(utc(r.von))}</td>
      <td>${datum.format(utc(r.bis))}</td>
      <td class="num">${esc(r.werktage)}</td>
      <td class="num">${esc(rest)}${warnung}</td>
      <td><button class="row-act" data-ja="${esc(r.urlaub_id)}">genehmigen</button></td>
      <td><button class="row-act" data-nein="${esc(r.urlaub_id)}">ablehnen</button></td>
    </tr>`;
  }).join('');

  document.querySelector('#offen').innerHTML = `
    <thead><tr>
      <th>Name</th><th>Abteilung</th><th>Von</th><th>Bis</th>
      <th class="num">Werktage</th><th class="num">Rest danach</th><th></th><th></th>
    </tr></thead>
    <tbody>${zeilen}</tbody>`;
}

document.querySelector('#offen').addEventListener('click', async (e) => {
  const ja = e.target.dataset.ja;
  const nein = e.target.dataset.nein;
  const id = ja ?? nein;
  if (!id) return;
  // Both buttons in the row go dead the moment the request is sent, so a fast
  // double click cannot fire the decision twice before the redraw removes the
  // row. The redraw replaces them on success; on failure it does not happen,
  // so they are re-enabled by hand.
  const zeile = e.target.closest('tr');
  const knoepfe = zeile.querySelectorAll('button');
  knoepfe.forEach((b) => { b.disabled = true; });
  try {
    await call(`/api/urlaub/${id}/entscheidung`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: ja ? 'genehmigt' : 'abgelehnt' }),
    });
    melde('ok', ja ? 'Genehmigt.' : 'Abgelehnt.');
    await zeichne();
  } catch (err) {
    melde('error', err.message);
    knoepfe.forEach((b) => { b.disabled = false; });
  }
});

zeichne().catch((err) => melde('error', err.message));
