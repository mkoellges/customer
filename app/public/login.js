// The only page outside the guard, so it carries no navigation and cannot use
// nav.js. It shows the stage and the pod for the same reason every other page
// does: you should be able to see which environment you are signing in to.
async function meta() {
  const r = await fetch('/api/meta');
  if (!r.ok) return;
  const m = await r.json();
  document.querySelector('#login-stage').textContent = m.stage;
  document.querySelector('#login-node').textContent = m.hostname;
  document.querySelector('#meta').hidden = false;
}

document.querySelector('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const body = {
    login: form.querySelector('[name="login"]').value,
    passwort: form.querySelector('[name="passwort"]').value,
  };
  const box = document.querySelector('#notice');
  let r;
  try {
    r = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    // The pod restarting or the client going offline must not leave the form
    // looking dead with no explanation.
    box.className = 'notice error';
    box.textContent = 'Anmeldung derzeit nicht möglich.';
    box.hidden = false;
    return;
  }
  if (r.ok) {
    // Home, for every role. Landing somewhere task specific decides for the
    // user what they came to do; the welcome page does not.
    window.location.href = 'index.html';
    return;
  }
  box.className = 'notice error';
  box.textContent = 'Anmeldung fehlgeschlagen.';
  box.hidden = false;
});

meta().catch(() => {});
