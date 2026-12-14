"""Authenticated socket fixture for a Hermes source checkout with the count reader."""
import asyncio
import subprocess
import sys
import threading
from types import SimpleNamespace

from aiohttp.test_utils import TestClient, TestServer
from pytest import MonkeyPatch
from agent.subagents.child_run import _register_child
from agent.subagents.registry import _unregister_subagent
from terminal_backends.process_registry import process_registry
from tests.gateway.test_authority_lane_moves_on import _app_turn, _gateway
from tests.waiting import async_wait_until


async def reader_stream(app, observe, path, origin):
    with MonkeyPatch.context() as mp:
        _, adapter, authority, _, _, ran, gates = await _gateway(mp)
        source = adapter.build_source(chat_id='42', thread_id='101', chat_type='channel', user_id='42')
        ref = authority.register(source)
        key = authority.sessions[ref.session_id].route
        observe('post_gateway_admission', session_key=key, platform='discord',
                source=dict(chat_type='channel', scope_id='123', thread_id='101'))
        # No worker or main lifecycle hooks supplied to the plugin. Counts must come from Hermes.
        parent = SimpleNamespace(session_id=ref.session_id, persistence=authority.persistence)
        ready = [threading.Event(), threading.Event()]
        release = [threading.Event(), threading.Event()]

        def run_child(i):
            child = SimpleNamespace(_session_db=authority.persistence, _subagent_id=f'sa-fixture-{i}',
                                    _delegation_id='same-batch')
            _register_child(child, parent, 'fixture', owner_session_id=None, owner_transport=None,
                            owner_session_record=None)
            try:
                ready[i].set()
                assert release[i].wait(35)
            finally:
                _unregister_subagent(child._subagent_id, agent=child)

        gates['main'] = asyncio.Event()
        turn = asyncio.create_task(_app_turn(authority, ref, 'main'))
        proc = subprocess.Popen([sys.executable, '-c', 'import sys; sys.stdin.buffer.read(1)'],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        assert proc.stdin is not None
        jobs = [asyncio.create_task(asyncio.to_thread(run_child, i)) for i in range(2)]
        try:
            job = process_registry.adopt_local(proc, command='fixture', cwd=None, task_id=ref.session_id,
                                               owner_task_id=ref.session_id, session_key=key)
            await async_wait_until(lambda: ran and all(event.is_set() for event in ready),
                                   timeout=10, what='main turn and two registered children')
            async with TestClient(TestServer(app, host='127.0.0.1')) as client:
                async with client.ws_connect(path, origin=origin) as ws:
                    await ws.send_json(dict(v=1, type='auth', token='fixture-token'))

                    async def expect(main, workers, processes):
                        expected = [dict(guild_id='123', thread_id='101', main=main, workers=workers,
                                         processes=processes, needs_input=False)] if any((main, workers, processes)) else []
                        async with asyncio.timeout(10):
                            while True:
                                frame = await ws.receive_json()
                                if frame['type'] == 'ping':
                                    await ws.send_json(dict(v=1, type='pong'))
                                else:
                                    assert frame['type'] == 'snapshot'
                                    if frame['threads'] == expected:
                                        return

                    await expect(True, 2, 1)
                    release[0].set()
                    await jobs[0]
                    gates['main'].set()
                    await turn
                    await expect(False, 1, 1)
                    release[1].set()
                    await jobs[1]
                    await expect(False, 0, 1)
                    proc.stdin.close()
                    await async_wait_until(lambda: job.exited, timeout=5, what='background process exit')
                    await expect(False, 0, 0)
        finally:
            for event in release:
                event.set()
            gates['main'].set()
            proc.stdin.close()
            proc.wait(timeout=5)
            await asyncio.wait_for(asyncio.gather(turn, *jobs), timeout=10)
