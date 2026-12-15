#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# wa-gateway-backup.sh — dump the WhatsApp gateway's own Postgres.
#
# That database IS every client's linked WhatsApp device: the login keys in wa_sessions and
# wa_signal_keys. Lose it and every academy scans a QR again; nothing else on the box matters
# as much. Installed to /usr/local/bin and run hourly by /etc/cron.d/wa-gateway-backup.
#
# Hourly, not daily, because the keys move with every message: the older the dump you restore,
# the more chats start with an "unable to decrypt" before they heal. An hour-old dump restores
# cleanly enough; a week-old one is a last resort.
#
#   Local copies  $WA_BACKUP_DIR (default /var/backups/wa-gateway), root-only.
#                 Every hourly dump for WA_BACKUP_KEEP_HOURS (48), then one a day
#                 for WA_BACKUP_KEEP_DAYS (14).
#   Off the box   A backup that lives only on this server does not survive losing this server.
#                 Two ways, set in the gateway env file; either or both:
#                 • WA_BACKUP_S3_ENDPOINT + WA_BACKUP_S3_BUCKET + WA_BACKUP_S3_KEY +
#                   WA_BACKUP_S3_SECRET — any S3-compatible store (Cloudflare R2, Backblaze B2…).
#                   Each new dump is uploaded under WA_BACKUP_S3_PREFIX (default "wa-gateway/").
#                   Needs nothing installed: curl signs the request itself. Old dumps are NOT
#                   removed from the bucket by this script — give the bucket a lifecycle rule
#                   (delete after 14 days). Uploads are refused unless dumps are encrypted.
#                 • WA_BACKUP_REMOTE — an rsync target (e.g. backup@10.0.0.2:/var/backups/wa-gateway/);
#                   the whole folder is mirrored there.
#   Encryption    If /etc/wa-gateway/backup.pass exists (chmod 600), dumps are encrypted with it
#                 (AES-256, openssl) before they are stored or copied anywhere. Do this before
#                 sending dumps to a machine you do not fully own: a dump is the keys to every
#                 client's WhatsApp account.
#
# RESTORE (on a gateway whose service is STOPPED):
#     openssl enc -d -aes-256-cbc -pbkdf2 -pass file:/etc/wa-gateway/backup.pass \
#         -in wa_gateway-XXXX.dump.enc -out wa_gateway.dump        # only if encrypted
#     sudo -u postgres dropdb wa_gateway && sudo -u postgres createdb -O wagateway wa_gateway
#     sudo -u postgres pg_restore --no-owner --role=wagateway -d wa_gateway wa_gateway.dump
#     systemctl start wa-gateway
#
# NEVER start a second gateway from a copy of this database while the first still runs. Two
# sockets on the same keys knock each other off (WhatsApp's 440 "replaced") and can end in the
# numbers being logged out. When moving servers: stop the old one, dump, restore, start the new.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
umask 077

ENV_FILE="${ENV_FILE:-/etc/wa-gateway/wa-gateway.env}"
PASS_FILE="${WA_BACKUP_PASSFILE:-/etc/wa-gateway/backup.pass}"

if [ -f "$ENV_FILE" ]; then
  set -a; . "$ENV_FILE"; set +a
fi
: "${DATABASE_URL:?DATABASE_URL is not set (looked in $ENV_FILE)}"

BACKUP_DIR="${WA_BACKUP_DIR:-/var/backups/wa-gateway}"
KEEP_HOURS="${WA_BACKUP_KEEP_HOURS:-48}"
KEEP_DAYS="${WA_BACKUP_KEEP_DAYS:-14}"
REMOTE="${WA_BACKUP_REMOTE:-}"
S3_ENDPOINT="${WA_BACKUP_S3_ENDPOINT:-}"
S3_BUCKET="${WA_BACKUP_S3_BUCKET:-}"
S3_PREFIX="${WA_BACKUP_S3_PREFIX:-wa-gateway/}"
S3_REGION="${WA_BACKUP_S3_REGION:-auto}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%d-%H%M)"
tmp="$BACKUP_DIR/.wa_gateway-$stamp.partial"
trap 'rm -f "$tmp" "$tmp.enc"' EXIT

# Custom format: compressed, and pg_restore can pull a single table out of it.
pg_dump --format=custom --no-owner --file="$tmp" "$DATABASE_URL"

# A dump that cannot be read back is not a backup. This also catches a truncated file.
pg_restore --list "$tmp" > /dev/null
if ! pg_restore --list "$tmp" | grep -q 'TABLE DATA .* wa_sessions'; then
  echo "$(date -u +%FT%TZ) backup FAILED: dump has no wa_sessions data" >&2
  exit 1
fi

if [ -f "$PASS_FILE" ]; then
  openssl enc -aes-256-cbc -pbkdf2 -salt -pass "file:$PASS_FILE" -in "$tmp" -out "$tmp.enc"
  rm -f "$tmp"
  out="$BACKUP_DIR/wa_gateway-$stamp.dump.enc"
  mv "$tmp.enc" "$out"
else
  out="$BACKUP_DIR/wa_gateway-$stamp.dump"
  mv "$tmp" "$out"
fi

# Thin out: past KEEP_HOURS only the first dump of each day stays (the 00:xx one), and nothing
# stays past KEEP_DAYS.
find "$BACKUP_DIR" -maxdepth 1 -name 'wa_gateway-*.dump*' -mmin "+$((KEEP_HOURS * 60))" ! -name 'wa_gateway-*-00[0-9][0-9].dump*' -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'wa_gateway-*.dump*' -mtime "+$KEEP_DAYS" -delete

size="$(du -h "$out" | cut -f1)"
copied=""
failed=""

if [ -n "$S3_ENDPOINT" ] && [ -n "$S3_BUCKET" ]; then
  if [ ! -f "$PASS_FILE" ]; then
    # A dump is the keys to every client's WhatsApp account; it does not leave this box in the clear.
    echo "$(date -u +%FT%TZ) NOT uploaded: $PASS_FILE is missing, and an unencrypted dump is never sent to a bucket" >&2
    failed="$failed bucket(no passfile)"
  else
    : "${WA_BACKUP_S3_KEY:?WA_BACKUP_S3_KEY is not set}"
    : "${WA_BACKUP_S3_SECRET:?WA_BACKUP_S3_SECRET is not set}"
    url="${S3_ENDPOINT%/}/$S3_BUCKET/${S3_PREFIX}$(basename "$out")"
    # The key goes in through stdin, never the command line: `ps` shows every argument.
    if printf 'user = "%s:%s"\n' "$WA_BACKUP_S3_KEY" "$WA_BACKUP_S3_SECRET" | curl --config - \
        --silent --show-error --fail --max-time 600 --retry 2 \
        --aws-sigv4 "aws:amz:${S3_REGION}:s3" --upload-file "$out" "$url" > /dev/null; then
      copied="$copied bucket $S3_BUCKET"
    else
      failed="$failed bucket"
    fi
  fi
fi

if [ -n "$REMOTE" ]; then
  # --delete mirrors the thinning above, so the remote does not grow for ever.
  if rsync -a --delete --include='wa_gateway-*.dump*' --exclude='*' -e 'ssh -o BatchMode=yes -o ConnectTimeout=20' "$BACKUP_DIR/" "$REMOTE"; then
    copied="$copied $REMOTE"
  else
    failed="$failed $REMOTE"
  fi
fi

if [ -n "$failed" ]; then
  echo "$(date -u +%FT%TZ) backup ok locally: $out ($size) — COPY FAILED:$failed" >&2
  exit 2
elif [ -n "$copied" ]; then
  echo "$(date -u +%FT%TZ) backup ok: $out ($size), copied to$copied"
else
  echo "$(date -u +%FT%TZ) backup ok: $out ($size) — local only, no off-box target is set"
fi
