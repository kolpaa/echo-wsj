#!/usr/bin/env bash
# Run as root on the Echo host after staging server/ and client/ together.
set -euo pipefail
cd "$(dirname "$0")"
ip="${1:?public IPv4 address required}"
[[ "$ip" =~ ^[0-9.]+$ ]]
test -f "/etc/letsencrypt/live/$ip/fullchain.pem"
install -d -m 755 /opt/echo-wsj /var/www/echo-wsj
install -d -m 750 -g turnserver /etc/echo-wsj
install -m 644 signaling.py /opt/echo-wsj/
install -m 644 ../client/* /var/www/echo-wsj/
install -m 644 echo-wsj.service echo-cert.timer /etc/systemd/system/
sed "s/__IP__/$ip/g" echo-cert.service > /etc/systemd/system/echo-cert.service
if ! test -s /etc/echo-wsj/server.env; then
  (umask 077; printf 'ECHO_RELAY=%s\nECHO_SECRET=%s\n' "$ip" "$(openssl rand -hex 32)" > /etc/echo-wsj/server.env)
fi
bash media-setup.sh "$ip"
install -m 640 -g turnserver /dev/null /etc/echo-wsj/turn.conf
sed "s/__IP__/$ip/g" turn.conf.in > /etc/echo-wsj/turn.conf
sed -n 's/^ECHO_SECRET=/static-auth-secret=/p' /etc/echo-wsj/server.env >> /etc/echo-wsj/turn.conf
install -d /etc/systemd/system/coturn.service.d
cat >/etc/systemd/system/coturn.service.d/echo-wsj.conf <<'UNIT'
[Service]
ExecStart=
ExecStart=/usr/bin/turnserver -c /etc/echo-wsj/turn.conf --pidfile=
UNIT
systemctl unmask --runtime coturn.service
systemctl daemon-reload
systemctl enable --now echo-cert.timer echo-wsj.service coturn.service
systemctl restart echo-wsj.service
sed "s/__IP__/$ip/g" echo-wsj.conf.in > /etc/nginx/conf.d/echo-wsj.conf
nginx -t
systemctl reload nginx
for unit in echo-media coturn echo-wsj echo-cert.timer nginx; do
    systemctl is-active "$unit"
done
