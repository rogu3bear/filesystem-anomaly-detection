import { EventEmitter } from 'events';
import fs from 'fs';
import { AddressInfo } from 'net';
import { Server } from 'http';

const originalArgv = process.argv;
let server: Server;

const start = async (setupMode: boolean): Promise<string> => {
  jest.resetModules();
  process.argv = setupMode ? [...originalArgv, 'setup-server'] : originalArgv;
  process.env.PORT = '0';
  // Never connect: the routes under test must not need a database
  jest.doMock('mongoose', () => ({
    ...jest.requireActual('mongoose'),
    connect: () => new Promise(() => undefined)
  }));
  jest.doMock('child_process', () => ({
    ...jest.requireActual('child_process'),
    spawn: () => {
      const child: any = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.unref = () => undefined;
      setImmediate(() => {
        child.emit('error', new Error('spawn npm ENOENT'));
        child.emit('close', -2);
      });
      return child;
    }
  }));
  const express = jest.requireActual('express');
  const listen = express.application.listen;
  const servers: Server[] = [];
  jest.spyOn(express.application, 'listen').mockImplementation(function (this: any, ...args: any[]) {
    const created = listen.apply(this, args);
    servers.push(created);
    return created;
  });
  jest.doMock('express', () => express);
  const app = require('../src/index').default;
  server = servers[0] || app.listen(0);
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  jest.restoreAllMocks();
  process.argv = originalArgv;
});

test('health and login are reachable without a token; file operations are not', async () => {
  const url = await start(false);
  const post = (route: string) =>
    fetch(`${url}/api${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}'
    });

  expect((await fetch(`${url}/api/health`)).status).toBe(200);

  const User = require('../src/models/User').default;
  jest.spyOn(User, 'findOne').mockResolvedValue(null);
  expect(await (await post('/auth/login')).json()).toMatchObject({
    error: { message: 'Invalid credentials' }
  });

  for (const route of ['/organize', '/search', '/conversation', '/github/push', '/agents']) {
    const response = await post(route);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { message: 'Authentication required' } });
  }
});

test('a missing npm is reported instead of crashing the setup server', async () => {
  const write = fs.writeFileSync;
  jest.spyOn(fs, 'writeFileSync').mockImplementation((file: any, ...rest: any[]) => {
    if (String(file).startsWith('/usr/local/bin')) throw new Error('not writable');
    return (write as any)(file, ...rest);
  });
  const url = await start(true);

  const response = await fetch(`${url}/api/setup/install-n8n`, { method: 'POST' });

  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ errorOutput: 'spawn npm ENOENT' });
  expect((await fetch(`${url}/api/setup/status`)).status).toBe(200);
});
