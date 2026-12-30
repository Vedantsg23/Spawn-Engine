// Runs the built app and checks who can spend money. Use `npm run build && npm test`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const web = path.join(import.meta.dirname, '..');
const children = [];
const folders = [];
let nextPort = 4310;

function tempFolder() {
  const folder = mkdtempSync(path.join(tmpdir(), 'spawnengine-'));
  folders.push(folder);
  return folder;
}

/** Starts the app with only the given settings, so a developer's own keys are never used. */
async function startApp(settings) {
  const port = (nextPort += 1);
  const base = `http://localhost:${port}`;
  const blank = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'DAYTONA_API_KEY', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'BETTER_AUTH_SECRET', 'AI_PROVIDER', 'AI_MODEL'];
  const env = { ...process.env, ...Object.fromEntries(blank.map((name) => [name, ''])), APP_URL: base, DATA_DIR: tempFolder(), USE_MOCK_SANDBOX: 'true', ...settings };
  const child = spawn(process.execPath, ['--import', './tests/fake-github.mjs', 'node_modules/next/dist/bin/next', 'start', '-p', String(port)], { cwd: web, env });
  children.push(child);
  let log = '';
  child.stdout.on('data', (data) => (log += data));
  child.stderr.on('data', (data) => (log += data));
  for (let tries = 0; tries < 100; tries += 1) {
    if (await fetch(`${base}/api/health`).then((response) => response.ok, () => false)) return base;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`The app did not start:\n${log}`);
}

/** Answers like the Anthropic and OpenAI APIs. The prompt decides what happens. */
let modelCalls = 0;
let lastMaxTokens = 0;
const fakeModels = createServer(async (request, response) => {
  let text = '';
  for await (const chunk of request) text += chunk;
  const body = JSON.parse(text);
  if (request.url.endsWith('/responses')) {
    modelCalls += 1;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    // On GPT-6.3 Astra: 100k fresh input is $0.80, 100k cached is $0.04 and 50k output is $2.
    const usage = { input_tokens: 200_000, input_tokens_details: { cached_tokens: 100_000, cache_write_tokens: 0 }, output_tokens: 50_000, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 250_000 };
    const event = { type: 'response.completed', sequence_number: 1, response: { id: 'resp_1', model: body.model, status: 'completed', output: [], usage } };
    return response.end(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }
  const prompt = JSON.stringify(body.messages.at(-1));
  modelCalls += 1;
  lastMaxTokens = body.max_tokens;
  if (prompt.includes('FAIL')) {
    response.writeHead(400, { 'Content-Type': 'application/json' });
    return response.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }));
  }
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const send = (event) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  send({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
  send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x'.repeat(prompt.includes('HANG') ? 600_000 : 10) } });
  if (prompt.includes('HANG')) return;
  send({ type: 'content_block_stop', index: 0 });
  send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: prompt.includes('PRICEY') ? 100_000 : 100 } });
  send({ type: 'message_stop' });
  response.end();
});

let people = 0;
const LOGIN = { GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', BETTER_AUTH_SECRET: 'a-test-secret-that-is-long-enough-1234' };

/** Goes through the whole GitHub sign-in and returns a client that keeps the cookies. */
async function signIn(base, login) {
  // Sign-in is rate limited by address, so give each person their own.
  const address = `10.0.0.${(people += 1)}`;
  const cookies = new Map();
  const call = async (url, options = {}) => {
    const response = await fetch(base + url, {
      redirect: 'manual',
      ...options,
      headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': address, ...options.headers, Cookie: [...cookies].map((pair) => pair.join('=')).join('; ') },
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [name, ...value] = cookie.split(';')[0].split('=');
      cookies.set(name, value.join('='));
    }
    return response;
  };
  const post = (url, body, options) => call(url, { method: 'POST', body: JSON.stringify(body), ...options });
  const started = await post('/api/auth/sign-in/social', { provider: 'github', callbackURL: '/' });
  const state = new URL((await started.json()).url).searchParams.get('state');
  const back = await call(`/api/auth/callback/github?code=${login}&state=${state}`);
  assert.equal(back.status, 302);
  const me = async () => (await (await call('/api/me')).json()).user;
  const newGame = async () => {
    const response = await post('/api/sandbox/create', {});
    return { status: response.status, body: await response.json() };
  };
  const build = async (sandboxId, prompt = 'a game', options) => {
    const response = await post('/api/chat', { sandboxId, prompt, history: [] }, options);
    return { status: response.status, text: await response.text() };
  };
  return { call, post, me, newGame, build };
}

let ai;
before(async () => {
  await new Promise((resolve) => fakeModels.listen(0, resolve));
  ai = { ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://localhost:${fakeModels.address().port}` };
});
after(() => {
  for (const child of children) child.kill();
  fakeModels.closeAllConnections();
  fakeModels.close();
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const ROUTES = [
  ['POST', '/api/sandbox/create'],
  ['POST', '/api/chat'],
  ['POST', '/api/sandbox/reset'],
  ['GET', '/api/sandbox/files?sandboxId=mock-1'],
  ['GET', '/api/sandbox/export?sandboxId=mock-1'],
  ['GET', '/api/sandbox/mock-bundle?sandboxId=mock-1'],
];

async function assertAllRefuse(base, status) {
  for (const [method, url] of ROUTES) {
    const body = method === 'POST' ? JSON.stringify({ sandboxId: 'mock-1', prompt: 'a game' }) : undefined;
    assert.equal((await fetch(base + url, { method, body })).status, status, `${method} ${url}`);
  }
}

test('with no keys and no login settings, Mock Mode works without an account', async () => {
  const base = await startApp({});
  assert.deepEqual(await (await fetch(`${base}/api/me`)).json(), { mode: 'open' });
  const game = await (await fetch(`${base}/api/sandbox/create`, { method: 'POST' })).json();
  const chat = await fetch(`${base}/api/chat`, { method: 'POST', body: JSON.stringify({ sandboxId: game.id, prompt: 'a neon runner' }) });
  assert.match(await chat.text(), /"type":"done"/);
  assert.equal((await fetch(`${base}/api/sandbox/export?sandboxId=${game.id}`)).status, 200);
});

test('with a key but no login settings, a production server stays locked', async () => {
  const before = modelCalls;
  const base = await startApp(ai);
  await assertAllRefuse(base, 503);
  assert.equal(modelCalls, before);
});

test('with login on, access and ownership are enforced', async () => {
  const base = await startApp({ ...ai, ...LOGIN, ALLOWED_GITHUB_USERS: 'ann, @Bob' });
  await assertAllRefuse(base, 401);

  const eve = await signIn(base, 'eve');
  assert.equal((await eve.me()).invited, false);
  assert.equal((await eve.newGame()).status, 403);
  // Nobody can write themselves onto the list.
  await eve.post('/api/auth/update-user', { name: 'ann', githubLogin: 'ann', login: 'ann' });
  assert.equal((await eve.me()).login, 'eve');
  assert.equal((await eve.newGame()).status, 403);

  const ann = await signIn(base, 'ann');
  const bob = await signIn(base, 'bob');
  const { body: game } = await ann.newGame();
  assert.match((await ann.build(game.id)).text, /"type":"done"/);
  assert.match((await bob.build(game.id)).text, /no longer exists/);
  for (const route of ['files', 'export', 'mock-bundle']) {
    assert.equal((await bob.call(`/api/sandbox/${route}?sandboxId=${game.id}`)).status, 404, route);
    assert.equal((await ann.call(`/api/sandbox/${route}?sandboxId=${game.id}`)).status, 200, route);
  }
  await bob.post('/api/sandbox/reset', { sandboxId: game.id, dispose: true });
  assert.equal((await ann.call(`/api/sandbox/files?sandboxId=${game.id}`)).status, 200);

  await ann.post('/api/auth/sign-out', {});
  assert.equal((await ann.newGame()).status, 401);

  // A renamed GitHub account keeps its history but is checked under the new name.
  assert.equal((await (await signIn(base, 'bob-renamed')).newGame()).status, 403);
});

test('daily limits stop builds, new games and AI spending', async () => {
  const base = await startApp({
    ...ai, ...LOGIN, ALLOWED_GITHUB_USERS: '*',
    DAILY_BUILDS_PER_USER: '3', DAILY_NEW_GAMES_PER_USER: '4', MAX_SAVED_GAMES_PER_USER: '2', DAILY_AI_USD_PER_USER: '1.9', DAILY_AI_USD_TOTAL: '5',
  });

  const cat = await signIn(base, 'cat');
  const games = [];
  for (let index = 0; index < 4; index += 1) games.push((await cat.newGame()).body.id);
  assert.equal((await cat.newGame()).status, 429);
  const seen = await Promise.all(games.map(async (id) => (await cat.call(`/api/sandbox/files?sandboxId=${id}`)).status));
  assert.deepEqual(seen, [404, 404, 200, 200], 'only the two newest games are kept');

  await cat.build(games[3], 'FAIL');
  assert.equal((await cat.me()).usage.buildsLeft, 3, 'a build that failed for free is not counted');
  for (let index = 0; index < 3; index += 1) assert.equal((await cat.build(games[3])).status, 200);
  const refused = await cat.build(games[3]);
  assert.equal(refused.status, 429);
  assert.match(refused.text, /builds for today/);

  // Parallel requests cannot get around the limits either.
  const dan = await signIn(base, 'dan');
  const created = await Promise.all(Array.from({ length: 8 }, () => dan.newGame()));
  assert.equal(created.filter((result) => result.status === 201).length, 4);

  // 100,000 output tokens on Opus 5.6 cost $2, which is over this person's $1.90.
  const flo = await signIn(base, 'flo');
  const { body: floGame } = await flo.newGame();
  await flo.build(floGame.id, 'PRICEY');
  assert.equal(lastMaxTokens, 95_000, 'an answer cannot be longer than the budget');
  const over = await flo.build(floGame.id);
  assert.equal(over.status, 429);
  assert.match(over.text, /your AI budget/);
  assert.equal((await flo.me()).usage.buildsLeft, 0);

  // Stopping a build halfway does not make it free.
  const gus = await signIn(base, 'gus');
  const { body: gusGame } = await gus.newGame();
  const stop = new AbortController();
  const hanging = gus.build(gusGame.id, 'HANG', { signal: stop.signal }).catch(() => 'stopped');
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal((await gus.build(gusGame.id)).status, 409, 'one build per game at a time');
  stop.abort();
  assert.equal(await hanging, 'stopped');
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.match((await gus.build(gusGame.id)).text, /your AI budget/);

  // Together they have now spent more than the studio's $5, so new people are stopped too.
  const hal = await signIn(base, 'hal');
  const { body: halGame } = await hal.newGame();
  assert.match((await hal.build(halGame.id)).text, /This studio has used up/);
});

test('OpenAI usage counts against the same budget', async () => {
  const settings = { OPENAI_API_KEY: 'test', OPENAI_BASE_URL: ai.ANTHROPIC_BASE_URL, ...LOGIN, ALLOWED_GITHUB_USERS: '*', DAILY_AI_USD_PER_USER: '2.85', DAILY_AI_USD_TOTAL: '100' };
  const ivy = await signIn(await startApp(settings), 'ivy');
  const { body: game } = await ivy.newGame();
  assert.match((await ivy.build(game.id)).text, /"type":"done"/);
  assert.equal((await ivy.me()).usage.buildsLeft, 9, '$2.84 is just under the budget');
  // One cent is left, which is too little to ask for another answer.
  assert.match((await ivy.build(game.id)).text, /AI budget is used up/);
});
