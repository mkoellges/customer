# PostgreSQL-Backup mit CloudNativePG

`postgresql-01` läuft im Namespace `databases`. Ein manuelles Backup erstellt eine vollständige physische Sicherung des PostgreSQL-Clusters mit allen Datenbanken. Die Methode `barmanObjectStore` schreibt die Sicherung nach MinIO (`s3://postgres/backup`). Die Einstellungen stehen in [cluster.yaml](cluster.yaml).

## Lokales CLI-Plugin installieren

Wenn `kubectl cnpg` auf deinem Mac noch fehlt, installiere das Plugin mit Homebrew und prüfe, ob es verfügbar ist.

```bash
brew install kubectl-cnpg
kubectl cnpg version
```

## Vollbackup starten

Prüfe zuerst, ob der aktive Kubernetes-Kontext auf den gewünschten Cluster zeigt.

```bash
kubectl config current-context
kubectl cnpg backup -n databases postgresql-01 --method=barmanObjectStore
```

Der zweite Befehl legt eine `Backup`-Ressource an und gibt ihren Namen aus. Der Operator führt die Sicherung im Hintergrund aus.

## Backup-Status prüfen

Liste die Backups für `postgresql-01`. Der neueste Eintrag steht unten. Ordne den Eintrag anhand des Namens aus dem Startbefehl zu.

```bash
kubectl -n databases get backups.postgresql.cnpg.io \
  -l cnpg.io/cluster=postgresql-01 \
  --sort-by=.metadata.creationTimestamp
```

`PHASE=completed` bedeutet, dass das Backup erfolgreich abgeschlossen wurde. Bei `PHASE=failed` zeigt die Spalte `ERROR` die Fehlermeldung. Für Details und Events zur konkreten Backup-Ressource ersetze `BACKUP_NAME` durch ihren Namen.

```bash
kubectl -n databases describe backup.postgresql.cnpg.io BACKUP_NAME
```

Für die Übersicht über den PostgreSQL-Cluster und die WAL-Archivierung nutze das CLI-Plugin.

```bash
kubectl cnpg status -n databases postgresql-01
```

## Bekannte Fehlermeldungen

- `unknown command "cnpg" for "kubectl"` bedeutet, dass `kubectl` das lokale CLI-Plugin nicht findet. Prüfe die Installation mit `kubectl cnpg version`.
- `cannot proceed with the backup as the cluster has no plugin configured` tritt auf, wenn das Backup mit `--method=plugin` angefordert wird. Starte für diesen Cluster ein neues Backup mit `--method=barmanObjectStore`.
