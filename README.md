<h1 align="center">SpawnEngine</h1>

<p align="center"><strong>Describe a 3D game. An AI agent builds it, and you play it seconds later.</strong></p>

<p align="center">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white">
  <img alt="Three.js r181" src="https://img.shields.io/badge/Three.js-r181-000000?logo=threedotjs&logoColor=white">
  <img alt="Daytona sandboxes" src="https://img.shields.io/badge/Daytona-sandboxes-22E3FF">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white">
  <img alt="Tailwind CSS 4" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white">
  <img alt="Framer Motion" src="https://img.shields.io/badge/Framer_Motion-15-A78BFA?logo=framer&logoColor=white">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-34F5A4">
</p>

![SpawnEngine landing page: a beam of light lands on a floating island where a game appears](docs/landing.jpg)

Type an idea in chat. Each game gets its own sandbox, where an agent writes TypeScript on a small Three.js engine, type checks it, fixes its own errors and serves the result as a live preview. Keep chatting to change the game, then export it as a normal Vite project.

![SpawnEngine studio: chat on the left, the running game on the right](docs/studio.jpg)

## Features

- **One sandbox per game.** Every game runs in an isolated [Daytona](https://www.daytona.io) sandbox with its own Vite server and hot reload.
- **An agent with real tools.** It can write files, read files and run commands. You see each call as it happens, with the code or output one click away.
- **A game engine made for agents.** A fixed 60 Hz loop, input, collision, lighting, sky, bloom, synth sound and HUD in six small files, so the agent spends its effort on the game.
- **Smooth on slow GPUs.** The engine lowers its own resolution when frames take too long.
- **Crash to fix in one click.** Runtime errors in the preview show up in the studio, with a button that sends them to the agent.
- **Works with no keys.** Mock Mode runs entirely on your machine, with five playable games and a demo agent.
- **Safe to share.** GitHub sign-in, an invite list and daily spending limits protect your API keys once it is online.
- **My Games.** With sign-in on, every game is saved with its chat, so you can close the tab and carry on later.
- **Share links.** Turn on a public link and anyone can play, without an account and without access to your studio.
- **Yours to keep.** Export any game as a zip that runs with `npm install && npm run dev`.

## Architecture

```mermaid
flowchart LR
  user([Your prompt]) --> ui[Next.js Studio UI]
  ui -- POST /api/chat --> agent[AI agent loop]
  agent -- Server-Sent Events --> ui
  agent <-- tool calls --> llm[(Gemini, Anthropic or OpenAI)]
  agent -- write_file, read_file, run_command --> sandbox
  subgraph sandbox [Daytona sandbox]
    vite[Vite dev server] --> game[Three.js game on src/engine]
  end
  sandbox -- signed preview URL --> preview[Live preview iframe]
  preview --> ui
  preview -. runtime errors .-> ui
```

| Folder | What is in it |
| --- | --- |
| `web/src/components` | The studio: landing page, 3D diorama, chat, build progress, preview, code and terminal |
| `web/src/app/api` | Sandbox and chat routes. `/api/chat` streams Server-Sent Events |
| `web/src/lib` | Agent loop, tools, Daytona client, Mock Mode sandbox, login, limits and the Zustand store |
| `web/demo-games` | Games that the demo agent installs in Mock Mode |
| `sandbox-template` | The Vite, TypeScript and Three.js project that every new game starts from |

## Prerequisites

- [Node.js](https://nodejs.org) 22.13 or newer. Exported games also run on Node.js 20.19.
- Optional: a [Daytona](https://app.daytona.io/dashboard/keys) API key for real sandboxes.
- Optional: a [Gemini](https://aistudio.google.com/apikey), [Anthropic](https://platform.claude.com/settings/keys) or [OpenAI](https://platform.openai.com/api-keys) API key for games built from your own prompts.

## Local setup

### Mock Mode in 60 seconds

No accounts and no keys.

```bash
git clone https://github.com/Vedantsg23/Spawn-Engine.git
cd Spawn-Engine/web
npm install
npm run dev
```

Open <http://localhost:3000> and pick a starter game.

Mock Mode keeps games in the server's memory, so they are gone after a restart. Without an AI key, the demo agent picks the closest of five prebuilt games and can change jump, speed, gravity, fire rate and sky color.

You can add only an AI key and stay in Mock Mode. The agent then writes real games and type checks them, but it cannot run other commands, because Mock Mode has no shell.

### Real Daytona Mode

1. Copy the example settings:

   ```bash
   cp ../.env.example .env.local
   ```

2. In `web/.env.local`, set `USE_MOCK_SANDBOX=false` and `DAYTONA_API_KEY`.
3. Set `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. Without a Daytona key, AI games still work in Mock Mode.
4. Restart `npm run dev`. The badge in the top right corner should say "Daytona sandbox" once a build starts.

Sandboxes stop after 30 idle minutes and are deleted a day after that. Reset Sandbox deletes them right away. With sign-in on, the game's files stay in My Games: once its sandbox is gone, a saved game opens in the browser instead, where only `three` can be imported.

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

## Prompts to try

1. A hoverboard race through a canyon at sunset, with boost pads, rival racers and three laps.
2. I am a lighthouse keeper. Sweep the beam with the mouse to burn away sea monsters before they reach the rocks.
3. A tower-stacking game where each block swings on a crane, and sloppy drops make the tower sway.
4. Snowball fight on a floating iceberg that breaks into smaller pieces every 20 seconds.
5. A tiny train that never stops. I lay track in front of it, collect passengers and avoid the lake.
6. One-button grappling hook: swing between glowing asteroids and see how far I get.

Good follow-ups: "add a boss at 500 points", "make it feel heavier", "add a high score table", "give it a foggy forest look".

## Troubleshooting

**The preview shows a Daytona warning page.** Daytona shows it once per browser before opening a sandbox preview. Accept it in the preview, or use the "Open in a new tab" button and then reload. Higher Daytona tiers do not show it.

**The preview is refused, or CORS errors appear in the console.** Preview links are signed and last 24 hours. Send any message in the chat to get a fresh one. If you edited `sandbox-template/vite.config.ts`, keep `cors: true` and `allowedHosts: true` for sandboxes.

**Changes do not hot reload.** Inside a sandbox, Vite's reload socket has to go through port 443 over `wss`, which `SPAWN_SANDBOX=1` turns on. A company proxy that blocks WebSockets also stops it, but the Reload button still works. For an exported game, port 5173 must be free.

**Busy, rate limit or quota errors.** When Gemini is overloaded, the studio asks again and then carries on with `gemini-4-hydrogen` and `gemini-3.8-flash`. If those fail too, a game that is already written and has no errors still opens. Otherwise the build is not counted against the daily limit. Wait a few minutes and send "continue": files that were already written are kept. A smaller model in `AI_MODEL` usually has higher limits.

**The canvas is blank.** Check the Terminal tab for a `[game] error` line and press "Fix it" in the preview. If every game is blank, open `chrome://gpu` and check that WebGL 2 is on, then turn on hardware acceleration in the browser settings. The landing page falls back to a still background without WebGL.

**Keys do nothing in the game.** Click the game, or use the Focus input button, so that the preview has the keyboard.

## Put it online

The studio decides by itself how much protection it needs:

| Setup | What happens |
| --- | --- |
| No keys | Open to everyone. The demo agent runs and nothing costs money |
| Keys, on your machine with `npm run dev` | Open, for you |
| Keys, on a production server without login settings | Locked. Nothing that costs money runs |
| Login settings | GitHub sign-in, your invite list and daily limits |

### On Vercel

1. Import this repository in [Vercel](https://vercel.com/new) with `web` as the root directory. Deployed like this, with no keys, it is an open demo in Mock Mode.
2. In the project's **Storage** tab, create a **Neon** Postgres database and connect it to Production only. Vercel adds `DATABASE_URL` for you.
3. Create a [GitHub OAuth app](https://github.com/settings/applications/new). The callback URL is `https://YOUR-ADDRESS/api/auth/callback/github`.
4. In **Settings, Environment Variables**, add these for Production only: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `BETTER_AUTH_SECRET`, `ALLOWED_GITHUB_USERS`, and one AI key, such as `GEMINI_API_KEY`. For real sandboxes, also add `DAYTONA_API_KEY` and `USE_MOCK_SANDBOX=false`. Without them, AI games run in the browser.
   When you create the Daytona key, keep "Also allow this key on Daytona v0" on. The app uses that version of its API.
5. Redeploy. The tables are created at the first visit.
6. Set monthly spending limits at [Anthropic](https://platform.claude.com/spending/spend-limits) and Daytona too. They still hold if something here goes wrong.

With your own domain, set `APP_URL` to it and change the callback URL to match.

Vercel's free plan ends every request after 5 minutes, so a long build runs in up to 8 parts. The server saves its place in Postgres and the open browser tab asks for the next part. If the tab closes, the build stops and the files so far are kept in My Games.

### On another host

`npm run build && npm start` in `web/` runs on any Node.js server, with the same settings and any Postgres database. Behind a proxy, responses must be able to stream for 5 minutes.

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

`npm run build && npm test` checks sign-in, ownership, saved games, share links and every limit against fake GitHub, Anthropic, OpenAI and Gemini servers. It needs `TEST_DATABASE_URL`, a Postgres server where it may create and drop databases.

## Design

The landing page's light beam was inspired by [Axon](https://21st.dev/@panto/templates/axon-ai-agent-landing-page-with-webgl-light-beam) by Pantokrator on 21st.dev. The shader, 3D scene, layout and code here are original.

## License

[MIT](LICENSE) © Vedant Gadage
