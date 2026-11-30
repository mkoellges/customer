// Who sits in which department, grouped by level.
//
// Plain HTML with CSS grid, not SVG like the charts on the report page. This
// page arranges names rather than plotting values: in SVG every box width would
// have to be computed from its text, and a long name would overflow without
// anything failing. Grid reflows and wraps on its own.
//
// The data carries no reporting relationship, so no lines are drawn between
// people. Inventing them is the one thing this page must not do.

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} antwortete ${r.status}`);
  return r.json();
}

function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// The heading for a level is the position name of the people in it, read from
// the data rather than hard coded, so a renamed position still shows correctly.
function levelName(people) {
  return people[0].job;
}

function deptHead(dept, subtitle) {
  return `
      <header class="org-dept-head">
        <span class="org-dept-name">${esc(dept.bezeichnung)}</span>
        <span class="org-dept-meta">${esc(dept.standort)} · ${esc(subtitle)}</span>
      </header>`;
}

function block(dept, people) {
  const levels = [...new Set(people.map((p) => p.ebene))].sort((a, b) => a - b);

  // Only the levels this department actually has. Geschäftsführung has only
  // level 1 and Finanzen has no Bereichsleiter; an empty heading would look
  // like an unfilled post that nobody recorded.
  const groups = levels.map((lvl) => {
    const inLevel = people
      .filter((p) => p.ebene === lvl)
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const names = inLevel.map((p) =>
      `<li class="org-person">${esc(p.vorname)} ${esc(p.name)}</li>`).join('');
    return `
      <div class="org-level">
        <div class="org-level-name">${esc(levelName(inLevel))}
          <span class="org-count">${inLevel.length}</span></div>
        <ul class="org-people">${names}</ul>
      </div>`;
  }).join('');

  return `<section class="org-dept">${deptHead(dept, `${people.length} Mitarbeiter`)}${groups}</section>`;
}

async function boot() {
  const m = await get('/api/meta');
  document.querySelector('#meta').innerHTML =
    `Stage <span class="stage">${esc(m.stage)}</span> · `
    + `Node <span class="node">${esc(m.hostname)}</span>`;

  const [people, depts] = await Promise.all([
    get('/api/personal'), get('/api/abteilung'),
  ]);

  // abteilung comes back in abt_id order, so Geschäftsführung is first.
  const html = depts.map((d) => {
    const mine = people.filter((p) => p.abteilung_id === d.abt_id);
    // A department created on the Abteilungen page has nobody in it until
    // somebody is moved there, so this is a normal state and not an error.
    if (mine.length === 0) {
      return `<section class="org-dept">${deptHead(d, 'keine Mitarbeiter')}</section>`;
    }
    return block(d, mine);
  }).join('');

  document.querySelector('#org').innerHTML = html;
}

boot().catch((err) => {
  const n = document.querySelector('#notice');
  n.textContent = err.message;
  n.className = 'notice error';
  n.hidden = false;
});
