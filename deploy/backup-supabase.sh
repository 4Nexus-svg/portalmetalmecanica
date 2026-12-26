#!/usr/bin/env bash
# Backup diário do Postgres do Supabase self-hosted + arquivos do Storage.
# Agendar no host do VPS:  15 3 * * *  /opt/portal/backup-supabase.sh >> /var/log/portal-backup.log 2>&1
# Depois envie /var/backups/portal para fora do VPS (rclone/S3/Backblaze), CRIPTOGRAFADO
# (ex.: rclone crypt ou age): backup só no mesmo disco não é backup.
set -euo pipefail
umask 077   # dumps contêm hashes de senha e dados pessoais
DEST="${DEST:-/var/backups/portal}"
RETENCAO_DIAS="${RETENCAO_DIAS:-14}"
TS="$(date +%Y%m%d-%H%M%S)"
install -d -m 700 "$DEST" && chmod 700 "$DEST"

DB_CONTAINER="$(docker ps --format '{{.Names}}' | grep -E '^supabase-db' | head -1 || true)"
[ -n "$DB_CONTAINER" ] || { echo "container supabase-db não encontrado"; exit 1; }
docker exec "$DB_CONTAINER" pg_dump -U postgres -Fc --no-owner postgres > "$DEST/db-$TS.dump"

# Arquivos: o template do Coolify pode guardar o Storage em disco (supabase-storage)
# ou num MinIO (supabase-minio). Copia todos os volumes/binds desses containers.
for C in $(docker ps --format '{{.Names}}' | grep -E '^supabase-(storage|minio)' || true); do
  docker inspect -f '{{range .Mounts}}{{.Source}}{{"\n"}}{{end}}' "$C" | while read -r SRC; do
    [ -n "$SRC" ] && [ -d "$SRC" ] || continue
    NOME="$(echo "$C-$SRC" | tr '/' '_' )"
    tar czf "$DEST/files-$TS-$NOME.tgz" -C "$SRC" .
  done
done

find "$DEST" -type f -mtime +"$RETENCAO_DIAS" -delete
echo "[$TS] backup ok: $(du -sh "$DEST" | cut -f1)"
