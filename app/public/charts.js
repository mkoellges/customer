// Hand written inline SVG. No chart library: there is no build step, nothing can
// be fetched from a CDN inside the cluster, and this keeps the image small.
//
// Colour decisions come from the dataviz method, not from taste:
//
//   Department payroll is a magnitude comparison, so it gets ONE hue and the
//   length carries the meaning. Categorical colours here would pull the eye to
//   the colour instead of the bar.
//
//   The position chart is emphasis, not two series: the band is context in grey,
//   the average is the value in the accent. A second hue was tried and dropped —
//   accent red against the palette's dark yellow scores ΔE 13.0 for normal
//   vision, below the floor of 15.
//
//   #e66767 on the solid surface #1a1a19 passes lightness band, chroma floor and
//   contrast (>= 3:1). The panels are deliberately opaque: over the background
//   photo no contrast figure would mean anything.
//
//   The timeline is a third case: taken against planned is an ordinal
//   difference, past versus future, so it takes ONE hue at two weights rather
//   than two hues. #b05a5a is the second step, darker rather than lighter,
//   because the surface is nearly black and the recessive step is the one
//   closer to it. Validated as an ordinal ramp against #1a1a19: lightness
//   monotone, adjacent dL above the 0.06 gate, #b05a5a at 3.70:1 on the
//   surface, hue spread 1 degree. That 3.70:1 clears the 3:1 floor for marks,
//   not only the 2:1 relief an ordinal light end is allowed.

const euro0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const euro2 = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} antwortete ${r.status}`);
  return r.json();
}

function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// One notice box, shared by every block on the page. Mirrors app.js's own
// show(): sets #notice's text and class, unhides it, then scrolls it into
// view so the message reaches the user wherever they are on the page.
// 'nearest' does nothing when the box is already in view, so the common
// case is unaffected.
function showError(message) {
  const box = document.querySelector('#notice');
  box.textContent = message;
  box.className = 'notice error';
  box.hidden = false;
  box.scrollIntoView({ block: 'nearest' });
}

// --- tooltip ----------------------------------------------------------------
// One node, moved around. Marks carry their text in data-tip.

const tip = document.createElement('div');
tip.className = 'c-tip';
tip.hidden = true;
document.body.appendChild(tip);

function wireTooltips(root) {
  root.addEventListener('mousemove', (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    tip.innerHTML = el.dataset.tip;
    tip.hidden = false;
    tip.style.left = `${e.clientX + 14}px`;
    tip.style.top = `${e.clientY + 14}px`;
  });
  root.addEventListener('mouseleave', () => { tip.hidden = true; });
}

// --- marks ------------------------------------------------------------------

function svg(w, h, inner, title) {
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}"
               role="img" aria-label="${esc(title)}"
               preserveAspectRatio="xMinYMin meet">${inner}</svg>`;
}

// Horizontal bars. Labels sit outside the plot so long department names stay
// readable, and every bar is direct-labelled with its value, so the chart can be
// read without counting gridlines.
function barChart(rows, { valueKey, unit = '€', title }) {
  const padL = 170, padR = 110, padT = 8, rowH = 36, barH = 20;
  const w = 920, h = padT * 2 + rows.length * rowH;
  const plotW = w - padL - padR;
  const max = Math.max(...rows.map((r) => r[valueKey]), 1);

  const marks = rows.map((r, i) => {
    const y = padT + i * rowH;
    // 2px shorter than the row spacing on each side keeps a surface gap between
    // neighbouring bars.
    const bw = Math.max((r[valueKey] / max) * plotW, 3);
    const tipText = `<b>${esc(r.label)}</b><br>${esc(r.anzahl)} Mitarbeiter`
      + `<br>${euro0.format(r[valueKey])} ${unit} pro Jahr`
      + `<br>Schnitt ${euro0.format(r.mittel_jahr)} ${unit}`;
    return `
      <text x="${padL - 14}" y="${y + barH / 2 + 5}" text-anchor="end" class="c-label">${esc(r.label)}</text>
      <rect x="${padL}" y="${y}" width="${bw}" height="${barH}" rx="4"
            class="c-bar" data-tip="${esc(tipText)}"/>
      <text x="${padL + bw + 10}" y="${y + barH / 2 + 5}" class="c-value">${euro0.format(r[valueKey])} ${unit}</text>`;
  }).join('');

  const axis = `<line x1="${padL}" y1="${padT - 4}" x2="${padL}" y2="${h - padT + 4}" class="c-axis"/>`;
  return svg(w, h, axis + marks, title);
}

// Average pay against the band from the job table: the bracket is the band, the
// dot is the average. One shared axis across positions, so they are comparable.
function bandChart(rows, title) {
  const padL = 170, padR = 130, padT = 22, rowH = 46;
  const w = 920, h = padT * 2 + rows.length * rowH;
  const plotW = w - padL - padR;
  const lo = Math.min(...rows.map((r) => Math.min(r.min_band, r.min_monat)));
  const hi = Math.max(...rows.map((r) => Math.max(r.max_band, r.max_monat)));
  const x = (v) => padL + ((v - lo) / (hi - lo || 1)) * plotW;

  const marks = rows.map((r, i) => {
    const y = padT + i * rowH + 14;
    const avg = r.mittel_monat;
    const tipText = `<b>${esc(r.label)}</b><br>${esc(r.anzahl)} Mitarbeiter`
      + `<br>Band ${euro0.format(r.min_band)} bis ${euro0.format(r.max_band)} €`
      + `<br>Schnitt ${euro2.format(avg)} € pro Monat`
      + (r.ausserhalb_band > 0 ? `<br>${esc(r.ausserhalb_band)} außerhalb des Bandes` : '');
    const warn = r.ausserhalb_band > 0
      ? `<text x="${w - padR + 12}" y="${y + 5}" class="c-warn">${esc(r.ausserhalb_band)} außerhalb</text>`
      : '';
    return `
      <text x="${padL - 14}" y="${y + 5}" text-anchor="end" class="c-label">${esc(r.label)}</text>
      <g data-tip="${esc(tipText)}">
        <rect x="${padL}" y="${y - rowH / 2 + 4}" width="${plotW}" height="${rowH - 8}" fill="transparent"/>
        <line x1="${x(r.min_band)}" y1="${y}" x2="${x(r.max_band)}" y2="${y}" class="c-band"/>
        <line x1="${x(r.min_band)}" y1="${y - 8}" x2="${x(r.min_band)}" y2="${y + 8}" class="c-tick"/>
        <line x1="${x(r.max_band)}" y1="${y - 8}" x2="${x(r.max_band)}" y2="${y + 8}" class="c-tick"/>
        <circle cx="${x(avg)}" cy="${y}" r="6" class="c-dot"/>
      </g>
      ${warn}`;
  }).join('');

  // Scale ends, so the axis is readable without a full gridline set.
  const scale = `
    <text x="${padL}" y="${padT - 6}" class="c-scale">${euro0.format(lo)} €</text>
    <text x="${padL + plotW}" y="${padT - 6}" text-anchor="end" class="c-scale">${euro0.format(hi)} €</text>`;
  return svg(w, h, scale + marks, title);
}

const MONATE = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
// timeZone UTC on purpose: the timestamps below are UTC midnight, and a browser
// west of Greenwich would otherwise render every date one day early.
const datum = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
});

// Dates arrive as YYYY-MM-DD. Parsed as UTC on purpose: `new Date('2026-03-01')`
// is already UTC midnight, but `new Date(2026, 2, 1)` is local, and mixing the
// two shifts a bar by a day either side of a daylight saving change.
const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

// One row per person, grouped by department. The question this answers is not
// "when is Marie away", which the maintenance page already answers, but "who
// else in this team is away at the same time", and that needs the rows of one
// department next to each other.
function timelineChart(people, periods, jahr) {
  const padL = 210, padR = 120, padT = 30, padB = 12;
  const rowH = 22, groupH = 30, barH = 12;
  const w = 1000;
  const plotW = w - padL - padR;

  const from = Date.UTC(jahr, 0, 1);
  // The scale runs to 1 January of the next year, so a bar ending on 31
  // December covers that last day instead of stopping at its start.
  const to = Date.UTC(jahr + 1, 0, 1);
  const x = (ms) => padL + ((ms - from) / (to - from)) * plotW;

  const byPerson = new Map();
  for (const p of periods) {
    if (!byPerson.has(p.pers_id)) byPerson.set(p.pers_id, []);
    byPerson.get(p.pers_id).push(p);
  }

  // people already arrives ordered by abt_id then name, so the groups fall out
  // of a single pass.
  const groups = [];
  for (const person of people) {
    const last = groups[groups.length - 1];
    if (last && last.abt_id === person.abt_id) last.people.push(person);
    else groups.push({ abt_id: person.abt_id, abteilung: person.abteilung, people: [person] });
  }

  const h = padT + groups.reduce((s, g) => s + groupH + g.people.length * rowH, 0) + padB;

  // Month rules and their letters. Recessive: they orient, they are not data.
  let scale = '';
  for (let m = 0; m < 12; m += 1) {
    const mx = x(Date.UTC(jahr, m, 1));
    scale += `<line x1="${mx}" y1="${padT - 12}" x2="${mx}" y2="${h - padB}" class="c-grid"/>`
      + `<text x="${mx + 4}" y="${padT - 16}" class="c-month">${MONATE[m]}</text>`;
  }
  scale += `<line x1="${padL + plotW}" y1="${padT - 12}" x2="${padL + plotW}" y2="${h - padB}" class="c-grid"/>`;

  let y = padT;
  let marks = '';
  for (const g of groups) {
    marks += `<text x="8" y="${y + 16}" class="c-group">${esc(g.abteilung)}</text>`;
    y += groupH;

    for (const person of g.people) {
      const mid = y + rowH / 2;
      marks += `<text x="${padL - 12}" y="${mid + 4}" text-anchor="end" class="c-row">`
        + `${esc(person.name)}, ${esc(person.vorname)}</text>`;

      for (const p of byPerson.get(person.pers_id) ?? []) {
        const x1 = x(utc(p.von));
        // bis is inclusive, so the bar runs to the end of that day.
        const x2 = x(utc(p.bis) + 86400000);
        const bw = Math.max(x2 - x1, 2);
        const cls = p.status === 'genommen' ? 'c-vac-taken' : 'c-vac-planned';
        const tip = `<b>${esc(person.name)}, ${esc(person.vorname)}</b>`
          + `<br>${datum.format(utc(p.von))} bis ${datum.format(utc(p.bis))}`
          + `<br>${esc(p.werktage)} Werktage`
          + `<br>${esc(p.status)}`;
        marks += `<rect x="${x1}" y="${mid - barH / 2}" width="${bw}" height="${barH}" rx="3"`
          + ` class="${cls}" data-tip="${esc(tip)}"/>`;
      }

      // The balance. A negative one is put in the accent, but the minus sign
      // and the table view carry it too, so the colour reinforces rather than
      // being the only channel. This is not the c-warn treatment the position
      // chart uses: that one appends a separate warning label, and here the
      // number being negative is already the warning.
      const rest = person.rest;
      const label = rest === null ? 'kein Anspruch' : `${rest} Tage`;
      const over = rest !== null && rest < 0 ? ' over' : '';
      marks += `<text x="${w - padR + 12}" y="${mid + 4}" class="c-rest${over}">`
        + `${esc(label)}</text>`;
      y += rowH;
    }
  }

  return svg(w, h, scale + marks, `Urlaub im Jahresverlauf ${jahr}`);
}

// --- table view -------------------------------------------------------------
// Required relief: every chart also exists as numbers, so nothing is carried by
// colour or position alone.

function table(rows, cols) {
  const head = cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('');
  const body = rows.map((r) => `<tr>${cols.map((c) =>
    `<td class="${c.num ? 'num' : ''}">${esc(c.fmt ? c.fmt(r[c.key]) : r[c.key])}</td>`).join('')}</tr>`).join('');
  return `<table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

// --- page -------------------------------------------------------------------

// The year list comes from the data rather than from a range around today, so
// it never offers a year nobody has an entry for.
async function urlaubJahre() {
  const alle = await get('/api/urlaub');
  const jahre = [...new Set(alle.map((u) => Number(u.von.slice(0, 4))))].sort((a, b) => b - a);
  return jahre.length ? jahre : [new Date().getFullYear()];
}

async function renderUrlaub(jahr) {
  const [gesamt, people, periods] = await Promise.all([
    get(`/api/stats?by=urlaub-gesamt&jahr=${jahr}`),
    get(`/api/stats?by=urlaub&jahr=${jahr}`),
    get(`/api/urlaub?jahr=${jahr}`),
  ]);

  // Days, kept apart from the euro figures at the top of the page. Four
  // unrelated numbers in one strip would read as one set.
  document.querySelector('#urlaub-kpis').innerHTML = [
    ['Anspruch inkl. Übertrag', String(gesamt.summe_anspruch + gesamt.summe_uebertrag)],
    ['Genommen', String(gesamt.summe_genommen)],
    ['Verplant', String(gesamt.summe_verplant)],
    ['Rest', String(gesamt.summe_rest)],
    ['Überzogen', String(gesamt.ueberzogen)],
  ].map(([k, v]) =>
    `<div class="kpi"><div class="kpi-v">${esc(v)}</div><div class="kpi-k">${esc(k)}</div></div>`
  ).join('');

  document.querySelector('#chart-urlaub').innerHTML = timelineChart(people, periods, jahr);

  document.querySelector('#table-urlaub').innerHTML = table(people, [
    { key: 'name', label: 'Name' },
    { key: 'vorname', label: 'Vorname' },
    { key: 'abteilung', label: 'Abteilung' },
    { key: 'tage_anspruch', label: 'Anspruch', num: true, fmt: (v) => v ?? '–' },
    { key: 'tage_uebertrag', label: 'Übertrag', num: true, fmt: (v) => v ?? '–' },
    { key: 'tage_genommen', label: 'Genommen', num: true },
    { key: 'tage_verplant', label: 'Verplant', num: true },
    { key: 'rest', label: 'Rest', num: true, fmt: (v) => v ?? 'kein Anspruch' },
  ]);
}

async function bootGehalt() {
  const gesamt = await get('/api/stats?by=gesamt');
  document.querySelector('#kpis').innerHTML = [
    ['Mitarbeiter', String(gesamt.anzahl)],
    ['Personalkosten pro Jahr', `${euro0.format(gesamt.summe_jahr)} €`],
    ['Durchschnitt pro Jahr', `${euro0.format(gesamt.mittel_jahr)} €`],
    ['Außerhalb Gehaltsband', String(gesamt.ausserhalb_band)],
  ].map(([k, v]) =>
    `<div class="kpi"><div class="kpi-v">${esc(v)}</div><div class="kpi-k">${esc(k)}</div></div>`
  ).join('');

  const byAbt = await get('/api/stats?by=abteilung');
  document.querySelector('#chart-abteilung').innerHTML =
    barChart(byAbt, { valueKey: 'summe_jahr', title: 'Personalkosten pro Jahr nach Abteilung' });
  document.querySelector('#table-abteilung').innerHTML = table(byAbt, [
    { key: 'label', label: 'Abteilung' },
    { key: 'anzahl', label: 'Mitarbeiter', num: true },
    { key: 'summe_jahr', label: 'Summe € / Jahr', num: true, fmt: euro0.format },
    { key: 'mittel_jahr', label: 'Schnitt € / Jahr', num: true, fmt: euro0.format },
    { key: 'min_monat', label: 'Min € / Monat', num: true, fmt: euro0.format },
    { key: 'max_monat', label: 'Max € / Monat', num: true, fmt: euro0.format },
  ]);

  const byPos = await get('/api/stats?by=position');
  document.querySelector('#chart-position').innerHTML =
    bandChart(byPos, 'Monatsgehalt im Verhältnis zum Band, nach Position');
  document.querySelector('#table-position').innerHTML = table(byPos, [
    { key: 'label', label: 'Position' },
    { key: 'anzahl', label: 'Mitarbeiter', num: true },
    { key: 'min_band', label: 'Band von €', num: true, fmt: euro0.format },
    { key: 'max_band', label: 'Band bis €', num: true, fmt: euro0.format },
    { key: 'min_monat', label: 'Min € / Monat', num: true, fmt: euro0.format },
    { key: 'max_monat', label: 'Max € / Monat', num: true, fmt: euro0.format },
    { key: 'ausserhalb_band', label: 'Außerhalb', num: true },
  ]);
}

async function bootUrlaub() {
  const jahre = await urlaubJahre();
  const picker = document.querySelector('#urlaub-jahr');
  picker.innerHTML = jahre.map((j) => `<option value="${j}">${j}</option>`).join('');
  // The newest year with data, which is what somebody planning is looking at.
  picker.value = String(jahre[0]);
  picker.addEventListener('change', () => {
    renderUrlaub(Number(picker.value)).catch((err) => showError(err.message));
  });
  await renderUrlaub(jahre[0]);
}

async function boot() {
  const m = await get('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${esc(m.stage)}</span> · `
    + `Node <span class="node">${esc(m.hostname)}</span>`;

  // One file serves both pages, and each draws what it has containers for.
  // Asking the DOM is cheaper than a flag on window that both pages must
  // remember to set correctly.
  if (document.querySelector('#chart-abteilung')) await bootGehalt();
  if (document.querySelector('#chart-urlaub')) await bootUrlaub();

  // Attached once, and because it is delegated from .page it covers every
  // mark the page draws later, including everything the year picker
  // redraws, without stacking a duplicate listener per redraw.
  wireTooltips(document.querySelector('.page'));
}

boot().catch((err) => showError(err.message));
