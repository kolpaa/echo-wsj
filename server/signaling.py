"""Small two-slot WebRTC rendezvous. No persistent user or call storage."""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOM = re.compile(r"[0-9a-f]{64}")
TOKEN = re.compile(r"[A-Za-z0-9_-]{32}")
ENVELOPE = re.compile(r"[A-Za-z0-9+/]{40,64000}={0,2}")
TTL = 180


class Rooms:
    def __init__(self, address=None, secret=None, limit=200):
        self.address, self.secret = address, secret
        self.limit = limit
        self.rooms = {}
        self.lock = threading.Lock()

    def expire(self):
        with self.lock:
            now = time.monotonic()
            for key, room in list(self.rooms.items()):
                if room["until"] <= now:
                    del self.rooms[key]

    def relay(self):
        if not self.address or not self.secret:
            return []
        name = f"{int(time.time()) + 600}:{secrets.token_hex(12)}"
        mac = hmac.new(self.secret, name.encode(), hashlib.sha1).digest()
        endpoint = self.address + ":3478"
        return [{"urls": "stun:" + endpoint},
                {"urls": ["turn:" + endpoint + "?transport=" + p for p in ("udp", "tcp")],
                 "username": name, "credential": base64.b64encode(mac).decode()}]

    def request(self, data):
        if not isinstance(data, dict):
            return 400, {"error": "invalid"}
        key, token, host, action = (data.get(k) for k in ("id", "token", "host", "action"))
        if (not isinstance(key, str) or not ROOM.fullmatch(key) or not isinstance(token, str)
                or not TOKEN.fullmatch(token) or not isinstance(host, bool)):
            return 400, {"error": "invalid"}
        side, peer = ("host", "guest") if host else ("guest", "host")
        now = time.monotonic()
        with self.lock:
            room = self.rooms.get(key)
            if room and room["until"] <= now:
                del self.rooms[key]
                room = None
            if action == "open":
                if host and not room:
                    if len(self.rooms) >= self.limit:
                        return 503, {"error": "busy"}
                    room = self.rooms[key] = {"host": token, "until": now + TTL}
                if not room:
                    return 404, {"error": "expired"}
                if not host and "guest" not in room and room["host"] != token:
                    room["guest"] = token
                if room.get(side) != token:
                    return 409, {"error": "full"}
                return 200, {"ok": True}
            if not room or room.get(side) != token:
                return 404, {"error": "expired"}
            if action == "end":
                del self.rooms[key]
                return 200, {"ok": True}
            if action != "sync":
                return 400, {"error": "invalid"}
            if "payload" in data:
                payload = data["payload"]
                if not isinstance(payload, str) or not ENVELOPE.fullmatch(payload):
                    return 400, {"error": "invalid"}
                room[side + "_data"] = payload
            room["until"] = now + TTL
            paired = "guest" in room
            reply = {"paired": paired, "payload": room.get(peer + "_data")}
            if paired and data.get("ice") is True:
                # Credentials are short-lived and specific to the participant.
                if side + "_ice" not in room:
                    room[side + "_ice"] = self.relay()
                reply["iceServers"] = room[side + "_ice"]
            return 200, reply


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        if self.path != "/api/signal":
            return self.send_error(404)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 65536 or self.headers.get_content_type() != "application/json":
                raise ValueError()
            data = json.loads(self.rfile.read(length))
        except (ValueError, RecursionError):
            return self.send_error(400)
        status, reply = self.server.rooms.request(data)
        body = json.dumps(reply, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class Server(ThreadingHTTPServer):
    def service_actions(self):
        self.rooms.expire()


if __name__ == "__main__":
    with Server(("127.0.0.1", int(os.getenv("ECHO_PORT", "18147"))), Handler) as server:
        server.rooms = Rooms(os.getenv("ECHO_RELAY"), os.getenv("ECHO_SECRET", "").encode())
        server.serve_forever(poll_interval=2)
