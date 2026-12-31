<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/hero.jpg">
  <img src="docs/hero.webp" width="960" alt="A beam of light lands on a floating 3D island, where four miniature game worlds grow one after another">
</picture>

<h1>SpawnEngine</h1>

<p><strong>Describe a 3D game. An AI agent builds it, and you play it in your browser.</strong></p>

<p>
  <a href="https://spawn-engine-one.vercel.app"><b>Live site</b></a> ·
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#architecture"><b>Architecture</b></a> ·
  <a href="#deployment"><b>Deployment</b></a> ·
  <a href="#troubleshooting"><b>Troubleshooting</b></a>
</p>

<p>
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white">
  <img alt="Three.js r181" src="https://img.shields.io/badge/Three.js-r181-000000?logo=threedotjs&logoColor=white">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white">
  <img alt="Tailwind CSS 4" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white">
  <img alt="Framer Motion 15" src="https://img.shields.io/badge/Framer_Motion-15-A78BFA?logo=framer&logoColor=white">
  <img alt="Postgres" src="https://img.shields.io/badge/Postgres-pg-4169E1?logo=postgresql&logoColor=white">
  <img alt="Daytona sandboxes" src="https://img.shields.io/badge/Daytona-sandboxes-22E3FF">
  <img alt="Hosted on Vercel" src="https://img.shields.io/badge/Vercel-hosted-000000?logo=vercel&logoColor=white">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-34F5A4"></a>
</p>

</div>

SpawnEngine is a browser studio for making 3D games by chatting. You type an idea. An agent writes the game in TypeScript on a small Three.js engine, type checks it, fixes its own errors and opens it as a live preview. Keep chatting to change the game, share it with a link, or export it as a normal Vite project.

It runs with Gemini, Anthropic or OpenAI models. It also runs with no keys at all, using five ready-made games.

## Ready-made games

These four are in the repository and can be played without an AI key. The fifth is the starter arena that every new game begins from.

<table>
  <tr>
    <td width="50%"><img src="docs/games/runner.webp" width="100%" alt="A glowing cube sprints over neon rooftops, jumping gaps and collecting orbs"><br><b>Neon Rooftop Runner</b><br>Jump the gaps, dodge the drones</td>
    <td width="50%"><img src="docs/games/shooter.webp" width="100%" alt="A small ship weaves through asteroids and fires lasers in front of a violet planet"><br><b>Low-Poly Space Shooter</b><br>Blast through an asteroid field</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/games/maze.webp" width="100%" alt="A glowing ball rolls through a violet maze, flipping gravity to pass spikes"><br><b>Gravity Maze</b><br>Flip gravity to find the way out</td>
    <td width="50%"><img src="docs/games/voxel.webp" width="100%" alt="A blocky hero collects gold cubes on a floating green island while red seekers chase"><br><b>Voxel Arena</b><br>Grab gold before the seekers grab you</td>
  </tr>
</table>

## Contents

- [How it works](#how-it-works)
- [Features](#features)
- [Quick start](#quick-start)
- [Prompts to try](#prompts-to-try)
- [Architecture](#architecture)
- [The game engine](#the-game-engine)
- [API](#api)
- [Environment variables](#environment-variables)
- [Deployment](#deployment)
- [Security and limits](#security-and-limits)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## How it works

<img src="docs/how-it-works.svg" width="100%" alt="Your prompt goes to the AI agent, which writes the game in a sandbox and shows it as a live preview">

1. **You describe a game.** The studio creates a sandbox and copies in the engine and a starter project.
2. **The agent writes it.** It has three tools: `write_file`, `read_file` and `run_command`. Every call shows up in the chat as it happens.
3. **The studio checks the result.** If the agent stops before the game is written, or the type check fails, it is sent back to finish the job.
4. **You play it.** The game opens next to the chat. Ask for changes, or press **Fix it** if it crashes.

![The studio: chat and tool calls on the left, the running game on the right](docs/studio.jpg)

## Features

| | |
| --- | --- |
| **Real agent loop** | Streams its work, reads its own type errors and fixes them. Works with Gemini, Anthropic and OpenAI |
| **Keeps going** | Retries an overloaded Gemini and then switches to standby models. Long builds run in parts, so a host's time limit does not end them |
| **Live studio** | Preview, code viewer and terminal in one place, with fullscreen, a phone-size view and one-click crash fixing |
| **My Games** | With sign-in on, every game is saved with its chat, so you can close the tab and carry on later |
| **Share links** | Anyone with the link can play, without an account and without access to your studio |
| **Export** | Download any game as a zip that runs with `npm install && npm run dev` |
| **Spending protection** | GitHub sign-in, an invite list, and daily limits on builds, new games and AI cost |
| **Mock Mode** | Runs on your own machine with no accounts and no keys |

<details>
<summary><b>See My Games</b></summary>
<br>

![My Games: a list of saved games with buttons to open, share, rename and delete](docs/my-games.jpg)

</details>

## Quick start

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
git clone https://github.com/Vedantsg23/Spawn-Engine.git
cd Spawn-Engine/web
npm install
npm run dev
```

Open <http://localhost:3000> and pick a starter game. This is Mock Mode: no accounts, no keys, and games are kept in the server's memory until it restarts. The demo agent picks the closest of the five ready-made games and can change jump, speed, gravity, fire rate and sky color.

### Build your own ideas

Add one AI key to get games made from your own prompts:

```bash
cp ../.env.example .env.local
```

Set one of these in `web/.env.local`, then restart `npm run dev`:

| Provider | Variable | Get a key |
| --- | --- | --- |
| Gemini, with a free tier | `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| Anthropic | `ANTHROPIC_API_KEY` | [Claude Platform](https://platform.claude.com/settings/keys) |
| OpenAI | `OPENAI_API_KEY` | [OpenAI Platform](https://platform.openai.com/api-keys) |

Without Daytona, these games are compiled by the studio and run in your browser. The agent can type check them, but it cannot run other commands.

### Use Daytona sandboxes

With [Daytona](https://www.daytona.io), every game gets its own machine with a Vite server and hot reload.

1. Create a [Daytona API key](https://app.daytona.io/dashboard/keys) and keep "Also allow this key on Daytona v0" on. The app uses that version of its API.
2. In `web/.env.local`, set `USE_MOCK_SANDBOX=false` and `DAYTONA_API_KEY`.
3. Restart `npm run dev`. The badge in the top right corner says "Daytona sandbox" once a build starts.

Sandboxes stop after 30 idle minutes and are deleted a day after that. Reset Sandbox deletes them right away. With sign-in on, the game's files stay in My Games. Once its sandbox is gone, a saved game opens in the browser instead, where only `three` can be imported.

> [!NOTE]
> Daytona support is written against the official SDK but has not been tested with a live account yet. The live site runs its games in the browser.

## Prompts to try

1. A hoverboard race through a canyon at sunset, with boost pads, rival racers and three laps.
2. I am a lighthouse keeper. Sweep the beam with the mouse to burn away sea monsters before they reach the rocks.
3. A tower-stacking game where each block swings on a crane, and sloppy drops make the tower sway.
4. Snowball fight on a floating iceberg that breaks into smaller pieces every 20 seconds.
5. A tiny train that never stops. I lay track in front of it, collect passengers and avoid the lake.
6. One-button grappling hook: swing between glowing asteroids and see how far I get.

Good follow-ups: "add a boss at 500 points", "make it feel heavier", "add a high score table", "give it a foggy forest look".

## Architecture

```mermaid
flowchart LR
  user([Your prompt]) --> ui[Next.js studio]
  ui -- POST /api/chat --> agent[Agent loop and review]
  agent -- Server-Sent Events --> ui
  agent <-- tool calls --> llm[(Gemini, Anthropic or OpenAI)]
  agent -- write_file, read_file, run_command --> sandbox
  agent <-- accounts, usage, saved games --> db[(Postgres)]
  subgraph sandbox [Sandbox: Daytona, or in memory in Mock Mode]
    build[Vite or esbuild] --> game[Three.js game on src/engine]
  end
  sandbox -- preview --> preview[Live preview iframe]
  preview --> ui
  preview -. runtime errors .-> ui
```

| Layer | Built with |
| --- | --- |
| Studio | Next.js App Router, React 19, Tailwind CSS 4, Framer Motion, Zustand |
| Landing scene | React Three Fiber and a custom light beam shader |
| Agent | Google, Anthropic and OpenAI SDKs behind one tool loop, streamed over Server-Sent Events |
| Sandboxes | Daytona SDK, or an in-memory sandbox compiled with esbuild |
| Accounts and storage | Better Auth with GitHub, and Postgres |
| Games | Vite 6, strict TypeScript and Three.js |

```text
Spawn-Engine/
├── sandbox-template/     The Vite and Three.js project that every game starts from
│   └── src/
│       ├── engine/       Engine, Input, Physics, Lighting, Audio, UI
│       └── game/main.ts  The playable starter arena
├── web/                  The studio
│   ├── demo-games/       The four other ready-made games
│   ├── src/app/          Pages and API routes
│   ├── src/components/   Landing page, 3D scene, chat, preview, code and terminal
│   ├── src/lib/          Agent, tools, sandboxes, sign-in, limits and saved games
│   └── tests/            End-to-end tests against stand-in providers
└── docs/                 Pictures in this README
```

## The game engine

Every game is built on six small files in `sandbox-template/src/engine`, so the agent spends its effort on the game itself. Exported games include them.

| File | What it gives a game |
| --- | --- |
| `Engine.ts` | Renderer, camera, a fixed 60 Hz game loop, optional bloom, and lower resolution on slow GPUs |
| `Input.ts` | Keyboard, mouse, touch and pointer lock in one place |
| `Physics.ts` | Box and sphere collision, gravity, sliding along walls and ground checks |
| `Lighting.ts` | Sun with shadows, sky light, rim light, fog and a gradient sky with stars |
| `Audio.ts` | Synthesized sound effects, with no audio files |
| `UI.ts` | Score, status and start or game over screens |

A small game looks like this:

```ts
import * as THREE from 'three';
import '../style.css';
import { Engine } from '../engine/Engine';
import { Input } from '../engine/Input';
import { setupLighting } from '../engine/Lighting';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing #game canvas');

const input = new Input(canvas);
const engine = new Engine({ canvas, input, bloom: 0.5 });
setupLighting(engine.scene);
engine.camera.position.set(0, 4, 9);
engine.camera.lookAt(0, 0, 0);

const player = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0x22e3ff }));
engine.scene.add(player);

engine.onUpdate((dt) => {
  const move = input.axis();
  player.position.x += move.x * 6 * dt;
  player.position.z -= move.y * 6 * dt;
});
engine.start();
```

## API

| Route | What it does |
| --- | --- |
| `POST /api/sandbox/create` | Creates a sandbox for a new game |
| `POST /api/chat` | Builds or changes a game and streams progress as Server-Sent Events |
| `GET /api/sandbox/files` | Lists the game's text files with their contents |
| `GET /api/sandbox/export` | Downloads the game as a zip |
| `POST /api/sandbox/reset` | Replaces the sandbox with a fresh one |
| `GET /api/sandbox/mock-bundle` | Compiles a game for the browser preview in Mock Mode |
| `GET /api/games` | Lists your saved games |
| `POST`, `PATCH`, `DELETE /api/games/:id` | Opens, renames or shares, and deletes a saved game |
| `GET /api/play/:shareId` | Returns the game behind a share link. Public |
| `GET /api/me` | Says who is signed in and what they have left today |
| `/api/auth/*` | GitHub sign-in |

`/api/chat` sends one JSON object per event. The types are `step`, `assistant_delta`, `tool_call`, `tool_progress`, `tool_result`, `files`, `file`, `preview`, `log`, `continue`, `error` and `done`. They are defined in [`web/src/lib/types.ts`](web/src/lib/types.ts).

## Environment variables

All of them are optional. They go in `web/.env.local`.

| Variable | Default | What it does |
| --- | --- | --- |
| `USE_MOCK_SANDBOX` | `true` in the example file | `true` forces Mock Mode. It is also used whenever there is no Daytona key |
| `DAYTONA_API_KEY` | | Key for creating sandboxes |
| `DAYTONA_SERVER_URL` | `https://app.daytona.io/api` | Daytona API address. Change it for a self-hosted Daytona |
| `DAYTONA_TARGET` | Account default | Region for new sandboxes, such as `us` or `eu` |
| `ANTHROPIC_API_KEY` | | Turns on the Anthropic agent |
| `OPENAI_API_KEY` | | Turns on the OpenAI agent |
| `GEMINI_API_KEY` | | Turns on the Gemini agent. Google may use what is sent with a free key to improve its products |
| `AI_PROVIDER` | Whichever key is set | `anthropic`, `openai` or `gemini`. With several keys set, the first in that order wins |
| `AI_MODEL` | `claude-opus-5-6`, `gpt-6.3-astra` or `gemini-helium` | Any tool-calling model of the chosen provider |
| `APP_URL` | `http://localhost:3000` | Public address of the studio, used for sign-in and link previews. Vercel fills it in |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | | GitHub OAuth app for sign-in |
| `BETTER_AUTH_SECRET` | | Random text of 32 characters or more that protects sessions |
| `ALLOWED_GITHUB_USERS` | Nobody | GitHub usernames that may build, separated by commas. `*` lets everyone in |
| `DATABASE_URL` | | Postgres address for accounts, usage, saved games and chat history. Needed only with login |
| `DAILY_BUILDS_PER_USER` | `10` | Prompts one person can send per day |
| `DAILY_NEW_GAMES_PER_USER` | `5` | New sandboxes one person can start per day |
| `MAX_SAVED_GAMES_PER_USER` | `50` | Games kept per person. When they are used up, one has to be deleted before a new one can start |
| `DAILY_AI_USD_PER_USER` | `3` | AI spending per person per day, in dollars |
| `DAILY_AI_USD_TOTAL` | `10` | AI spending per day for everyone together |
| `MAX_BUILDS_AT_ONCE` | `3` | Builds that can run at the same time |
| `AI_INPUT_USD_PER_MTOK`, `AI_OUTPUT_USD_PER_MTOK` | Built-in list | Prices for a model that `web/src/lib/prices.ts` does not list |

`claude-opus-5-6` needs an Anthropic organization with 30-day data retention. With zero data retention, set `AI_MODEL=claude-opus-5-5`.

## Deployment

The studio decides by itself how much protection it needs:

| Setup | What happens |
| --- | --- |
| No keys | Open to everyone. The demo agent runs and nothing costs money |
| Keys, on your machine with `npm run dev` | Open, for you |
| Keys, on a production server without login settings | Locked. Nothing that costs money runs |
| Login settings | GitHub sign-in, your invite list and daily limits |

### Deploy to Vercel

1. Import this repository in [Vercel](https://vercel.com/new) with `web` as the root directory. Deployed like this, with no keys, it is an open demo in Mock Mode.
2. In the project's **Storage** tab, create a **Neon** Postgres database and connect it to Production only. Vercel adds `DATABASE_URL` for you.
3. Create a [GitHub OAuth app](https://github.com/settings/applications/new). The callback URL is `https://YOUR-ADDRESS/api/auth/callback/github`.
4. In **Settings, Environment Variables**, add these for Production only: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `BETTER_AUTH_SECRET`, `ALLOWED_GITHUB_USERS`, and one AI key, such as `GEMINI_API_KEY`. For real sandboxes, also add `DAYTONA_API_KEY` and `USE_MOCK_SANDBOX=false`. Without them, AI games run in the browser.
   When you create the Daytona key, keep "Also allow this key on Daytona v0" on. The app uses that version of its API.
5. Redeploy. The tables are created at the first visit.
6. Set monthly spending limits at [Anthropic](https://platform.claude.com/spending/spend-limits) and Daytona too. They still hold if something here goes wrong.

With your own domain, set `APP_URL` to it and change the callback URL to match.

Vercel's free plan ends every request after 5 minutes, so a long build runs in up to 8 parts. The server saves its place in Postgres and the open browser tab asks for the next part. If the tab closes, the build stops and the files so far are kept in My Games.

### Deploy to another host

`npm run build && npm start` in `web/` runs on any Node.js server, with the same settings and any Postgres database. Behind a proxy, responses must be able to stream for 5 minutes.

### Check a deployment

1. Open the site and sign in with GitHub. You should see how many builds you have left today.
2. Ask for a small game and keep the tab open while it builds.
3. Open **My Games** and check that the game is there.
4. Press **Share**, then open the link in a private window.

## Security and limits

- **Keys stay on the server.** The browser never receives an API key.
- **Games are isolated.** Browser previews and shared games run in a sandboxed frame without access to the studio's cookies or storage.
- **Ownership is checked on every request.** Someone else's game looks like one that does not exist.
- **Locked by default.** A production server that has keys but no sign-in settings refuses to build.

### What is stored where

| | |
| --- | --- |
| Accounts, usage and what the agent remembers | Postgres |
| Saved games: files, chat and the page behind a share link | Postgres, with sign-in only. Saved after every build |
| Running games | Daytona sandboxes. In Mock Mode the server's memory, and on Vercel also its cache for up to a day |

### What a share link gives away

`/play/<id>` shows the game's name and runs a compiled copy of its latest working version. The link has a random id and is left out of search engines. The game runs in a frame without access to the site, its cookies or the network, and visitors cannot build, change the game, or see its chat, files or owner. As on any web page, a visitor can read the compiled code. Turning a link off is final: sharing again makes a new one. Games that import packages other than `three` cannot be shared.

### How the limits count

Each AI response is charged at the provider's list price. An answer is cut off when it reaches the budget, and a stopped one is charged at a high estimate. The size of the prompt is only known afterwards, so a day can end slightly over budget. Daytona time is not priced here. It is held down by the new game limit, and idle sandboxes stop after 30 minutes.

## Testing

The tests run the built app against stand-ins for GitHub, Anthropic, OpenAI and Gemini, so they need no keys and cost nothing. They cover sign-in, ownership, saved games, share links, long builds, overloaded providers and every limit.

They need a Postgres server where they may create and drop databases:

```bash
cd web
npm run typecheck
npm run build
TEST_DATABASE_URL=postgres://postgres:password@localhost:5432/postgres npm test
```

## Troubleshooting

<details>
<summary><b>The preview shows a Daytona warning page.</b></summary>
<br>

Daytona shows it once per browser before opening a sandbox preview. Accept it in the preview, or use the "Open in a new tab" button and then reload. Higher Daytona tiers do not show it.

</details>

<details>
<summary><b>The preview is refused, or CORS errors appear in the console.</b></summary>
<br>

Preview links are signed and last 24 hours. Send any message in the chat to get a fresh one. If you edited `sandbox-template/vite.config.ts`, keep `cors: true` and `allowedHosts: true` for sandboxes.

</details>

<details>
<summary><b>Changes do not hot reload.</b></summary>
<br>

Inside a sandbox, Vite's reload socket has to go through port 443 over `wss`, which `SPAWN_SANDBOX=1` turns on. A company proxy that blocks WebSockets also stops it, but the Reload button still works. For an exported game, port 5173 must be free.

</details>

<details>
<summary><b>Busy, rate limit or quota errors.</b></summary>
<br>

When Gemini is overloaded, the studio asks again and then carries on with `gemini-4-hydrogen` and `gemini-3.8-flash`. If those fail too, a game that is already written and has no errors still opens. Otherwise the build is not counted against the daily limit. Wait a few minutes and send "continue": files that were already written are kept. A smaller model in `AI_MODEL` usually has higher limits.

</details>

<details>
<summary><b>The canvas is blank.</b></summary>
<br>

Check the Terminal tab for a `[game] error` line and press "Fix it" in the preview. If every game is blank, open `chrome://gpu` and check that WebGL 2 is on, then turn on hardware acceleration in the browser settings. The landing page falls back to a still background without WebGL.

</details>

<details>
<summary><b>Keys do nothing in the game.</b></summary>
<br>

Click the game, or use the Focus input button, so that the preview has the keyboard.

</details>

## Contributing

Issues and pull requests are welcome. Before you open one, run the type check, the build and the tests above. For a new ready-made game, add it to `web/demo-games`, using only the engine and `three`, and register it in `web/src/lib/demo-agent.ts` and `web/src/lib/template.ts`.

## Credits

The landing page's light beam was inspired by [Axon](https://21st.dev/@panto/templates/axon-ai-agent-landing-page-with-webgl-light-beam) by Pantokrator on 21st.dev. The shader, 3D scene, layout and code here are original.

## License

[MIT](LICENSE) © Vedant Gadage
