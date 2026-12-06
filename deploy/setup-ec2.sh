#!/usr/bin/env bash
# One-time setup for the qa-init API + agent on a fresh Ubuntu 24.04 EC2 instance.
# Usage (on the instance, from the repo root):  sudo DOMAIN=testnet-api.example.com bash deploy/setup-ec2.sh
#   DOMAIN          testnet API (qa-api + qa-agent, port 18790, database qa_init)
#   MAINNET_DOMAIN  optional: mainnet API (qa-api-mainnet + qa-agent-mainnet, port 18791, database qa_init_mainnet)
#   SHOP_DOMAIN, NOTES_DOMAIN  optional: the two demo apps from examples/, served as static files
#   WEB_DOMAIN      optional: the web app's hostname (qa-web, port 18800). Deploy the app itself with deploy/deploy-web.sh
# Safe to run again after a code update. Then put secrets in .env at the repo root (see .env.example) and:
#   sudo systemctl start qa-api qa-agent [qa-api-mainnet qa-agent-mainnet]
set -euo pipefail
DOMAIN="${DOMAIN:?set DOMAIN to the testnet API hostname (DNS A record -> this instance)}"
MAINNET_DOMAIN="${MAINNET_DOMAIN:-}"
SHOP_DOMAIN="${SHOP_DOMAIN:-}"
NOTES_DOMAIN="${NOTES_DOMAIN:-}"
APP_USER="${APP_USER:-ubuntu}"
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"

apt-get update -y
apt-get install -y curl ca-certificates gnupg postgresql caddy || {
  # caddy isn't in the default Ubuntu repos on every release; add the official one
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y postgresql caddy
}

# Node 24 + pnpm
if ! command -v node >/dev/null || [[ "$(node -v)" != v24* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - && apt-get install -y nodejs
fi
corepack enable

# Postgres: local only
sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='qa'" | grep -q 1 || sudo -u postgres psql -c "CREATE ROLE qa LOGIN PASSWORD 'qa'"
for db in qa_init qa_init_mainnet; do
  sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || sudo -u postgres createdb -O qa "$db"
done

# Dependencies + headless Chromium for the agent
sudo -u "$APP_USER" bash -lc "cd '$REPO_DIR' && corepack pnpm install --frozen-lockfile"
cd "$REPO_DIR/apps/agent" && npx --yes playwright@1.65.2 install-deps chromium && sudo -u "$APP_USER" npx --yes playwright@1.65.2 install chromium

# Services
SERVICES="qa-api qa-agent"
[ -n "$MAINNET_DOMAIN" ] && SERVICES="$SERVICES qa-api-mainnet qa-agent-mainnet"
for svc in $SERVICES; do
  sed "s#__REPO__#$REPO_DIR#g; s#__USER__#$APP_USER#g" "$REPO_DIR/deploy/$svc.service" > "/etc/systemd/system/$svc.service"
done
systemctl daemon-reload
systemctl enable $SERVICES

# HTTPS reverse proxy (Caddy gets the certificates automatically). The APIs listen on loopback only.
{
  printf '%s {\n  reverse_proxy 127.0.0.1:18790\n}\n' "$DOMAIN"
  [ -n "$MAINNET_DOMAIN" ] && printf '%s {\n  reverse_proxy 127.0.0.1:18791\n}\n' "$MAINNET_DOMAIN"
  # The web app is deployed on its own by deploy/deploy-web.sh; keep its site when this file is rewritten.
  [ -n "${WEB_DOMAIN:-}" ] && printf '%s {\n  reverse_proxy 127.0.0.1:18800\n}\n' "$WEB_DOMAIN"
  # Demo apps: static copies outside the home folder, which the caddy user cannot read.
  if [ -n "$SHOP_DOMAIN" ]; then
    mkdir -p /var/www/qa-init/demo-shop && cp "$REPO_DIR"/examples/demo-shop/*.html /var/www/qa-init/demo-shop/
    printf '%s {\n  root * /var/www/qa-init/demo-shop\n  file_server\n}\n' "$SHOP_DOMAIN"
  fi
  # One domain behind Cloudflare (proxy on, SSL mode Full (strict)): the web app at /, the APIs at /mainnet and
  # /testnet. Needs a Cloudflare origin certificate at /etc/caddy/certs/origin.pem + origin.key (owner caddy).
  # The real visitor address comes from Cloudflare's header, so the API's per-address limits still work.
  if [ -n "${SITE_DOMAIN:-}" ]; then
    printf '%s {\n  tls /etc/caddy/certs/origin.pem /etc/caddy/certs/origin.key\n' "$SITE_DOMAIN"
    printf '  handle_path /mainnet/* {\n    reverse_proxy 127.0.0.1:18791 {\n      header_up X-Forwarded-For {header.CF-Connecting-IP}\n    }\n  }\n'
    printf '  handle_path /testnet/* {\n    reverse_proxy 127.0.0.1:18790 {\n      header_up X-Forwarded-For {header.CF-Connecting-IP}\n    }\n  }\n'
    printf '  handle {\n    reverse_proxy 127.0.0.1:18800\n  }\n}\n'
  fi
  # The demo shop with the tester package: built for one campaign (examples/demo-shop-tester/build.mjs) and copied
  # to /var/www/qa-init/demo-shop-tester by hand; this only keeps its site when the file is rewritten.
  if [ -n "${TRY_DOMAIN:-}" ]; then
    printf '%s {\n  root * /var/www/qa-init/demo-shop-tester\n  file_server\n}\n' "$TRY_DOMAIN"
  fi
  if [ -n "$NOTES_DOMAIN" ]; then
    mkdir -p /var/www/qa-init/demo-notes && cp "$REPO_DIR"/examples/demo-notes/*.html "$REPO_DIR"/examples/demo-notes/*.css /var/www/qa-init/demo-notes/
    printf '%s {\n  root * /var/www/qa-init/demo-notes\n  redir / /login.html\n  file_server\n}\n' "$NOTES_DOMAIN"
  fi
} > /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

mkdir -p "$REPO_DIR/data" && chown "$APP_USER" "$REPO_DIR/data" && chmod 700 "$REPO_DIR/data"
echo "Done. Next: write $REPO_DIR/.env (chmod 600), then: sudo systemctl start $SERVICES && curl https://$DOMAIN/health"
