# DSH Peer Link public relay

`server.py` is a small, zero-third-party-dependency public relay for DSH Peer Link. Both DSH nodes connect **outbound** over HTTPS and poll the relay; neither node needs a public IP or a forwarded port. The relay keeps a directory of connected nodes and in-memory per-recipient queues, and issues a signed per-direction token for each pair.

## Requirements

- Python 3.10+ (validated with Python 3.12)
- A public HTTPS certificate for the relay's IP address or domain
- Port 443 reachable; port 80 reachable only for certificate renewal (HTTP-01)
- Outbound internet access from both DSH nodes

Tested on Ubuntu 24.04 with a Let's Encrypt **IP address certificate** (`shortlived` profile, six-day lifetime). A normal domain certificate also works; the relay only needs `--cert` and `--key` paths.

## Files and data

| Path | Purpose |
|---|---|
| `/opt/dsh-peer-relay/server.py` | Relay program. |
| `/opt/dsh-peer-relay/password` | Shared relay connection password, mode `600`, one line. Both DSH nodes enter this password in the settings page. |
| `/opt/dsh-peer-relay/signing.key` | Persistent random key used to sign per-direction peer tokens; created on first start, mode `600`. |
| `/etc/letsencrypt/live/dsh-peer-relay/` | TLS certificate and private key (with Certbot). |

The password and signing key are never included in this repository. Use file permissions readable only by the relay service account (the example systemd unit runs as root).

## Run manually

```bash
sudo mkdir -p /opt/dsh-peer-relay
sudo install -m 755 relay/server.py /opt/dsh-peer-relay/server.py
printf '%s\n' 'replace-with-a-long-random-password' | sudo tee /opt/dsh-peer-relay/password >/dev/null
sudo chmod 600 /opt/dsh-peer-relay/password
sudo /usr/bin/python3 /opt/dsh-peer-relay/server.py \
  --host 0.0.0.0 --port 443 \
  --cert /etc/letsencrypt/live/dsh-peer-relay/fullchain.pem \
  --key /etc/letsencrypt/live/dsh-peer-relay/privkey.pem \
  --password-file /opt/dsh-peer-relay/password \
  --signing-key-file /opt/dsh-peer-relay/signing.key
```

`--no-tls` is available for local testing only. The relay exposes `GET /health` for readiness checks.

## systemd

```ini
# /etc/systemd/system/dsh-peer-relay.service
[Unit]
Description=DSH Peer Link public relay
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=root
ExecStart=/usr/bin/python3 /opt/dsh-peer-relay/server.py --host 0.0.0.0 --port 443 --cert /etc/letsencrypt/live/dsh-peer-relay/fullchain.pem --key /etc/letsencrypt/live/dsh-peer-relay/privkey.pem --password-file /opt/dsh-peer-relay/password --signing-key-file /opt/dsh-peer-relay/signing.key
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now dsh-peer-relay.service
curl -fsS https://YOUR_RELAY_HOST/health
```

### Certificate renewal

For an IP certificate, use Certbot 5.4+ (the Ubuntu 24.04 apt package is older):

```bash
sudo certbot certonly --standalone --non-interactive --agree-tos \
  --register-unsafely-without-email \
  --cert-name dsh-peer-relay \
  --ip-address YOUR_PUBLIC_IP \
  --preferred-profile shortlived --preferred-challenges http
```

Install Certbot 5.x in its own venv and add a timer/service (or use the existing Certbot scheduler) that runs:

```bash
/opt/dsh-peer-relay/certbot-venv/bin/certbot renew --quiet --non-interactive \
  --deploy-hook "systemctl restart dsh-peer-relay"
```

Because IP certificates are short-lived, make sure the timer runs more often than daily. A normal 90-day domain certificate can use the distribution's Certbot timer instead.

## API

The relay implements the peer-link protocol consumed by the plugin:

- `POST /relay/register` with `{ protocol: 1, name, secret, clientId? }` — returns `{ clientId, peers: [{ name, token }] }`. Requires the relay connection password. The background directory sync in the plugin calls this every five seconds.
- `GET /dsh-peer-link/v1/info` — target presence/name for a signed peer token.
- `POST /dsh-peer-link/v1/messages` — queue a message for the token's target.
- `GET /dsh-peer-link/v1/pending` — fetch messages sent to this node by that target.
- `POST /dsh-peer-link/v1/ack` — acknowledge/reject processed message IDs.

Tokens are HMAC-SHA256 signed with `signing.key` and identify the caller, target, and both node names; no raw relay password is accepted outside `/relay/register`. State is in memory: directory presence expires after 10 minutes, messages after one hour, and a recipient queue holds at most 500 messages. Restarting the relay drops queued messages and presence, but clients re-register automatically.

## Security notes

- Terminating TLS at the relay means the relay operator can read message contents; this is not end-to-end encryption. Use a trusted relay and HTTPS for all nodes.
- Keep the password file and signing key private. If either leaks, rotate it and restart the relay (the password change requires both DSH nodes to reconnect with the new value; the signing key change invalidates issued tokens, but clients get new tokens on their next registration).
- The relay is not a general proxy and exposes no DSH management interface.
