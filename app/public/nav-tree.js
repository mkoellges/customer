// The menu, once. The browser imports this to draw itself and the server imports
// it to decide which pages an administrator may open, so a page cannot be hidden
// from the menu while staying open to anyone who types the URL.
//
// Both sides can import it because the server is already "type": "module" and
// the browser loads it with <script type="module">. No build step is involved.
//
// rolle on an entry means only that role sees it. A group with no visible child
// is not drawn at all.
export const NAV = [
  { label: 'Home', href: 'index.html' },
  {
    label: 'Urlaubsplanung',
    kinder: [
      { label: 'Planung', href: 'urlaub-planung.html' },
      { label: 'Übersicht', href: 'urlaub-uebersicht.html' },
      { label: 'Genehmigen', href: 'urlaub-genehmigen.html', rolle: 'admin' },
    ],
  },
  {
    label: 'Stammdaten',
    rolle: 'admin',
    kinder: [
      { label: 'Mitarbeiter', href: 'mitarbeiter.html' },
      { label: 'Positionen', href: 'jobs.html' },
      { label: 'Abteilungen', href: 'abteilungen.html' },
    ],
  },
  {
    label: 'Auswertung',
    rolle: 'admin',
    kinder: [
      { label: 'Organigramm', href: 'organigramm.html' },
      { label: 'Personalkosten', href: 'report.html' },
    ],
  },
];

// Every page in the tree, flattened, with the role it needs. A group's role is
// inherited by its children, so Stammdaten being admin makes all three of its
// pages admin without repeating it.
export function seiten() {
  const out = [];
  for (const eintrag of NAV) {
    if (eintrag.href) out.push({ href: eintrag.href, rolle: eintrag.rolle ?? null });
    for (const kind of eintrag.kinder ?? []) {
      out.push({ href: kind.href, rolle: kind.rolle ?? eintrag.rolle ?? null });
    }
  }
  return out;
}
