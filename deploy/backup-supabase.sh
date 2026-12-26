#!/usr/bin/env bash
# Backup diário do Postgres do Supabase self-hosted + arquivos do Storage.
# Agendar no host do VPS (/etc/cron.d/portal-backup):
#   15 3 * * * root SERVICE_UUID=<uuid> /opt/portal/backup-supabase.sh >> /var/log/portal-backup.log 2>&1
# Depois envie /var/backups/portal para fora do VPS (rclone/S3/Backblaze), CRIPTOGRAFADO
# (ex.: rclone crypt ou age): backup só no mesmo disco não é backup.
set -euo pipefail
umask 077   # dumps contêm hashes de senha e dados pessoais
# O VPS tem MAIS DE UM Supabase (o do gostartech também). Sempre filtre pelo
# uuid do serviço do portal no Coolify, senão o backup pode pegar o banco errado.
SERVICE_UUID="${SERVICE_UUID:?defina SERVICE_UUID (uuid do serviço Supabase do portal no Coolify)}"
DEST="${DEST:-/var/backups/portal}"
RETENCAO_DIAS="${RETENCAO_DIAS:-14}"
TS="$(date +%Y%m%d-%H%M%S)"
install -d -m 700 "$DEST" && chmod 700 "$DEST"

DB_CONTAINER="supabase-db-$SERVICE_UUID"
docker inspect "$DB_CONTAINER" >/dev/null 2>&1 || { echo "container $DB_CONTAINER não encontrado"; exit 1; }
docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -Fc postgres > "$DEST/db-$TS.dump"

# Arquivos: o template do Coolify pode guardar o Storage em disco (supabase-storage)
# ou num MinIO (supabase-minio). Copia todos os volumes/binds desses containers.
# Mesma pasta montada nos dois containers (comum no template) entra uma vez só.
for C in "supabase-storage-$SERVICE_UUID" "supabase-minio-$SERVICE_UUID"; do
  docker inspect "$C" >/dev/null 2>&1 || continue
  docker inspect -f '{{range .Mounts}}{{.Source}}{{"\n"}}{{end}}' "$C"
done | sort -u | while read -r SRC; do
  [ -n "$SRC" ] && [ -d "$SRC" ] || continue
  NOME="$(echo "$SRC" | tr '/' '_' )"
  tar czf "$DEST/files-$TS-$NOME.tgz" -C "$SRC" .
done

find "$DEST" -type f -mtime +"$RETENCAO_DIAS" -delete
echo "[$TS] backup ok: $(du -sh "$DEST" | cut -f1)"
