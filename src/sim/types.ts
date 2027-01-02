import type { BuildingKey, CivId, GatherKind, NodeKind, ProjKind, Res, UnitClass, UnitKey } from '../data/defs';

export type TaskKind =
  | 'move' | 'attack' | 'gather' | 'build' | 'repair' | 'garrison' | 'heal' | 'convert'
  | 'patrol' | 'relic' | 'unload' | 'follow' | 'attackGround' | 'scout' | 'trade' | 'guard' | 'mine';

export interface Task {
  k: TaskKind;
  x?: number;
  y?: number;
  id?: number;
  am?: boolean; // attack-move
  x2?: number;
  y2?: number;
  leg?: number; // patrol direction
  /** trade: the ally, what to bring, what to fetch, round trips left (undefined = endless) */
  to?: number;
  give?: Res;
  take?: Res;
  n?: number;
  /** guard: the attacker being driven off (`id` is the trader, `n` the place in the formation) */
  foe?: number;
  /** trade: just go home and unload */
  home?: boolean;
  /** trade: times in a row the way was blocked */
  tries?: number;
  /** trade: take the train on this leg, from one station to another (null: on foot) */
  st?: [number, number] | null;
  /** trade: `id` is a Dock where a ship takes the trader on, to this other Dock */
  sea?: number;
  /** trade: seconds spent loading at this stop; mine: seconds spent laying it */
  wait?: number;
}

export type Anim = 'idle' | 'walk' | 'attack' | 'work' | 'dead';

export interface Unit {
  id: number;
  k: 'u';
  t: UnitKey;
  o: number;
  x: number;
  y: number;
  a: number;
  hp: number;
  task: Task | null;
  q: Task[];
  anim: Anim;
  at: number;
  path: number[] | null;
  pi: number;
  pgx: number;
  pgy: number;
  repath: number;
  cd: number;
  ct?: Res;
  ca: number;
  gk?: GatherKind | 'build';
  stance: 0 | 1 | 2 | 3; // aggressive, defensive, stand ground, no attack
  inside?: number;
  cargo?: number[];
  relic?: number;
  food?: number;
  dead?: number;
  packed?: boolean;
  packT?: number;
  conv?: number;
  rest?: number;
  hitBy?: number;
  hitT?: number;
  idleT: number;
  hx?: number;
  hy?: number;
  scan: number;
  /** villager repair crew: when idle, walks to the nearest damaged own building and repairs it */
  crew?: boolean;
  /** last building the crew went for, and buildings it could not reach (id -> game time until it retries) */
  crewLast?: number;
  crewSkip?: Record<number, number>;
  stuck: number;
  lx: number;
  ly: number;
  fem?: boolean;
  /** The resource node a villager was last working (to return to after dropping off). */
  last?: number;
  /** Seconds this unit has been "working" (for anim / sounds). */
  wt?: number;
  /** Flash timer for when hit. */
  flash?: number;
  /** Sub-phase of the current task (0 = go/work, 1 = returning to drop-off).
   *  Traders: 0 = to the own market, 1 = to the ally, 2 = back home. */
  sub: number;
  /** Previous tick position (render interpolation). */
  px: number;
  py: number;
  /** Game time of the last attack swing (render). */
  swing?: number;
  /** Task to resume after the town bell. */
  bell?: Task | null;
  /** Formation slot offset for group moves. */
  ox?: number;
  oy?: number;
  /** Train: tiles of its route, the next one, the station it goes to (also: the Dock a trade ferry goes to), seconds spent laying the next tile, waiting for resources. */
  route?: number[];
  ri?: number;
  to?: number;
  lay?: number;
  poor?: boolean;
  /** Game time this unit last called nearby comrades for help (throttle). */
  helpT?: number;
}

export interface QueueItem {
  u?: UnitKey;
  tech?: string;
  t: number;
  total: number;
}

export interface Building {
  id: number;
  k: 'b';
  t: BuildingKey;
  o: number;
  x: number;
  y: number;
  hp: number;
  prog: number;
  done: boolean;
  q: QueueItem[];
  rally?: { x: number; y: number; id?: number };
  gar: number[];
  cd: number;
  tgt?: number;
  food?: number;
  relics?: number[];
  seen: number;
  dir?: number;
  farmer?: number;
  /** last-seen hp fraction for fogged display */
  burn?: number;
  /** Auto-reseed farms (mill / TC rally) */
  reseed?: boolean;
  /** Keep training villagers whenever the queue is empty (town centre helper). */
  autoVil?: boolean;
  /** What a factory makes (food unless set). */
  make?: 'food' | 'gold';
  /** Construction placeholder hp start */
  hp0?: number;
}

export interface ResNode {
  id: number;
  k: 'r';
  t: NodeKind;
  x: number;
  y: number;
  amt: number;
  max: number;
  v: number;
  seen: number;
}

export interface Relic {
  id: number;
  k: 'relic';
  x: number;
  y: number;
  carrier?: number;
  mon?: number;
}

/** A naval mine in the water. */
export interface Mine {
  id: number;
  o: number;
  x: number;
  y: number;
  /** game time from which it is live */
  at: number;
}

export interface Projectile {
  kind: ProjKind;
  o: number;
  src: number;
  tgt: number;
  sx: number; sy: number; sz: number;
  tx: number; ty: number; tz: number;
  t: number;
  dur: number;
  atk: number;
  pierce: boolean;
  bonus: Partial<Record<UnitClass, number>>;
  splash: number;
  friendly: boolean;
  arc: number;
}

export interface PlayerStats {
  kills: number;
  losses: number;
  razed: number;
  bLost: number;
  gathered: Record<Res, number>;
  ageT: number[];
  trained: number;
  techs: number;
  converted: number;
}

export interface Player {
  id: number;
  name: string;
  color: string;
  civ: CivId;
  human: boolean;
  team: number;
  diff: number; // 0 easy .. 3 hardest
  res: Record<Res, number>;
  age: number;
  techs: string[];
  pop: number;
  popCap: number;
  defeated: boolean;
  stats: PlayerStats;
  resigned?: boolean;
  /** Allied traders may not fetch resources here. */
  noFetch?: boolean;
}

export interface Settings {
  mapType: 'arabia' | 'black_forest' | 'lakes' | 'coastal' | 'highland' | 'oasis' | 'islands';
  mapSize: number;
  players: { civ: CivId | 'random'; human: boolean; team: number; diff: number; color: number; name: string }[];
  startRes: 'standard' | 'medium' | 'high';
  startAge: number;
  popCap: number;
  victory: 'conquest' | 'standard';
  reveal: 'normal' | 'explored' | 'all';
  speed: number;
  seed: number;
  /** islands map: team mates share one big island instead of one each */
  teamIslands?: boolean;
  /** islands map: same land for everybody. Set for new games; older saves rebuild their old map from the seed. */
  evenIslands?: boolean;
  /** islands, lakes, coastal: towns start close to the coast. Set for new games, like evenIslands. */
  coastalStarts?: boolean;
  /** random towns with equal distances to enemies and resources, away from the water. Set for new games, like evenIslands. */
  fairStarts?: boolean;
  /** network game: trade with allies and plunder are on (set by the host) */
  multiplayer?: boolean;
}

export interface GameEvent {
  k: 'attack' | 'built' | 'trained' | 'research' | 'age' | 'defeat' | 'victory' | 'msg' | 'death' | 'hit' | 'convert' | 'relic' | 'wonder' | 'fire' | 'collapse' | 'housed' | 'deposit';
  o?: number;
  x?: number;
  y?: number;
  text?: string;
  t?: string;
  id?: number;
  /** Personal notification: only this player's client shows it. */
  to?: number;
  /** fire: height of the muzzle above the ground. */
  h?: number;
  /** convert: the unit's previous owner. */
  from?: number;
}
