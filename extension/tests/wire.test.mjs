import test from 'node:test';
import assert from 'node:assert/strict';
import * as wire from '../app/wire.mjs';

test('endpoint permits TLS and loopback dev only, without URL credentials', () => {
  for (const url of ['wss://service.example/events', 'ws://localhost:9876/', 'ws://127.0.0.2/', 'ws://[::1]/']) {
    assert.equal(wire.endpoint?.(url), url);
  }
  for (const url of ['ws://example.org', 'ws://localhost.example', 'ws://127.2.3.example', 'ws://0.0.0.0', 'https://host', 'wss://a:b@host', 'wss://host/#fragment', 'bad']) {
    assert.throws(() => wire.endpoint(url));
  }
});

const row = {guild_id:'1', thread_id:'2', main:true, workers:null, processes:0, needs_input:false};
const frame = {v:1, type:'snapshot', epoch:'a', seq:0, threads:[row]};
test('snapshot is all-or-nothing and only display fields survive', () => {
  assert.deepEqual(wire.snapshot?.({...frame, threads:[{...row, goal:'private', tool:'private'}]}), frame);
  for (const bad of [{v:2}, {type:'delta'}, {epoch:1}, {seq:-1}, {seq:0.1}, {threads:null},
    {threads:[row,row]}, ...[{main:0},{workers:-1},{processes:'2'},{needs_input:undefined},{guild_id:3}].map(change => ({threads:[{...row,...change}]}))]) {
    assert.equal(wire.snapshot({...frame,...bad}), null);
  }
});
