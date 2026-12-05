#!/usr/bin/env bash
# One-time setup for the qa-init API + agent on a fresh Ubuntu 24.04 EC2 instance.
# Usage (on the instance, from the repo root):  sudo DOMAIN=api.example.com bash deploy/setup-ec2.sh
# Then put secrets in /home/ubuntu/.qa-init/.env (see .env.example) and: sudo systemctl start qa-api qa-agent
set -euo pipefail
DOMAIN="${DOMAIN:?set DOMAIN to the API hostname (DNS A record -> this instance)}"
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
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='qa_init'" | grep -q 1 || sudo -u postgres createdb -O qa qa_init

# Dependencies + headless Chromium for the agent
sudo -u "$APP_USER" bash -lc "cd '$REPO_DIR' && corepack pnpm install --frozen-lockfile"
cd "$REPO_DIR/apps/agent" && npx --yes playwright@1.65.2 install-deps chromium && sudo -u "$APP_USER" npx --yes playwright@1.65.2 install chromium

# Services
for svc in qa-api qa-agent; do
  sed "s#__REPO__#$REPO_DIR#g; s#__USER__#$APP_USER#g" "$REPO_DIR/deploy/$svc.service" > "/etc/systemd/system/$svc.service"
done
systemctl daemon-reload
systemctl enable qa-api qa-agent

# HTTPS reverse proxy (Caddy gets the certificate automatically)
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
  reverse_proxy 127.0.0.1:18790
}
EOF
systemctl restart caddy

mkdir -p "/home/$APP_USER/.qa-init" && chown "$APP_USER" "/home/$APP_USER/.qa-init" && chmod 700 "/home/$APP_USER/.qa-init"
echo "Done. Next: write /home/$APP_USER/.qa-init/.env, then: sudo systemctl start qa-api qa-agent && curl https://$DOMAIN/health"
