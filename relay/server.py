#!/usr/bin/env python3
"""Zero-dependency public relay for DSH Peer Link.

Both DSH nodes connect outbound to this relay over HTTPS and poll it. The relay
keeps a directory of connected nodes and routes authenticated messages between
them, so neither node needs a public IP or a forwarded port.
"""

import argparse
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import ssl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PROTOCOL_VERSION = 1
CLIENT_TTL_SECONDS = 600
MESSAGE_TTL_SECONDS = 3600
QUEUE_LIMIT = 500
PENDING_LIMIT = 100
MAX_BODY_BYTES = 256 * 1024
REGISTER_RATE_WINDOW = 60
REGISTER_RATE_LIMIT = 120

TOKEN_RE = re.compile(r"^[\x21-\x7e]{16,512}$")
MESSAGE_ID_RE = re.compile(r"^[\x21-\x7e]{8,128}$")
CLIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")
NAME_RE = re.compile(r"^[\w.\-]{1,48}$", re.UNICODE)

STATE_LOCK = threading.RLock()
CLIENTS = {}
QUEUES = {}
REGISTER_RATE = {}
SIGNING_KEY = b""
RELAY_PASSWORD = ""


class RelayRequestError(Exception):
    """A request error that can be returned to a client without a traceback."""

    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def b64u_encode(value):
    """Encode bytes as unpadded URL-safe base64."""
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def b64u_decode(value):
    """Decode unpadded URL-safe base64."""
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def is_valid_name(value):
    """Return whether a value satisfies the peer node-name constraints."""
    return isinstance(value, str) and bool(NAME_RE.fullmatch(value)) and len(value.encode("utf-8")) <= 48


def token_payload(from_id, from_name, to_id, to_name):
    """Build the signed, self-describing bearer token for one directed pair."""
    return {"v": PROTOCOL_VERSION, "f": from_id, "fn": from_name, "t": to_id, "tn": to_name}


def make_token(payload):
    """Sign a token payload with the relay's persistent signing key."""
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    payload_b64 = b64u_encode(raw)
    signature = hmac.new(SIGNING_KEY, payload_b64.encode("ascii"), hashlib.sha256).digest()
    return payload_b64 + "." + b64u_encode(signature)


def parse_token(token):
    """Verify a bearer token and return its payload."""
    if not isinstance(token, str) or not TOKEN_RE.fullmatch(token):
        raise RelayRequestError(401, "unauthorized", "A valid relay token is required")
    parts = token.split(".")
    if len(parts) != 2:
        raise RelayRequestError(401, "unauthorized", "A valid relay token is required")
    payload_b64, signature_b64 = parts
    expected = hmac.new(SIGNING_KEY, payload_b64.encode("ascii"), hashlib.sha256).digest()
    try:
        signature = b64u_decode(signature_b64)
        raw = b64u_decode(payload_b64)
    except Exception:
        raise RelayRequestError(401, "unauthorized", "A valid relay token is required")
    if not hmac.compare_digest(signature, expected):
        raise RelayRequestError(401, "unauthorized", "A valid relay token is required")
    try:
        payload = json.loads(raw.decode("utf-8"))
    except Exception:
        raise RelayRequestError(401, "unauthorized", "A valid relay token is required")
    if (not isinstance(payload, dict)
            or payload.get("v") != PROTOCOL_VERSION
            or not all(isinstance(payload.get(k), str) for k in ("f", "fn", "t", "tn"))
            or not CLIENT_ID_RE.fullmatch(payload["f"])
            or not CLIENT_ID_RE.fullmatch(payload["t"])
            or not is_valid_name(payload["fn"])
            or not is_valid_name(payload["tn"])):
        raise RelayRequestError(401, "unauthorized", "A valid relay token is required")
    return payload


def bearer_token(header_value):
    """Extract a bearer token from an Authorization header."""
    if not isinstance(header_value, str) or not header_value.startswith("Bearer "):
        raise RelayRequestError(401, "unauthorized", "Bearer token required")
    token = header_value[len("Bearer "):].strip()
    if not token:
        raise RelayRequestError(401, "unauthorized", "Bearer token required")
    return token


def purge_expired(now):
    """Forget expired presence records; queued messages are kept until acked or expired."""
    for client_id in [cid for cid, record in CLIENTS.items() if now - record["lastSeen"] > CLIENT_TTL_SECONDS]:
        CLIENTS.pop(client_id, None)
    for recipient_id in list(QUEUES):
        queue = QUEUES.get(recipient_id)
        if not queue:
            QUEUES.pop(recipient_id, None)
            continue
        queue[:] = [entry for entry in queue if now - entry["receivedAt"] <= MESSAGE_TTL_SECONDS]
    for address in list(REGISTER_RATE):
        bucket = [stamp for stamp in REGISTER_RATE[address] if now - stamp < REGISTER_RATE_WINDOW]
        if bucket:
            REGISTER_RATE[address] = bucket
        else:
            REGISTER_RATE.pop(address, None)


def allow_register(address, now):
    """Apply a small per-IP registration rate limit."""
    bucket = REGISTER_RATE.get(address, [])
    bucket[:] = [stamp for stamp in bucket if now - stamp < REGISTER_RATE_WINDOW]
    if len(bucket) >= REGISTER_RATE_LIMIT:
        raise RelayRequestError(429, "rate_limited", "Too many relay registrations; retry soon")
    bucket.append(now)
    REGISTER_RATE[address] = bucket


def check_password(candidate):
    """Compare a supplied relay password without leaking prefix timing."""
    left = hashlib.sha256(candidate.encode("utf-8")).digest()
    right = hashlib.sha256(RELAY_PASSWORD.encode("utf-8")).digest()
    if not hmac.compare_digest(left, right):
        raise RelayRequestError(401, "invalid_password", "Invalid relay connection password")


def touch_client(client_id, now):
    """Refresh presence for a registered client when it calls the relay."""
    record = CLIENTS.get(client_id)
    if record is not None:
        record["lastSeen"] = now


def registration_directory(self_id, self_name, now):
    """Build peer descriptors and per-direction tokens for every other live client."""
    peers = []
    seen_names = set()
    ordered = sorted(
        ((cid, record) for cid, record in CLIENTS.items() if cid != self_id),
        key=lambda item: (-item[1]["lastSeen"], item[1]["name"], item[0]),
    )
    for other_id, record in ordered:
        name = record["name"]
        if name in seen_names:
            continue
        seen_names.add(name)
        token = make_token(token_payload(self_id, self_name, other_id, name))
        if len(token) > 512:
            continue
        peers.append({"name": name, "token": token})
    return peers


def message_entry(raw, from_id, now):
    """Copy only the peer-protocol fields that should be delivered to the target."""
    if not isinstance(raw, dict):
        raise RelayRequestError(400, "invalid_message", "Message body must be a JSON object")
    if raw.get("protocol") != PROTOCOL_VERSION:
        raise RelayRequestError(400, "unsupported_protocol", "Unsupported peer-link protocol version")
    if not isinstance(raw.get("id"), str) or not MESSAGE_ID_RE.fullmatch(raw["id"]):
        raise RelayRequestError(400, "invalid_message_id", "Message id must be 8–128 visible ASCII characters")
    if not isinstance(raw.get("from"), str):
        raise RelayRequestError(400, "invalid_message", "Message from must be a string")
    if not isinstance(raw.get("text"), str) or not raw["text"].strip():
        raise RelayRequestError(400, "invalid_message", "Message text must contain non-whitespace text")
    if len(raw["text"].encode("utf-8")) > 64 * 1024:
        raise RelayRequestError(413, "message_too_large", "Message text exceeds the relay limit")
    message = {
        "protocol": PROTOCOL_VERSION,
        "id": raw["id"],
        "from": raw["from"],
        "text": raw["text"],
    }
    if isinstance(raw.get("senderSessionId"), str):
        message["senderSessionId"] = raw["senderSessionId"]
    if isinstance(raw.get("sentAt"), (int, float)):
        message["sentAt"] = raw["sentAt"]
    return {"fromId": from_id, "id": raw["id"], "message": message, "receivedAt": now}


class RelayHandler(BaseHTTPRequestHandler):
    """Serve the small fixed relay API; all bodies are JSON."""

    protocol_version = "HTTP/1.1"
    server_version = "DSHPeerRelay/1"
    sys_version = ""

    def log_message(self, fmt, *args):
        """Keep access logs quiet; lifecycle events are printed explicitly."""
        return

    def _send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.send_header("cache-control", "no-store")
        self.send_header("connection", "close")
        self.end_headers()
        self.close_connection = True
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_error(self, error):
        if isinstance(error, RelayRequestError):
            self._send_json(error.status, {"error": {"code": error.code, "message": error.message}})
        else:
            self._send_json(500, {"error": {"code": "relay_internal_error", "message": "The relay could not process the request"}})

    def _read_json(self):
        content_type = self.headers.get("content-type", "")
        if content_type.split(";", 1)[0].strip().lower() != "application/json":
            raise RelayRequestError(415, "unsupported_media_type", "Content-Type must be application/json")
        length_header = self.headers.get("content-length", "")
        try:
            length = int(length_header)
        except ValueError:
            raise RelayRequestError(411, "length_required", "Content-Length is required")
        if length < 0 or length > MAX_BODY_BYTES:
            raise RelayRequestError(413, "request_too_large", "Request body exceeds the relay limit")
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            raise RelayRequestError(400, "invalid_json", "Request body must be valid JSON")
        if not isinstance(body, dict):
            raise RelayRequestError(400, "invalid_request", "Request body must be a JSON object")
        return body

    def _path(self):
        return self.path.split("?", 1)[0]

    def do_GET(self):
        try:
            self._handle_get()
        except Exception as error:
            self._send_error(error)

    def do_POST(self):
        try:
            self._handle_post()
        except Exception as error:
            self._send_error(error)

    def _handle_get(self):
        path = self._path()
        if path == "/health":
            self._send_json(200, {"ok": True, "service": "dsh-peer-relay", "protocol": PROTOCOL_VERSION})
            return
        if path == "/dsh-peer-link/v1/info":
            payload = parse_token(bearer_token(self.headers.get("authorization")))
            now = time.time()
            with STATE_LOCK:
                purge_expired(now)
                target = CLIENTS.get(payload["t"])
                if target is None:
                    raise RelayRequestError(404, "peer_offline", "The peer is not connected to the relay")
                touch_client(payload["f"], now)
                target_name = target["name"]
            self._send_json(200, {
                "protocol": PROTOCOL_VERSION,
                "node": {"name": target_name},
                "inbox": {"sessionId": None, "title": f"DSH Peer Inbox · {target_name}"},
            })
            return
        if path == "/dsh-peer-link/v1/pending":
            payload = parse_token(bearer_token(self.headers.get("authorization")))
            now = time.time()
            with STATE_LOCK:
                purge_expired(now)
                touch_client(payload["f"], now)
                queue = QUEUES.get(payload["f"], [])
                messages = [
                    entry["message"] for entry in queue
                    if entry["fromId"] == payload["t"]
                ][:PENDING_LIMIT]
            self._send_json(200, {"protocol": PROTOCOL_VERSION, "messages": messages})
            return
        raise RelayRequestError(404, "not_found", "Not found")

    def _handle_post(self):
        path = self._path()
        if path == "/relay/register":
            self._handle_register()
            return
        if path == "/dsh-peer-link/v1/messages":
            self._handle_message()
            return
        if path == "/dsh-peer-link/v1/ack":
            self._handle_ack()
            return
        raise RelayRequestError(404, "not_found", "Not found")

    def _handle_register(self):
        body = self._read_json()
        if body.get("protocol") != PROTOCOL_VERSION:
            raise RelayRequestError(400, "unsupported_protocol", "Unsupported relay protocol version")
        name = body.get("name")
        password = body.get("secret")
        client_id = body.get("clientId")
        if not is_valid_name(name):
            raise RelayRequestError(400, "invalid_name", "Invalid node name")
        if not isinstance(password, str) or len(password) < 8 or len(password) > 512:
            raise RelayRequestError(400, "invalid_password", "Invalid relay password")
        if client_id is not None and (not isinstance(client_id, str) or not CLIENT_ID_RE.fullmatch(client_id)):
            raise RelayRequestError(400, "invalid_client_id", "Invalid client id")
        now = time.time()
        address = self.client_address[0] if self.client_address else "unknown"
        with STATE_LOCK:
            allow_register(address, now)
            check_password(password)
            purge_expired(now)
            if client_id is None:
                client_id = secrets.token_hex(16)
            existed = client_id in CLIENTS
            previous_name = CLIENTS.get(client_id, {}).get("name")
            CLIENTS[client_id] = {"name": name, "lastSeen": now}
            peers = registration_directory(client_id, name, now)
            if not existed or previous_name != name:
                print(f"[relay] registered {name} ({client_id[:8]}…), {len(peers)} peer(s)", flush=True)
        self._send_json(200, {
            "ok": True,
            "protocol": PROTOCOL_VERSION,
            "clientId": client_id,
            "name": name,
            "peers": peers,
        })

    def _handle_message(self):
        payload = parse_token(bearer_token(self.headers.get("authorization")))
        body = self._read_json()
        if body.get("from") != payload["fn"]:
            raise RelayRequestError(403, "sender_mismatch", "The message sender does not match this relay token")
        now = time.time()
        entry = message_entry(body, payload["f"], now)
        with STATE_LOCK:
            purge_expired(now)
            touch_client(payload["f"], now)
            queue = QUEUES.setdefault(payload["t"], [])
            duplicate = any(item["fromId"] == payload["f"] and item["id"] == entry["id"] for item in queue)
            if not duplicate:
                if len(queue) >= QUEUE_LIMIT:
                    raise RelayRequestError(503, "queue_full", "The peer's relay queue is full")
                queue.append(entry)
            target_name = payload["tn"]
        self._send_json(200, {
            "accepted": True,
            "messageId": entry["id"],
            "peer": target_name,
            "inbox": {"sessionId": "relay", "title": f"DSH Peer Inbox · {target_name}"},
            "receivedAt": int(now * 1000),
            "duplicate": duplicate,
        })

    def _handle_ack(self):
        payload = parse_token(bearer_token(self.headers.get("authorization")))
        body = self._read_json()
        if body.get("protocol") != PROTOCOL_VERSION:
            raise RelayRequestError(400, "unsupported_protocol", "Unsupported peer-link protocol version")
        ids = body.get("ids")
        rejected_raw = body.get("rejected", [])
        if not isinstance(ids, list) or not all(isinstance(item, str) for item in ids):
            raise RelayRequestError(400, "invalid_ack", "Ack ids must be strings")
        if not isinstance(rejected_raw, list):
            raise RelayRequestError(400, "invalid_ack", "Rejected ids must be a list")
        rejected_ids = []
        for item in rejected_raw:
            if isinstance(item, str):
                rejected_ids.append(item)
            elif isinstance(item, dict) and isinstance(item.get("id"), str):
                rejected_ids.append(item["id"])
            else:
                raise RelayRequestError(400, "invalid_ack", "Rejected ids must contain ids")
        remove_ids = set(ids) | set(rejected_ids)
        now = time.time()
        with STATE_LOCK:
            purge_expired(now)
            touch_client(payload["f"], now)
            queue = QUEUES.get(payload["f"], [])
            acknowledged = []
            rejected = []
            remaining_queue = []
            for entry in queue:
                if entry["fromId"] != payload["t"]:
                    remaining_queue.append(entry)
                    continue
                if entry["id"] in remove_ids:
                    if entry["id"] in set(ids):
                        acknowledged.append(entry["id"])
                    else:
                        rejected.append(entry["id"])
                else:
                    remaining_queue.append(entry)
            if remaining_queue:
                QUEUES[payload["f"]] = remaining_queue
            else:
                QUEUES.pop(payload["f"], None)
            remaining = sum(1 for entry in remaining_queue if entry["fromId"] == payload["t"])
        self._send_json(200, {
            "acknowledged": acknowledged,
            "rejected": rejected,
            "remaining": remaining,
        })


class RelayHTTPServer(ThreadingHTTPServer):
    """Threaded HTTPS server with reusable addresses."""

    allow_reuse_address = True
    daemon_threads = True


def load_signing_key(path):
    """Load the persistent token-signing key, creating it once if absent."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    if not os.path.exists(path):
        key = secrets.token_bytes(32)
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as handle:
                handle.write(key)
        except FileExistsError:
            pass
    with open(path, "rb") as handle:
        key = handle.read().strip()
    if len(key) < 32:
        raise RuntimeError("The relay signing key must contain at least 32 bytes")
    return key


def main():
    """Parse arguments and serve the relay until interrupted."""
    global SIGNING_KEY, RELAY_PASSWORD
    parser = argparse.ArgumentParser(description="DSH Peer Link public relay")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=443)
    parser.add_argument("--cert", default="/etc/letsencrypt/live/dsh-peer-relay/fullchain.pem")
    parser.add_argument("--key", default="/etc/letsencrypt/live/dsh-peer-relay/privkey.pem")
    parser.add_argument("--no-tls", action="store_true")
    parser.add_argument("--password-file", default="/opt/dsh-peer-relay/password")
    parser.add_argument("--signing-key-file", default="/opt/dsh-peer-relay/signing.key")
    args = parser.parse_args()
    with open(args.password_file, "r", encoding="utf-8") as handle:
        RELAY_PASSWORD = handle.read().strip()
    if len(RELAY_PASSWORD) < 8:
        raise RuntimeError("Relay password file must contain at least 8 characters")
    SIGNING_KEY = load_signing_key(args.signing_key_file)
    server = RelayHTTPServer((args.host, args.port), RelayHandler)
    if not args.no_tls:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(args.cert, args.key)
        server.socket = context.wrap_socket(server.socket, server_side=True)
    print(f"[relay] listening on {'http' if args.no_tls else 'https'}://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
