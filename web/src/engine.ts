import { BUFFER_HEIGHT, DEFAULT_RULES, GARBAGE_ID, HEIGHT, PIECE_BY_ID, VISIBLE_HEIGHT, WIDTH } from './types.js';
import type { CellValue, ClearEvent, GameMode, PieceId, PieceKey, Rules, SpinType } from './types.js';

type Offset = readonly [number, number];
type Shape = readonly [Offset, Offset, Offset, Offset];

export const SHAPES: Record<PieceKey, readonly [Shape, Shape, Shape, Shape]> = {
    I: [
        [[0, 1], [1, 1], [2, 1], [3, 1]],
        [[2, 0], [2, 1], [2, 2], [2, 3]],
        [[0, 2], [1, 2], [2, 2], [3, 2]],
        [[1, 0], [1, 1], [1, 2], [1, 3]],
    ],
    O: [
        [[1, 0], [2, 0], [1, 1], [2, 1]],
        [[1, 0], [2, 0], [1, 1], [2, 1]],
        [[1, 0], [2, 0], [1, 1], [2, 1]],
        [[1, 0], [2, 0], [1, 1], [2, 1]],
    ],
    T: [
        [[1, 0], [0, 1], [1, 1], [2, 1]],
        [[1, 0], [1, 1], [2, 1], [1, 2]],
        [[0, 1], [1, 1], [2, 1], [1, 2]],
        [[1, 0], [0, 1], [1, 1], [1, 2]],
    ],
    S: [
        [[1, 0], [2, 0], [0, 1], [1, 1]],
        [[1, 0], [1, 1], [2, 1], [2, 2]],
        [[1, 1], [2, 1], [0, 2], [1, 2]],
        [[0, 0], [0, 1], [1, 1], [1, 2]],
    ],
    Z: [
        [[0, 0], [1, 0], [1, 1], [2, 1]],
        [[2, 0], [1, 1], [2, 1], [1, 2]],
        [[0, 1], [1, 1], [1, 2], [2, 2]],
        [[1, 0], [0, 1], [1, 1], [0, 2]],
    ],
    J: [
        [[0, 0], [0, 1], [1, 1], [2, 1]],
        [[1, 0], [2, 0], [1, 1], [1, 2]],
        [[0, 1], [1, 1], [2, 1], [2, 2]],
        [[1, 0], [1, 1], [0, 2], [1, 2]],
    ],
    L: [
        [[2, 0], [0, 1], [1, 1], [2, 1]],
        [[1, 0], [1, 1], [1, 2], [2, 2]],
        [[0, 1], [1, 1], [2, 1], [0, 2]],
        [[0, 0], [1, 0], [1, 1], [1, 2]],
    ],
};

const JLSTZ_CW: readonly Offset[][] = [
    [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
];
const JLSTZ_CCW: readonly Offset[][] = [
    [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
];
const I_CW: readonly Offset[][] = [
    [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
    [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
    [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
    [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
];
const I_CCW: readonly Offset[][] = [
    [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
    [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
    [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
    [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
];
const KICKS_180: readonly Offset[][] = [
    [[0, 0], [0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0]],
    [[0, 0], [1, 0], [1, -2], [1, -1], [0, -2], [0, -1]],
    [[0, 0], [0, 1], [-1, 1], [1, 1], [-1, 0], [1, 0]],
    [[0, 0], [-1, 0], [-1, -2], [-1, -1], [0, -2], [0, -1]],
];

const BASE_SCORE = [0, 100, 300, 500, 800] as const;
const TSPIN_SCORE = [400, 800, 1200, 1600] as const;
const MINI_SCORE = [100, 200, 400] as const;
const BLITZ_DURATION_MS = 120_000;
const LOCK_RESET_LIMIT = 15;

export function kicksFor(id: PieceId, from: number, delta: number): readonly Offset[] {
    if (id === 2) return [[0, 0]];
    const state = ((from % 4) + 4) % 4;
    const norm = ((delta % 4) + 4) % 4;
    if (norm === 2) return KICKS_180[state]!;
    if (id === 1) return norm === 1 ? I_CW[state]! : I_CCW[state]!;
    return norm === 1 ? JLSTZ_CW[state]! : JLSTZ_CCW[state]!;
}

export function comboBonus(combo: number, baseAttack: number): number {
    if (combo <= 1) return baseAttack;
    const flat = combo <= 2 ? 0 : combo <= 4 ? 1 : combo <= 6 ? 2 : combo <= 8 ? 3 : combo <= 11 ? 4 : 5;
    if (baseAttack === 0) {
        return combo >= 3 ? Math.floor(Math.log1p(combo) * 1.25) : 0;
    }
    return Math.floor(baseAttack * (1 + 0.25 * (combo - 1))) + flat;
}

export function computeAttack(
    lines: number,
    spin: SpinType,
    previousCombo: number,
    allClear: boolean,
    level: number,
    garbageMultiplier: number,
): { combo: number; attack: number; score: number; label: string } {
    if (lines <= 0) {
        if (spin === 'FULL') return { combo: 0, attack: 0, score: TSPIN_SCORE[0] * level, label: 'T-SPIN' };
        if (spin === 'MINI') return { combo: 0, attack: 0, score: MINI_SCORE[0] * level, label: 'T-SPIN MINI' };
        return { combo: 0, attack: 0, score: 0, label: '' };
    }
    const combo = previousCombo + 1;
    let baseAttack: number;
    let score: number;
    let label: string;
    if (spin === 'FULL') {
        baseAttack = lines === 1 ? 2 : lines === 2 ? 4 : 6;
        score = TSPIN_SCORE[Math.min(lines, 3)]! * level;
        label = lines === 1 ? 'T-SPIN SINGLE' : lines === 2 ? 'T-SPIN DOUBLE' : 'T-SPIN TRIPLE';
    } else if (spin === 'MINI') {
        baseAttack = lines === 2 ? 1 : 0;
        score = MINI_SCORE[Math.min(lines, 2)]! * level;
        label = lines === 2 ? 'T-SPIN MINI DOUBLE' : 'T-SPIN MINI SINGLE';
    } else {
        baseAttack = lines === 2 ? 1 : lines === 3 ? 2 : lines === 4 ? 4 : 0;
        score = BASE_SCORE[Math.min(lines, 4)]! * level;
        label = lines === 1 ? 'SINGLE' : lines === 2 ? 'DOUBLE' : lines === 3 ? 'TRIPLE' : 'QUAD';
    }
    let totalAttack = comboBonus(combo, baseAttack);
    if (allClear) {
        totalAttack += 10;
        score += 3500 * level;
        label = 'ALL CLEAR';
    }
    if (combo > 1) score += 50 * (combo - 1) * level;
    return {
        combo,
        attack: Math.floor(totalAttack * garbageMultiplier),
        score,
        label,
    };
}

class SeededRandom {
    private state: bigint;
    constructor(seed: number | bigint) {
        this.state = BigInt.asUintN(64, BigInt(seed) || 0x9E3779B97F4A7C15n);
    }
    next(): number {
        let z = (this.state += 0x9E3779B97F4A7C15n);
        z = (z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n;
        z = (z ^ (z >> 27n)) * 0x94D049BB133111EBn;
        z = z ^ (z >> 31n);
        return Number(BigInt.asUintN(32, z)) / 0x100000000;
    }
    nextInt(max: number): number {
        return Math.floor(this.next() * max);
    }
}

export class Bag {
    private readonly rng: SeededRandom;
    private readonly queue: PieceId[] = [];
    constructor(seed: number | bigint) {
        this.rng = new SeededRandom(seed);
        this.refill();
        this.refill();
    }
    next(): PieceId {
        if (this.queue.length < 7) this.refill();
        return this.queue.shift()!;
    }
    peek(count: number): PieceId[] {
        while (this.queue.length < count) this.refill();
        return this.queue.slice(0, count);
    }
    private refill(): void {
        const items: PieceId[] = [1, 2, 3, 4, 5, 6, 7];
        for (let i = items.length - 1; i > 0; i--) {
            const j = this.rng.nextInt(i + 1);
            [items[i], items[j]] = [items[j]!, items[i]!];
        }
        this.queue.push(...items);
    }
}

export type EngineCallbacks = {
    onMove?: () => void;
    onRotate?: (spin: boolean) => void;
    onHold?: () => void;
    onDrop?: (hard: boolean, dropDistance: number) => void;
    onLock?: (event: ClearEvent) => void;
    onGarbage?: (lines: number) => void;
    onAttack?: (lines: number) => void;
    onFinish?: (victory: boolean) => void;
};

export class TetrisEngine {
    readonly grid: CellValue[][] = Array.from({ length: HEIGHT }, () => Array<CellValue>(WIDTH).fill(0));
    readonly mode: GameMode;
    readonly rules: Rules;
    private bag: Bag;
    private garbageRng: SeededRandom;
    private callbacks: EngineCallbacks;

    active: PieceId = 1;
    x = 3;
    y = BUFFER_HEIGHT - 2;
    rot = 0;
    hold: PieceId | null = null;
    holdUsed = false;

    combo = 0;
    maxCombo = 0;
    lines = 0;
    score = 0;
    pieces = 0;
    attackTotal = 0;
    inputs = 0;
    pendingGarbage = 0;
    elapsedMs = 0;
    started = false;
    finished = false;
    victory = false;
    dead = false;
    callout = '';
    calloutTimer = 0;
    versus = false;

    private lastActionRotate = false;
    private lastKickLarge = false;
    private lastGarbageHole = -1;
    private gravityAcc = 0;
    private lockTimer = 0;
    private lockResets = 0;
    private lowestY = 0;
    private onGround = false;

    constructor(mode: GameMode, seed: number | bigint = Date.now(), rules: Rules = DEFAULT_RULES, callbacks: EngineCallbacks = {}) {
        this.mode = mode;
        this.rules = rules;
        this.bag = new Bag(seed);
        this.garbageRng = new SeededRandom(BigInt(seed) ^ 0x517cc1b727220a95n);
        this.callbacks = callbacks;
        this.spawn();
    }

    get level(): number {
        return 1 + Math.floor(this.lines / 10);
    }

    get pps(): number {
        const seconds = Math.max(0.05, this.elapsedMs / 1000);
        return this.started ? this.pieces / seconds : 0;
    }

    get apm(): number {
        const minutes = Math.max(1 / 120, this.elapsedMs / 60000);
        return this.started ? this.attackTotal / minutes : 0;
    }

    get kpp(): number {
        return this.pieces > 0 ? this.inputs / this.pieces : 0;
    }

    get blitzRemainingMs(): number {
        return Math.max(0, BLITZ_DURATION_MS - this.elapsedMs);
    }

    get lineGoal(): number {
        return this.mode === 'SPRINT40' ? 40 : 0;
    }

    nextQueue(count = 5): PieceId[] {
        return this.bag.peek(count);
    }

    activeCells(): Offset[] {
        return SHAPES[PIECE_BY_ID[this.active]][this.rot]!.map(([dx, dy]) => [this.x + dx, this.y + dy] as const);
    }

    ghostY(): number {
        let y = this.y;
        while (this.fits(this.active, this.x, y + 1, this.rot)) y++;
        return y;
    }

    startClock(): void {
        if (!this.started && !this.finished) this.started = true;
    }

    encodeBoard(): string {
        let out = '';
        for (let y = BUFFER_HEIGHT; y < HEIGHT; y++) {
            const row = this.grid[y]!;
            for (let x = 0; x < WIDTH; x++) out += row[x]!;
        }
        return out;
    }

    enqueueGarbage(lines: number): void {
        if (lines > 0 && !this.finished && !this.dead) {
            this.pendingGarbage = Math.min(40, this.pendingGarbage + lines);
            this.callbacks.onGarbage?.(lines);
        }
    }

    move(dx: number, dy: number, byPlayer = true): boolean {
        if (this.finished || this.dead) return false;
        if (!this.fits(this.active, this.x + dx, this.y + dy, this.rot)) return false;
        this.x += dx;
        this.y += dy;
        this.lastActionRotate = false;
        this.lastKickLarge = false;
        if (byPlayer && dx !== 0) {
            this.inputs++;
            this.callbacks.onMove?.();
        }
        if (dy > 0 && this.y > this.lowestY) {
            this.lowestY = this.y;
            this.lockResets = 0;
            this.lockTimer = 0;
        }
        if (this.onGround && dx !== 0) this.resetLockDelay();
        this.onGround = !this.fits(this.active, this.x, this.y + 1, this.rot);
        return true;
    }

    moveToWall(dir: -1 | 1): boolean {
        let moved = false;
        while (this.move(dir, 0, false)) moved = true;
        if (moved) {
            this.inputs++;
            this.callbacks.onMove?.();
        }
        return moved;
    }

    softDrop(sdf: number, dtMs: number): void {
        if (this.finished || this.dead) return;
        this.startClock();
        const factor = Math.max(1, Math.min(40, sdf));
        const cellsPerSec = this.currentGravity() * factor;
        this.gravityAcc += (cellsPerSec * dtMs) / 1000;
        while (this.gravityAcc >= 1) {
            this.gravityAcc -= 1;
            if (this.move(0, 1, false)) {
                this.score += 1;
            } else {
                this.gravityAcc = 0;
                break;
            }
        }
    }

    rotate(delta: 1 | -1 | 2): boolean {
        if (this.finished || this.dead) return false;
        if (delta === 2 && !this.rules.allow180) return false;
        this.startClock();
        const nextRot = (this.rot + delta + 4) % 4;
        const kicks = kicksFor(this.active, this.rot, delta);
        for (let i = 0; i < kicks.length; i++) {
            const [kx, ky] = kicks[i]!;
            if (this.fits(this.active, this.x + kx, this.y + ky, nextRot)) {
                this.x += kx;
                this.y += ky;
                this.rot = nextRot;
                this.lastActionRotate = true;
                this.lastKickLarge = i === 4 || (Math.abs(kx) >= 1 && Math.abs(ky) >= 2);
                this.inputs++;
                if (this.y > this.lowestY) {
                    this.lowestY = this.y;
                    this.lockResets = 0;
                    this.lockTimer = 0;
                } else if (this.onGround) {
                    this.resetLockDelay();
                }
                this.onGround = !this.fits(this.active, this.x, this.y + 1, this.rot);
                this.callbacks.onRotate?.(this.detectSpin() !== 'NONE');
                return true;
            }
        }
        return false;
    }

    doHold(): boolean {
        if (this.finished || this.dead || !this.rules.allowHold || this.holdUsed) return false;
        this.startClock();
        this.inputs++;
        const prev = this.hold;
        this.hold = this.active;
        if (prev === null) this.spawn();
        else this.placeAtSpawn(prev);
        this.holdUsed = true;
        this.callbacks.onHold?.();
        return true;
    }

    hardDrop(): ClearEvent | null {
        if (this.finished || this.dead || !this.rules.allowHardDrop) return null;
        this.startClock();
        this.inputs++;
        const distance = this.ghostY() - this.y;
        this.y += distance;
        this.score += distance * 2;
        this.callbacks.onDrop?.(true, distance);
        return this.lock();
    }

    tick(dtMs: number, holdingSoftDrop = false, sdf = 10): void {
        if (this.finished || this.dead) return;
        if (this.calloutTimer > 0) {
            this.calloutTimer = Math.max(0, this.calloutTimer - dtMs);
            if (this.calloutTimer === 0) this.callout = '';
        }
        if (this.started) {
            this.elapsedMs += dtMs;
            if (this.mode === 'BLITZ' && this.elapsedMs >= BLITZ_DURATION_MS) {
                this.elapsedMs = BLITZ_DURATION_MS;
                this.finished = true;
                this.victory = true;
                this.callbacks.onFinish?.(true);
                return;
            }
        }
        if (holdingSoftDrop) {
            this.softDrop(sdf, dtMs);
        } else {
            const g = this.currentGravity();
            if (g > 0) {
                this.gravityAcc += (g * dtMs) / 1000;
                while (this.gravityAcc >= 1) {
                    this.gravityAcc -= 1;
                    if (!this.move(0, 1, false)) {
                        this.gravityAcc = 0;
                        break;
                    }
                }
            }
        }
        this.onGround = !this.fits(this.active, this.x, this.y + 1, this.rot);
        if (this.onGround && this.mode !== 'ZEN') {
            this.lockTimer += dtMs;
            if (this.lockTimer >= this.rules.lockDelayMs) {
                this.lock();
            }
        } else if (this.onGround && this.mode === 'ZEN' && this.lockTimer < this.rules.lockDelayMs * 4) {
            this.lockTimer += dtMs;
        }
    }

    lock(): ClearEvent {
        const spin = this.detectSpin();
        let lockedAboveVisible = true;
        for (const [bx, by] of this.activeCells()) {
            if (by >= BUFFER_HEIGHT) lockedAboveVisible = false;
            if (by >= 0 && by < HEIGHT && bx >= 0 && bx < WIDTH) {
                this.grid[by]![bx] = this.active;
            }
        }
        this.pieces++;
        const clearedRows = this.clearFullLines();
        const allClear = clearedRows.length > 0 && this.isEmpty();
        const result = computeAttack(
            clearedRows.length,
            spin,
            this.combo,
            allClear,
            this.level,
            this.rules.garbageMultiplier,
        );
        this.combo = result.combo;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.lines += clearedRows.length;

        const earnedScore = result.score;
        this.score += earnedScore;
        this.attackTotal += result.attack;

        let attackCanceled = 0;
        let attackSent = result.attack;
        if (this.pendingGarbage > 0 && attackSent > 0) {
            attackCanceled = Math.min(this.pendingGarbage, attackSent);
            this.pendingGarbage -= attackCanceled;
            attackSent -= attackCanceled;
        }
        if (attackSent > 0) {
            this.callbacks.onAttack?.(attackSent);
        }
        if (clearedRows.length === 0 && this.pendingGarbage > 0 && (this.versus || this.mode === 'VERSUS' || this.mode === 'BOT')) {
            const rise = Math.min(this.pendingGarbage, this.rules.garbageCap);
            this.pendingGarbage -= rise;
            this.insertGarbage(rise);
        }

        if (result.label) {
            this.callout = result.label;
            this.calloutTimer = 1800;
        }

        const event: ClearEvent = {
            lines: clearedRows.length,
            clearedRows,
            spin,
            combo: result.combo,
            allClear,
            attackSent,
            attackCanceled,
            score: earnedScore,
            label: result.label,
        };
        this.callbacks.onLock?.(event);

        if (!this.versus && this.mode === 'SPRINT40' && this.lines >= 40) {
            this.finished = true;
            this.victory = true;
            this.callbacks.onFinish?.(true);
            return event;
        }
        if (lockedAboveVisible && clearedRows.length === 0) {
            if (this.mode === 'ZEN') {
                this.clearZenTop();
                this.spawn();
            } else {
                this.die();
            }
            return event;
        }
        this.spawn();
        return event;
    }

    private clearZenTop(): void {
        for (let y = 0; y < HEIGHT; y++) this.grid[y]!.fill(0);
        this.callout = 'ДОСКА ОЧИЩЕНА';
        this.calloutTimer = 1400;
    }

    private die(): void {
        this.dead = true;
        this.finished = true;
        this.victory = false;
        this.callbacks.onFinish?.(false);
    }

    private currentGravity(): number {
        if (this.mode === 'ZEN') return Math.max(0.25, this.rules.gravity * 0.5);
        if (this.mode === 'SPRINT40') return Math.max(0.5, this.rules.gravity);
        // Smooth guideline ramp for Blitz and Versus.
        const lvl = this.level;
        return Math.min(20, this.rules.gravity * Math.pow(1.18, Math.min(lvl - 1, 18)));
    }

    private detectSpin(): SpinType {
        if (this.active !== 3 || !this.lastActionRotate) return 'NONE';
        const cx = this.x + 1;
        const cy = this.y + 1;
        const tl = this.occupied(cx - 1, cy - 1);
        const tr = this.occupied(cx + 1, cy - 1);
        const bl = this.occupied(cx - 1, cy + 1);
        const br = this.occupied(cx + 1, cy + 1);
        const corners = (tl ? 1 : 0) + (tr ? 1 : 0) + (bl ? 1 : 0) + (br ? 1 : 0);
        if (corners < 3) return 'NONE';
        const front = this.rot === 0 ? (tl ? 1 : 0) + (tr ? 1 : 0)
            : this.rot === 1 ? (tr ? 1 : 0) + (br ? 1 : 0)
            : this.rot === 2 ? (bl ? 1 : 0) + (br ? 1 : 0)
            : (tl ? 1 : 0) + (bl ? 1 : 0);
        return front === 2 || this.lastKickLarge ? 'FULL' : 'MINI';
    }

    private occupied(x: number, y: number): boolean {
        return x < 0 || x >= WIDTH || y >= HEIGHT || (y >= 0 && (this.grid[y]?.[x] ?? 0) !== 0);
    }

    private fits(id: PieceId, x: number, y: number, rot: number): boolean {
        for (const [dx, dy] of SHAPES[PIECE_BY_ID[id]][rot]!) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || nx >= WIDTH || ny < 0 || ny >= HEIGHT) return false;
            if (this.grid[ny]![nx] !== 0) return false;
        }
        return true;
    }

    private clearFullLines(): number[] {
        const cleared: number[] = [];
        for (let y = 0; y < HEIGHT; y++) {
            if (this.grid[y]!.every(cell => cell !== 0)) cleared.push(y);
        }
        if (!cleared.length) return cleared;
        for (let i = cleared.length - 1; i >= 0; i--) {
            this.grid.splice(cleared[i]!, 1);
        }
        for (let i = 0; i < cleared.length; i++) {
            this.grid.unshift(Array<CellValue>(WIDTH).fill(0));
        }
        return cleared;
    }

    private insertGarbage(count: number): void {
        if (count <= 0) return;
        let hole = this.garbageRng.nextInt(WIDTH);
        if (hole === this.lastGarbageHole) hole = (hole + 1 + this.garbageRng.nextInt(WIDTH - 1)) % WIDTH;
        this.lastGarbageHole = hole;
        for (let i = 0; i < count; i++) {
            if (this.grid[0]!.some(cell => cell !== 0)) this.die();
            this.grid.shift();
            const row = Array<CellValue>(WIDTH).fill(GARBAGE_ID);
            row[this.lastGarbageHole] = 0;
            this.grid.push(row);
        }
    }

    private isEmpty(): boolean {
        return this.grid.every(row => row.every(cell => cell === 0));
    }

    private resetLockDelay(): void {
        if (this.lockResets < LOCK_RESET_LIMIT) {
            this.lockTimer = 0;
            this.lockResets++;
        }
    }

    private spawn(): void {
        this.holdUsed = false;
        this.placeAtSpawn(this.bag.next());
    }

    private placeAtSpawn(id: PieceId): void {
        this.active = id;
        this.rot = 0;
        this.x = 3;
        this.y = BUFFER_HEIGHT - 2;
        this.lowestY = this.y;
        this.lockTimer = 0;
        this.lockResets = 0;
        this.gravityAcc = 0;
        this.lastActionRotate = false;
        this.lastKickLarge = false;
        if (!this.fits(this.active, this.x, this.y, this.rot)) {
            if (this.fits(this.active, this.x, this.y - 1, this.rot)) {
                this.y -= 1;
            } else if (this.mode === 'ZEN') {
                this.clearZenTop();
            } else {
                this.die();
            }
        }
        this.onGround = !this.fits(this.active, this.x, this.y + 1, this.rot);
    }
}
