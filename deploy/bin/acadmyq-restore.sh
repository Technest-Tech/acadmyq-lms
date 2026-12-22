#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# acadmyq-restore.sh — open a backup made by acadmyq-backup.sh into a NEW database and a NEW folder.
#
#     acadmyq-restore.sh <backup file> <new database> <new folder>
#
# It refuses a database or a folder that already exists, so it cannot damage what is running. Use it to
# test a backup, to get back something deleted, or to build a new server. To go live with the result,
# point the app at it: DB_DATABASE in .env, and the folder's content under storage/app/private.
#
# On a new server create the logins first: roles.sql, left in the new folder's parent as
# <folder>.roles.sql, is what `psql -f` needs.
# Videos are not in the backup file: copy them back with rclone, from BACKUP_MEDIA_TO to the bucket.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
umask 077

file="${1:?usage: acadmyq-restore.sh <backup file> <new database> <new folder>}"
db="${2:?name a new database}"
folder="${3:?name a new folder}"
PASS_FILE="${BACKUP_PASSFILE:-/etc/acadmyq/backup.pass}"
AS_POSTGRES="${BACKUP_AS_POSTGRES-runuser -u postgres --}"

if $AS_POSTGRES psql -Atqc "select 1 from pg_database where datname = '$db'" postgres | grep -q 1; then
  echo "The database $db already exists. Name a new one." >&2
  exit 1
fi
if [ -e "$folder" ]; then
  echo "$folder already exists. Name a new folder." >&2
  exit 1
fi

work="$(mktemp -d "$(dirname "$folder")/.acadmyq-restore-XXXXXX")"
trap 'rm -rf "$work"' EXIT

case "$file" in
  *.enc) openssl enc -d -aes-256-cbc -pbkdf2 -pass "file:$PASS_FILE" -in "$file" | tar -C "$work" -xf - ;;
  *) tar -C "$work" -xf "$file" ;;
esac
(cd "$work" && { command -v sha256sum > /dev/null && sha256sum -c SHA256SUMS || shasum -a 256 -c SHA256SUMS; })

$AS_POSTGRES createdb "$db"
$AS_POSTGRES pg_restore --exit-on-error --dbname="$db" < "$work/db.dump"

mkdir -p "$folder"
tar -C "$folder" -xzf "$work/files.tar.gz"
mv "$work/roles.sql" "$folder.roles.sql"

echo "Restored into database $db and folder $folder."
