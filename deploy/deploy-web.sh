#!/usr/bin/env bash
# Deploy only the web app to the server. Run from the repo root on your own machine:
#   HOST=ubuntu@<ip> KEY=~/.ssh/<key>.pem WEB_DOMAIN=app.example.com bash deploy/deploy-web.sh
# It never touches or restarts the API, agent or treasury services, and never copies .env.
# First run: installs the qa-web service and adds the site to Caddy. Later runs: sync, build, restart qa-web.
set -euo pipefail
HOST="${HOST:?set HOST, e.g. ubuntu@1.2.3.4}"
KEY="${KEY:?set KEY to the ssh key file}"
WEB_DOMAIN="${WEB_DOMAIN:?set WEB_DOMAIN to the web app hostname (DNS A record -> the server)}"
REMOTE_DIR="${REMOTE_DIR:-qa-init}"

# The web app and the workspace files it installs from. --delete only inside apps/web, so old pages go away.
rsync -az -e "ssh -i $KEY" package.json pnpm-lock.yaml pnpm-workspace.yaml "$HOST:$REMOTE_DIR/"
rsync -az --delete -e "ssh -i $KEY" --exclude node_modules --exclude .next --exclude '.env*' apps/web/ "$HOST:$REMOTE_DIR/apps/web/"
rsync -az -e "ssh -i $KEY" deploy/qa-web.service "$HOST:$REMOTE_DIR/deploy/"

ssh -i "$KEY" "$HOST" "WEB_DOMAIN='$WEB_DOMAIN' REMOTE_DIR='$REMOTE_DIR' bash -s" <<'REMOTE'
set -euo pipefail
export LC_ALL=C.UTF-8
cd "$HOME/$REMOTE_DIR"
corepack pnpm install --frozen-lockfile | tail -1
(cd apps/web && corepack pnpm build | tail -15)
if [ ! -f /etc/systemd/system/qa-web.service ] || ! cmp -s <(sed "s#__REPO__#$PWD#g; s#__USER__#$USER#g" deploy/qa-web.service) /etc/systemd/system/qa-web.service; then
  sed "s#__REPO__#$PWD#g; s#__USER__#$USER#g" deploy/qa-web.service | sudo tee /etc/systemd/system/qa-web.service >/dev/null
  sudo systemctl daemon-reload && sudo systemctl enable -q qa-web
fi
if ! grep -q "^$WEB_DOMAIN {" /etc/caddy/Caddyfile; then
  printf '%s {\n  reverse_proxy 127.0.0.1:18800\n}\n' "$WEB_DOMAIN" | sudo tee -a /etc/caddy/Caddyfile >/dev/null
  sudo systemctl reload caddy
fi
sudo systemctl restart qa-web
sleep 4
systemctl is-active qa-web
curl -s -o /dev/null -w 'local /books?net=testnet -> %{http_code}\n' 'http://127.0.0.1:18800/books?net=testnet'
REMOTE
