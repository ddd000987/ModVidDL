import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { isHostEvent, isRequest, isResponse, PROTOCOL_VERSION } from '../src/index';

const directory = new URL('../../../../protocol/fixtures/', import.meta.url);
const fixtures = readdirSync(directory).filter(name => name.endsWith('.json')).sort();
const guards = { request: isRequest, response: isResponse, event: isHostEvent };

test('the protocol has fixtures', () => {
  expect(fixtures.length).toBeGreaterThan(0);
});

test.each(fixtures)('%s matches the protocol', (name) => {
  const message: unknown = JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
  const parts = /^(.+)\.(request|response|event)(?:\.[^.]+)?\.json$/.exec(name);
  const kind = parts?.[2];
  if (kind !== 'request' && kind !== 'response' && kind !== 'event') {
    throw new Error('Unknown fixture kind: ' + name);
  }

  expect(guards[kind](message)).toBe(true);
  expect(message).toMatchObject({ protocolVersion: PROTOCOL_VERSION });
  if (kind === 'event') expect(message).toMatchObject({ event: parts?.[1] });
  else if (parts?.[1] !== 'error') expect(message).toMatchObject({ type: parts?.[1] });
});

test('rejects requests that fail payload constraints', () => {
  const fixture = (filename: string) => JSON.parse(readFileSync(new URL(filename, directory), 'utf8'));
  const start = fixture('job.start.request.json');
  expect(isRequest({ ...start, params: { ...start.params, format: '--version' } })).toBe(false);
  expect(isRequest({ ...start, params: { ...start.params, url: 'file:///C:/clip.mp4' } })).toBe(false);
  expect(isRequest({ ...start, params: { ...start.params, meta: { title: '字'.repeat(1600) } } })).toBe(false);
  expect(isRequest({ ...fixture('config.set.request.json'), params: { maxConcurrent: 6 } })).toBe(false);
});

test('checks response and event data, including nested jobs, progress, and backend metadata', () => {
  const fixture = (filename: string) => JSON.parse(readFileSync(new URL(filename, directory), 'utf8'));
  const hello = fixture('hello.response.json');
  expect(isResponse({ ...hello, result: { ...hello.result, backends: [{ id: 'fake', components: 'tool' }] } })).toBe(false);
  const probe = fixture('probe.response.json');
  expect(isResponse({ ...probe, result: { ...probe.result, formats: [{ id: 'invalid' }] } })).toBe(false);
  const event = fixture('job.updated.event.json');
  const { job } = event.data;
  expect(isHostEvent({ ...event, data: { job: { ...job, state: 'error' } } })).toBe(false);
  expect(isHostEvent({ ...event, data: { job: { ...job, progress: { phase: 'download', percent: 101 } } } })).toBe(false);
});
