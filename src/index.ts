// TypeScript, src/index.ts, target: Node.js 22.12+ (ESM), PaperMC 1.20.4 RCON + TikTok LIVE
import express from 'express';
import { createServer } from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { Rcon } from 'rcon-client';
import { TikTokLiveConnection, WebcastEvent, ControlEvent } from 'tiktok-live-connector';

// ---------------------------------------------------------------------------
// Constants and small helpers
// ---------------------------------------------------------------------------

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(PROJECT_ROOT, 'config.json');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const NICK_PLACEHOLDER = 'ВПИШИ_СВОЙ_НИК';
const WORLD_MAX_Y = 319;
const WORLD_MIN_Y = -64;
const MAX_SPAWN_QUEUE = 400;
const AIR_OBJECTIVE = 'tt_air';
const AIR_SCORE_HOLDER = '#air';

type Phase = 'building' | 'holding' | 'winning' | 'waiting_reset';
type SpawnKind = 'tnt' | 'creeper' | 'fireball' | 'named_mob';
type LikeNextAction = 'tnt' | 'effect';

function error_text(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause;
    const base = error.message || error.name;
    return cause ? `${base} (${error_text(cause)})` : base;
  }
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    for (const key of ['message', 'exception', 'error', 'reason', 'name']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
    try {
      return JSON.stringify(error);
    } catch {
      return Object.prototype.toString.call(error);
    }
  }
  return String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function random_int(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function clamp_int(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clean_text(value: unknown, maxLength = 80): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function clean_nickname(value: unknown): string {
  return clean_text(value, 32).replace(/["'\\]/g, '') || 'Зритель';
}

function expand_env_path(value: string): string {
  return value.replace(/%([^%]+)%/g, (match, name: string) => process.env[name] ?? match);
}

function json_text(text: string): string {
  return JSON.stringify({ text });
}

function nbt_json_string(json: string): string {
  return `'${json.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function normalize_username(raw: string): string {
  let value = String(raw ?? '').trim();
  value = value.replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, '');
  value = value.replace(/^@+/, '').split(/[/?#]/)[0] ?? '';
  if (!/^[A-Za-z0-9._]{2,64}$/.test(value)) {
    throw new Error('Invalid TikTok username. Use @username or a profile URL.');
  }
  return value;
}

function is_valid_mc_id(value: unknown): value is string {
  return typeof value === 'string' && /^minecraft:[a-z0-9_]+$/.test(value);
}

function is_placeholder_nick(nick: string): boolean {
  const value = clean_text(nick, 32);
  return !value || value === NICK_PLACEHOLDER;
}

function clean_mc_nick(nick: string): string {
  return clean_text(nick, 32).replace(/[^0-9A-Za-zА-Яа-яЁё_]/g, '');
}

function format_number(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function command_failed(output: string): boolean {
  const text = output.trim();
  if (!text) return false;
  if (/^No blocks were filled/i.test(text)) return false;
  return /^(Unknown|Incorrect|Invalid|Expected|Could not|Cannot|Failed|You must|The target|No player|No entity|No items|Unable|Error|An objective)/i.test(text);
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

interface GiftTier {
  id: string;
  label: string;
  minCoins: number;
  maxCoins: number | null;
  tnt: number;
  creepers: number;
  fireballs: number;
  title: boolean;
}

interface Config {
  rcon: { host: string; port: number; password: string };
  http: { host: string; port: number };
  box: {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
    shellBlock: string;
  };
  holdSeconds: number;
  pollIntervalMs: number;
  winPauseSeconds: number;
  streamerNick: string;
  buildBlock: string;
  blocksPerRound: number;
  autoClearOnWin: boolean;
  giveBlocksOnStart: boolean;
  giveBlocksOnReset: boolean;
  spawn: {
    tntPerSecond: number;
    waveDelayMs: number;
    tntFuseTicks: number;
    creeperFuseTicks: number;
    creeperExplosionRadius: number;
  };
  like: {
    perLikes: number;
    action: 'alternate' | 'tnt' | 'effect';
    effectSeconds: number;
    effects: string[];
  };
  follow: { action: 'mob' | 'tnt'; mob: string; tnt: number };
  share: { action: 'mob' | 'tnt'; tnt: number };
  chat: { triggers: string[]; cooldownSeconds: number; tnt: number };
  gifts: GiftTier[];
  tiktok: { reconnectMinMs: number; reconnectMaxMs: number };
  autobuild: {
    enabled: boolean;
    cmdFile: string;
    statusFile: string;
    teleportStreamer: boolean;
    retrySeconds: number;
    statusFreshSeconds: number;
  };
}

function validate_gift_tiers(raw: unknown): GiftTier[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('Gift tiers must be a non-empty array.');
  if (raw.length > 20) throw new Error('At most 20 gift tiers are allowed.');

  const tiers: GiftTier[] = raw.map((entry, index) => {
    const item = (entry ?? {}) as Record<string, unknown>;
    const minCoins = Number(item.minCoins);
    const maxRaw = item.maxCoins;
    const maxCoins = maxRaw === null || maxRaw === undefined || maxRaw === '' ? null : Number(maxRaw);
    const tnt = Number(item.tnt ?? 0);
    const creepers = Number(item.creepers ?? 0);
    const fireballs = Number(item.fireballs ?? 0);
    const title = Boolean(item.title);

    if (!Number.isInteger(minCoins) || minCoins < 1) throw new Error(`Tier ${index + 1}: minCoins must be an integer >= 1.`);
    if (maxCoins !== null && (!Number.isInteger(maxCoins) || maxCoins < minCoins)) {
      throw new Error(`Tier ${index + 1}: maxCoins must be empty or an integer >= minCoins.`);
    }
    if (!Number.isInteger(tnt) || tnt < 0 || tnt > 100) throw new Error(`Tier ${index + 1}: tnt must be 0..100.`);
    if (!Number.isInteger(creepers) || creepers < 0 || creepers > 20) throw new Error(`Tier ${index + 1}: creepers must be 0..20.`);
    if (!Number.isInteger(fireballs) || fireballs < 0 || fireballs > 20) throw new Error(`Tier ${index + 1}: fireballs must be 0..20.`);

    const label = clean_text(item.label, 60) || (maxCoins === null ? `${minCoins}+ монет` : `${minCoins}–${maxCoins} монет`);
    const id = clean_text(item.id, 32).replace(/[^a-zA-Z0-9_-]/g, '') || `tier_${index + 1}`;
    return { id, label, minCoins, maxCoins, tnt, creepers, fireballs, title };
  });

  tiers.sort((a, b) => a.minCoins - b.minCoins);
  if (tiers[0].minCoins !== 1) throw new Error('The first gift tier must start at 1 coin.');
  for (let i = 1; i < tiers.length; i += 1) {
    const previous = tiers[i - 1];
    const current = tiers[i];
    if (previous.maxCoins === null) throw new Error('A tier with an empty maxCoins must be the last one.');
    if (current.minCoins <= previous.maxCoins) throw new Error('Gift tiers must not overlap.');
  }
  return tiers;
}

function validate_config(raw: Config): Config {
  if (!raw || typeof raw !== 'object') throw new Error('config.json must contain a JSON object.');
  const { box } = raw;
  for (const key of ['minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ'] as const) {
    if (!Number.isInteger(box?.[key])) throw new Error(`box.${key} must be an integer.`);
  }
  if (box.maxX - box.minX !== 9 || box.maxY - box.minY !== 9 || box.maxZ - box.minZ !== 9) {
    throw new Error('Box interior must be exactly 10x10x10: max - min must equal 9 on every axis.');
  }
  if (!is_valid_mc_id(box.shellBlock)) throw new Error('box.shellBlock must be a minecraft:block id.');
  if (!is_valid_mc_id(raw.buildBlock)) throw new Error('buildBlock must be a minecraft:block id.');
  if (!Number.isFinite(raw.holdSeconds) || raw.holdSeconds <= 0 || raw.holdSeconds > 300) throw new Error('holdSeconds must be in (0, 300].');
  if (!Number.isInteger(raw.pollIntervalMs) || raw.pollIntervalMs < 100) throw new Error('pollIntervalMs must be an integer >= 100.');
  if (!Number.isFinite(raw.winPauseSeconds) || raw.winPauseSeconds < 0) throw new Error('winPauseSeconds must be >= 0.');
  if (!Number.isInteger(raw.blocksPerRound) || raw.blocksPerRound < 1 || raw.blocksPerRound > 2304) {
    throw new Error('blocksPerRound must be an integer in 1..2304.');
  }
  if (!raw.rcon || typeof raw.rcon.host !== 'string' || !Number.isInteger(raw.rcon.port) || typeof raw.rcon.password !== 'string') {
    throw new Error('rcon.host, rcon.port and rcon.password are required.');
  }
  if (!raw.http || !Number.isInteger(raw.http.port) || typeof raw.http.host !== 'string') {
    throw new Error('http.host and http.port are required.');
  }
  if (raw.like.perLikes < 1 || !Number.isInteger(raw.like.perLikes)) throw new Error('like.perLikes must be an integer >= 1.');
  if (!['alternate', 'tnt', 'effect'].includes(raw.like.action)) throw new Error('like.action must be alternate, tnt or effect.');
  if (!Array.isArray(raw.like.effects) || raw.like.effects.length === 0 || !raw.like.effects.every(is_valid_mc_id)) {
    throw new Error('like.effects must be a non-empty array of minecraft:effect ids.');
  }
  if (!Number.isFinite(raw.like.effectSeconds) || raw.like.effectSeconds <= 0) throw new Error('like.effectSeconds must be > 0.');
  if (!['mob', 'tnt'].includes(raw.follow.action) || !['mob', 'tnt'].includes(raw.share.action)) throw new Error('follow/share action must be mob or tnt.');
  if (!is_valid_mc_id(raw.follow.mob)) throw new Error('follow.mob must be a minecraft:entity id.');
  if (!Array.isArray(raw.chat.triggers) || raw.chat.triggers.length === 0) throw new Error('chat.triggers must be a non-empty array.');
  if (!Number.isFinite(raw.spawn.tntPerSecond) || raw.spawn.tntPerSecond < 1 || raw.spawn.tntPerSecond > 20) throw new Error('spawn.tntPerSecond must be 1..20.');
  if (!Number.isFinite(raw.spawn.waveDelayMs) || raw.spawn.waveDelayMs < 0) throw new Error('spawn.waveDelayMs must be >= 0.');
  if (!raw.tiktok || raw.tiktok.reconnectMinMs < 500 || raw.tiktok.reconnectMaxMs < raw.tiktok.reconnectMinMs) throw new Error('tiktok reconnect range is invalid.');
  const autoRaw = (((raw as Partial<Config>).autobuild ?? {}) as Partial<Config['autobuild']>);
  const autoCmd = typeof autoRaw.cmdFile === 'string' && autoRaw.cmdFile.trim() ? autoRaw.cmdFile.trim() : '%APPDATA%\\.minecraft\\tiktokbox_autobuild.cmd';
  const autoStatus = typeof autoRaw.statusFile === 'string' && autoRaw.statusFile.trim() ? autoRaw.statusFile.trim() : '%APPDATA%\\.minecraft\\tiktokbox_autobuild.status';
  const autoRetry = Number(autoRaw.retrySeconds ?? 10);
  const autoFresh = Number(autoRaw.statusFreshSeconds ?? 15);
  if (!Number.isFinite(autoRetry) || autoRetry < 2 || autoRetry > 120) throw new Error('autobuild.retrySeconds must be in 2..120.');
  if (!Number.isFinite(autoFresh) || autoFresh < 3 || autoFresh > 120) throw new Error('autobuild.statusFreshSeconds must be in 3..120.');
  raw.autobuild = {
    enabled: Boolean(autoRaw.enabled),
    cmdFile: autoCmd,
    statusFile: autoStatus,
    teleportStreamer: autoRaw.teleportStreamer === undefined ? true : Boolean(autoRaw.teleportStreamer),
    retrySeconds: autoRetry,
    statusFreshSeconds: autoFresh,
  };
  raw.gifts = validate_gift_tiers(raw.gifts);
  return raw;
}

function load_config(): Config {
  const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Config;
  return validate_config(parsed);
}

function save_config(config: Config): void {
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

// ---------------------------------------------------------------------------
// Logger and WebSocket hub
// ---------------------------------------------------------------------------

class Logger {
  readonly lines: string[] = [];

  constructor(private readonly sink: (line: string) => void) {}

  info(message: string): void {
    this.write('INFO', message);
  }

  warn(message: string): void {
    this.write('WARN', message);
  }

  error(message: string): void {
    this.write('ERROR', message);
  }

  private write(level: string, message: string): void {
    const time = new Date().toLocaleTimeString('ru-RU', { hour12: false });
    const line = `[${time}] ${message}`;
    this.lines.push(line);
    if (this.lines.length > 80) this.lines.shift();
    console.log(`[${level}] ${message}`);
    this.sink(line);
  }
}

type WsMessage =
  | { type: 'state'; state: PublicState }
  | { type: 'log'; line: string }
  | { type: 'broken'; filled: number; air: number; at: number }
  | { type: 'win'; wins: number; at: number }
  | { type: 'notification'; payload: NotificationPayload };

interface NotificationPayload {
  id: string;
  kind: 'gift' | 'follow' | 'share' | 'like' | 'chat' | 'system' | 'win';
  nickname: string;
  avatar: string;
  text: string;
}

class WsHub {
  readonly wss: WebSocketServer;
  onClient: ((ws: WebSocket) => void) | null = null;
  private readonly clients = new Set<WebSocket>();

  constructor(server: ReturnType<typeof createServer>) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws) => {
      this.clients.add(ws);
      ws.on('close', () => this.clients.delete(ws));
      ws.on('error', () => this.clients.delete(ws));
      this.onClient?.(ws);
    });
  }

  send(ws: WebSocket, message: WsMessage): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  broadcast(message: WsMessage): void {
    const raw = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(raw);
    }
  }
}

// ---------------------------------------------------------------------------
// RCON service (rcon-client v5: auto-reconnect, heartbeat, serialized queue)
// ---------------------------------------------------------------------------

class RconService {
  connected = false;
  lastError: string | null = null;
  onConnect: (() => void) | null = null;
  private readonly rcon: Rcon;
  private ensureTimer: NodeJS.Timeout | null = null;
  private connecting = false;
  private stopped = false;

  constructor(private readonly cfg: Config, private readonly log: Logger, private readonly onChange: () => void) {
    this.rcon = new Rcon({
      host: cfg.rcon.host,
      port: cfg.rcon.port,
      password: cfg.rcon.password,
      timeout: 10000,
      connectTimeout: 5000,
      reconnect: true,
      heartbeat: 15000,
    });
    this.rcon.on('connect', () => {
      this.connected = true;
      this.lastError = null;
      this.log.info(`RCON connected to ${cfg.rcon.host}:${cfg.rcon.port}`);
      this.onChange();
      this.onConnect?.();
    });
    this.rcon.on('disconnect', (error) => {
      this.connected = false;
      this.lastError = error ? error.message : 'disconnected';
      this.log.warn(`RCON disconnected: ${this.lastError}`);
      this.onChange();
      this.schedule_ensure(3000);
    });
    this.rcon.on('reconnecting', (info) => {
      this.connected = false;
      this.lastError = info.error.message;
      if (info.attempt === 1 || info.attempt % 6 === 0) {
        this.log.warn(`RCON reconnect attempt ${info.attempt} in ${info.delay} ms: ${info.error.message}`);
      }
      this.onChange();
    });
    this.rcon.on('end', () => {
      this.connected = false;
      this.log.info('RCON client ended');
    });
  }

  start(): void {
    void this.ensure_connected();
  }

  private schedule_ensure(delay: number): void {
    if (this.stopped || this.ensureTimer) return;
    this.ensureTimer = setTimeout(() => {
      this.ensureTimer = null;
      void this.ensure_connected();
    }, delay);
    this.ensureTimer.unref?.();
  }

  private async ensure_connected(): Promise<void> {
    if (this.stopped || this.connected || this.connecting) return;
    this.connecting = true;
    try {
      await this.rcon.connect();
    } catch (error) {
      this.lastError = error_text(error);
      this.onChange();
      this.schedule_ensure(5000);
    } finally {
      this.connecting = false;
    }
  }

  async send(command: string): Promise<string> {
    return this.rcon.send(command);
  }

  async end(): Promise<void> {
    this.stopped = true;
    if (this.ensureTimer) clearTimeout(this.ensureTimer);
    this.ensureTimer = null;
    try {
      await this.rcon.end();
    } catch {
      // already closed
    }
  }
}

// ---------------------------------------------------------------------------
// Spawn queue with TNT throttling and wave delays
// ---------------------------------------------------------------------------

interface SpawnJob {
  kind: SpawnKind;
  delayMs: number;
  mob?: string;
  nbt?: string;
}

class SpawnQueue {
  private readonly queue: SpawnJob[] = [];
  private running = false;
  private generation = 0;
  private readonly tntTimes: number[] = [];

  constructor(private readonly cfg: Config, private readonly rcon: RconService, private readonly log: Logger, private readonly onChange: () => void) {}

  get pending(): number {
    return this.queue.length;
  }

  enqueue_tnt(count: number, options?: { waves?: number; delayMs?: number }): void {
    const total = clamp_int(count, 0, 100);
    if (total === 0) return;
    const waves = clamp_int(options?.waves ?? 1, 1, total);
    const waveDelay = options?.delayMs ?? this.cfg.spawn.waveDelayMs;
    const perWave = Math.ceil(total / waves);
    for (let i = 0; i < total; i += 1) {
      const delayMs = i > 0 && i % perWave === 0 ? waveDelay : 0;
      this.push({ kind: 'tnt', delayMs });
    }
    this.kick();
  }

  enqueue_creeper(count: number): void {
    const total = clamp_int(count, 0, 20);
    for (let i = 0; i < total; i += 1) this.push({ kind: 'creeper', delayMs: 0 });
    if (total > 0) this.kick();
  }

  enqueue_fireball(count: number): void {
    const total = clamp_int(count, 0, 20);
    for (let i = 0; i < total; i += 1) this.push({ kind: 'fireball', delayMs: 0 });
    if (total > 0) this.kick();
  }

  enqueue_named_mob(mob: string, nickname: string): void {
    const safeMob = is_valid_mc_id(mob) ? mob : 'minecraft:zombie';
    const nameJson = json_text(clean_nickname(nickname));
    const nbt = `{CustomName:${nbt_json_string(nameJson)},CustomNameVisible:1b,PersistenceRequired:1b}`;
    if (this.push({ kind: 'named_mob', delayMs: 0, mob: safeMob, nbt })) this.kick();
  }

  clear(): void {
    this.generation += 1;
    this.queue.length = 0;
    this.onChange();
  }

  private push(job: SpawnJob): boolean {
    if (this.queue.length >= MAX_SPAWN_QUEUE) {
      this.log.warn(`Spawn queue is full (${MAX_SPAWN_QUEUE}); dropping ${job.kind}`);
      return false;
    }
    this.queue.push(job);
    this.onChange();
    return true;
  }

  private kick(): void {
    if (this.running) return;
    this.running = true;
    const gen = this.generation;
    void this.drain(gen)
      .catch((error) => this.log.error(`Spawn worker error: ${error_text(error)}`))
      .finally(() => {
        this.running = false;
        if (this.queue.length > 0) this.kick();
        else this.onChange();
      });
  }

  private async drain(gen: number): Promise<void> {
    while (this.queue.length > 0 && gen === this.generation) {
      const job = this.queue[0];
      if (!job) break;

      if (job.kind === 'tnt') {
        const wait = this.tnt_wait_ms();
        if (wait > 0) {
          await sleep(wait);
          if (gen !== this.generation) return;
          continue;
        }
      }

      this.queue.shift();
      if (job.delayMs > 0) {
        await sleep(job.delayMs);
        if (gen !== this.generation) return;
      }

      const point = job.kind === 'tnt' || job.kind === 'creeper'
        ? await this.player_near_point()
        : this.random_point();
      if (gen !== this.generation) return;
      const command = this.build_command(job, point);
      try {
        await this.rcon.send(command);
        if (job.kind === 'tnt') this.tntTimes.push(Date.now());
      } catch (error) {
        this.log.warn(`Spawn failed (${job.kind}): ${error_text(error)}`);
        if (gen === this.generation) await sleep(250);
      }
      this.onChange();
    }
  }

  private tnt_wait_ms(): number {
    const limit = Math.max(1, Math.floor(this.cfg.spawn.tntPerSecond));
    const now = Date.now();
    while (this.tntTimes.length > 0 && now - this.tntTimes[0] >= 1000) this.tntTimes.shift();
    if (this.tntTimes.length < limit) return 0;
    return Math.max(25, 1000 - (now - this.tntTimes[0]) + 10);
  }

  private random_point(): { x: number; y: number; z: number } {
    const b = this.cfg.box;
    return {
      x: random_int(b.minX, b.maxX) + 0.5,
      y: random_int(b.minY, b.maxY) + 0.5,
      z: random_int(b.minZ, b.maxZ) + 0.5,
    };
  }

  private async player_pos(): Promise<{ x: number; y: number; z: number } | null> {
    if (is_placeholder_nick(this.cfg.streamerNick)) return null;
    const nick = clean_mc_nick(this.cfg.streamerNick);
    if (!nick) return null;
    try {
      const out = await this.rcon.send(`data get entity ${nick} Pos`);
      const match = /\[\s*(-?\d+(?:\.\d+)?)[dDfF]?\s*,\s*(-?\d+(?:\.\d+)?)[dDfF]?\s*,\s*(-?\d+(?:\.\d+)?)[dDfF]?\s*\]/.exec(out);
      if (!match) return null;
      const x = Number(match[1]);
      const y = Number(match[2]);
      const z = Number(match[3]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
      return { x, y, z };
    } catch {
      return null;
    }
  }

  // TNT and creepers spawn 2-3 blocks around the player, never below playerY - 1, clamped to the box.
  private near_player_point(px: number, py: number, pz: number): { x: number; y: number; z: number } {
    const b = this.cfg.box;
    const angle = Math.random() * Math.PI * 2;
    const radius = 2 + Math.random();
    const x = Math.max(b.minX + 0.5, Math.min(b.maxX + 0.5, px + Math.cos(angle) * radius));
    const z = Math.max(b.minZ + 0.5, Math.min(b.maxZ + 0.5, pz + Math.sin(angle) * radius));
    const lowY = Math.max(b.minY, py - 1);
    const highY = Math.min(b.maxY + 0.99, py + 1);
    const y = lowY <= highY
      ? lowY + Math.random() * (highY - lowY)
      : Math.max(b.minY, Math.min(b.maxY + 0.99, py));
    return { x, y, z };
  }

  private box_center_point(): { x: number; y: number; z: number } {
    const b = this.cfg.box;
    return {
      x: (b.minX + b.maxX) / 2 + 0.5,
      y: b.minY + 0.5,
      z: (b.minZ + b.maxZ) / 2 + 0.5,
    };
  }

  private async player_near_point(): Promise<{ x: number; y: number; z: number }> {
    const pos = await this.player_pos();
    if (pos) return this.near_player_point(pos.x, pos.y, pos.z);
    return this.box_center_point();
  }

  private build_command(job: SpawnJob, p: { x: number; y: number; z: number }): string {
    switch (job.kind) {
      case 'tnt':
        return `summon minecraft:tnt ${format_number(p.x)} ${format_number(p.y)} ${format_number(p.z)} {Fuse:${clamp_int(this.cfg.spawn.tntFuseTicks, 1, 200)}}`;
      case 'creeper':
        return `summon minecraft:creeper ${format_number(p.x)} ${format_number(p.y)} ${format_number(p.z)} {ignited:1b,Fuse:${clamp_int(this.cfg.spawn.creeperFuseTicks, 1, 200)}s,ExplosionRadius:${clamp_int(this.cfg.spawn.creeperExplosionRadius, 1, 10)}b}`;
      case 'fireball': {
        const vx = (Math.random() * 0.5 - 0.25);
        const vy = 0.25 + Math.random() * 0.3;
        const vz = (Math.random() * 0.5 - 0.25);
        return `summon minecraft:fireball ${format_number(p.x)} ${format_number(p.y)} ${format_number(p.z)} {ExplosionPower:1b,Motion:[${format_number(vx)}d,${format_number(vy)}d,${format_number(vz)}d]}`;
      }
      case 'named_mob':
        return `summon ${job.mob ?? 'minecraft:zombie'} ${format_number(p.x)} ${format_number(p.y)} ${format_number(p.z)} ${job.nbt ?? ''}`.trim();
      default:
        return 'say Unknown spawn job';
    }
  }
}

// ---------------------------------------------------------------------------
// Game engine: 10x10x10 box, air counting over RCON, hold timer, win/reset
// ---------------------------------------------------------------------------

interface BoxVolume {
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
}

interface GameHooks {
  onStateChange: () => void;
  onHoldStart: () => Promise<void> | void;
  onBroken: () => void;
  onWin: (wins: number) => void;
  onReset: () => void;
  onStop: () => void;
}

class GameEngine {
  phase: Phase = 'building';
  filled = 0;
  air: number;
  readonly total: number;
  wins = 0;
  round = 1;
  holdEndsAt: number | null = null;

  private holdTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private opChain: Promise<void> = Promise.resolve();
  private started = false;
  private stopped = false;
  private lastPollError: string | null = null;
  private objectiveReady = false;
  private readonly buffer: BoxVolume;

  constructor(
    private readonly cfg: Config,
    private readonly rcon: RconService,
    private readonly spawn: SpawnQueue,
    private readonly log: Logger,
    private readonly hooks: GameHooks,
  ) {
    const b = cfg.box;
    this.total = (b.maxX - b.minX + 1) * (b.maxY - b.minY + 1) * (b.maxZ - b.minZ + 1);
    this.air = this.total;
    this.buffer = this.compute_buffer();
  }

  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    this.schedule_poll(0);
    void this.ensure_objective().catch(() => undefined);
  }

  stop(): void {
    this.stopped = true;
    this.clear_hold_timer();
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    try {
      this.hooks.onStop();
    } catch {
      // Shutdown hooks must never block stopping the game loop.
    }
  }

  private compute_buffer(): BoxVolume {
    const b = this.cfg.box;
    const height = b.maxY - b.minY + 1;
    let y1 = b.maxY + 100;
    if (y1 + height - 1 > WORLD_MAX_Y) y1 = b.minY - 100 - height;
    if (y1 < WORLD_MIN_Y || y1 + height - 1 > WORLD_MAX_Y) {
      throw new Error('Cannot fit the internal counting buffer inside world height limits.');
    }
    return { x1: b.minX, y1, z1: b.minZ, x2: b.maxX, y2: y1 + height - 1, z2: b.maxZ };
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(task, task);
    this.opChain = run.then(() => undefined, () => undefined);
    return run;
  }

  private clear_hold_timer(): void {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }

  private schedule_poll(delay: number): void {
    if (this.stopped) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.poll_tick();
    }, delay);
  }

  private async poll_tick(): Promise<void> {
    const started = Date.now();
    try {
      await this.enqueue(() => this.poll_once());
    } catch (error) {
      this.log.error(`Poll tick error: ${error_text(error)}`);
    }
    if (!this.stopped) {
      const elapsed = Date.now() - started;
      this.schedule_poll(Math.max(50, this.cfg.pollIntervalMs - elapsed));
    }
  }

  private async ensure_objective(): Promise<void> {
    if (this.objectiveReady) return;
    await this.rcon.send(`scoreboard objectives add ${AIR_OBJECTIVE} dummy`);
    this.objectiveReady = true;
  }

  private async poll_once(): Promise<void> {
    if (this.phase === 'winning' || this.phase === 'waiting_reset') return;

    let air: number;
    try {
      // Self-heal: put the shell material back on the 6 outer faces every poll.
      // With GlassShellGuard the glass never breaks in the first place; this
      // also repairs anything a player or a non-explosion source removed.
      await this.restore_shell();
      air = await this.count_air();
      this.lastPollError = null;
    } catch (error) {
      const text = error_text(error);
      if (text !== this.lastPollError) {
        this.lastPollError = text;
        this.log.warn(`Box air count failed: ${text}`);
      }
      return;
    }

    const previousFilled = this.filled;
    this.air = clamp_int(air, 0, this.total);
    this.filled = this.total - this.air;

    if (this.phase === 'building') {
      if (this.filled === this.total) {
        await this.begin_holding();
      } else if (this.filled !== previousFilled) {
        this.hooks.onStateChange();
      }
    } else if (this.phase === 'holding' && this.air > 0) {
      this.break_hold();
    }
  }

  /**
   * Counts air blocks inside the interior without modifying it.
   * 1) reset score to sentinel -1;
   * 2) fill the technical buffer (same X/Z columns, y = maxY + 100) with stone;
   * 3) clone only air blocks from the interior into the buffer and store the cloned count
   *    in #air tt_air via /execute store result (1.20.4 syntax);
   * 4) read the score back. Sentinel -1 means the command chain failed.
   */
  private async count_air(): Promise<number> {
    const b = this.cfg.box;
    const u = this.buffer;
    await this.ensure_objective();
    await this.rcon.send(`scoreboard players set ${AIR_SCORE_HOLDER} ${AIR_OBJECTIVE} -1`);
    const resetOut = await this.rcon.send(`fill ${u.x1} ${u.y1} ${u.z1} ${u.x2} ${u.y2} ${u.z2} minecraft:stone`);
    if (command_failed(resetOut)) throw new Error(`Buffer reset failed: ${resetOut.trim()}`);
    const cloneOut = await this.rcon.send(
      `execute store result score ${AIR_SCORE_HOLDER} ${AIR_OBJECTIVE} run clone ${b.minX} ${b.minY} ${b.minZ} ${b.maxX} ${b.maxY} ${b.maxZ} ${u.x1} ${u.y1} ${u.z1} filtered minecraft:air force`,
    );
    const scoreOut = await this.rcon.send(`scoreboard players get ${AIR_SCORE_HOLDER} ${AIR_OBJECTIVE}`);
    const match = scoreOut.match(/has\s+(-?\d+)/i);
    const value = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Air count command failed: clone="${cloneOut.trim()}" score="${scoreOut.trim()}"`);
    }
    return value;
  }

  private async begin_holding(): Promise<void> {
    this.phase = 'holding';
    const holdMs = Math.round(this.cfg.holdSeconds * 1000);
    this.holdEndsAt = Date.now() + holdMs;
    this.clear_hold_timer();
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      this.finalize_hold();
    }, holdMs);
    this.log.info(`Box is full (${this.filled}/${this.total}); hold timer started for ${this.cfg.holdSeconds}s`);
    try {
      await this.hooks.onHoldStart();
    } catch (error) {
      this.log.warn(`Hold start announcement failed: ${error_text(error)}`);
    }
    this.hooks.onStateChange();
  }

  private finalize_hold(): void {
    void this.enqueue(async () => {
      if (this.phase !== 'holding') return;
      let air: number;
      try {
        air = await this.count_air();
      } catch (error) {
        this.log.warn(`Final air count failed, retrying in 250 ms: ${error_text(error)}`);
        if (this.phase === 'holding') {
          this.clear_hold_timer();
          this.holdTimer = setTimeout(() => {
            this.holdTimer = null;
            this.finalize_hold();
          }, 250);
        }
        return;
      }
      this.air = clamp_int(air, 0, this.total);
      this.filled = this.total - this.air;
      if (this.air > 0) this.break_hold();
      else this.win_hold();
    });
  }

  private break_hold(): void {
    if (this.phase !== 'holding') return;
    this.clear_hold_timer();
    this.phase = 'building';
    this.holdEndsAt = null;
    this.log.info(`Hold broken: filled=${this.filled}/${this.total}, air=${this.air}`);
    try {
      this.hooks.onBroken();
    } catch (error) {
      this.log.warn(`Broken hook failed: ${error_text(error)}`);
    }
    this.hooks.onStateChange();
  }

  private win_hold(): void {
    if (this.phase !== 'holding') return;
    this.clear_hold_timer();
    this.phase = 'winning';
    this.holdEndsAt = null;
    this.wins += 1;
    this.spawn.clear();
    this.log.info(`Streamer wins round ${this.round}. Total wins: ${this.wins}`);
    try {
      this.hooks.onWin(this.wins);
    } catch (error) {
      this.log.warn(`Win hook failed: ${error_text(error)}`);
    }
    this.hooks.onStateChange();

    const pauseMs = Math.max(0, Math.round(this.cfg.winPauseSeconds * 1000));
    setTimeout(() => {
      void this.enqueue(() => this.after_win_pause());
    }, pauseMs);
  }

  private async after_win_pause(): Promise<void> {
    if (this.phase !== 'winning') return;
    if (!this.cfg.autoClearOnWin) {
      this.phase = 'waiting_reset';
      this.log.info('autoClearOnWin=false: waiting for manual box clear');
      this.hooks.onStateChange();
      return;
    }
    try {
      await this.clear_interior();
      this.phase = 'building';
      this.holdEndsAt = null;
      this.filled = 0;
      this.air = this.total;
      this.round += 1;
      this.log.info(`Box cleared automatically; round ${this.round} is ready`);
      this.hooks.onReset();
      this.hooks.onStateChange();
    } catch (error) {
      this.phase = 'waiting_reset';
      this.log.error(`Auto-clear failed: ${error_text(error)}`);
      this.hooks.onStateChange();
    }
  }

  private async kill_entities(): Promise<string> {
    const b = this.cfg.box;
    const dx = b.maxX - b.minX;
    const dy = b.maxY - b.minY;
    const dz = b.maxZ - b.minZ;
    return this.rcon.send(`kill @e[type=!player,x=${b.minX},y=${b.minY},z=${b.minZ},dx=${dx},dy=${dy},dz=${dz}]`);
  }

  private async clear_interior(): Promise<void> {
    const b = this.cfg.box;
    const killOut = await this.kill_entities();
    if (command_failed(killOut) && !/No entity was found/i.test(killOut)) throw new Error(`Kill failed: ${killOut.trim()}`);
    const fillOut = await this.rcon.send(`fill ${b.minX} ${b.minY} ${b.minZ} ${b.maxX} ${b.maxY} ${b.maxZ} minecraft:air`);
    if (command_failed(fillOut)) throw new Error(`Clear fill failed: ${fillOut.trim()}`);
  }

  clear_box(): Promise<void> {
    return this.enqueue(async () => {
      const previousPhase = this.phase;
      this.clear_hold_timer();
      this.spawn.clear();
      try {
        await this.clear_interior();
      } catch (error) {
        if (previousPhase === 'holding') this.phase = 'waiting_reset';
        this.log.error(`Manual clear failed: ${error_text(error)}`);
        this.hooks.onStateChange();
        throw error;
      }
      this.phase = 'building';
      this.holdEndsAt = null;
      this.filled = 0;
      this.air = this.total;
      this.round += 1;
      this.log.info('Box cleared manually');
      this.hooks.onReset();
      this.hooks.onStateChange();
    });
  }

  fill_for_test(): Promise<void> {
    return this.enqueue(async () => {
      const b = this.cfg.box;
      const previousPhase = this.phase;
      this.clear_hold_timer();
      this.spawn.clear();
      try {
        const killOut = await this.kill_entities();
        if (command_failed(killOut) && !/No entity was found/i.test(killOut)) throw new Error(`Kill failed: ${killOut.trim()}`);
        const fillOut = await this.rcon.send(`fill ${b.minX} ${b.minY} ${b.minZ} ${b.maxX} ${b.maxY} ${b.maxZ} ${this.cfg.buildBlock}`);
        if (command_failed(fillOut)) throw new Error(`Test fill failed: ${fillOut.trim()}`);
      } catch (error) {
        if (previousPhase === 'holding') this.break_hold();
        else this.hooks.onStateChange();
        this.log.error(`Test fill failed: ${error_text(error)}`);
        throw error;
      }
      this.air = 0;
      this.filled = this.total;
      await this.begin_holding();
    });
  }

  /**
   * /fill commands for the 12x12x12 shell (minX-1..maxX+1, minY-1..maxY+1, minZ-1..maxZ+1).
   * The box has NO ROOF: bottom and 4 side walls are shellBlock glass, the top layer at
   * y = maxY + 1 (Y=81) is cleared to air so the top stays strictly open. The interior is
   * untouched: bottom and sides cover only the outer ring. Running these on an intact shell
   * is a no-op ("No blocks were filled").
   */
  private shell_commands(): string[] {
    const b = this.cfg.box;
    const block = b.shellBlock;
    const x1 = b.minX - 1;
    const y1 = b.minY - 1;
    const z1 = b.minZ - 1;
    const x2 = b.maxX + 1;
    const y2 = b.maxY + 1;
    const z2 = b.maxZ + 1;
    return [
      `fill ${x1} ${y1} ${z1} ${x2} ${y1} ${z2} ${block}`,
      `fill ${x1} ${y2} ${z1} ${x2} ${y2} ${z2} minecraft:air`,
      `fill ${x1} ${y1 + 1} ${z1} ${x1} ${y2 - 1} ${z2} ${block}`,
      `fill ${x2} ${y1 + 1} ${z1} ${x2} ${y2 - 1} ${z2} ${block}`,
      `fill ${x1 + 1} ${y1 + 1} ${z1} ${x2 - 1} ${y2 - 1} ${z1} ${block}`,
      `fill ${x1 + 1} ${y1 + 1} ${z2} ${x2 - 1} ${y2 - 1} ${z2} ${block}`,
    ];
  }

  private async restore_shell(): Promise<void> {
    for (const command of this.shell_commands()) {
      const output = await this.rcon.send(command);
      if (command_failed(output)) throw new Error(`Shell restore failed: ${output.trim()}`);
    }
  }

  build_shell(): Promise<void> {
    return this.enqueue(async () => {
      const b = this.cfg.box;
      for (const command of this.shell_commands()) {
        const output = await this.rcon.send(command);
        if (command_failed(output)) throw new Error(`Shell build failed: ${output.trim()}`);
      }
      this.log.info(
        `Box shell built: ${b.minX - 1} ${b.minY - 1} ${b.minZ - 1} .. ${b.maxX + 1} ${b.maxY + 1} ${b.maxZ + 1} (${b.shellBlock})`,
      );
    });
  }

  async give_build_blocks(): Promise<{ ok: boolean; message: string }> {
    const nick = clean_mc_nick(this.cfg.streamerNick);
    if (is_placeholder_nick(this.cfg.streamerNick) || !nick) {
      return { ok: false, message: 'Укажите ник стримера в config.json (streamerNick).' };
    }
    const output = await this.rcon.send(`give ${nick} ${this.cfg.buildBlock} ${this.cfg.blocksPerRound}`);
    if (command_failed(output)) return { ok: false, message: output.trim() };
    this.log.info(`Gave ${this.cfg.blocksPerRound} x ${this.cfg.buildBlock} to ${nick}`);
    return { ok: true, message: output.trim() || `Выдано ${this.cfg.blocksPerRound} блоков игроку ${nick}.` };
  }
}

// ---------------------------------------------------------------------------
// TikTok LIVE connection with auto-reconnect
// ---------------------------------------------------------------------------

type TikTokStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

/**
 * Minimal event-emitter surface of TikTokLiveConnection. The package's own
 * generic event map does not satisfy typed-emitter's constraint under
 * TypeScript 5.9, so listeners are attached through this narrow interface
 * (the runtime class extends Node's EventEmitter).
 */
interface TikTokEmitter {
  on(event: string, handler: (...args: any[]) => void): unknown;
}

interface TikTokHandlers {
  onGift: (data: any) => void;
  onLike: (data: any) => void;
  onFollow: (data: any) => void;
  onShare: (data: any) => void;
  onChat: (data: any) => void;
  onStatusChange: () => void;
}

class TikTokService {
  status: TikTokStatus = 'disconnected';
  username: string | null = null;
  lastError: string | null = null;
  viewers: number | null = null;

  private conn: TikTokLiveConnection | null = null;
  private desired = false;
  private generation = 0;
  private attempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private connectedLogged = false;

  constructor(private readonly cfg: Config, private readonly log: Logger, private readonly handlers: TikTokHandlers) {}

  get connected(): boolean {
    return this.status === 'connected';
  }

  connect(rawUsername: string): string {
    const username = normalize_username(rawUsername);
    void this.start_for(username);
    return username;
  }

  async disconnect(): Promise<void> {
    this.desired = false;
    this.username = null;
    this.viewers = null;
    this.attempt = 0;
    this.lastError = null;
    this.connectedLogged = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    await this.teardown();
    this.status = 'disconnected';
    this.log.info('TikTok LIVE disconnected by admin');
    this.handlers.onStatusChange();
  }

  private async start_for(username: string): Promise<void> {
    this.desired = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    await this.teardown();
    this.username = username;
    this.desired = true;
    this.attempt = 0;
    this.lastError = null;
    this.viewers = null;
    this.connectedLogged = false;
    this.open();
  }

  private async teardown(): Promise<void> {
    const old = this.conn;
    this.conn = null;
    this.generation += 1;
    if (old) {
      try {
        await old.disconnect();
      } catch {
        // connection was already closed
      }
    }
  }

  private open(): void {
    if (!this.desired || !this.username) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;

    const gen = this.generation + 1;
    this.generation = gen;
    this.status = this.attempt > 0 ? 'reconnecting' : 'connecting';
    this.lastError = null;
    this.handlers.onStatusChange();
    this.log.info(`Connecting to TikTok LIVE @${this.username}...`);

    let connection: TikTokLiveConnection;
    try {
      connection = new TikTokLiveConnection(this.username, {
        processInitialData: false,
        fetchRoomInfoOnConnect: true,
        enableExtendedGiftInfo: true,
      });
    } catch (error) {
      this.lastError = error_text(error);
      this.log.warn(`TikTok connection init failed: ${this.lastError}`);
      this.schedule_reconnect();
      return;
    }

    this.conn = connection;
    this.attach(connection, gen);

    connection
      .connect()
      .then((state: any) => {
        if (gen !== this.generation || this.conn !== connection) return;
        this.mark_connected(extract_viewers(state?.roomInfo ?? state));
      })
      .catch((error: unknown) => {
        if (gen !== this.generation || this.conn !== connection) return;
        if (!this.desired) return;
        this.lastError = error_text(error);
        this.log.warn(`TikTok connect failed: ${this.lastError}`);
        this.schedule_reconnect();
      });
  }

  private attach(connection: TikTokLiveConnection, gen: number): void {
    const isCurrent = (): boolean => gen === this.generation && this.conn === connection;
    const emitter = connection as unknown as TikTokEmitter;

    emitter.on(ControlEvent.CONNECTED, () => {
      if (!isCurrent()) return;
      this.mark_connected(this.viewers);
    });

    emitter.on(ControlEvent.DISCONNECTED, () => {
      if (!isCurrent() || !this.desired) return;
      this.log.warn('TikTok LIVE socket closed');
      this.schedule_reconnect();
    });

    emitter.on(ControlEvent.ERROR, (error: unknown) => {
      if (!isCurrent()) return;
      this.lastError = error_text(error);
      this.log.warn(`TikTok error: ${this.lastError}`);
      this.handlers.onStatusChange();
    });

    emitter.on(WebcastEvent.STREAM_END, () => {
      if (!isCurrent() || !this.desired) return;
      this.log.info('TikTok LIVE stream ended; waiting for the next live');
      this.lastError = 'Стрим завершён. Ждём следующий эфир.';
      this.schedule_reconnect();
    });

    const safe = <T>(name: string, handler: (data: T) => void) => (data: T): void => {
      if (!isCurrent()) return;
      try {
        handler(data);
      } catch (error) {
        this.log.error(`TikTok ${name} handler error: ${error_text(error)}`);
      }
    };

    emitter.on(WebcastEvent.GIFT, safe('gift', (data) => this.handlers.onGift(data)));
    emitter.on(WebcastEvent.LIKE, safe('like', (data) => this.handlers.onLike(data)));
    emitter.on(WebcastEvent.FOLLOW, safe('follow', (data) => this.handlers.onFollow(data)));
    emitter.on(WebcastEvent.SHARE, safe('share', (data) => this.handlers.onShare(data)));
    emitter.on(WebcastEvent.CHAT, safe('chat', (data) => this.handlers.onChat(data)));
  }

  private mark_connected(viewers: number | null): void {
    this.status = 'connected';
    this.lastError = null;
    this.attempt = 0;
    if (viewers !== null) this.viewers = viewers;
    if (!this.connectedLogged) {
      this.connectedLogged = true;
      this.log.info(`TikTok LIVE connected: @${this.username}`);
    }
    this.handlers.onStatusChange();
  }

  private schedule_reconnect(): void {
    if (!this.desired || this.reconnectTimer) return;
    const min = Math.max(500, this.cfg.tiktok.reconnectMinMs);
    const max = Math.max(min, this.cfg.tiktok.reconnectMaxMs);
    const delay = Math.min(max, Math.round(min * 2 ** Math.min(this.attempt, 6)));
    this.attempt += 1;
    if (this.status !== 'reconnecting') {
      this.status = 'reconnecting';
      this.handlers.onStatusChange();
    }
    this.log.info(`TikTok reconnect in ${delay} ms (attempt ${this.attempt})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.restart();
    }, delay);
  }

  private async restart(): Promise<void> {
    if (!this.desired) return;
    await this.teardown();
    if (this.desired) this.open();
  }
}

function extract_viewers(source: any): number | null {
  const candidates = [
    source?.viewerCount,
    source?.viewers,
    source?.roomViewerCount,
    source?.room?.viewerCount,
    source?.data?.viewerCount,
    source?.data?.viewer_count,
    source?.data?.stats?.total_user,
  ];
  for (const candidate of candidates) {
    const value = Number(candidate);
    if (Number.isFinite(value) && value >= 0) return Math.round(value);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Bridge: event mapping, likes, chat cooldown, Minecraft announcements, state
// ---------------------------------------------------------------------------

interface AutobuildStatusFile {
  state?: string;
  phase?: string;
  token?: string;
  air?: number;
  total?: number;
  msg?: string;
  x?: number;
  y?: number;
  z?: number;
  ts?: number;
}

interface AutobuildState {
  enabled: boolean;
  state: 'off' | 'waiting_phase' | 'starting' | 'waiting_client' | 'building' | 'pillar' | 'done' | 'error' | 'idle';
  modState: string;
  modMsg: string;
  token: string;
  air: number | null;
  total: number | null;
  x: number | null;
  y: number | null;
  z: number | null;
  statusAgeMs: number | null;
  fresh: boolean;
}

interface PublicState {
  phase: Phase;
  filled: number;
  total: number;
  air: number;
  percent: number;
  holdSeconds: number;
  holdEndsAt: number | null;
  wins: number;
  round: number;
  likes: {
    inCycle: number;
    perReward: number;
    total: number;
    nextAction: LikeNextAction;
    actionLabel: string;
  };
  rcon: { connected: boolean; lastError: string | null };
  tiktok: {
    connected: boolean;
    status: TikTokStatus;
    username: string | null;
    lastError: string | null;
    viewers: number | null;
  };
  streamerNick: string;
  buildBlock: string;
  spawnQueue: number;
  autobuild: AutobuildState;
  serverNow: number;
  logs: string[];
}

interface TikTokUserInfo {
  nickname: string;
  uniqueId: string;
  avatar: string;
}

function extract_user(user: any): TikTokUserInfo {
  const nickname = clean_nickname(user?.nickname ?? user?.uniqueId ?? user?.displayId ?? 'Зритель');
  const uniqueId = clean_text(user?.uniqueId ?? user?.displayId ?? user?.idStr ?? user?.id ?? nickname, 64) || nickname;
  const avatar = String(user?.profilePictureUrl ?? user?.avatarThumb?.urlList?.[0] ?? user?.avatarMedium?.urlList?.[0] ?? user?.avatarLarge?.urlList?.[0] ?? '');
  return { nickname, uniqueId, avatar: /^https?:\/\//i.test(avatar) ? avatar : '' };
}

function pick_gift_tier(tiers: GiftTier[], coins: number): GiftTier | null {
  const sorted = [...tiers].sort((a, b) => a.minCoins - b.minCoins);
  let lower: GiftTier | null = null;
  for (const tier of sorted) {
    const max = tier.maxCoins ?? Infinity;
    if (coins >= tier.minCoins && coins <= max) return tier;
    if (coins >= tier.minCoins) lower = tier;
  }
  return lower ?? sorted[0] ?? null;
}

function gift_summary(tier: GiftTier): string {
  const parts: string[] = [];
  if (tier.tnt > 0) parts.push(tier.tnt >= 10 ? `${tier.tnt} TNT волнами` : `${tier.tnt} TNT`);
  if (tier.creepers > 0) parts.push(`криперов: ${tier.creepers}`);
  if (tier.fireballs > 0) parts.push(`огн. шаров: ${tier.fireballs}`);
  if (tier.title) parts.push('ТИТР');
  return parts.length > 0 ? parts.join(' + ') : 'без спавна';
}

class Bridge {
  readonly config: Config;
  readonly logger: Logger;
  readonly hub: WsHub;
  readonly rcon: RconService;
  readonly spawn: SpawnQueue;
  readonly game: GameEngine;
  readonly tiktok: TikTokService;

  private readonly likes = { inCycle: 0, total: 0, rewardsDone: 0 };
  private readonly chatCooldown = new Map<string, number>();
  private givePending = false;
  private giveBusy = false;
  private giveReason = '';
  private giveWaitingLogged = false;
  private giveTimer: NodeJS.Timeout | null = null;
  private starterDone = false;
  private notificationSeq = 0;
  private autoEnabled: boolean;
  private autoTimer: NodeJS.Timeout | null = null;
  private autoTokenSeq = 0;
  private autoActiveToken = '';
  private autoActiveSince = 0;
  private autoLastTpAt = 0;
  private autoLastError = '';
  private autoRequestInFlight = false;
  private countdownTimers: NodeJS.Timeout[] = [];

  constructor(
    config: Config,
    private readonly configPath: string,
    logger: Logger,
    hub: WsHub,
    rcon: RconService,
    spawn: SpawnQueue,
    game: GameEngine,
    tiktok: TikTokService,
  ) {
    this.config = config;
    this.logger = logger;
    this.hub = hub;
    this.rcon = rcon;
    this.spawn = spawn;
    this.game = game;
    this.tiktok = tiktok;
    this.autoEnabled = Boolean(config.autobuild.enabled);
    if (is_placeholder_nick(config.streamerNick)) {
      this.logger.warn('streamerNick is not configured (placeholder left); block giving and streamer effects are disabled.');
    }
    if (this.autoEnabled) {
      this.start_autobuild_timer();
      this.logger.info('Auto-build enabled from config (human-like mode)');
    }
  }

  get_state(): PublicState {
    const next = this.next_like_action();
    return {
      phase: this.game.phase,
      filled: this.game.filled,
      total: this.game.total,
      air: this.game.air,
      percent: Math.round((this.game.filled / this.game.total) * 100),
      holdSeconds: this.config.holdSeconds,
      holdEndsAt: this.game.holdEndsAt,
      wins: this.game.wins,
      round: this.game.round,
      likes: {
        inCycle: this.likes.inCycle,
        perReward: this.config.like.perLikes,
        total: this.likes.total,
        nextAction: next,
        actionLabel: next === 'tnt' ? 'TNT' : 'эффект',
      },
      rcon: { connected: this.rcon.connected, lastError: this.rcon.lastError },
      tiktok: {
        connected: this.tiktok.connected,
        status: this.tiktok.status,
        username: this.tiktok.username,
        lastError: this.tiktok.lastError,
        viewers: this.tiktok.viewers,
      },
      streamerNick: this.config.streamerNick,
      buildBlock: this.config.buildBlock,
      spawnQueue: this.spawn.pending,
      autobuild: this.get_autobuild_state(),
      serverNow: Date.now(),
      logs: this.logger.lines.slice(-30),
    };
  }

  broadcast_state(): void {
    this.hub.broadcast({ type: 'state', state: this.get_state() });
  }

  notify(payload: Omit<NotificationPayload, 'id'>): void {
    this.notificationSeq += 1;
    this.hub.broadcast({ type: 'notification', payload: { id: `${Date.now()}-${this.notificationSeq}`, ...payload } });
  }

  private mc_commands(commands: string[]): void {
    void (async () => {
      for (const command of commands) {
        try {
          await this.rcon.send(command);
        } catch (error) {
          this.logger.warn(`RCON command failed: ${error_text(error)}`);
        }
      }
    })();
  }

  // --- RCON bring-up ------------------------------------------------------

  async on_rcon_connect(): Promise<void> {
    try {
      // Java Edition has no "tntExplodes" gamerule (that is Bedrock); TNT always
      // explodes in Java and "mobGriefing true" is what lets it break the box.
      const rules = ['gamerule doTileDrops false', 'gamerule doMobLoot false', 'gamerule mobGriefing true'];
      for (const rule of rules) {
        const output = await this.rcon.send(rule);
        if (command_failed(output)) this.logger.warn(`Gamerule failed: ${rule} -> ${output.trim()}`);
      }
      await this.rcon.send(`scoreboard objectives add ${AIR_OBJECTIVE} dummy`);
      this.logger.info('World rules applied: doTileDrops=false, doMobLoot=false, mobGriefing=true; TNT always explodes in Java 1.20.4');
    } catch (error) {
      this.logger.warn(`Failed to apply world rules: ${error_text(error)}`);
    }

    if (this.config.giveBlocksOnStart && !this.starterDone && !is_placeholder_nick(this.config.streamerNick)) {
      this.request_give_blocks('Starter kit');
    }
    this.autobuild_tick();
    this.broadcast_state();
  }

  private request_give_blocks(reason: string): void {
    this.givePending = true;
    this.giveReason = reason;
    void this.process_pending_give();
  }

  private schedule_give_retry(delayMs: number): void {
    if (this.giveTimer) return;
    this.giveTimer = setTimeout(() => {
      this.giveTimer = null;
      void this.process_pending_give();
    }, delayMs);
    this.giveTimer.unref?.();
  }

  /**
   * Gives the round kit to the streamer. If the streamer has not joined the
   * server yet (common right after the bridge starts), retries every 5 s while
   * RCON is up and the box is in the building phase.
   */
  private async process_pending_give(): Promise<void> {
    if (!this.givePending || this.giveBusy) return;
    if (is_placeholder_nick(this.config.streamerNick)) {
      this.givePending = false;
      return;
    }
    if (!this.rcon.connected || this.game.phase !== 'building') {
      this.schedule_give_retry(3000);
      return;
    }
    this.giveBusy = true;
    this.givePending = false;
    try {
      const result = await this.game.give_build_blocks();
      if (result.ok) {
        this.starterDone = true;
        this.giveWaitingLogged = false;
        if (this.giveTimer) {
          clearTimeout(this.giveTimer);
          this.giveTimer = null;
        }
        this.broadcast_state();
      } else {
        this.givePending = true;
        if (!this.giveWaitingLogged) {
          this.giveWaitingLogged = true;
          this.logger.info(`${this.giveReason}: ${clean_mc_nick(this.config.streamerNick)} is not online yet; will retry every 5 s`);
        }
        this.schedule_give_retry(5000);
      }
    } catch (error) {
      this.givePending = true;
      this.logger.warn(`Give blocks failed: ${error_text(error)}`);
      this.schedule_give_retry(5000);
    } finally {
      this.giveBusy = false;
    }
    if (this.givePending && !this.giveTimer) void this.process_pending_give();
  }

  // --- Auto-build (human-like Baritone companion mod) ----------------------

  private autobuild_cmd_path(): string {
    return path.resolve(expand_env_path(this.config.autobuild.cmdFile));
  }

  private autobuild_status_path(): string {
    return path.resolve(expand_env_path(this.config.autobuild.statusFile));
  }

  private start_autobuild_timer(): void {
    if (this.autoTimer) return;
    this.autoTimer = setInterval(() => this.autobuild_tick(), 1000);
    this.autoTimer.unref?.();
  }

  private stop_autobuild_timer(): void {
    if (this.autoTimer) clearInterval(this.autoTimer);
    this.autoTimer = null;
  }

  set_autobuild(enabled: boolean): void {
    this.autoEnabled = enabled;
    this.config.autobuild.enabled = enabled;
    try {
      save_config(this.config);
    } catch (error) {
      this.logger.warn(`Failed to save auto-build toggle: ${error_text(error)}`);
    }
    if (enabled) {
      this.logger.info('Auto-build enabled (creative flight mode)');
      this.start_autobuild_timer();
      this.request_autobuild('enabled');
    } else {
      this.logger.info('Auto-build disabled');
      this.cancel_autobuild('disabled');
      this.stop_autobuild_timer();
    }
    this.broadcast_state();
  }

  private autobuild_tick(): void {
    if (!this.autoEnabled) return;
    if (this.game.phase !== 'building') {
      if (this.autoActiveToken) this.cancel_autobuild(`phase_${this.game.phase}`);
      return;
    }
    const status = this.read_autobuild_status();
    const now = Date.now();
    const freshMs = this.config.autobuild.statusFreshSeconds * 1000;
    const fresh = Boolean(status && typeof status.ts === 'number' && now - status.ts <= freshMs);
    if (this.autoActiveToken) {
      if (fresh && status && status.token === this.autoActiveToken) {
        if (status.state === 'error' && (status.msg ?? '') !== this.autoLastError) {
          this.autoLastError = status.msg ?? '';
          this.logger.warn(`Auto-build client error: ${status.msg ?? 'unknown'}`);
        }
        if (this.config.autobuild.teleportStreamer && this.game.filled === 0 && (status.state === 'waiting' || status.state === 'idle')) {
          void this.teleport_streamer_to_box(true);
        }
        return;
      }
      if (now - this.autoActiveSince < this.config.autobuild.retrySeconds * 1000) {
        if (this.config.autobuild.teleportStreamer && this.game.filled === 0) {
          void this.teleport_streamer_to_box(true);
        }
        return;
      }
      this.logger.warn(`Auto-build client did not answer for token ${this.autoActiveToken}; re-requesting`);
    }
    this.request_autobuild('round');
  }

  private async ensure_streamer_creative(): Promise<void> {
    if (!this.rcon.connected) return;
    if (is_placeholder_nick(this.config.streamerNick)) return;
    const nick = clean_mc_nick(this.config.streamerNick);
    if (!nick) return;
    try {
      const out = await this.rcon.send(`gamemode creative ${nick}`);
      if (command_failed(out)) this.logger.warn(`Auto-build gamemode creative: ${out.trim()}`);
    } catch (error) {
      this.logger.warn(`Auto-build gamemode creative failed: ${error_text(error)}`);
    }
  }

  private request_autobuild(reason: string): void {
    void this.request_autobuild_async(reason);
  }

  private async request_autobuild_async(reason: string): Promise<void> {
    if (!this.autoEnabled || this.game.phase !== 'building') return;
    if (this.autoRequestInFlight) return;
    this.autoRequestInFlight = true;
    try {
      // Creative flight is required before the client mod receives BUILD: the builder hovers and
      // places blocks from the air, so the server must put the streamer into creative first.
      await this.ensure_streamer_creative();
      if (!this.autoEnabled || this.game.phase !== 'building') return;
      const b = this.config.box;
      const token = `${Date.now().toString(36)}-${++this.autoTokenSeq}`;
      const line = `BUILD ${token} ${this.config.buildBlock} ${b.minX} ${b.minY} ${b.minZ} ${b.maxX} ${b.maxY} ${b.maxZ}`;
      try {
        this.write_autobuild_file(line);
      } catch (error) {
        this.autoActiveToken = '';
        this.autoActiveSince = 0;
        this.logger.warn(`Auto-build command file write failed: ${error_text(error)}`);
        return;
      }
      this.autoActiveToken = token;
      this.autoActiveSince = Date.now();
      this.autoLastError = '';
      this.logger.info(`Auto-build requested (${reason}): token=${token} box=${b.minX},${b.minY},${b.minZ}..${b.maxX},${b.maxY},${b.maxZ} block=${this.config.buildBlock}`);
      if (this.config.autobuild.teleportStreamer && this.game.filled === 0) {
        void this.teleport_streamer_to_box(false);
      }
    } finally {
      this.autoRequestInFlight = false;
    }
  }

  private cancel_autobuild(reason: string): void {
    const token = this.autoActiveToken;
    this.autoActiveToken = '';
    this.autoActiveSince = 0;
    this.autoLastError = '';
    const line = `CANCEL ${token || 'all'} ${Date.now().toString(36)}`;
    try {
      this.write_autobuild_file(line);
    } catch (error) {
      this.logger.warn(`Auto-build cancel write failed (${reason}): ${error_text(error)}`);
    }
  }

  private write_autobuild_file(line: string): void {
    const file = this.autobuild_cmd_path();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${line}\n`, 'utf8');
    try {
      fs.renameSync(tmp, file);
    } catch {
      fs.copyFileSync(tmp, file);
      fs.rmSync(tmp, { force: true });
    }
  }

  private read_autobuild_status(): AutobuildStatusFile | null {
    try {
      const file = this.autobuild_status_path();
      if (!fs.existsSync(file)) return null;
      const raw = fs.readFileSync(file, 'utf8');
      const result: AutobuildStatusFile = {};
      for (const part of raw.split(';')) {
        const eq = part.indexOf('=');
        if (eq <= 0) continue;
        const key = part.slice(0, eq).trim();
        const value = part.slice(eq + 1).trim();
        switch (key) {
          case 'state': result.state = value; break;
          case 'phase': result.phase = value; break;
          case 'token': result.token = value; break;
          case 'msg': result.msg = value; break;
          case 'air': { const n = Number(value); if (Number.isFinite(n)) result.air = n; break; }
          case 'total': { const n = Number(value); if (Number.isFinite(n)) result.total = n; break; }
          case 'x': { const n = Number(value); if (Number.isFinite(n)) result.x = n; break; }
          case 'y': { const n = Number(value); if (Number.isFinite(n)) result.y = n; break; }
          case 'z': { const n = Number(value); if (Number.isFinite(n)) result.z = n; break; }
          case 'ts': { const n = Number(value); if (Number.isFinite(n)) result.ts = n; break; }
          default: break;
        }
      }
      return result;
    } catch {
      return null;
    }
  }

  private async teleport_streamer_to_box(silent: boolean): Promise<void> {
    if (!this.rcon.connected) return;
    const now = Date.now();
    if (now - this.autoLastTpAt < 3000) return;
    this.autoLastTpAt = now;
    if (is_placeholder_nick(this.config.streamerNick)) return;
    const nick = clean_mc_nick(this.config.streamerNick);
    if (!nick) return;
    const b = this.config.box;
    const x = (b.minX + b.maxX) / 2;
    const z = (b.minZ + b.maxZ) / 2;
    try {
      const out = await this.rcon.send(`tp ${nick} ${x} ${b.minY} ${z} 0 0`);
      if (command_failed(out)) {
        if (!silent && !/No player/i.test(out)) this.logger.warn(`Auto-build teleport: ${out.trim()}`);
      } else if (!silent) {
        this.logger.info(`Auto-build teleport: ${nick} -> ${x}, ${b.minY}, ${z}`);
      }
    } catch (error) {
      if (!silent) this.logger.warn(`Auto-build teleport failed: ${error_text(error)}`);
    }
  }

  private get_autobuild_state(): AutobuildState {
    const enabled = this.autoEnabled;
    const status = enabled ? this.read_autobuild_status() : null;
    const now = Date.now();
    const freshMs = this.config.autobuild.statusFreshSeconds * 1000;
    const age = status && typeof status.ts === 'number' ? Math.max(0, Math.round(now - status.ts)) : null;
    const fresh = Boolean(status && age !== null && age <= freshMs);
    const matching = Boolean(fresh && status && status.token && this.autoActiveToken && status.token === this.autoActiveToken);
    let state: AutobuildState['state'] = 'off';
    if (enabled) {
      if (this.game.phase !== 'building') state = 'waiting_phase';
      else if (!this.autoActiveToken) state = 'idle';
      else if (matching && status) {
        const modState = status.state ?? '';
        if (modState === 'building') state = 'building';
        else if (modState === 'pillar') state = 'pillar';
        else if (modState === 'done') state = 'done';
        else if (modState === 'error') state = 'error';
        else state = 'starting';
      } else {
        state = now - this.autoActiveSince > 3000 ? 'waiting_client' : 'starting';
      }
    }
    return {
      enabled,
      state,
      modState: fresh && status?.state ? clean_text(status.state, 24) : '',
      modMsg: fresh && status?.msg ? clean_text(status.msg, 64) : '',
      token: this.autoActiveToken,
      air: fresh && typeof status?.air === 'number' ? status.air : null,
      total: fresh && typeof status?.total === 'number' ? status.total : null,
      x: fresh && typeof status?.x === 'number' ? status.x : null,
      y: fresh && typeof status?.y === 'number' ? status.y : null,
      z: fresh && typeof status?.z === 'number' ? status.z : null,
      statusAgeMs: age,
      fresh: Boolean(fresh && matching),
    };
  }

  // --- Game hooks ---------------------------------------------------------

  // Paper runs RCON commands at the world spawn, so "~ ~ ~" in playsound is out of earshot
  // of the arena and the client only prints "The sound is too far away to be heard".
  // Every sound is anchored at the box center instead; volume 4 keeps it audible within 64 blocks.
  private sound_origin(): string {
    const b = this.config.box;
    const x = ((b.minX + b.maxX + 1) / 2).toFixed(1);
    const y = ((b.minY + b.maxY + 1) / 2).toFixed(1);
    const z = ((b.minZ + b.maxZ + 1) / 2).toFixed(1);
    return `${x} ${y} ${z}`;
  }

  async on_hold_start(): Promise<void> {
    this.cancel_autobuild('hold_start');
    const sec = this.config.holdSeconds;
    try {
      await this.rcon.send(`tellraw @a ${JSON.stringify({ text: `[TikTok Box] Коробка застроена! Держись ${sec} секунд!`, color: 'green' })}`);
      await this.rcon.send(`playsound minecraft:block.note_block.bell master @a ${this.sound_origin()} 4 1.2`);
    } catch (error) {
      this.logger.warn(`Hold start sound/title failed: ${error_text(error)}`);
    }
    this.start_hold_countdown();
  }

  on_broken(): void {
    const filled = this.game.filled;
    const air = this.game.air;
    this.clear_countdown();
    this.hub.broadcast({ type: 'broken', filled, air, at: Date.now() });
    this.mc_commands([
      `playsound minecraft:entity.item.break master @a ${this.sound_origin()} 4 0.6`,
      'title @a times 0 30 8',
      `title @a title ${JSON.stringify({ text: 'СЛОМАНО!', color: 'red', bold: true })}`,
      `title @a subtitle ${JSON.stringify({ text: 'Таймер сброшен — дострой коробку!', color: 'gold' })}`,
      `title @a actionbar ${JSON.stringify({ text: 'СЛОМАНО! Таймер сброшен', color: 'red', bold: true })}`,
    ]);
    if (this.autoEnabled && this.game.phase === 'building') {
      this.request_autobuild('broken');
    }
  }

  on_win(wins: number): void {
    this.clear_countdown();
    this.cancel_autobuild('win');
    this.hub.broadcast({ type: 'win', wins, at: Date.now() });
    this.notify({ kind: 'win', nickname: 'СТРИМЕР', avatar: '', text: `ПОБЕДА! Коробка устояла! Побед: ${wins}` });
    void this.play_win_effects(wins);
  }

  on_reset(): void {
    this.clear_countdown();
    this.broadcast_state();
    if (this.config.giveBlocksOnReset && !is_placeholder_nick(this.config.streamerNick)) {
      this.request_give_blocks('Round reset');
    }
    if (this.autoEnabled && this.game.phase === 'building') {
      this.request_autobuild('reset');
    }
  }

  on_stop(): void {
    this.clear_countdown();
    this.cancel_autobuild('stop');
    this.stop_autobuild_timer();
  }

  private start_hold_countdown(): void {
    this.clear_countdown();
    const sec = Math.max(1, Math.round(this.config.holdSeconds));
    const emit = (remaining: number): void => {
      const color = remaining <= 5 ? 'red' : remaining <= 10 ? 'gold' : 'yellow';
      const subtitle = remaining === sec
        ? `КОРОБКА ЗАСТРОЕНА! Удержи её ${sec} секунд!`
        : remaining <= 0
          ? 'ВРЕМЯ ВЫШЛО!'
          : remaining <= 5
            ? 'ДЕРЖИ КОРОБКУ! ЕЩЁ ЧУТЬ-ЧУТЬ!'
            : 'УДЕРЖИ КОРОБКУ!';
      this.mc_commands([
        'title @a times 0 24 4',
        `title @a title ${JSON.stringify({ text: String(remaining), color, bold: true })}`,
        `title @a subtitle ${JSON.stringify({ text: subtitle, color: remaining <= 5 ? 'red' : 'gold', bold: true })}`,
        `title @a actionbar ${JSON.stringify({ text: `УДЕРЖИ КОРОБКУ: ${remaining} / ${sec}`, color, bold: true })}`,
        `playsound minecraft:block.note_block.hat master @a ${this.sound_origin()} 4 1`,
      ]);
    };
    emit(sec);
    for (let elapsed = 1; elapsed <= sec; elapsed += 1) {
      const remaining = sec - elapsed;
      const timer = setTimeout(() => {
        this.countdownTimers = this.countdownTimers.filter((item) => item !== timer);
        if (remaining > 0 && this.game.phase !== 'holding') return;
        emit(remaining);
      }, elapsed * 1000);
      timer.unref?.();
      this.countdownTimers.push(timer);
    }
  }

  private clear_countdown(): void {
    for (const timer of this.countdownTimers) clearTimeout(timer);
    this.countdownTimers = [];
  }

  private async play_win_effects(wins: number): Promise<void> {
    const b = this.config.box;
    const commands: string[] = [
      'title @a times 5 60 15',
      `title @a title ${JSON.stringify({ text: 'ПОБЕДА СТРИМЕРА!', color: 'gold', bold: true })}`,
      `title @a subtitle ${JSON.stringify({ text: 'Коробка устояла! +1 победа', color: 'yellow' })}`,
      `tellraw @a ${JSON.stringify({ text: `[TikTok Box] Победа стримера! Побед: ${wins}`, color: 'gold', bold: true })}`,
      `playsound minecraft:entity.player.levelup master @a ${this.sound_origin()} 4 1`,
      `playsound minecraft:entity.firework_rocket.launch master @a ${this.sound_origin()} 4 1`,
    ];
    const colors = '16733525,16755200,16711680,255,16776960';
    for (let i = 0; i < 6; i += 1) {
      const x = random_int(b.minX, b.maxX) + 0.5;
      const z = random_int(b.minZ, b.maxZ) + 0.5;
      const y = b.maxY + 2 + (i % 3);
      commands.push(
        `summon minecraft:firework_rocket ${x} ${y} ${z} {LifeTime:40,Fireworks:{Flight:1b,Explosions:[{Type:1b,Colors:[I;${colors}],Flicker:1b,Trail:1b}]}}`,
      );
    }
    try {
      for (const command of commands) await this.rcon.send(command);
    } catch (error) {
      this.logger.warn(`Win effects failed: ${error_text(error)}`);
    }
  }

  // --- TikTok event mapping ----------------------------------------------

  on_gift(data: any): void {
    const user = extract_user(data?.user);
    const repeatCount = Math.max(1, Math.floor(Number(data?.repeatCount ?? 1) || 1));
    const repeatEnd = Number(data?.repeatEnd ?? 0);
    if (repeatEnd === 0 && repeatCount > 1) return; // wait for the final combo event

    const giftName = clean_text(data?.gift?.name ?? data?.giftName ?? 'Подарок', 48);
    const rawDiamonds = Number(data?.gift?.diamondCount ?? data?.diamondCount ?? 0);
    const unitCoins = Number.isFinite(rawDiamonds) && rawDiamonds > 0 ? Math.floor(rawDiamonds) : 1;
    const coins = Math.max(1, unitCoins * repeatCount);
    const tier = pick_gift_tier(this.config.gifts, coins);
    if (!tier) return;

    const waves = tier.tnt >= 10 ? Math.min(4, Math.ceil(tier.tnt / 5)) : 1;
    this.spawn.enqueue_tnt(tier.tnt, { waves, delayMs: this.config.spawn.waveDelayMs });
    this.spawn.enqueue_creeper(tier.creepers);
    this.spawn.enqueue_fireball(tier.fireballs);

    const summary = gift_summary(tier);
    this.logger.info(`Gift: @${user.uniqueId} sent ${giftName} x${repeatCount} (${coins} coins) -> tnt=${tier.tnt} creepers=${tier.creepers} fireballs=${tier.fireballs} title=${tier.title}`);
    this.notify({
      kind: 'gift',
      nickname: user.nickname,
      avatar: user.avatar,
      text: `${giftName} ×${repeatCount} • ${coins} монет → ${summary}`,
    });

    const isMega = tier.title;
    const titleColor = isMega ? 'gold' : 'aqua';
    const titleJson = JSON.stringify({ text: user.nickname, color: titleColor, bold: true });
    const subtitleJson = JSON.stringify({ text: `${giftName} ×${repeatCount} (${coins} монет) → ${summary}!`, color: isMega ? 'gold' : 'yellow', bold: true });
    const commands = [
      `title @a times 4 ${isMega ? 60 : 36} 8`,
      `title @a title ${titleJson}`,
      `title @a subtitle ${subtitleJson}`,
      `tellraw @a ${JSON.stringify({ text: `[TikTok] ${user.nickname} дарит ${giftName} ×${repeatCount} (${coins} монет) → ${summary}!`, color: isMega ? 'gold' : 'yellow' })}`,
    ];
    if (isMega) {
      commands.push(`playsound minecraft:entity.ender_dragon.growl master @a ${this.sound_origin()} 4 1.4`);
    } else {
      commands.push(`playsound minecraft:block.note_block.pling master @a ${this.sound_origin()} 4 1.2`);
    }
    this.mc_commands(commands);
    this.broadcast_state();
  }

  on_like(data: any): void {
    const rawCount = Number(data?.count ?? 0);
    if (!Number.isFinite(rawCount) || rawCount <= 0) return;
    const count = Math.min(100000, Math.floor(rawCount));
    const per = this.config.like.perLikes;
    this.likes.total += count;
    this.likes.inCycle += count;

    let rewards = 0;
    while (this.likes.inCycle >= per) {
      this.likes.inCycle -= per;
      this.likes.rewardsDone += 1;
      rewards += 1;
      void this.apply_like_reward(this.likes.rewardsDone);
    }
    if (rewards === 0) this.broadcast_state();
  }

  private next_like_action(): LikeNextAction {
    const mode = this.config.like.action;
    if (mode === 'tnt') return 'tnt';
    if (mode === 'effect') return 'effect';
    return (this.likes.rewardsDone + 1) % 2 === 1 ? 'tnt' : 'effect';
  }

  private like_reward_action(rewardIndex: number): LikeNextAction {
    const mode = this.config.like.action;
    if (mode === 'tnt') return 'tnt';
    if (mode === 'effect') return 'effect';
    return rewardIndex % 2 === 1 ? 'tnt' : 'effect';
  }

  private async apply_like_reward(rewardIndex: number): Promise<void> {
    const per = this.config.like.perLikes;
    const action = this.like_reward_action(rewardIndex);
    if (action === 'tnt') {
      this.spawn.enqueue_tnt(1);
      this.logger.info(`Like reward #${rewardIndex}: ${per} likes -> 1 TNT`);
      this.notify({ kind: 'like', nickname: 'ЛАЙКИ', avatar: '', text: `${per} лайков → 1 TNT!` });
      this.broadcast_state();
      return;
    }

    const effect = this.config.like.effects[(rewardIndex - 1) % this.config.like.effects.length];
    const seconds = Math.max(1, Math.round(this.config.like.effectSeconds));
    const nick = clean_mc_nick(this.config.streamerNick);
    if (is_placeholder_nick(this.config.streamerNick) || !nick) {
      this.logger.warn(`Like reward #${rewardIndex}: streamerNick is not configured, effect skipped`);
      return;
    }
    try {
      const out = await this.rcon.send(`effect give ${nick} ${effect} ${seconds} 0 true`);
      if (command_failed(out)) this.logger.warn(`Like reward effect failed: ${out.trim()}`);
      else this.logger.info(`Like reward #${rewardIndex}: ${per} likes -> ${effect} ${seconds}s on ${nick}`);
    } catch (error) {
      this.logger.warn(`Like reward effect failed: ${error_text(error)}`);
    }
    const effectLabel = effect.replace('minecraft:', '').replace(/_/g, ' ');
    this.notify({ kind: 'like', nickname: 'ЛАЙКИ', avatar: '', text: `${per} лайков → ${effectLabel} на ${seconds} сек.` });
    this.broadcast_state();
  }

  on_follow(data: any): void {
    const user = extract_user(data?.user);
    this.apply_social('follow', user);
  }

  on_share(data: any): void {
    const user = extract_user(data?.user);
    this.apply_social('share', user);
  }

  private apply_social(kind: 'follow' | 'share', user: TikTokUserInfo): void {
    const social = kind === 'follow' ? this.config.follow : this.config.share;
    const verb = kind === 'follow' ? 'подписался' : 'поделился стримом';
    if (social.action === 'tnt') {
      const count = clamp_int(social.tnt, 0, 100);
      this.spawn.enqueue_tnt(count);
      this.logger.info(`${kind}: @${user.uniqueId} -> ${count} TNT`);
      this.notify({ kind, nickname: user.nickname, avatar: user.avatar, text: `${verb} → ${count} TNT` });
    } else {
      const mob = this.config.follow.mob;
      this.spawn.enqueue_named_mob(mob, user.nickname);
      const mobLabel = mob.replace('minecraft:', '');
      this.logger.info(`${kind}: @${user.uniqueId} -> named mob ${mob} (${user.nickname})`);
      this.notify({ kind, nickname: user.nickname, avatar: user.avatar, text: `${verb} → ${mobLabel} с ником` });
    }
    this.mc_commands([
      `tellraw @a ${JSON.stringify({ text: `[TikTok] ${user.nickname} ${verb}!`, color: kind === 'follow' ? 'aqua' : 'light_purple' })}`,
    ]);
    this.broadcast_state();
  }

  on_chat(data: any): void {
    const user = extract_user(data?.user);
    const comment = clean_text(data?.comment, 200);
    const normalized = comment.toLowerCase();
    const triggers = this.config.chat.triggers.map((trigger) => trigger.toLowerCase());
    if (!triggers.includes(normalized)) return;

    const key = user.uniqueId.toLowerCase();
    const now = Date.now();
    const until = this.chatCooldown.get(key) ?? 0;
    if (until > now) return;
    this.chatCooldown.set(key, now + Math.max(0, this.config.chat.cooldownSeconds) * 1000);

    if (this.chatCooldown.size > 2000) {
      for (const [id, expires] of this.chatCooldown) {
        if (expires <= now) this.chatCooldown.delete(id);
      }
    }

    const count = clamp_int(this.config.chat.tnt, 0, 100);
    this.spawn.enqueue_tnt(count);
    this.logger.info(`Chat trigger: @${user.uniqueId} "${normalized}" -> ${count} TNT`);
    this.notify({ kind: 'chat', nickname: user.nickname, avatar: user.avatar, text: `«${comment}» → ${count} TNT` });
    this.broadcast_state();
  }

  // --- Admin actions ------------------------------------------------------

  async run_action(action: string): Promise<{ message: string }> {
    switch (action) {
      case 'build-shell':
        await this.game.build_shell();
        return { message: 'Каркас коробки 12×12×12 построен.' };
      case 'clear-box':
        await this.game.clear_box();
        return { message: 'Коробка очищена.' };
      case 'fill-test':
        await this.game.fill_for_test();
        return { message: 'Коробка заполнена. Тест 15 секунд запущен!' };
      case 'give-blocks': {
        const result = await this.game.give_build_blocks();
        if (!result.ok) throw new Error(result.message);
        return { message: result.message };
      }
      case 'test-tnt-1':
        this.spawn.enqueue_tnt(1);
        this.broadcast_state();
        return { message: 'Заспавнен 1 TNT.' };
      case 'test-tnt-20':
        this.spawn.enqueue_tnt(20, { waves: 4, delayMs: this.config.spawn.waveDelayMs });
        this.broadcast_state();
        return { message: '20 TNT поставлены в очередь (4 волны).' };
      case 'autobuild-on':
        this.set_autobuild(true);
        return { message: 'Авто-застройка включена (режим человека).' };
      case 'autobuild-off':
        this.set_autobuild(false);
        return { message: 'Авто-застройка выключена.' };
      default:
        throw new Error(`Unknown action: ${action}`);
    }
  }
}

// ---------------------------------------------------------------------------
// HTTP API, admin and overlay
// ---------------------------------------------------------------------------

function setup_http(app: express.Express, bridge: Bridge): void {
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(PUBLIC_DIR, { index: false }));

  app.get('/', (_req, res) => res.redirect(302, '/admin'));
  app.get('/admin', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html'), { headers: { 'Cache-Control': 'no-store' } }));
  app.get('/overlay', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'overlay.html'), { headers: { 'Cache-Control': 'no-store' } }));

  app.get('/api/state', (_req, res) => res.json({ ok: true, state: bridge.get_state() }));

  app.get('/api/config', (_req, res) => {
    const c = bridge.config;
    res.json({
      ok: true,
      gifts: c.gifts,
      like: c.like,
      holdSeconds: c.holdSeconds,
      winPauseSeconds: c.winPauseSeconds,
      streamerNick: c.streamerNick,
      buildBlock: c.buildBlock,
      blocksPerRound: c.blocksPerRound,
      autoClearOnWin: c.autoClearOnWin,
      box: c.box,
      autobuild: {
        enabled: c.autobuild.enabled,
        teleportStreamer: c.autobuild.teleportStreamer,
        retrySeconds: c.autobuild.retrySeconds,
        statusFreshSeconds: c.autobuild.statusFreshSeconds,
      },
    });
  });

  app.post('/api/autobuild', (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      bridge.set_autobuild(enabled);
      res.json({ ok: true, enabled, state: bridge.get_state() });
    } catch (error) {
      res.status(400).json({ ok: false, error: error_text(error), state: bridge.get_state() });
    }
  });

  app.post('/api/tiktok/connect', (req, res) => {
    try {
      const username = bridge.tiktok.connect(String(req.body?.username ?? ''));
      bridge.logger.info(`Admin requested TikTok connect: @${username}`);
      res.json({ ok: true, username, state: bridge.get_state() });
    } catch (error) {
      res.status(400).json({ ok: false, error: error_text(error) });
    }
  });

  app.post('/api/tiktok/disconnect', async (_req, res) => {
    try {
      await bridge.tiktok.disconnect();
      bridge.broadcast_state();
      res.json({ ok: true, state: bridge.get_state() });
    } catch (error) {
      res.status(500).json({ ok: false, error: error_text(error) });
    }
  });

  app.post('/api/gifts', (req, res) => {
    try {
      const gifts = validate_gift_tiers(req.body?.gifts);
      bridge.config.gifts = gifts;
      save_config(bridge.config);
      bridge.logger.info('Gift tiers updated and saved to config.json');
      bridge.broadcast_state();
      res.json({ ok: true, gifts });
    } catch (error) {
      res.status(400).json({ ok: false, error: error_text(error) });
    }
  });

  app.post('/api/action/:action', async (req, res) => {
    const action = String(req.params.action ?? '');
    try {
      const result = await bridge.run_action(action);
      res.json({ ok: true, message: result.message, state: bridge.get_state() });
    } catch (error) {
      res.status(400).json({ ok: false, error: error_text(error), state: bridge.get_state() });
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ ok: false, error: 'Not found' });
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const config = load_config();
  const app = express();
  const server = createServer(app);
  const hub = new WsHub(server);
  const logger = new Logger((line) => hub.broadcast({ type: 'log', line }));

  let bridge!: Bridge;
  const rcon = new RconService(config, logger, () => bridge?.broadcast_state());
  const spawn = new SpawnQueue(config, rcon, logger, () => bridge?.broadcast_state());
  const game = new GameEngine(config, rcon, spawn, logger, {
    onStateChange: () => bridge?.broadcast_state(),
    onHoldStart: () => bridge?.on_hold_start() ?? Promise.resolve(),
    onBroken: () => bridge?.on_broken(),
    onWin: (wins) => bridge?.on_win(wins),
    onReset: () => bridge?.on_reset(),
    onStop: () => bridge?.on_stop(),
  });
  const tiktok = new TikTokService(config, logger, {
    onGift: (data) => bridge?.on_gift(data),
    onLike: (data) => bridge?.on_like(data),
    onFollow: (data) => bridge?.on_follow(data),
    onShare: (data) => bridge?.on_share(data),
    onChat: (data) => bridge?.on_chat(data),
    onStatusChange: () => bridge?.broadcast_state(),
  });

  bridge = new Bridge(config, CONFIG_PATH, logger, hub, rcon, spawn, game, tiktok);
  rcon.onConnect = () => {
    void bridge.on_rcon_connect();
  };

  hub.onClient = (ws) => {
    hub.send(ws, { type: 'state', state: bridge.get_state() });
  };
  setup_http(app, bridge);

  const envUser = clean_text(process.env.TIKTOK_USERNAME, 128);
  if (envUser) {
    try {
      const username = tiktok.connect(envUser);
      logger.info(`Auto-connect from TIKTOK_USERNAME: @${username}`);
    } catch (error) {
      logger.warn(`TIKTOK_USERNAME ignored: ${error_text(error)}`);
    }
  }

  rcon.start();
  game.start();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.http.port, config.http.host, () => resolve());
  });

  logger.info(`Admin panel:  http://localhost:${config.http.port}/admin`);
  logger.info(`OBS overlay:  http://localhost:${config.http.port}/overlay`);
  logger.info(`Box interior: ${config.box.minX} ${config.box.minY} ${config.box.minZ} .. ${config.box.maxX} ${config.box.maxY} ${config.box.maxZ} (${game.total} blocks, hold ${config.holdSeconds}s)`);

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down bridge...');
    game.stop();
    try {
      await tiktok.disconnect();
    } catch {
      // ignore
    }
    try {
      await rcon.end();
    } catch {
      // ignore
    }
    hub.wss.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((error) => {
  console.error(`[FATAL] ${error_text(error)}`);
  process.exit(1);
});
