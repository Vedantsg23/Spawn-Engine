import 'server-only';
import { randomUUID } from 'node:crypto';
import { readSandboxFile } from './daytona';
import { readDemoGame, readTemplateFiles } from './template';
import { executeTool } from './tools';
import type { AgentRun } from './agent';

/**
 * The agent used when no model key is set. It installs one of five prebuilt games
 * and can adjust the numbers in their TUNING block. It never claims to do more.
 */

interface Game {
  title: string;
  source: () => Promise<string>;
  controls: string;
}

interface DemoGame extends Game {
  match: RegExp;
}

const MAIN = 'src/game/main.ts';

const GAMES: readonly DemoGame[] = [
  {
    match: /\b(runner|running|rooftops?|endless|drones?|parkour|rac(es?|er|ing)|tracks?|roads?|speedway|cars?|driv(e|ing)|bikes?|hoverboard|skat(e|ing)|ski(ing)?|snowboard|flappy|dino|train|subway)\b/i,
    title: 'Neon Rooftop Runner',
    source: () => readDemoGame('neon-runner'),
    controls: 'Steer with A and D, jump with Space, and press Space again in the air to double jump.',
  },
  {
    match: /\b(space|spaceship|shoot(er|ing)?|asteroids?|lasers?|galaxy|planes?|fly(ing)?|flight|guns?|tanks?|war|zombies?|aliens?|star|rockets?|jets?)\b/i,
    title: 'Low-Poly Space Shooter',
    source: () => readDemoGame('space-shooter'),
    controls: 'Fly with WASD or the arrow keys, and hold Space or click to fire.',
  },
  {
    match: /\b(maze|gravity|puzzles?|labyrinth|marbles?|balls?|golf|pinball|chess|escape|dungeon|sokoban|rolling)\b/i,
    title: 'Gravity Maze',
    source: () => readDemoGame('gravity-maze'),
    controls: 'Roll with WASD or the arrow keys, and press Space to flip gravity.',
  },
  {
    match: /\b(voxel|block(s|y)?|cubes?|seekers?|chase|islands?|minecraft|roblox|snake|pac-?man|tag|survival|monsters?|ghosts?|horror)\b/i,
    title: 'Voxel Arena',
    source: () => readDemoGame('voxel-arena'),
    controls: 'Run with WASD or the arrow keys, jump with Space, and keep away from the seekers.',
  },
];

/** The game that comes with the sandbox template. */
const FALLBACK: Game = {
  title: 'Neon Orb Arena',
  source: async () => {
    const main = (await readTemplateFiles()).find((file) => file.path === MAIN);
    if (!main) throw new Error(`The sandbox template has no ${MAIN}`);
    return main.content;
  },
  controls: 'Move with WASD or the arrow keys, and jump with Space.',
};

const ALL_GAMES: readonly Game[] = [FALLBACK, ...GAMES];

/** Visitors of a hosted studio cannot add a key, so only its owner is mentioned there. */
const HOW_TO_GET_MORE =
  process.env.NODE_ENV === 'production'
    ? 'This studio can build any game you describe once the owner of this site adds an AI key.'
    : 'To build any game you describe, add `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` to `web/.env.local` and restart the app.';

type TuningKey = 'speed' | 'jump' | 'gravity' | 'sky' | 'fireRate' | 'asteroidSpeed';

interface Tweak {
  match: RegExp;
  describe: string;
  changes: Partial<Record<TuningKey, (value: number) => number>>;
}

const scale = (factor: number) => (value: number) => Math.round(value * factor * 100) / 100;
const color = (hex: number) => () => hex;

const TWEAKS: readonly Tweak[] = [
  { match: /\b(higher|bigger|stronger)\b.*\bjump|\bjump\w*\b.*\b(higher|bigger|stronger|more)\b/i, describe: 'a higher jump', changes: { jump: scale(1.2) } },
  { match: /\b(lower|smaller)\b.*\bjump|\bjump\w*\b.*\b(lower|smaller|less)\b/i, describe: 'a lower jump', changes: { jump: scale(0.85) } },
  { match: /\b(faster|speed (it )?up|quicker|more speed|harder)\b/i, describe: 'more speed', changes: { speed: scale(1.25), asteroidSpeed: scale(1.25) } },
  { match: /\b(slower|slow (it )?down|easier|less speed)\b/i, describe: 'less speed', changes: { speed: scale(0.8), asteroidSpeed: scale(0.8) } },
  { match: /\b(low(er)?|less|moon) gravity|floaty\b/i, describe: 'lower gravity', changes: { gravity: scale(0.7) } },
  { match: /\b(high(er)?|more|strong(er)?) gravity\b/i, describe: 'higher gravity', changes: { gravity: scale(1.3) } },
  { match: /\b(fire|shoot|rapid)\b.*\b(rate|faster|rapid|fire)\b/i, describe: 'a faster fire rate', changes: { fireRate: scale(1.5) } },
  { match: /\b(sunset|orange|warm)\b/i, describe: 'a sunset sky', changes: { sky: color(0x4a1f24) } },
  { match: /\b(purple|violet)\b/i, describe: 'a violet sky', changes: { sky: color(0x24123f) } },
  { match: /\b(blue|daytime|day)\b/i, describe: 'a blue sky', changes: { sky: color(0x14395c) } },
  { match: /\b(green|forest|toxic)\b/i, describe: 'a green sky', changes: { sky: color(0x0c2f22) } },
];

function applyTweaks(source: string, prompt: string): { source: string; applied: string[] } {
  const block = /const TUNING = \{[^}]*\}/.exec(source)?.[0];
  if (!block) return { source, applied: [] };
  let next = block;
  const applied: string[] = [];
  for (const tweak of TWEAKS) {
    if (!tweak.match.test(prompt)) continue;
    const before = next;
    for (const [key, change] of Object.entries(tweak.changes)) {
      next = next.replace(new RegExp(`(\\b${key}: )(-?[\\dxa-f.]+)`), (_, label: string, value: string) => {
        const result = change(Number(value));
        return label + (key === 'sky' ? `0x${result.toString(16).padStart(6, '0')}` : String(result));
      });
    }
    if (next !== before) applied.push(tweak.describe);
  }
  return { source: source.replace(block, () => next), applied };
}

function joinList(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

async function say({ emit, signal }: AgentRun, text: string): Promise<void> {
  for (const word of text.split(/(?<=\s)/)) {
    if (signal.aborted) return;
    emit({ type: 'assistant_delta', text: word });
    await new Promise((resolve) => setTimeout(resolve, 18));
  }
}

export async function runDemoAgent(run: AgentRun): Promise<void> {
  const call = (name: string, input: Record<string, string>) =>
    executeTool(run.sandboxId, `demo-${randomUUID()}`, name, input, run.emit);

  const current = await readSandboxFile(run.sandboxId, MAIN);
  const { source, applied } = applyTweaks(current, run.prompt);
  const requested = GAMES.find((item) => item.match.test(run.prompt));

  const load = async (game: Game, intro: string): Promise<void> => {
    await say(run, `${intro}, and I'm loading it now.\n\n`);
    const gameSource = await game.source();
    if (run.signal.aborted) return;
    await call('write_file', { path: MAIN, content: gameSource });
    await call('run_command', { command: 'npx tsc --noEmit' });
    await say(run, `${game.title} is ready. ${game.controls}\n\nYou can ask me for simple changes, such as a higher jump, more speed or a sunset sky. ${HOW_TO_GET_MORE}`);
  };
  const others = ALL_GAMES.filter((game) => !current.includes(`title: '${game.title}'`));
  const surprise = (games: readonly Game[]): Game => games[Math.floor(Math.random() * games.length)] ?? FALLBACK;

  // After a reset the first message can be a change to the starter game, not a new game.
  if (run.isFirstBuild && (requested || applied.length === 0)) {
    const intro = 'No AI key is set, so this is the demo agent. It cannot build new games.';
    if (requested) return load(requested, `${intro} The closest of its five ready-made games is **${requested.title}**`);
    const game = surprise(ALL_GAMES);
    return load(game, `${intro} None of its five ready-made games is like that, so I picked **${game.title}** for you`);
  }

  if (applied.length === 0) {
    if (requested && others.includes(requested)) return load(requested, `The closest ready-made game to that is **${requested.title}**`);
    if (/\b(another|different|other|new|next) (one|games?)\b|\bsomething else\b/i.test(run.prompt)) {
      const game = surprise(others);
      return load(game, `Here is a different one. I picked **${game.title}**`);
    }
    await say(
      run,
      `The demo agent cannot do that. It can change the jump, speed, gravity, fire rate or sky color in the games that use them, or load another ready-made game: ${joinList(others.map((game) => game.title))}. ${HOW_TO_GET_MORE}`,
    );
    return;
  }
  await say(run, `Applying ${joinList(applied)}.\n\n`);
  await call('write_file', { path: MAIN, content: source });
  await call('run_command', { command: 'npx tsc --noEmit' });
  await say(run, `Done: the game now has ${joinList(applied)}.`);
}
