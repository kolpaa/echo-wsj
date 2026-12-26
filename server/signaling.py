"""In-memory LiveKit room access and legacy two-slot WebRTC rendezvous."""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
import unicodedata
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOM = re.compile(r"[0-9a-f]{64}")
TOKEN = re.compile(r"[A-Za-z0-9_-]{32}")
ENVELOPE = re.compile(r"[A-Za-z0-9+/]{40,64000}={0,2}")
TTL = 180
GROUP_LIMIT = 12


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


def encode(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=")


class LiveKit:
    """Grant only room-scoped joining to clients. Admin grants stay on loopback."""

    def __init__(self, key, secret):
        self.key = key
        self.secret = secret.encode()

    def sign(self, video, **claims):
        now = int(time.time())
        payload = dict(iss=self.key, iat=now, nbf=now - 5, exp=now + 90, video=video, **claims)
        parts = [encode(json.dumps(part, separators=(",", ":")).encode())
                 for part in ({"alg": "HS256", "typ": "JWT"}, payload)]
        body = b".".join(parts)
        return (body + b"." + encode(hmac.digest(self.secret, body, "sha256"))).decode()

    def access(self, room, member, host):
        grants = dict(room=room, roomJoin=True, canPublish=True, canSubscribe=True,
                      canPublishData=True, canUpdateOwnMetadata=False)
        metadata = json.dumps({"avatar": member["avatar"], "host": host})
        return self.sign(grants, sub=member["identity"], name=member["name"], metadata=metadata)

    def control(self, method, room, identity=None):
        if method == "RemoveParticipant":
            grants = dict(roomAdmin=True, room=room)
            body = dict(room=room, identity=identity)
        elif method == "DeleteRoom":
            grants, body = dict(roomCreate=True), dict(room=room)
        elif method == "CreateRoom":
            grants = dict(roomCreate=True)
            body = dict(name=room, max_participants=GROUP_LIMIT, empty_timeout=TTL + 30,
                        departure_timeout=TTL)
        else:
            raise ValueError("Invalid RoomService method")
        headers = {"Content-Type": "application/json", "Authorization": "Bearer " + self.sign(grants)}
        conn = HTTPConnection("127.0.0.1", 7880, timeout=3)
        try:
            conn.request("POST", "/twirp/livekit.RoomService/" + method, json.dumps(body), headers)
            response = conn.getresponse()
            result = response.read(65536)
            if response.status == 200:
                return
            # The SDK may already have disconnected when leave or end arrives.
            if response.status == 404 and method != "CreateRoom":
                error = json.loads(result)
                if isinstance(error, dict) and error.get("code") == "not_found":
                    return
            raise OSError("LiveKit RoomService error")
        finally:
            conn.close()


class Group:
    def __init__(self, owner):
        self.owner = owner
        # A new SFU namespace on every creation keeps old JWTs out of a new call.
        self.room = secrets.token_urlsafe(24)
        self.members = {}
        self.removed = set()
        self.mutex = threading.Lock()
        self.locked = self.created = self.closed = False
        self.until = time.monotonic() + TTL

    def prune(self, now):
        self.members = {token: member for token, member in self.members.items()
                        if member["until"] > now}
        if now >= self.until:
            self.closed = True


class Groups:
    actions = ("create", "join", "refresh", "leave", "end", "remove", "lock", "unlock")

    def __init__(self, livekit, relay, limit=32):
        self.livekit, self.relay = livekit, relay
        self.limit = limit
        self.rooms = {}
        self.lock = threading.Lock()

    def expire(self):
        now = time.monotonic()
        with self.lock:
            for key, group in list(self.rooms.items()):
                # Never wait for RoomService while holding the global lock.
                if group.mutex.acquire(blocking=False):
                    try:
                        group.prune(now)
                        if group.closed:
                            del self.rooms[key]
                    finally:
                        group.mutex.release()

    def request(self, data):
        if not isinstance(data, dict):
            return 400, {"error": "invalid"}
        key, token, action = (data.get(k) for k in ("id", "token", "action"))
        name, avatar, target = data.get("name"), data.get("avatar", 0), data.get("target")
        if (not isinstance(key, str) or not ROOM.fullmatch(key) or not isinstance(token, str)
                or not TOKEN.fullmatch(token) or action not in self.actions
                or type(avatar) is not int or not 0 <= avatar <= 7):
            return 400, {"error": "invalid"}
        if action in ("create", "join") or "name" in data:
            if (not isinstance(name, str) or not 1 <= len(name.strip()) <= 32
                    or any(unicodedata.category(c) in ("Cc", "Cs", "Zl", "Zp")
                           or unicodedata.bidirectional(c) in ("LRE", "RLE", "LRO", "RLO", "PDF")
                           for c in name)
                    or not any(c.isprintable() and not c.isspace() for c in name)):
                return 400, {"error": "invalid"}
        if action == "remove" and (not isinstance(target, str) or not re.fullmatch(r"[\w-]{22}", target, re.ASCII)):
            return 400, {"error": "invalid"}
        if not self.livekit.key or not self.livekit.secret:
            return 503, {"error": "unavailable"}
        with self.lock:
            group = self.rooms.get(key)
            if not group:
                if action != "create":
                    return 404, {"error": "expired"}
                if len(self.rooms) >= self.limit:
                    return 503, {"error": "busy"}
                group = self.rooms[key] = Group(token)
        with group.mutex:
            group.prune(time.monotonic())
            if group.closed:
                return 404, {"error": "expired"}
            try:
                response = self._perform(group, action, token, name, avatar, target)
            except (OSError, HTTPException, ValueError):
                if not group.created:
                    group.closed = True
                response = 503, {"error": "unavailable"}
            if group.closed:
                with self.lock:
                    del self.rooms[key]
            return response

    def _perform(self, group, action, token, name, avatar, target):
        host = token == group.owner
        member = group.members.get(token)
        if token in group.removed or (action == "create" and not host):
            return 403, {"error": "forbidden"}
        if not group.created:
            if action != "create":
                return 503, {"error": "busy"}
            self.livekit.control("CreateRoom", group.room)
            group.created = True
        if action in ("create", "join", "refresh"):
            if not member:
                if action == "refresh":
                    return 404, {"error": "expired"}
                if group.locked and not host:
                    return 403, {"error": "locked"}
                if len(group.members) >= GROUP_LIMIT:
                    return 409, {"error": "full"}
                member = group.members[token] = dict(identity=secrets.token_urlsafe(16),
                                                      name=name.strip(), avatar=avatar, ice_until=0)
            now = time.monotonic()
            group.until = member["until"] = now + TTL
            if member["ice_until"] <= now:
                member["ice"] = self.relay()
                member["ice_until"] = now + 480
            return 200, dict(jwt=self.livekit.access(group.room, member, host),
                             identity=member["identity"], host=host, locked=group.locked,
                             limit=GROUP_LIMIT, iceServers=member["ice"])
        if not member or (action != "leave" and not host):
            return 403, {"error": "forbidden"}
        if action == "end":
            self.livekit.control("DeleteRoom", group.room)
            group.closed = True
        elif action in ("lock", "unlock"):
            group.locked = action == "lock"
        elif action == "leave":
            del group.members[token]
        elif action == "remove":
            victim = next((t for t, m in group.members.items() if m["identity"] == target), None)
            if not victim or victim == group.owner:
                return 403, {"error": "forbidden"}
            self.livekit.control("RemoveParticipant", group.room, target)
            group.removed.add(victim)
            del group.members[victim]
        return 200, {"ok": True}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        if self.path not in ("/api/signal", "/api/room"):
            return self.send_error(404)
        group = self.path == "/api/room"
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= (4096 if group else 65536) or self.headers.get_content_type() != "application/json":
                raise ValueError()
            data = json.loads(self.rfile.read(length))
        except (ValueError, RecursionError):
            if not group:
                return self.send_error(400)
            data = None
        service = self.server.groups if group else self.server.rooms
        status, reply = service.request(data)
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
        self.groups.expire()


if __name__ == "__main__":
    with Server(("127.0.0.1", int(os.getenv("ECHO_PORT", "18147"))), Handler) as server:
        server.rooms = Rooms(os.getenv("ECHO_RELAY"), os.getenv("ECHO_SECRET", "").encode())
        livekit = LiveKit(os.getenv("ECHO_LK_KEY", ""), os.getenv("ECHO_LK_SECRET", ""))
        server.groups = Groups(livekit, server.rooms.relay)
        server.serve_forever(poll_interval=2)
