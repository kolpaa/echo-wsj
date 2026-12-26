import base64
import concurrent.futures
import hmac
import json
import threading
import unittest
from http.client import HTTPConnection
from unittest.mock import patch
from server.signaling import Groups, Handler, LiveKit, Rooms, Server, TTL


class Calls(unittest.TestCase):
    def setUp(self):
        self.rooms = Rooms('192.0.2.1', b'test only', limit=1)
        self.host = dict(id='f'*64, host=True, token='A'*32)
        self.guest = dict(id='f'*64, host=False, token='B'*32)

    def send(self, participant, action='open', **params):
        return self.rooms.request({**participant, 'action': action, **params})

    def test_limit_and_expiry(self):
        self.assertEqual(self.send(self.guest)[0],404)
        with patch('time.monotonic',return_value=100):
            self.assertEqual(self.send(self.host)[0],200)
            self.assertEqual(self.send(self.host,id='b'*64)[0],503)
        with patch('time.monotonic',return_value=101+TTL):
            self.rooms.expire()
            self.assertEqual(self.send(self.guest)[0],404)
            self.assertEqual(len(self.rooms.rooms),0)

    def test_invite_is_single_use(self):
        self.send(self.host)
        self.assertEqual(self.send(self.host)[0],200)
        with concurrent.futures.ThreadPoolExecutor(8) as pool:
            codes=list(pool.map(lambda c:self.send(self.guest,token=c*32)[0], 'BCDEFGHI'))
        self.assertEqual(codes.count(200),1)
        self.assertEqual(codes.count(409),7)
        self.assertEqual(self.send(self.guest,'end',token='Z'*32)[0],404)
        self.assertEqual(self.send(self.host,'end')[0],200)
        self.assertEqual(self.send(self.guest)[0],404)

    def test_signals_and_relay_credentials(self):
        self.send(self.host)
        self.assertNotIn('iceServers', self.send(self.host,'sync',ice=True)[1])
        self.assertEqual(self.send(self.host,'sync',payload='-'*50)[0],400)
        self.assertEqual(self.send(self.host,'sync',payload='C'*64001)[0],400)
        self.assertEqual(self.send(self.host,'sync',payload='C'*120)[0],200)
        self.send(self.guest)
        a=self.send(self.host,'sync',ice=True)[1]
        b=self.send(self.guest,'sync',ice=True)[1]
        self.assertIsNone(a['payload'])
        self.assertEqual(b['payload'],'C'*120)
        self.assertNotEqual(a['iceServers'][1]['credential'],b['iceServers'][1]['credential'])
        self.assertNotIn('token',str(b))
        self.assertNotIn('test only',str(b))

    def test_bad_requests(self):
        for body in [[],{},False,None,dict(self.host,host='0'),dict(self.host,id='123')]:
            self.assertEqual(self.rooms.request(body)[0],400)


class GroupCalls(unittest.TestCase):
    def setUp(self):
        # No production network, tokens, or real TURN credentials.
        self.client = LiveKit("test-issuer", "fixture-signing-key")
        self.rooms = Rooms("192.0.2.1", b"fixture-relay-key")
        self.groups = Groups(self.client, self.rooms.relay, limit=1)
        self.owner = dict(id="a"*64, token="H"*32, action="create", name="Илья", avatar=7)
        self.guest = dict(id="a"*64, token="B"*32, action="join", name="Вика")
        patcher = patch("server.signaling.HTTPConnection")
        self.connection = patcher.start()
        self.addCleanup(patcher.stop)
        self.rpc = self.connection.return_value
        response = self.rpc.getresponse.return_value
        response.status, response.read.return_value = 200, b"{}"

    def send(self, participant, **params):
        return self.groups.request({**participant, **params})

    def claims(self, token):
        header, payload, signature = token.split(".")
        signature = base64.urlsafe_b64decode(signature + "==")
        expected = hmac.digest(b"fixture-signing-key", (header + "." + payload).encode(), "sha256")
        self.assertEqual(signature, expected)
        self.assertEqual(json.loads(base64.urlsafe_b64decode(header + "=="))["alg"], "HS256")
        return json.loads(base64.urlsafe_b64decode(payload + "=="))

    def check_rpc(self, method, grant, **fields):
        self.connection.assert_called_with("127.0.0.1", 7880, timeout=3)
        verb, path, body, headers = self.rpc.request.call_args.args
        self.assertEqual((verb, path), ("POST", "/twirp/livekit.RoomService/" + method))
        self.assertEqual(headers["Content-Type"], "application/json")
        self.assertEqual(json.loads(body), fields)
        auth, jwt = headers["Authorization"].split()
        self.assertEqual(auth, "Bearer")
        self.assertEqual(self.claims(jwt)["video"], grant)

    def test_scoped_tokens(self):
        with patch("time.time", return_value=1000):
            status, a = self.send(self.owner)
            self.assertEqual(status, 200)
            status, b = self.send(self.guest, host=True, metadata='{"host":true}')
            self.assertEqual(status, 200)
        self.assertEqual(a["limit"], 12)
        self.assertNotEqual(a["iceServers"][1]["username"], b["iceServers"][1]["username"])
        self.assertNotEqual(a["identity"], b["identity"])
        room = self.claims(a["jwt"])["video"]["room"]
        self.assertNotEqual(room, self.owner["id"])
        self.check_rpc("CreateRoom", {"roomCreate": True}, name=room, max_participants=12,
                       empty_timeout=TTL + 30, departure_timeout=TTL)
        for result, participant, host in [(a, self.owner, True), (b, self.guest, False)]:
            claims = self.claims(result["jwt"])
            self.assertEqual((claims["iss"], claims["exp"]), ("test-issuer", 1090))
            self.assertEqual(claims["name"], participant["name"])
            self.assertEqual(result["host"], host)
            self.assertEqual(claims["sub"], result["identity"])
            self.assertNotIn(participant["token"], str(claims))
            self.assertEqual(json.loads(claims["metadata"]), {"avatar": participant.get("avatar", 0), "host": host})
            self.assertEqual(claims["video"], dict(roomJoin=True, room=room, canPublish=True,
                                                 canPublishData=True, canSubscribe=True, canUpdateOwnMetadata=False))
        self.assertEqual(self.send(self.owner)[1]["identity"], a["identity"])
        self.assertEqual(self.rpc.request.call_count, 1)

    def test_limit_is_atomic_and_leave_frees_slot(self):
        self.send(self.owner)
        with concurrent.futures.ThreadPoolExecutor(12) as pool:
            results = list(pool.map(lambda i: self.send(self.guest, token=f"{i:032d}"), range(24)))
        self.assertEqual(sum(code == 200 for code, _ in results), 11)
        self.assertEqual(results.count((409, {"error": "full"})), 13)
        index = next(i for i, (code, _) in enumerate(results) if code == 200)
        self.assertEqual(self.send(self.guest, token=f"{index:032d}", action="leave")[0], 200)
        self.assertEqual(self.send(self.guest)[0], 200)
        self.assertEqual(self.send(self.guest)[0], 200)

    def test_only_host_can_lock_kick_or_end(self):
        a = self.send(self.owner)[1]
        b = self.send(self.guest)[1]
        for action in ("create", "lock", "unlock", "remove", "end"):
            self.assertEqual(self.send(self.guest, action=action, target=a["identity"])[0], 403)
        self.assertEqual(self.send(self.owner, action="remove", target=a["identity"])[0], 403)
        self.assertEqual(self.rpc.request.call_count, 1)
        self.assertEqual(self.send(self.owner, action="lock"), (200, {"ok": True}))
        self.assertEqual(self.send(self.guest, token="C"*32), (403, {"error": "locked"}))
        self.assertTrue(self.send(self.guest, action="refresh")[1]["locked"])
        self.send(self.owner, action="leave")
        self.assertTrue(self.send(self.owner, action="join")[1]["host"])
        self.send(self.owner, action="unlock")
        self.assertEqual(self.send(self.guest, token="C"*32)[0], 200)
        room = self.claims(a["jwt"])["video"]["room"]
        self.assertEqual(self.send(self.owner, action="remove", target=b["identity"])[0], 200)
        self.check_rpc("RemoveParticipant", {"roomAdmin": True, "room": room}, room=room, identity=b["identity"])
        for action in ("refresh", "join"):
            self.assertEqual(self.send(self.guest, action=action), (403, {"error": "forbidden"}))
        self.assertEqual(self.send(self.owner, action="end"), (200, {"ok": True}))
        self.check_rpc("DeleteRoom", {"roomCreate": True}, room=room)
        self.assertEqual(self.send(self.guest), (404, {"error": "expired"}))
        new_room = self.claims(self.send(self.owner)[1]["jwt"])["video"]["room"]
        self.assertNotEqual(room, new_room)

    def test_expiry_counts_only_live_members(self):
        with patch("time.monotonic", return_value=50):
            self.send(self.owner)
            self.send(self.guest)
            self.assertEqual(self.send(self.owner, id="f"*64), (503, {"error": "busy"}))
        with patch("time.monotonic", return_value=100):
            self.assertEqual(self.send(self.owner, action="refresh")[0], 200)
        with patch("time.monotonic", return_value=50+TTL):
            self.groups.expire()
            self.assertEqual(self.send(self.guest, action="refresh")[0], 404)
            self.assertEqual(len(self.groups.rooms[self.owner["id"]].members), 1)
        with patch("time.monotonic", return_value=101+TTL):
            self.groups.expire()
            self.assertFalse(self.groups.rooms)
            self.assertEqual(self.send(self.guest)[0], 404)

    def test_bad_profiles_and_role_inputs_do_not_create_rooms(self):
        for bad in [dict(name=n) for n in ("", " "*3, "a"*33, "\ud800", "a\0", "\nM", "\u200d")] + [
                dict(name=None), dict(name=[]), dict(avatar=True), dict(avatar=8), dict(avatar=-1),
                dict(avatar=None), dict(token="a"), dict(action=[]), dict(id="a"*63), dict(action="remove")]:
            self.assertEqual(self.send(self.owner, **bad), (400, {"error": "invalid"}))
        self.assertFalse(self.groups.rooms)
        self.rpc.request.assert_not_called()

    def test_livekit_failures_do_not_forge_success(self):
        self.client.secret = b""
        self.assertEqual(self.send(self.owner), (503, {"error": "unavailable"}))
        self.client.secret = b"fixture-signing-key"
        self.rpc.request.side_effect = TimeoutError()
        self.assertEqual(self.send(self.owner), (503, {"error": "unavailable"}))
        self.assertFalse(self.groups.rooms)
        self.rpc.request.side_effect = None
        self.assertEqual(self.send(self.owner)[0], 200)
        self.rpc.getresponse.return_value.status = 500
        self.assertEqual(self.send(self.owner, action="end")[0], 503)
        self.assertEqual(self.send(self.owner, action="refresh")[0], 200)
        self.rpc.getresponse.return_value.status = 404
        self.rpc.getresponse.return_value.read.return_value = b'{"code":"not_found"}'
        self.assertEqual(self.send(self.owner, action="end")[0], 200)

    def test_http_routes_on_loopback(self):
        with Server(("127.0.0.1", 0), Handler) as server:
            server.rooms, server.groups = self.rooms, self.groups
            worker = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
            worker.start()
            conn = HTTPConnection(*server.server_address, timeout=2)
            try:
                for path, body, status in [("/api/signal", dict(self.owner, host=True, action="open"), 200),
                                           ("/api/room", self.owner, 200), ("/api/room", None, 400)]:
                    conn.request("POST", path, json.dumps(body), {"Content-Type": "application/json"})
                    response = conn.getresponse()
                    self.assertEqual(response.status, status)
                    self.assertEqual(response.getheader("Cache-Control"), "no-store")
                    self.assertEqual("jwt" in json.loads(response.read()), path == "/api/room" and status == 200)
            finally:
                conn.close()
                server.shutdown()
                worker.join()
