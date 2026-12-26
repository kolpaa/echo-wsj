#!/usr/bin/env bash
# Install a pinned prebuilt Linux x86-64 SFU, without exposing its control API.
set -euo pipefail
cd "$(dirname "$0")"
ip="${1:?public IPv4 address required}"
[[ "$ip" =~ ^[0-9.]+$ ]]
dir=/etc/echo-wsj
test -s "$dir/server.env"
version=1.14.1
archive="../livekit.tar.gz"
if ! test -s "$archive"; then
  curl -fsSL --retry 2 -o "$archive" "https://github.com/livekit/livekit/releases/download/v$version/livekit_${version}_linux_amd64.tar.gz"
fi
echo "29343c0fec9fd0ef87e68fd339eb7aae4b8c9c22217db7b5695bb0290f91eb54  $archive" | sha256sum -c
tar -xOf "$archive" livekit-server > /opt/echo-wsj/livekit.new
chmod 755 /opt/echo-wsj/livekit.new
mv /opt/echo-wsj/livekit.new /opt/echo-wsj/livekit-server
(
  umask 077
  if ! grep -q '^ECHO_LK_KEY=' "$dir/server.env"; then
    printf 'ECHO_LK_KEY=echo%s\nECHO_LK_SECRET=%s\n' "$(openssl rand -hex 12)" "$(openssl rand -hex 32)" >> "$dir/server.env"
  fi
  source "$dir/server.env"
  sed "s/__IP__/$ip/g" livekit.yaml.in > "$dir/livekit.yaml"
  printf 'keys:\n  %s: "%s"\n' "$ECHO_LK_KEY" "$ECHO_LK_SECRET" >> "$dir/livekit.yaml"
)
install -m 644 echo-media.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now echo-media.service
