// Turns PostgreSQL error codes into HTTP answers. Without this a rejected
// delete reaches the browser as a 500 with database internals in it.
const STATUS_BY_CODE = {
  23503: 409, // foreign_key_violation, something still points at this row
  23505: 409, // unique_violation, that value is taken
  23514: 400, // check_violation, a rule rejected the value
  23502: 400, // not_null_violation, a required field was empty
};

const MESSAGE_BY_CODE = {
  23503: 'Der Datensatz wird noch verwendet und kann nicht gelöscht werden.',
  23505: 'Dieser Wert ist bereits vergeben.',
  23514: 'Ein Wert liegt außerhalb des erlaubten Bereichs.',
  23502: 'Ein Pflichtfeld ist leer.',
};

// Anything not listed is a 500. Notably 42501, insufficient privilege: that is a
// deployment mistake, not something the caller did wrong, so it must not come
// back as a 4xx that makes the browser look guilty.
export function statusFor(err) {
  return STATUS_BY_CODE[err?.code] ?? 500;
}

// detail wins over the generic text, for cases where the route knows more, for
// example how many people still sit in the department.
export function sendError(res, err, detail) {
  const status = statusFor(err);
  if (status === 500) {
    console.error('unhandled database error:', err);
    return res.status(500).json({ error: 'Interner Fehler.' });
  }
  res.status(status).json({ error: detail ?? MESSAGE_BY_CODE[err.code] });
}
