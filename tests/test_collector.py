import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import threading

from activity.collector import Collector


class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.procs = []
        self.c = Collector(snapshot=lambda keys: {k: sum(p["status"] == "running" and p["session_key"] == k
                                                          for p in self.procs) for k in keys})

    def start(self, sid="parent", turn="turn", key="route", guild="123", thread="456"):
        self.c.start(sid, turn, key, guild, thread)

    def test_foreground_generation_and_wire_shape(self):
        self.start()
        self.start(turn="next")
        self.c.end(session_id="parent", turn_id="turn")
        self.assertEqual(self.c.get_rows(), [dict(guild_id="123", thread_id="456", main=True,
                                                  workers=None, processes=0, needs_input=False)])
        self.c.end(session_id="parent", turn_id="next")
        self.assertEqual(self.c.get_rows(), [])

    def test_nested_workers_survive_parent_and_clear_requests(self):
        self.start()
        for parent, child in [('parent', 'child'), ('child', 'grand'), ('child', 'grand')]:
            self.c.child_start(parent, child)
        self.c.end('parent', 'turn')
        self.c.request('grand', 'A')
        self.c.request('grand', 'B')
        self.c.resolved('grand', 'A')
        self.c.child_stop('parent', 'child')
        row, = self.c.get_rows()
        self.assertEqual((row['main'], row['workers'], row['needs_input']), (False, None, True))
        self.c.child_stop('child', 'grand')
        self.assertEqual(self.c.get_rows(), [])

    def test_child_lifecycle_is_not_an_execution_bracket(self):
        self.start()
        self.c.child_start('parent', 'queued-or-finishing')
        self.c.end('parent', 'turn')
        row, = self.c.get_rows()
        self.assertIsNone(row['workers'])
        self.c.child_stop('parent', 'queued-or-finishing')
        self.assertEqual(self.c.get_rows(), [])

    def test_process_only_rows_join_exact_route_across_profile_and_exit(self):
        self.start(key="alpha:route")
        self.start(sid="other", key="alpha:other")
        for sid in ("parent", "other"):
            self.c.end(sid, "turn")
        self.procs.extend(dict(session_key=key, status=status, command="private") for key, status in
                          [("alpha:route", "running"), ("alpha:other", "running"),
                           ("beta:route", "running"), ("alpha:route", "exited")])
        row, = self.c.get_rows()
        self.assertEqual((row['processes'], row['main']), (2, False))
        self.procs.clear()
        self.assertEqual(self.c.get_rows(), [])

    def test_missing_snapshot_or_lifecycle_pair_is_not_idle(self):
        self.c = Collector(lambda keys: {}, main=False, inputs=False)
        self.c.route('route', '123', '456')
        self.assertEqual(self.c.get_rows(), [dict(guild_id='123', thread_id='456', main=None,
                                                  workers=None, processes=None, needs_input=None)])

    def test_reset_removes_only_old_root_and_its_descendants(self):
        self.start()
        self.c.child_start('parent', 'child')
        self.c.request('child', 'prompt')
        self.start(sid='replacement', turn='second')
        self.c.finalize('parent')
        self.assertEqual(self.c.get_rows(), [dict(guild_id='123', thread_id='456', main=True,
                                                  workers=None, processes=0, needs_input=False)])
        self.c.close()
        self.assertEqual(self.c.get_rows(), [])


    def test_compression_moves_live_owners_before_turn_end(self):
        self.start()
        self.c.child_start('parent', 'child')
        self.c.compacted(old_session_id='parent', session_id='next')
        self.c.end('next', 'turn')
        self.c.child_stop('next', 'child')
        self.assertEqual(self.c.get_rows(), [])

    def test_invalid_thread_identity_creates_no_route(self):
        for guild, thread in [('abc', '123'), ('1', None), ('1', '0'), ('1', '１２')]:
            self.start(guild=guild, thread=thread)
        self.assertEqual(self.c.get_rows(), [])


    def test_key_only_human_wait_needs_no_session_id(self):
        self.start()
        self.c.request('', 'one', session_key='unrelated')
        self.assertFalse(self.c.get_rows()[0]['needs_input'])
        self.c.request('', 'one', session_key='route')
        self.assertTrue(self.c.get_rows()[0]['needs_input'])
        self.c.resolved('', 'one', session_key='route')
        self.assertFalse(self.c.get_rows()[0]['needs_input'])


    def test_unload_cannot_republish_a_late_start(self):
        self.c.close()
        self.start()
        self.assertEqual(self.c.get_rows(), [])


class SamplingTests(unittest.TestCase):
    def test_slow_source_does_not_block_reader_or_claim_zero(self):
        from activity.collector import ProcessSampler
        entered = threading.Event()
        release = threading.Event()

        def read(key):
            self.assertEqual(key, 'route')
            entered.set()
            release.wait(3)
            return 0

        sampler = ProcessSampler(read)
        try:
            self.assertEqual(sampler.counts({'route'}), {})
            self.assertTrue(entered.wait(1))
            self.assertEqual(sampler.counts({'route'}), {})
        finally:
            release.set()
            sampler.close()


@unittest.skipUnless(importlib.util.find_spec('hermes_cli'), 'requires Hermes runtime')
class NativePluginTests(unittest.TestCase):
    def test_discover_register_mount_and_observe_real_process(self):
        # Run core imports under a fresh profile in a subprocess, never the operator's home.
        root = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as scratch:
            home = Path(scratch) / '.hermes'
            plugin = home / 'plugins' / 'hermes-agents-activity-for-discord'
            (plugin / 'activity').mkdir(parents=True)
            for f in ('plugin.yaml', '__init__.py', 'activity/__init__.py', 'activity/collector.py', 'activity/transport.py'):
                shutil.copy(root / f, plugin / f)
            (home / 'config.yaml').write_text(
                'plugins:\n  entries:\n    hermes-agents-activity-for-discord:\n      settings:\n'
                '        allowed_origins: ["chrome-extension://' + 'a' * 32 + '"]\n')
            env = dict(PATH=os.environ['PATH'], HOME=scratch, HERMES_HOME=str(home), TMPDIR=scratch,
                       PYTHONPATH=os.environ.get('PYTHONPATH', ''), PYTHONDONTWRITEBYTECODE='1',
                       DISCORD_ACTIVITY_TOKEN='fixture-token')
            result = subprocess.run([sys.executable, '-B', '-c', NATIVE_PROBE], cwd=scratch,
                                    env=env, timeout=45, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)


NATIVE_PROBE = """
from pathlib import Path
from hermes_cli.plugins import PluginManager
from hermes_cli.plugins_discovery import scan_directory
from gateway.session_context import set_session_vars, clear_session_vars
from gateway.platforms.api_server import APIServerAdapter, cors_middleware
from hermes_constants import get_hermes_home, set_hermes_home_override, reset_hermes_home_override
# The process tool was split from the registry on newer Hermes revisions.
from tools.process_registry import process_registry
from importlib.util import find_spec
if find_spec('tools.process_manage_tool'):
    import tools.process_manage_tool
import asyncio, subprocess, sys
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

home = get_hermes_home()
manifest, = scan_directory(home / 'plugins', 'user')
manager = PluginManager()
manager._load_plugin(manifest)
info, = manager.list_plugins()
assert info['enabled'], info
(factory, name), = manager.get_platform_handler_factories('api_server')
path = '/plugins/hermes-agents-activity-for-discord/v1/ws'
origin = 'chrome-extension://' + 'a' * 32
app = web.Application(middlewares=[cors_middleware])
adapter = object.__new__(APIServerAdapter)
adapter._cors_origins = (origin,)
app['api_server_adapter'] = adapter
factory(app, adapter)

def observe(hook, **kw):
    assert manager.invoke_hook(hook, **kw) == []  # all observers, no directives

source = dict(platform='discord', chat_type='thread', scope_id='123', thread_id='456',
              session_key='route', session_id='parent')
tokens = set_session_vars(**source)
observe('pre_llm_call', platform='discord', session_id='parent', turn_id='one')
observe('subagent_start', parent_session_id='parent', child_session_id='child')
observe('on_human_input_request', session_id='child', request_id='ask', session_key='route')
clear_session_vars(tokens)
async def run():
    async with TestClient(TestServer(app, host='127.0.0.1')) as client:
        async with client.ws_connect(path, origin=origin) as ws:
            await ws.send_json(dict(v=1, type='auth', token='fixture-token'))
            async def rows():
                return (await ws.receive_json(timeout=5))['threads']

            proc = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(20)'])
            try:
                process_registry.adopt_local(proc, command='fixture', cwd=None, session_key='route',
                                             owner_task_id='child-task', notify_on_complete=False)
                current = await rows()
                while current[0]['processes'] != 1:
                    current = await rows()
                assert current == [dict(guild_id='123', thread_id='456', main=True, workers=None,
                                        processes=1, needs_input=True)], current
                other = set_hermes_home_override(home / 'profiles' / 'other')
                try:
                    observe('on_session_finalize', session_id='parent')
                    peer = web.Application()
                    factory(peer, object())
                    assert not list(peer.router.routes())
                finally:
                    reset_hermes_home_override(other)
                observe('on_session_end', session_id='parent', turn_id='one')
                observe('on_human_input_resolved', session_id='child', request_id='ask')
                observe('subagent_stop', parent_session_id='parent', child_session_id='child')
                assert await rows() == [dict(guild_id='123', thread_id='456', main=False, workers=None,
                                             processes=1, needs_input=False)]
            finally:
                proc.terminate()
                proc.wait(timeout=5)
            assert await rows() == []

try:
    asyncio.run(run())
finally:
    manager.unload()
"""
