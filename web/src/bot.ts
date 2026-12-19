import { kicksFor, SHAPES } from './engine.js';
import { BUFFER_HEIGHT, HEIGHT, PIECE_BY_ID, WIDTH } from './types.js';
import type { BotDifficulty, PieceId } from './types.js';
import type { TetrisEngine } from './engine.js';

const SPEED_MS: Record<BotDifficulty, number> = {
    easy: 920,
    normal: 520,
    pro: 300,
};

/**
 * Fast Dellacherie-inspired heuristic AI Bot that plays live on its own TetrisEngine
 * inside Bot / AI Duel mode (with garbage exchange & K/O).
 */
export class TetrisBot {
    private timer = 0;
    private readonly intervalMs: number;

    constructor(
        readonly engine: TetrisEngine,
        readonly difficulty: BotDifficulty,
    ) {
        this.intervalMs = SPEED_MS[difficulty];
    }

    tick(dtMs: number): void {
        if (this.engine.finished || this.engine.dead) return;
        this.engine.startClock();
        this.engine.elapsedMs += dtMs;
        this.timer += dtMs;
        if (this.timer < this.intervalMs) return;
        this.timer -= this.intervalMs;

        const best = findBestPlacement(this.engine);
        if (!best) {
            this.engine.hardDrop();
            return;
        }
        if (best.useHold) {
            this.engine.doHold();
            if (this.engine.dead || this.engine.finished) return;
        }
        this.engine.rot = best.rot;
        this.engine.x = best.x;
        this.engine.y = best.y;
        this.engine.hardDrop();
    }
}

export type Placement = { rot: number; x: number; y: number; useHold: boolean; score: number };

export function findBestPlacement(engine: TetrisEngine): Placement | null {
    const current = bestForPiece(engine, engine.active, false);
    if (!engine.holdUsed) {
        const altId = engine.hold ?? engine.nextQueue(1)[0];
        if (altId) {
            const held = bestForPiece(engine, altId, true);
            if (held && (!current || held.score > current.score + 0.5)) return held;
        }
    }
    return current;
}

function bestForPiece(engine: TetrisEngine, id: PieceId, useHold: boolean): Placement | null {
    let best: Placement | null = null;
    const maxRot = id === 2 ? 1 : id === 1 || id === 4 || id === 5 ? 2 : 4;
    for (let rot = 0; rot < maxRot; rot++) {
        const shape = SHAPES[PIECE_BY_ID[id]][rot]!;
        for (let x = -2; x < WIDTH; x++) {
            // Ensure horizontal bounds fit.
            let valid = true;
            for (const [dx, dy] of shape) {
                const nx = x + dx;
                const ny = BUFFER_HEIGHT - 2 + dy;
                if (nx < 0 || nx >= WIDTH || ny >= HEIGHT || (ny >= 0 && engine.grid[ny]![nx] !== 0)) {
                    valid = false;
                    break;
                }
            }
            if (!valid) continue;
            let y = BUFFER_HEIGHT - 2;
            while (fitsOn(engine.grid, shape, x, y + 1)) y++;
            const score = evaluate(engine.grid, shape, x, y);
            if (!best || score > best.score) {
                best = { rot, x, y, useHold, score };
            }
        }
    }
    // Suppress unused import warnings in case future kicks are needed.
    void kicksFor;
    return best;
}

function fitsOn(grid: number[][], shape: readonly (readonly [number, number])[], x: number, y: number): boolean {
    for (const [dx, dy] of shape) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= WIDTH || ny >= HEIGHT) return false;
        if (ny >= 0 && grid[ny]![nx] !== 0) return false;
    }
    return true;
}

function evaluate(grid: number[][], shape: readonly (readonly [number, number])[], x: number, y: number): number {
    // Copy only the rows into a lightweight scratch array.
    const board = grid.map(row => row.slice());
    let maxHeightSum = 0;
    for (const [dx, dy] of shape) {
        const nx = x + dx;
        const ny = y + dy;
        if (ny >= 0 && ny < HEIGHT && nx >= 0 && nx < WIDTH) {
            board[ny]![nx] = 1;
            maxHeightSum += HEIGHT - ny;
        }
    }
    let cleared = 0;
    const kept: number[][] = [];
    for (let r = 0; r < HEIGHT; r++) {
        if (board[r]!.every(c => c !== 0)) cleared++;
        else kept.push(board[r]!);
    }
    while (kept.length < HEIGHT) kept.unshift(Array<number>(WIDTH).fill(0));

    let aggregateHeight = 0;
    let holes = 0;
    let bumpiness = 0;
    const heights = Array<number>(WIDTH).fill(0);
    for (let c = 0; c < WIDTH; c++) {
        let seenBlock = false;
        for (let r = 0; r < HEIGHT; r++) {
            if (kept[r]![c] !== 0) {
                if (!seenBlock) {
                    heights[c] = HEIGHT - r;
                    aggregateHeight += heights[c]!;
                    seenBlock = true;
                }
            } else if (seenBlock) {
                holes++;
            }
        }
    }
    for (let c = 0; c < WIDTH - 1; c++) {
        bumpiness += Math.abs(heights[c]! - heights[c + 1]!);
    }
    const landingHeight = maxHeightSum / 4;
    return cleared * 9.5 - holes * 7.8 - aggregateHeight * 0.55 - bumpiness * 0.24 - landingHeight * 0.18;
}
