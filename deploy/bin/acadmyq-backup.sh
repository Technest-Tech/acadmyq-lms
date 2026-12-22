#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# acadmyq-backup.sh — back up the platform: its database, the files it keeps on this server
# (transfer receipts, book files, logos), and the course videos in the media bucket.
#
# Run as root by /etc/cron.d/acadmyq-backup: the database every night, and the videos with it.
#
#   Database      pg_dump as the postgres superuser. It must not be the app's own user: row-level
#                 security hides every client's rows from it, and the dump fails or comes out empty.
#   Files         A tar of $BACKUP_FILES (default <app>/storage/app/private). Videos are not in it
#                 once they live in a bucket.
#   Videos        Only when BACKUP_MEDIA_FROM and BACKUP_MEDIA_TO are both set (two rclone paths,
#                 e.g. r2:lms-media and b2:lms-media-copy). `rclone copy` adds and never deletes, so a
#                 video deleted by mistake is still in the copy. Put the copy with ANOTHER provider or
#                 account: a second bucket in the same account is lost together with the first.
#
#   Kept          $BACKUP_DIR (default /var/backups/acadmyq), root-only, BACKUP_KEEP_DAYS (14).
#   Encryption    If /etc/acadmyq/backup.pass exists (chmod 600) every file is encrypted with it
#                 (AES-256, openssl). KEEP A COPY OF THAT FILE SOMEWHERE ELSE: without it the backups
#                 cannot be opened.
#   Off the box   BACKUP_REMOTE, an rclone path (e.g. b2:acadmyq-backups/s1). A backup that lives only
#                 on this server does not survive losing it. Nothing leaves unencrypted: with no pass
#                 file the copy is refused.
#
# Settings are read from /etc/acadmyq/backup.env. The exit code is 0 only when everything asked for
# was done, 2 when the local backup is good and a copy failed.
#
# RESTORE: acadmyq-restore.sh, beside this file, does and checks it. It never touches a database that
# already exists.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
umask 077

ENV_FILE="${BACKUP_ENV_FILE:-/etc/acadmyq/backup.env}"
if [ -f "$ENV_FILE" ]; then
  set -a; . "$ENV_FILE"; set +a
fi

APP_DIR="${BACKUP_APP_DIR:-/var/www/acadmyq/apps/api}"
DB="${BACKUP_DB:-academiq}"
FILES="${BACKUP_FILES:-$APP_DIR/storage/app/private}"
DIR="${BACKUP_DIR:-/var/backups/acadmyq}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
PASS_FILE="${BACKUP_PASSFILE:-/etc/acadmyq/backup.pass}"
REMOTE="${BACKUP_REMOTE:-}"
# How to become the superuser. Empty when the script already runs as one (a developer's machine).
AS_POSTGRES="${BACKUP_AS_POSTGRES-runuser -u postgres --}"

say() { echo "$(date -u +%FT%TZ) $*"; }

mkdir -p "$DIR"
chmod 700 "$DIR"

stamp="$(date -u +%Y%m%d-%H%M%S)"
work="$DIR/.partial-$stamp"
mkdir "$work"
trap 'rm -rf "$work"' EXIT

# 1. The database. Written through stdout: the postgres user cannot write in a root-only folder.
$AS_POSTGRES pg_dump --format=custom "$DB" > "$work/db.dump"
# A dump that cannot be read back is not a backup. This also catches a truncated file.
pg_restore --list "$work/db.dump" > "$work/list"
for table in academies users student_sessions invoices course_orders media_assets; do
  if $AS_POSTGRES psql -Atqc "select to_regclass('public.$table') is not null" "$DB" | grep -qx t \
    && ! grep -q "TABLE DATA public $table " "$work/list"; then
    say "backup FAILED: the dump has no data for $table" >&2
    exit 1
  fi
done
rm "$work/list"
# The logins the database's owners and policies refer to; a new server has none of them.
$AS_POSTGRES pg_dumpall --globals-only > "$work/roles.sql"

# 2. The files.
if [ -d "$FILES" ]; then
  tar -C "$FILES" -czf "$work/files.tar.gz" .
  tar -tzf "$work/files.tar.gz" > /dev/null
else
  say "backup FAILED: $FILES is not a folder" >&2
  exit 1
fi

# 3. What it should contain, so a restore can be checked against it.
(cd "$work" && { command -v sha256sum > /dev/null && sha256sum db.dump roles.sql files.tar.gz || shasum -a 256 db.dump roles.sql files.tar.gz; } > SHA256SUMS)

out="$DIR/acadmyq-$stamp.tar"
tar -C "$work" -cf "$work/all" db.dump roles.sql files.tar.gz SHA256SUMS
rm "$work"/{db.dump,roles.sql,files.tar.gz,SHA256SUMS} # the disk holds two copies at most, not three
if [ -f "$PASS_FILE" ]; then
  out="$out.enc"
  openssl enc -aes-256-cbc -pbkdf2 -salt -pass "file:$PASS_FILE" -in "$work/all" -out "$work/enc"
  mv "$work/enc" "$out"
else
  mv "$work/all" "$out"
fi

find "$DIR" -maxdepth 1 -name 'acadmyq-*.tar*' -mtime "+$KEEP_DAYS" -delete

size="$(du -h "$out" | cut -f1)"
failed=""

# 4. Off the box.
if [ -n "$REMOTE" ]; then
  if [ ! -f "$PASS_FILE" ]; then
    say "NOT copied: $PASS_FILE is missing, and an unencrypted backup never leaves this server" >&2
    failed="$failed copy(no passfile)"
  elif ! rclone copy "$out" "$REMOTE"; then
    failed="$failed copy"
  fi
fi

# 5. The videos.
if [ -n "${BACKUP_MEDIA_FROM:-}" ] && [ -n "${BACKUP_MEDIA_TO:-}" ]; then
  rclone copy --transfers 4 "$BACKUP_MEDIA_FROM" "$BACKUP_MEDIA_TO" || failed="$failed videos"
fi

if [ -n "$failed" ]; then
  say "backup ok here: $out ($size), FAILED:$failed" >&2
  exit 2
fi
say "backup ok: $out ($size)${REMOTE:+, copied to $REMOTE}${BACKUP_MEDIA_TO:+, videos copied to $BACKUP_MEDIA_TO}"
[ -n "$REMOTE" ] || say "note: no BACKUP_REMOTE is set, this backup exists only on this server"
