import concurrent.futures
import unittest
from unittest.mock import patch
from server.signaling import Rooms, TTL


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
