#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Migration & Bootstrap Script: Sisma New (spp_sekolah - Next.js + Prisma SQLite)
# Target OS : Ubuntu 26.04 LTS (compatible with Ubuntu 22.04 / 24.04)
# Method    : git clone (no source copy), PM2 + Nginx Reverse Proxy (+ Certbot)
#
# Usage:
#   sudo bash migrate-sisma-new.sh
#
# Optional Environment Overrides:
#   REPO_URL        (default: git@github.com:ipangpangeran/spp_sekolah.git)
#   BRANCH          (default: main)
#   APP_USER        (default: appuser)
#   APP_DIR         (default: /var/www/sisma_new)
#   PM2_APP_NAME    (default: sisma-app)
#   APP_PORT        (default: 9000)
#   DOMAIN          (default: spp-smapersiapan.web.id)
#   WWW_DOMAIN      (default: www.spp-smapersiapan.web.id)
#   DB_BACKUP_FILE  (optional: path to SQLite dev.db transferred from old server)
#   RUN_SEED        (default: false; set true only for a brand new empty DB)
#   ENABLE_CERTBOT  (default: false; set true after DNS A record points to new IP)
#   CERTBOT_EMAIL   (required when ENABLE_CERTBOT=true)
# ==============================================================================

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: Please run this script with sudo or as root."
  exit 1
fi

REPO_URL="${REPO_URL:-git@github.com:ipangpangeran/spp_sekolah.git}"
BRANCH="${BRANCH:-main}"
APP_USER="${APP_USER:-appuser}"
APP_HOME="$(eval echo "~${APP_USER}")"
APP_DIR="${APP_DIR:-/var/www/sisma_new}"
PM2_APP_NAME="${PM2_APP_NAME:-sisma-app}"
APP_PORT="${APP_PORT:-9000}"
DOMAIN="${DOMAIN:-spp-smapersiapan.web.id}"
WWW_DOMAIN="${WWW_DOMAIN:-www.spp-smapersiapan.web.id}"
DB_BACKUP_FILE="${DB_BACKUP_FILE:-}"
RUN_SEED="${RUN_SEED:-false}"
ENABLE_CERTBOT="${ENABLE_CERTBOT:-false}"
CERTBOT_EMAIL="${CERTBOT_EMAIL:-}"

log() {
  echo -e "\n[$(date '+%Y-%m-%d %H:%M:%S')] [SISMA-NEW] $1"
}

run_as_app() {
  sudo -u "${APP_USER}" -H bash -lc "$1"
}

# 1. System packages
log "1/7 Installing system packages (git, nginx, sqlite3, certbot)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y \
  git curl gnupg ca-certificates build-essential \
  nginx sqlite3 certbot python3-certbot-nginx

if ! id -u "${APP_USER}" >/dev/null 2>&1; then
  log "Creating user ${APP_USER}..."
  useradd -m -s /bin/bash "${APP_USER}"
fi

# 2. Install Node.js 20.x & PM2
log "2/7 Checking Node.js (>=20) and PM2..."
NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
fi
if [[ "${NODE_MAJOR}" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi
log "Node $(node -v) | npm $(npm -v) | PM2 $(pm2 -v)"

# 3. Clone repository (no source copy)
log "3/7 Cloning repository ${REPO_URL} (branch: ${BRANCH}) -> ${APP_DIR}..."
mkdir -p /var/www
if [[ ! -d "${APP_DIR}/.git" ]]; then
  mkdir -p "${APP_DIR}"
  chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}"
  run_as_app "git clone --branch '${BRANCH}' '${REPO_URL}' '${APP_DIR}'"
else
  chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}"
  run_as_app "cd '${APP_DIR}' && git fetch origin '${BRANCH}' && git pull --ff-only origin '${BRANCH}'"
fi

# 4. Install dependencies & restore/sync SQLite database
log "4/7 Installing Node dependencies..."
run_as_app "cd '${APP_DIR}' && if [[ -f package-lock.json ]]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi"

if [[ -n "${DB_BACKUP_FILE}" ]]; then
  if [[ -f "${DB_BACKUP_FILE}" ]]; then
    log "Restoring SQLite database from ${DB_BACKUP_FILE} -> ${APP_DIR}/prisma/dev.db..."
    mkdir -p "${APP_DIR}/prisma/backups"
    cp "${DB_BACKUP_FILE}" "${APP_DIR}/prisma/dev.db"
    chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}/prisma"
  else
    echo "ERROR: DB_BACKUP_FILE specified but not found: ${DB_BACKUP_FILE}"
    exit 1
  fi
fi

log "Generating Prisma client and pushing schema..."
run_as_app "cd '${APP_DIR}' && npx prisma generate && npx prisma db push"

if [[ "${RUN_SEED}" == "true" ]]; then
  log "Seeding database (RUN_SEED=true)..."
  run_as_app "cd '${APP_DIR}' && npm run db:seed"
fi

# 5. Build Next.js production bundle
log "5/7 Building Next.js production bundle..."
run_as_app "cd '${APP_DIR}' && npm run build"

# 6. Start PM2 process & enable boot startup
log "6/7 Starting PM2 service (${PM2_APP_NAME}) on port ${APP_PORT}..."
run_as_app "cd '${APP_DIR}' && if pm2 describe '${PM2_APP_NAME}' >/dev/null 2>&1; then pm2 restart '${PM2_APP_NAME}' --update-env; else pm2 start npm --name '${PM2_APP_NAME}' -- start; fi && pm2 save"
env PATH="$PATH:/usr/bin:/usr/local/bin" pm2 startup systemd -u "${APP_USER}" --hp "${APP_HOME}" >/dev/null 2>&1 || true
systemctl enable "pm2-${APP_USER}.service" >/dev/null 2>&1 || true

# 7. Configure Nginx reverse proxy (Domain Controller: Cloudflare DNS, NOT Tunnel)
log "7/7 Configuring Nginx reverse proxy for ${DOMAIN} -> 127.0.0.1:${APP_PORT}..."
NGINX_SITE="/etc/nginx/sites-available/${DOMAIN}"
cat <<EOF > "${NGINX_SITE}"
server {
    listen 80;
    server_name ${DOMAIN} ${WWW_DOMAIN};

    client_max_body_size 110M;

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300;
    }

    location ~ /\.ht {
        deny all;
    }
}
EOF

ln -sf "${NGINX_SITE}" "/etc/nginx/sites-enabled/${DOMAIN}"
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable --now nginx
systemctl reload nginx

if [[ "${ENABLE_CERTBOT}" == "true" ]]; then
  if [[ -z "${CERTBOT_EMAIL}" ]]; then
    echo "ERROR: CERTBOT_EMAIL is required when ENABLE_CERTBOT=true"
    exit 1
  fi
  log "Requesting Let's Encrypt SSL certificate via Certbot..."
  certbot --nginx -d "${DOMAIN}" -d "${WWW_DOMAIN}" \
    --non-interactive --agree-tos -m "${CERTBOT_EMAIL}" --redirect
else
  log "NOTE: SSL Certbot skipped (ENABLE_CERTBOT=false)."
  echo "  After pointing Cloudflare DNS A record for ${DOMAIN} (and www) to this new server IP:"
  echo "    sudo certbot --nginx -d ${DOMAIN} -d ${WWW_DOMAIN} --redirect"
fi

# Health check
log "Running health check on http://127.0.0.1:${APP_PORT}/login..."
sleep 2
OK=false
for i in {1..10}; do
  if curl -sf "http://127.0.0.1:${APP_PORT}/login" >/dev/null; then
    OK=true
    break
  fi
  sleep 2
done

run_as_app "pm2 status '${PM2_APP_NAME}'"
if [[ "${OK}" == "true" ]]; then
  log "SUCCESS: ${PM2_APP_NAME} is online on port ${APP_PORT} and Nginx is active."
else
  log "WARNING: Health check did not return 200 yet. Check logs: sudo -u ${APP_USER} pm2 logs ${PM2_APP_NAME} --lines 50"
fi
log "REMINDER: Copy production SQLite DB (/var/www/sisma_new/prisma/dev.db) from old server before DNS cutover!"
