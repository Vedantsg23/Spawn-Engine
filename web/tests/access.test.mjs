// Runs the built app and checks who can spend money. Use `npm run build && npm test`.
// Needs a Postgres server where it can create databases, in TEST_DATABASE_URL.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import pg from 'pg';

const web = path.join(import.meta.dirname, '..');
const children = [];
const databases = [];
let nextPort = 4310;

const adminUrl = process.env.TEST_DATABASE_URL;
if (!adminUrl) throw new Error('Set TEST_DATABASE_URL to a Postgres server that these tests may create databases on.');
const admin = new pg.Client({ connectionString: adminUrl });

async function freshDatabase() {
  const name = `spawnengine_test_${process.pid}_${databases.length}`;
  await admin.query(`CREATE DATABASE ${name}`);
  databases.push(name);
  return Object.assign(new URL(adminUrl), { pathname: name }).href;
}

/** Starts the app with only the given settings, so a developer's own keys are never used. */
async function startApp(settings) {
  const port = (nextPort += 1);
  const base = `http://localhost:${port}`;
  const blank = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'DAYTONA_API_KEY', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'BETTER_AUTH_SECRET', 'DATABASE_URL', 'VERCEL', 'AI_PROVIDER', 'AI_MODEL'];
  if (settings.GITHUB_CLIENT_ID) settings = { ...settings, DATABASE_URL: settings.DATABASE_URL ?? (await freshDatabase()) };
  const env = { ...process.env, ...Object.fromEntries(blank.map((name) => [name, ''])), APP_URL: base, USE_MOCK_SANDBOX: 'true', ...settings };
  const child = spawn(process.execPath, ['--import', './tests/fake-github.mjs', 'node_modules/next/dist/bin/next', 'start', '-p', String(port)], { cwd: web, env });
  children.push(child);
  let log = '';
  child.stdout.on('data', (data) => (log += data));
  child.stderr.on('data', (data) => (log += data));
  for (let tries = 0; tries < 100; tries += 1) {
    if (await fetch(`${base}/api/me`).then((response) => response.ok, () => false)) return base;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`The app did not start:\n${log}`);
}

/** Refuses what the real Gemini API refuses: another version, or a field that Google's reference does not list for all models. */
function findGeminiProblem(url, body) {
  if (!url.startsWith('/v1beta/interactions')) return `Wrong address: ${url}`;
  const fields = {
    request: ['model', 'system_instruction', 'tools', 'input', 'store', 'stream', 'generation_config'],
    generation_config: ['max_output_tokens', 'thinking_level', 'tool_choice'],
    function: ['type', 'name', 'description', 'parameters'],
    user_input: ['type', 'content'],
    model_output: ['type', 'content'],
    thought: ['type', 'signature', 'summary'],
    function_call: ['type', 'id', 'name', 'arguments'],
    function_result: ['type', 'call_id', 'name', 'result', 'is_error'],
  };
  const parts = [['request', body], ['generation_config', body.generation_config], ...[...body.tools, ...body.input].map((part) => [part.type, part])];
  for (const [kind, part] of parts) {
    const unknown = Object.keys(part).find((key) => !fields[kind]?.includes(key));
    if (unknown) return `Unknown field '${unknown}' at '${kind}'`;
  }
  if (!body.input.every((step) => step.type !== 'function_result' || Array.isArray(step.result))) return 'A result must be a list of parts';
}

/** The smallest game that compiles. */
const GAME = { path: 'src/game/main.ts', content: 'export {};' };
const PLAN = 'I am going to build a racing game.';

/** Plays a Gemini that announces its game and stops, then writes one with a type error. With NEVER it only ever announces. */
function answerWithPlan(body, response) {
  const last = JSON.stringify(body.input.at(-1));
  let step = { type: 'model_output', content: [{ type: 'text', text: PLAN }] };
  let status = 'completed';
  if (!last.includes('NEVER') && body.generation_config.tool_choice === 'any' && !text(body).includes('NEVER')) {
    const content = last.includes('error TS') ? 'export const laps: number = 3;' : "export const laps: number = 'three';";
    step = { type: 'function_call', id: `call_${body.input.length}`, name: 'write_file', arguments: { path: GAME.path, content } };
    status = 'requires_action';
  }
  // The very first answer breaks off, as when Google cannot read a tool call.
  if (text(body).includes('BROKEN') && (brokenAnswers += 1) === 1) status = 'failed';
  const usage = { total_input_tokens: 10, total_output_tokens: 10 };
  const events = [{ event_type: 'step.start', index: 0, step }, { event_type: 'step.stop', index: 0 }, { event_type: 'interaction.completed', interaction: { id: 'v1_2', status, usage } }];
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.end(events.map((event) => `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
}
let brokenAnswers = 0;
const text = (body) => JSON.stringify(body.input);

/** Answers like the Anthropic, OpenAI and Gemini APIs. The prompt decides what happens. */
let modelCalls = 0;
let lastMaxTokens = 0;
const geminiRequests = [];
/** Errors for the next Gemini requests, in order. Null lets one through. */
const geminiErrors = [];
const fakeModels = createServer(async (request, response) => {
  let text = '';
  for await (const chunk of request) text += chunk;
  const body = JSON.parse(text);
  if (request.url.endsWith('/responses')) {
    modelCalls += 1;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    // On GPT-6.3 Astra: 100k fresh input is $0.80, 100k cached is $0.04 and 50k output is $2.
    const isFirst = body.input.at(-1).type !== 'function_call_output';
    const output = isFirst ? [{ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'write_file', arguments: JSON.stringify(GAME) }] : [];
    const free = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
    const usage = { input_tokens: 200_000, input_tokens_details: { cached_tokens: 100_000, cache_write_tokens: 0 }, output_tokens: 50_000, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 250_000 };
    const event = { type: 'response.completed', sequence_number: 1, response: { id: 'resp_1', model: body.model, status: 'completed', output, usage: isFirst ? free : usage } };
    return response.end(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }
  if (request.url.includes('/interactions')) {
    modelCalls += 1;
    geminiRequests.push(body);
    const problem = findGeminiProblem(request.url, body);
    if (problem) {
      response.writeHead(400, { 'Content-Type': 'application/json' });
      return response.end(JSON.stringify({ error: { code: 400, message: problem, status: 'INVALID_ARGUMENT' } }));
    }
    if (text.includes('BUSY')) {
      response.writeHead(400, { 'Content-Type': 'application/json' });
      return response.end(JSON.stringify({ error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT' } }));
    }
    const code = geminiErrors.shift();
    if (code) {
      // The answer starts well and then breaks off, as when Google is overloaded.
      const step = { type: 'function_call', id: `cut_${modelCalls}`, name: 'write_file', arguments: {} };
      const events = [{ event_type: 'step.start', index: 0, step }, { event_type: 'error', error: { code, message: 'This model is currently experiencing high demand.' } }];
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      return response.end(events.map((event) => `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
    }
    if (text.includes('PLAN')) return answerWithPlan(body, response);
    const isFirst = body.input.at(-1).type === 'user_input';
    const steps = isFirst
      ? [
          [{ type: 'thought' }, { type: 'thought_signature', signature: 'signed-thought' }],
          [{ type: 'function_call', id: 'call_1', name: 'write_file', arguments: {} }, ...['{"path":"src/game/ma', 'in.ts","content":"export {};"}'].map((part) => ({ type: 'arguments_delta', arguments: part }))],
        ]
      : [[{ type: 'model_output' }, { type: 'text', text: 'All ' }, { type: 'text', text: 'done' }]];
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (event) => response.write(`event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`);
    steps.forEach(([step, ...deltas], index) => {
      send({ event_type: 'step.start', index, step });
      for (const delta of deltas) send({ event_type: 'step.delta', index, delta });
      send({ event_type: 'step.stop', index });
    });
    // On Gemini Helium: 100k fresh input is $0.1875, 100k cached is $0.0075 and 100k output with thinking is $0.75.
    const usage = { total_input_tokens: 200_000, total_cached_tokens: 100_000, total_output_tokens: 40_000, total_thought_tokens: 60_000, total_tokens: 300_000 };
    send({ event_type: 'interaction.completed', interaction: { id: 'v1_1', status: isFirst ? 'requires_action' : 'completed', usage } });
    return response.end('data: [DONE]\n\n');
  }
  const prompt = JSON.stringify(body.messages.at(-1));
  modelCalls += 1;
  lastMaxTokens = body.max_tokens;
  if (prompt.includes('FAIL')) {
    response.writeHead(400, { 'Content-Type': 'application/json' });
    return response.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }));
  }
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  // LONG keeps asking for tools, one second at a time, until it has seen four results.
  const usesTool = text.includes('LONG') ? text.split('"tool_result"').length <= 4 : !prompt.includes('tool_result');
  if (text.includes('LONG')) await new Promise((resolve) => setTimeout(resolve, 1000));
  const send = (event) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  send({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
  send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x'.repeat(prompt.includes('HANG') ? 600_000 : 10) } });
  if (prompt.includes('HANG')) return;
  send({ type: 'content_block_stop', index: 0 });
  if (usesTool) {
    send({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: `tool_${modelCalls}`, name: 'write_file', input: {} } });
    send({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(prompt.includes('NAMED') ? { ...GAME, content: NAMED } : GAME) } });
    send({ type: 'content_block_stop', index: 1 });
  }
  send({ type: 'message_delta', delta: { stop_reason: usesTool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: prompt.includes('PRICEY') ? 100_000 : 100 } });
  send({ type: 'message_stop' });
  response.end();
});

let people = 0;
const LOGIN = { GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', BETTER_AUTH_SECRET: 'a-test-secret-that-is-long-enough-1234' };

/** Goes through the whole GitHub sign-in and returns a client that keeps the cookies. */
async function signIn(base, login) {
  const cookies = new Map();
  // Sign-in is rate limited by address, so give each person their own.
  const address = `10.0.0.${(people += 1)}`;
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
  await admin.connect();
  await new Promise((resolve) => fakeModels.listen(0, resolve));
  ai = { ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://localhost:${fakeModels.address().port}` };
});
after(async () => {
  for (const child of children) child.kill();
  fakeModels.closeAllConnections();
  fakeModels.close();
  for (const name of databases) await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
  await admin.end();
});

const ROUTES = [
  ['POST', '/api/sandbox/create'],
  ['POST', '/api/chat'],
  ['POST', '/api/sandbox/reset'],
  ['GET', '/api/sandbox/files?sandboxId=mock-1'],
  ['GET', '/api/sandbox/export?sandboxId=mock-1'],
  ['GET', '/api/sandbox/mock-bundle?sandboxId=mock-1'],
  ['GET', '/api/games'],
  ['POST', '/api/games/mock-1'],
  ['PATCH', '/api/games/mock-1'],
  ['DELETE', '/api/games/mock-1'],
];

async function assertAllRefuse(base, status) {
  for (const [method, url] of ROUTES) {
    const body = method === 'POST' || method === 'PATCH' ? JSON.stringify({ sandboxId: 'mock-1', prompt: 'a game' }) : undefined;
    assert.equal((await fetch(base + url, { method, body })).status, status, `${method} ${url}`);
  }
}

test('with no keys and no login settings, Mock Mode works without an account', async () => {
  const base = await startApp({});
  assert.deepEqual(await (await fetch(`${base}/api/me`)).json(), { mode: 'open' });
  const game = await (await fetch(`${base}/api/sandbox/create`, { method: 'POST' })).json();
  const chat = await fetch(`${base}/api/chat`, { method: 'POST', body: JSON.stringify({ sandboxId: game.id, prompt: 'a neon runner' }) });
  assert.match(await chat.text(), /"type":"done"/);
  // A follow-up can ask for a different kind of game.
  const ask = async (prompt) => {
    const answer = await (await fetch(`${base}/api/chat`, { method: 'POST', body: JSON.stringify({ sandboxId: game.id, prompt, history: [{ role: 'user', text: 'a neon runner' }] }) })).text();
    return [...answer.matchAll(/"assistant_delta","text":("(?:[^"\\]|\\.)*")/g)].map((match) => JSON.parse(match[1])).join('');
  };
  assert.match(await ask('i want a maze'), /Gravity Maze is ready/);
  assert.match(await ask('i want track'), /Neon Rooftop Runner is ready/);
  assert.doesNotMatch(await ask('another game'), /Neon Rooftop Runner is ready/);
  const refusal = await ask('add a cooking contest');
  assert.match(refusal, /load another ready-made game/);
  assert.doesNotMatch(refusal, /env\.local/);
  // A prompt that no ready-made game fits does not always give the same one.
  const picked = new Set();
  for (let index = 0; index < 12; index += 1) {
    const { id } = await (await fetch(`${base}/api/sandbox/create`, { method: 'POST' })).json();
    const demo = await fetch(`${base}/api/chat`, { method: 'POST', body: JSON.stringify({ sandboxId: id, prompt: 'a cooking game' }) });
    picked.add(/Wrote (\d+) lines/.exec(await demo.text())?.[1]);
  }
  assert.ok(picked.size > 1);
  assert.equal((await fetch(`${base}/api/sandbox/export?sandboxId=${game.id}`)).status, 200);
});

test('with a key but no login settings, a production server stays locked', async () => {
  const before = modelCalls;
  const base = await startApp(ai);
  await assertAllRefuse(base, 503);
  await assertAllRefuse(await startApp({ GEMINI_API_KEY: 'test', GOOGLE_GEMINI_BASE_URL: ai.ANTHROPIC_BASE_URL }), 503);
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
    DAILY_BUILDS_PER_USER: '3', DAILY_NEW_GAMES_PER_USER: '4', DAILY_AI_USD_PER_USER: '1.9', DAILY_AI_USD_TOTAL: '5',
  });

  const cat = await signIn(base, 'cat');
  const games = [];
  for (let index = 0; index < 4; index += 1) games.push((await cat.newGame()).body.id);
  assert.equal((await cat.newGame()).status, 429);
  assert.equal((await cat.post('/api/sandbox/reset', { sandboxId: games[3] })).status, 429, 'a refused reset keeps the game, as checked below');
  const seen = await Promise.all(games.map(async (id) => (await cat.call(`/api/sandbox/files?sandboxId=${id}`)).status));
  assert.deepEqual(seen, [404, 200, 200, 200], 'an old sandbox in which nothing was built is cleared away');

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

test('Gemini builds a game, remembers it and counts against the same budget', async () => {
  const settings = { GEMINI_API_KEY: 'test', GOOGLE_GEMINI_BASE_URL: ai.ANTHROPIC_BASE_URL, ...LOGIN, ALLOWED_GITHUB_USERS: '*', DAILY_AI_USD_PER_USER: '1.9', DAILY_AI_USD_TOTAL: '100' };
  const base = await startApp(settings);
  const lee = await signIn(base, 'lee');
  const { body: game } = await lee.newGame();
  assert.equal(game.model, 'gemini-helium');
  const { text } = await lee.build(game.id);
  assert.match(text, /"type":"done"/);
  assert.match(text, /"type":"tool_result","id":"call_1","ok":true/);
  assert.equal((await lee.me()).usage.buildsLeft, 9, '$1.89 is just under the budget');

  const second = geminiRequests.at(-1);
  assert.equal(second.store, false);
  const [, thought, call, result] = second.input;
  assert.deepEqual(thought, { type: 'thought', signature: 'signed-thought' }, 'thoughts go back unchanged');
  assert.deepEqual(call.arguments, GAME);
  assert.equal(result.call_id, 'call_1');
  // One cent is left, which is too little to ask for another answer.
  assert.match((await lee.build(game.id)).text, /AI budget is used up/);

  const max = await signIn(base, 'max');
  const { body: other } = await max.newGame();
  assert.match((await max.build(other.id, 'BUSY')).text, /Check GEMINI_API_KEY/);
});

test('a build is only live once the game is written and has no errors', async () => {
  const settings = { GEMINI_API_KEY: 'test', GOOGLE_GEMINI_BASE_URL: ai.ANTHROPIC_BASE_URL, ...LOGIN, ALLOWED_GITHUB_USERS: '*' };
  const base = await startApp(settings);
  const nia = await signIn(base, 'nia');
  const { body: game } = await nia.newGame();
  const from = geminiRequests.length;
  const { text: log } = await nia.build(game.id, 'PLAN BROKEN create a car with track');
  assert.match(log, /"id":"live","state":"done"/);
  assert.match(log, /"type":"done"/);
  const sent = geminiRequests.slice(from).map((body) => body.input.at(-1).content?.[0].text ?? 'tool result');
  assert.match(sent[2], /You stopped before you wrote the game.*create a car with track/s);
  assert.match(sent[4], /main\.ts\(1,14\): error TS2322/, 'type errors go back to the model');
  const { files } = await (await nia.call(`/api/sandbox/files?sandboxId=${game.id}`)).json();
  assert.equal(files.find((file) => file.path === GAME.path).content, 'export const laps: number = 3;');

  // A follow-up that changes nothing is asked once more, and that answer stays hidden.
  const again = await (await nia.post('/api/chat', { sandboxId: game.id, prompt: 'PLAN go faster', history: [{ role: 'user', text: 'a car' }] })).text();
  assert.match(again, /"type":"done"/);
  assert.equal(again.split(PLAN).length - 1, 1);

  const { body: other } = await nia.newGame();
  const never = (await nia.build(other.id, 'PLAN NEVER')).text;
  assert.match(never, /stopped before it wrote your game/);
  assert.doesNotMatch(never, /"id":"live"/);
});

test('a build survives an overloaded Gemini', async () => {
  const settings = { GEMINI_API_KEY: 'test', GOOGLE_GEMINI_BASE_URL: ai.ANTHROPIC_BASE_URL, ...LOGIN, ALLOWED_GITHUB_USERS: '*' };
  const oli = await signIn(await startApp(settings), 'oli');
  const { body: game } = await oli.newGame();
  const from = geminiRequests.length;
  // The game is written, then the model is busy, then its quota is gone.
  geminiErrors.push(null, 'service_unavailable', 'quota_exceeded');
  const { text } = await oli.build(game.id);
  assert.match(text, /"id":"live","state":"done"/);
  assert.match(text, /carrying on with gemini-4-hydrogen/);
  assert.match(text, /"output":"Interrupted"/);
  const sent = geminiRequests.slice(from);
  assert.deepEqual(sent.map((body) => body.model), ['gemini-helium', 'gemini-helium', 'gemini-helium', 'gemini-4-hydrogen']);
  assert.deepEqual(sent[3].input, sent[1].input, 'the standby gets the whole conversation');

  // With every model down, a game that is written and has no errors still opens.
  const { body: second } = await oli.newGame();
  geminiErrors.push(null, 'quota_exceeded', 'quota_exceeded', 'quota_exceeded');
  const saved = (await oli.build(second.id)).text;
  assert.match(saved, /the game as written so far/);
  assert.match(saved, /"id":"live","state":"done"/);

  // Without a game, the build fails, is not counted, and can be continued.
  const { body: third } = await oli.newGame();
  const { buildsLeft } = (await oli.me()).usage;
  geminiErrors.push(null, 'quota_exceeded', 'quota_exceeded', 'quota_exceeded');
  const failed = (await oli.build(third.id, 'PLAN a car with track')).text;
  assert.match(failed, /send \\"continue\\"/);
  assert.doesNotMatch(failed, /"id":"live"/);
  assert.equal((await oli.me()).usage.buildsLeft, buildsLeft);
  assert.match((await oli.build(third.id, 'continue')).text, /"id":"live","state":"done"/);
  assert.match(JSON.stringify(geminiRequests.at(-1).input), /a car with track/);
  assert.equal((await oli.me()).usage.buildsLeft, buildsLeft - 1);
});

test('a long build carries on in parts and counts once', async () => {
  const base = await startApp({ ...ai, ...LOGIN, ALLOWED_GITHUB_USERS: '*', BUILD_PART_SECONDS: '3' });
  const jan = await signIn(base, 'jan');
  const { body: game } = await jan.newGame();
  const next = async () => await (await jan.post('/api/chat', { sandboxId: game.id, continue: true })).text();

  const before = modelCalls;
  let { text } = await jan.build(game.id, 'LONG');
  assert.match(text, /"type":"continue"/);
  assert.equal((await jan.build(game.id)).status, 409, 'a paused build still holds its game');
  let parts = 1;
  for (; !text.includes('"type":"done"') && parts < 8; parts += 1) text = await next();
  assert.ok(parts > 2, `${parts} parts`);
  assert.match(text, /"type":"preview"/);
  assert.equal(modelCalls - before, 5, 'no finished step is repeated');
  assert.equal((await jan.me()).usage.buildsLeft, 9);
  assert.match(await next(), /cannot be continued/);
});

const NAMED = "export {};\nconst over = { title: 'Game over' };\nconst start = { title: 'Sunset Apex' };\ndocument.title = start.title;";

test('games are saved, and only their owner can open, rename or delete them', async () => {
  const settings = { ...ai, ...LOGIN, ALLOWED_GITHUB_USERS: '*', DATABASE_URL: await freshDatabase(), MAX_SAVED_GAMES_PER_USER: '2' };
  const first = await startApp(settings);
  const pam = await signIn(first, 'pam');
  const list = async (who) => (await (await who.call('/api/games')).json()).games;
  const { body: game } = await pam.newGame();
  assert.deepEqual(await list(pam), [], 'an empty sandbox is not a game yet');
  await pam.build(game.id, 'NAMED sunset racing');
  await pam.build(game.id, 'FAIL');
  const [saved] = await list(pam);
  assert.deepEqual([saved.id, saved.title, saved.prompt, saved.playable], [game.id, 'Sunset Apex', 'NAMED sunset racing', true]);

  // Another server has never seen this game, as after a restart.
  const second = await startApp(settings);
  const later = await signIn(second, 'pam');
  const opened = await (await later.post(`/api/games/${game.id}`, {})).json();
  assert.equal(opened.files.find((file) => file.path === GAME.path).content, NAMED);
  assert.deepEqual(opened.messages.map((message) => message.role), ['user', 'assistant', 'user', 'assistant']);
  assert.ok(opened.messages[1].parts.some((part) => part.call?.status === 'done' && part.call.path === GAME.path));
  assert.ok(opened.messages[3].error);
  assert.match(opened.sandbox.previewUrl, /^\/preview-mock/);
  assert.equal((await (await later.call(`/api/sandbox/mock-bundle?sandboxId=${game.id}`)).json()).ok, true);
  // It can be changed there, and the first server then uses the newer files.
  await later.build(game.id);
  const { files } = await (await pam.call(`/api/sandbox/files?sandboxId=${game.id}`)).json();
  assert.equal(files.find((file) => file.path === GAME.path).content, GAME.content);

  const quinn = await signIn(first, 'quinn');
  assert.deepEqual(await list(quinn), []);
  for (const [method, body] of [['POST', {}], ['PATCH', { title: 'Mine' }], ['PATCH', { shared: true }], ['DELETE', {}]]) {
    assert.equal((await quinn.call(`/api/games/${game.id}`, { method, body: JSON.stringify(body) })).status, 404, method);
  }
  await pam.call(`/api/games/${game.id}`, { method: 'PATCH', body: JSON.stringify({ title: '  My   racer ' }) });
  await pam.build(game.id, 'NAMED again');
  assert.equal((await list(pam))[0].title, 'My racer', 'a build does not undo a rename');

  const { body: other } = await pam.newGame();
  await pam.build(other.id);
  const full = await pam.newGame();
  assert.equal(full.status, 429);
  assert.match(full.body.error, /Delete one in My Games/);
  assert.equal((await pam.call(`/api/games/${other.id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual((await list(pam)).map((item) => item.id), [game.id]);
  assert.equal((await pam.newGame()).status, 201);
});

test('a share link lets anyone play, and do nothing else', async () => {
  const base = await startApp({ ...ai, ...LOGIN, ALLOWED_GITHUB_USERS: '*' });
  const rae = await signIn(base, 'rae');
  const { body: game } = await rae.newGame();
  const share = async (shared) => {
    const response = await rae.call(`/api/games/${game.id}`, { method: 'PATCH', body: JSON.stringify({ shared }) });
    return { status: response.status, ...(await response.json()) };
  };
  assert.equal((await share(true)).status, 409, 'nothing to share yet');
  await rae.build(game.id, 'NAMED sunset racing');
  const { shareId } = await share(true);
  assert.match(shareId, /^[\w-]{16}$/);
  assert.equal((await share(true)).shareId, shareId, 'asking twice gives the same link');

  // A visitor without an account.
  const calls = modelCalls;
  const play = () => fetch(`${base}/api/play/${shareId}`);
  const answer = await (await play()).json();
  assert.deepEqual(Object.keys(answer), ['html']);
  assert.match(answer.html, /^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'/);
  const page = await fetch(`${base}/play/${shareId}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-src about:/);
  const shown = await page.text();
  assert.match(shown, /Sunset Apex/);
  for (const secret of [game.id, 'NAMED sunset', 'rae']) assert.ok(!(shown + answer.html).includes(secret), secret);
  await assertAllRefuse(base, 401);
  for (const id of [game.id, shareId]) {
    assert.equal((await fetch(`${base}/api/sandbox/files?sandboxId=${id}`)).status, 401);
    assert.equal((await fetch(`${base}/api/chat`, { method: 'POST', body: JSON.stringify({ sandboxId: id, prompt: 'change it' }) })).status, 401);
  }
  // The link is no key for someone who is signed in either.
  const sam = await signIn(base, 'sam');
  assert.equal((await sam.call(`/api/sandbox/files?sandboxId=${shareId}`)).status, 404);
  assert.equal(modelCalls, calls);

  // The link follows the game, but a failed build does not touch it.
  await rae.build(game.id, 'FAIL');
  assert.equal((await (await play()).json()).html, answer.html);
  await rae.build(game.id);
  assert.notEqual((await (await play()).json()).html, answer.html);

  assert.equal((await share(false)).shareId, null);
  assert.equal((await play()).status, 404);
  assert.equal((await fetch(`${base}/play/${shareId}`)).status, 404);
  const fresh = (await share(true)).shareId;
  assert.notEqual(fresh, shareId);
  await rae.call(`/api/games/${game.id}`, { method: 'DELETE' });
  assert.equal((await fetch(`${base}/api/play/${fresh}`)).status, 404);
});

test('an update of the database saves games from before My Games', async () => {
  const settings = { GEMINI_API_KEY: 'test', GOOGLE_GEMINI_BASE_URL: ai.ANTHROPIC_BASE_URL, ...LOGIN, ALLOWED_GITHUB_USERS: '*', DATABASE_URL: await freshDatabase() };
  const tom = await signIn(await startApp(settings), 'tom');
  const { body: game } = await tom.newGame();
  await tom.build(game.id, 'a racing game');
  const { body: empty } = await tom.newGame();
  // Back to how the first version of the tables looked.
  const db = new pg.Client({ connectionString: settings.DATABASE_URL });
  await db.connect();
  await db.query(`ALTER TABLE games DROP COLUMN title, DROP COLUMN prompt, DROP COLUMN files, DROP COLUMN version, DROP COLUMN chat,
    DROP COLUMN playable, DROP COLUMN updated_at, DROP COLUMN share_id, DROP COLUMN share_html; DELETE FROM spawnengine_schema WHERE version > 1`);

  const again = await startApp(settings);
  const { rows } = await db.query('SELECT sandbox_id, files IS NOT NULL AS saved FROM games ORDER BY created_at');
  await db.end();
  assert.deepEqual(rows, [{ sandbox_id: game.id, saved: true }, { sandbox_id: empty.id, saved: false }]);
  const back = await signIn(again, 'tom');
  const opened = await (await back.post(`/api/games/${game.id}`, {})).json();
  assert.equal(opened.files.find((file) => file.path === GAME.path).content, GAME.content);
  assert.ok(opened.files.length > 5, 'the engine is there too');
  assert.deepEqual(opened.messages.map((message) => message.parts[0].text), ['a racing game', 'All done']);
});

test('limits hold across several servers', async () => {
  const settings = { ...ai, ...LOGIN, ALLOWED_GITHUB_USERS: '*', DATABASE_URL: await freshDatabase(), DAILY_NEW_GAMES_PER_USER: '4', DAILY_BUILDS_PER_USER: '1' };
  // Both also create the tables at the same moment.
  const [first, second] = await Promise.all([startApp(settings), startApp(settings)]);
  const kim = await signIn(first, 'kim');
  const elsewhere = await signIn(second, 'kim');
  const created = await Promise.all(Array.from({ length: 12 }, (_, index) => (index % 2 ? kim : elsewhere).newGame()));
  const games = created.map((result, index) => ({ ...result, index })).filter((result) => result.status === 201);
  assert.equal(games.length, 4);
  const builds = await Promise.all(games.map(({ body, index }) => (index % 2 ? kim : elsewhere).build(body.id)));
  assert.equal(builds.filter((build) => build.text.includes('"type":"done"')).length, 1);
});
