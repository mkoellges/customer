# urlaub: allow the status abgelehnt

Needed by: 4.0.0
Applies to: `example-app-test` (staging) and `example-app-prod` (production)

`CREATE TABLE IF NOT EXISTS` does not touch a table that already exists, so
widening a CHECK constraint in the ConfigMap has no effect on a database that has
already been seeded. Both databases need this applied by hand, as `manni`, before
the 4.0.0 image runs. A database created from scratch after this release already
has the wider constraint and needs nothing.

```sql
ALTER TABLE urlaub DROP CONSTRAINT urlaub_status_check;
ALTER TABLE urlaub ADD CONSTRAINT urlaub_status_check
  CHECK (status IN ('geplant','genehmigt','genommen','abgelehnt'));
```

Without it, approving is unaffected but refusing fails with a check violation,
which `errors.js` turns into 400 and the page reports as a rejected value. No
data is lost and the fix is to run the statement.

Verify:

```sql
select pg_get_constraintdef(oid) from pg_constraint where conname = 'urlaub_status_check';
```

The output must contain all four values.
