// One table and one form, driven by a description of the resource. The
// maintenance pages differ only in which entries of RESOURCES they select, so
// this logic exists once instead of once per page.
//
// A page names its resources in window.RESOURCE, either as one name or as a
// list. Each one is mounted into its own <section class="resource">, so a page
// can edit two tables without the two fighting over the same element ids.

const RESOURCES = {
  personal: {
    title: 'Mitarbeiter',
    endpoint: '/api/personal',
    id: 'pers_id',
    columns: [
      { key: 'pers_id', label: 'ID', num: true },
      { key: 'name', label: 'Name' },
      { key: 'vorname', label: 'Vorname' },
      { key: 'strasse', label: 'Straße' },
      { key: 'plz', label: 'PLZ' },
      { key: 'ort', label: 'Ort' },
      { key: 'job', label: 'Position' },
      { key: 'abteilung', label: 'Abteilung' },
      { key: 'gehalt_eur_monat', label: 'Monat €', num: true, money: true },
      { key: 'monate', label: 'Monate', num: true },
      { key: 'gehalt_eur_jahr', label: 'Jahr €', num: true, money: true },
    ],
    fields: [
      { key: 'name', label: 'Name' },
      { key: 'vorname', label: 'Vorname' },
      { key: 'strasse', label: 'Straße' },
      { key: 'plz', label: 'PLZ' },
      { key: 'ort', label: 'Ort' },
      { key: 'job_id', label: 'Position', options: { from: '/api/job', value: 'job_id', text: 'bezeichnung' } },
      { key: 'abteilung_id', label: 'Abteilung', options: { from: '/api/abteilung', value: 'abt_id', text: 'bezeichnung' } },
      { key: 'gehalt_eur_monat', label: 'Gehalt € / Monat', type: 'number', step: '0.01' },
      { key: 'monate', label: 'Monate (12-14)', type: 'number', min: '12', max: '14' },
    ],
  },
  job: {
    title: 'Positionen',
    endpoint: '/api/job',
    id: 'job_id',
    columns: [
      { key: 'job_id', label: 'ID', num: true },
      { key: 'bezeichnung', label: 'Bezeichnung' },
      { key: 'ebene', label: 'Ebene', num: true },
      { key: 'min_eur_monat', label: 'Band von €', num: true, money: true },
      { key: 'max_eur_monat', label: 'Band bis €', num: true, money: true },
      { key: 'mitarbeiter', label: 'Mitarbeiter', num: true },
    ],
    fields: [
      { key: 'bezeichnung', label: 'Bezeichnung' },
      { key: 'ebene', label: 'Ebene (1-4)', type: 'number', min: '1', max: '4' },
      { key: 'min_eur_monat', label: 'Band von € / Monat', type: 'number', step: '0.01' },
      { key: 'max_eur_monat', label: 'Band bis € / Monat', type: 'number', step: '0.01' },
    ],
  },
  abteilung: {
    title: 'Abteilungen',
    endpoint: '/api/abteilung',
    id: 'abt_id',
    columns: [
      { key: 'abt_id', label: 'ID', num: true },
      { key: 'bezeichnung', label: 'Bezeichnung' },
      { key: 'standort', label: 'Standort' },
      { key: 'mitarbeiter', label: 'Mitarbeiter', num: true },
    ],
    fields: [
      { key: 'bezeichnung', label: 'Bezeichnung' },
      { key: 'standort', label: 'Standort' },
    ],
  },
  urlaubsanspruch: {
    title: 'Urlaub',
    endpoint: '/api/urlaubsanspruch',
    id: 'anspruch_id',
    columns: [
      { key: 'anspruch_id', label: 'ID', num: true },
      { key: 'name', label: 'Name' },
      { key: 'vorname', label: 'Vorname' },
      { key: 'abteilung', label: 'Abteilung' },
      { key: 'jahr', label: 'Jahr', num: true },
      { key: 'tage_anspruch', label: 'Anspruch', num: true },
      { key: 'tage_uebertrag', label: 'Übertrag', num: true },
      { key: 'verbraucht', label: 'Verbraucht', num: true },
      // The number the person filling this form is aiming at. Making them open
      // the report page to see it would be a poor dialog.
      { key: 'rest', label: 'Rest', num: true },
    ],
    fields: [
      { key: 'pers_id', label: 'Mitarbeiter', options: { from: '/api/personal', value: 'pers_id', text: 'name' } },
      { key: 'jahr', label: 'Jahr', type: 'number', min: '2000', max: '2100' },
      { key: 'tage_anspruch', label: 'Urlaubstage', type: 'number', min: '0', max: '60' },
      { key: 'tage_uebertrag', label: 'Übertrag aus Vorjahr', type: 'number', min: '0', max: '30' },
    ],
    // Setting an allowance is the administrator's job, so for everybody else
    // this block is a read-out, not a form.
    fuerBenutzer: { nurLesen: true, spaltenOhne: ['name', 'vorname', 'abteilung'] },
  },
  urlaub: {
    title: 'Urlaub',
    endpoint: '/api/urlaub',
    id: 'urlaub_id',
    columns: [
      { key: 'urlaub_id', label: 'ID', num: true },
      { key: 'name', label: 'Name' },
      { key: 'vorname', label: 'Vorname' },
      { key: 'abteilung', label: 'Abteilung' },
      { key: 'von', label: 'Von' },
      { key: 'bis', label: 'Bis' },
      { key: 'werktage', label: 'Werktage', num: true },
      { key: 'status', label: 'Status' },
    ],
    fields: [
      { key: 'pers_id', label: 'Mitarbeiter', options: { from: '/api/personal', value: 'pers_id', text: 'name' } },
      { key: 'von', label: 'Von', type: 'date' },
      { key: 'bis', label: 'Bis', type: 'date' },
      { key: 'status', label: 'Status', options: { values: ['geplant', 'genehmigt', 'genommen', 'abgelehnt'] } },
    ],
    // A normal account plans only for itself, and everything it touches comes
    // back geplant, so neither field has a decision left to make. Showing them
    // would be showing two controls that cannot change the outcome.
    fuerBenutzer: {
      felderOhne: ['pers_id', 'status'],
      spaltenOhne: ['name', 'vorname', 'abteilung'],
    },
  },
};

const euro = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});

// Every fetch goes through here, so an error message from the API is shown
// instead of vanishing into the console.
async function call(url, options) {
  const r = await fetch(url, options);
  if (r.status === 204) return null;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Fehler ${r.status}`);
  return body;
}

// User supplied text goes through here before it reaches innerHTML. Without it
// a department called <script> would run.
function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// One notice box per page, shared by every mounted block. Two boxes competing
// for the same corner of the screen would be worse than one that occasionally
// reports on the other block.
function show(kind, text) {
  const box = document.querySelector('#notice');
  box.className = `notice ${kind}`;
  box.textContent = text;
  box.hidden = false;
  // "ändern" scrolls the resource section to the top, which can push this box
  // above the viewport on a long table. 'nearest' brings it back into view
  // without moving anything when it is already visible.
  box.scrollIntoView({ block: 'nearest' });
  if (kind === 'ok') setTimeout(() => { box.hidden = true; }, 2500);
}

async function renderMeta() {
  const m = await call('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${esc(m.stage)}</span> · `
    + `Node <span class="node">${esc(m.hostname)}</span>`;
}

function cell(row, col) {
  const v = row[col.key];
  if (v === null || v === undefined) return '';
  return esc(col.money ? euro.format(v) : v);
}

// Everything a single block needs lives in here. The editing state used to sit
// in module variables, which worked only as long as a page had one table.
//
// onChange is called after every save and delete. On a page with two blocks it
// reloads both, because saving an entitlement changes the balance the other
// block shows and the other way round.
//
// ich is who is looking, fetched once in boot and handed down so both blocks
// on a page agree on it.
async function mount(root, res, onChange, ich) {
  let editingId = null;
  let rows = [];

  // The description is shared by both roles; this narrows the copy this mount
  // works from, so nothing below has to keep asking who is looking.
  const eng = ich.rolle !== 'admin' ? (res.fuerBenutzer ?? {}) : {};
  const felder = res.fields.filter((f) => !(eng.felderOhne ?? []).includes(f.key));
  const spalten = res.columns.filter((c) => !(eng.spaltenOhne ?? []).includes(c.key));
  const nurLesen = Boolean(eng.nurLesen);

  const form = root.querySelector('form.edit');
  const grid = root.querySelector('table.grid');
  const mode = root.querySelector('.mode');

  async function renderTable() {
    rows = await call(res.endpoint);
    const head = spalten
      .map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('');
    const body = rows.map((row) => `
      <tr>
        ${spalten.map((c) => `<td class="${c.num ? 'num' : ''}">${cell(row, c)}</td>`).join('')}
        ${nurLesen ? '' : `<td><button class="row-act" data-edit="${esc(row[res.id])}">ändern</button></td>
        <td><button class="row-act" data-del="${esc(row[res.id])}">löschen</button></td>`}
      </tr>`).join('');
    grid.innerHTML =
      `<thead><tr>${head}${nurLesen ? '' : '<th></th><th></th>'}</tr></thead><tbody>${body}</tbody>`;
  }

  async function renderForm() {
    // A read-only block keeps its table but loses the form and the mode
    // heading: there is nothing here the person could change.
    if (nurLesen) {
      form.hidden = true;
      mode.hidden = true;
      return;
    }
    const parts = [];
    for (const f of felder) {
      if (f.options?.from) {
        const opts = await call(f.options.from);
        const list = opts.map((o) =>
          `<option value="${esc(o[f.options.value])}">${esc(o[f.options.text])}</option>`).join('');
        parts.push(`<label>${esc(f.label)}<select name="${f.key}">${list}</select></label>`);
      } else if (f.options?.values) {
        // A fixed list, for columns whose values are a CHECK constraint rather
        // than another table.
        const list = f.options.values.map((v) =>
          `<option value="${esc(v)}">${esc(v)}</option>`).join('');
        parts.push(`<label>${esc(f.label)}<select name="${f.key}">${list}</select></label>`);
      } else {
        const attrs = [
          `name="${f.key}"`,
          `type="${f.type ?? 'text'}"`,
          f.step ? `step="${f.step}"` : '',
          f.min ? `min="${f.min}"` : '',
          f.max ? `max="${f.max}"` : '',
        ].filter(Boolean).join(' ');
        parts.push(`<label>${esc(f.label)}<input ${attrs} required></label>`);
      }
    }
    parts.push(`<div class="actions">
      <button class="act" type="submit">Speichern</button>
      <button class="act ghost" type="button" data-reset>Neu</button>
    </div>`);
    form.innerHTML = parts.join('');
  }

  function fillForm(row) {
    for (const f of felder) {
      const el = form.querySelector(`[name="${f.key}"]`);
      if (el) el.value = row[f.key] ?? '';
    }
  }

  function clearForm() {
    editingId = null;
    form.reset();
    mode.textContent = 'Neuer Eintrag';
  }

  await renderForm();
  await renderTable();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {};
    for (const f of felder) {
      const raw = form.querySelector(`[name="${f.key}"]`).value;
      // Dates and free text stay strings. Everything numeric is sent as a
      // number, so the API never has to guess.
      body[f.key] = (f.type === 'number' || f.key.endsWith('_id')) ? Number(raw) : raw;
    }
    // pers_id is not on the form for a normal account, but the API still wants
    // it, and it is the only value it would accept from them anyway.
    if (!felder.some((f) => f.key === 'pers_id') && ich.pers_id !== null) {
      body.pers_id = ich.pers_id;
    }
    try {
      await call(editingId === null ? res.endpoint : `${res.endpoint}/${editingId}`, {
        method: editingId === null ? 'POST' : 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      show('ok', editingId === null ? 'Angelegt.' : 'Gespeichert.');
      clearForm();
      await onChange();
    } catch (err) {
      show('error', err.message);
    }
  });

  form.addEventListener('click', (e) => {
    if (e.target.dataset.reset !== undefined) clearForm();
  });

  grid.addEventListener('click', async (e) => {
    const editId = e.target.dataset.edit;
    const delId = e.target.dataset.del;
    if (editId) {
      editingId = editId;
      fillForm(rows.find((r) => String(r[res.id]) === editId));
      mode.textContent = `Eintrag ${editId} ändern`;
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (delId) {
      try {
        await call(`${res.endpoint}/${delId}`, { method: 'DELETE' });
        show('ok', 'Gelöscht.');
        await onChange();
      } catch (err) {
        show('error', err.message);
      }
    }
  });

  return { reload: renderTable };
}

async function boot() {
  // Which fields a block shows depends on who is looking, so this is fetched
  // before anything is drawn rather than checked in five places afterwards.
  const ich = await call('/api/me');
  const names = Array.isArray(window.RESOURCE) ? window.RESOURCE : [window.RESOURCE];

  // Set before the meta round trip, not after: the title never depended on
  // it, and a slow or failing /api/meta must not leave the heading blank.
  const title = document.querySelector('#title');
  if (title) title.textContent = RESOURCES[names[0]].title;

  await renderMeta();

  const mounted = [];
  const reloadAll = async () => {
    for (const m of mounted) await m.reload();
  };

  for (const name of names) {
    const root = document.querySelector(`.resource[data-resource="${name}"]`);
    mounted.push(await mount(root, RESOURCES[name], reloadAll, ich));
  }
}

boot().catch((err) => show('error', err.message));
