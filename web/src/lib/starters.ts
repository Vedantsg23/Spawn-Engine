export type WorldId = 'runner' | 'shooter' | 'maze' | 'voxel';

export interface Starter {
  id: WorldId;
  title: string;
  hook: string;
  prompt: string;
  accent: string;
  image: string;
}

export const STARTERS: readonly Starter[] = [
  {
    id: 'runner',
    title: 'Neon Rooftop Runner',
    hook: 'Jump the gaps, dodge the drones',
    prompt:
      'Build a neon rooftop runner: I sprint across glowing city rooftops at night, double jump over gaps, dodge drones and collect energy orbs while the speed keeps rising.',
    accent: '#22e3ff',
    image: '/games/runner.jpg',
  },
  {
    id: 'shooter',
    title: 'Low-Poly Space Shooter',
    hook: 'Blast through an asteroid field',
    prompt:
      'Build a low-poly space shooter: I fly a small ship through an asteroid field, fire lasers, split big asteroids into smaller ones and survive on three shields.',
    accent: '#5b8cff',
    image: '/games/shooter.jpg',
  },
  {
    id: 'maze',
    title: 'Gravity Maze',
    hook: 'Flip gravity to find the way out',
    prompt:
      'Build a gravity maze: I roll a glowing ball through a maze, flip gravity to walk on the ceiling past the spikes, collect every orb and then reach the exit portal.',
    accent: '#a78bfa',
    image: '/games/maze.jpg',
  },
  {
    id: 'voxel',
    title: 'Voxel Arena',
    hook: 'Grab gold before the seekers grab you',
    prompt:
      'Build a voxel arena: I run and jump around a blocky floating arena, collect glowing gold cubes and avoid the seekers that chase me faster over time.',
    accent: '#34f5a4',
    image: '/games/voxel.jpg',
  },
];
