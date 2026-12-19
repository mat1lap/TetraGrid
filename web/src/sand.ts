import { Bag, kicksFor, SHAPES } from './engine.js';
import { PIECE_BY_ID } from './types.js';
import type { PieceId, Settings } from './types.js';

class FixedStepClock {
    readonly stepMs: number;
    private acc = 0;
    constructor(hz = 60) { this.stepMs = 1000 / hz; }
    advance(dtMs: number): number {
        this.acc += Math.max(0, Math.min(100, dtMs));
        const steps = Math.floor((this.acc + 1e-6) / this.stepMs);
        this.acc = Math.max(0, this.acc - steps * this.stepMs);
        return steps;
    }
}

export const SAND_SCALE = 8;
export const SAND_WIDTH = 10 * SAND_SCALE;   // 80 grains
export const SAND_HEIGHT = 20 * SAND_SCALE;  // 160 grains
export const DANGER_ROW = 16;                // top-out line in sand grains
const LOCK_DELAY_MS = 325;
const BASE_FALL_GRAINS_PER_SECOND = 48;
const FLASH_DURATION_MS = 220;

export type SandColorId = 1 | 2 | 3 | 4;

// Four sand colors, each with four shades for a granular texture.
export const SAND_PALETTE: Record<SandColorId, readonly [string, string, string, string]> = {
    1: ['#5ac8d8', '#7ce8f5', '#9cf2fc', '#68d6e4'], // Cyan
    2: ['#b9db65', '#d6f881', '#e5ffa3', '#c6ea70'], // lime
    3: ['#9b8ad6', '#b6a7ef', '#cfc3fa', '#a998e3'], // lavender
    4: ['#e6b172', '#ffcd91', '#ffe0b8', '#f2bd7f'], // peach
};

const SAND_RGB: Record<SandColorId, readonly [number, number, number][]> = {
    1: [[90, 200, 216], [124, 232, 245], [156, 242, 252], [104, 214, 228]],
    2: [[185, 219, 101], [214, 248, 129], [229, 255, 163], [198, 234, 112]],
    3: [[155, 138, 214], [182, 167, 239], [207, 195, 250], [169, 152, 227]],
    4: [[230, 177, 114], [255, 205, 145], [255, 224, 184], [242, 189, 127]],
};

export const SAND_HEX: Record<SandColorId, string> = {
    1: SAND_PALETTE[1][1],
    2: SAND_PALETTE[2][1],
    3: SAND_PALETTE[3][1],
    4: SAND_PALETTE[4][1],
};

export type SandCallbacks = {
    onMove?: () => void;
    onRotate?: () => void;
    onHold?: () => void;
    onDrop?: () => void;
    onLock?: () => void;
    onClear?: (grains: number, combo: number, color: SandColorId) => void;
    onFinish?: () => void;
};

export class SandEngine {
    readonly cells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    readonly shades = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    readonly clearing = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);

    // Preallocated flood-fill buffers for zero-GC 60 FPS clearing checks.
    private readonly visited = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    private readonly queue = new Int32Array(SAND_WIDTH * SAND_HEIGHT);
    private readonly cluster = new Int32Array(SAND_WIDTH * SAND_HEIGHT);

    private readonly bag: Bag;
    private readonly callbacks: SandCallbacks;
    private colorQueue: SandColorId[] = [];
    private flashTimer = 0;
    private clearingGrains = 0;
    private clearingColor: SandColorId = 2;
    private physicsStep = 0;
    private settleFrames = 0;
    private gravityAcc = 0;
    private readonly clock = new FixedStepClock(60);
    private lockTimer = 0;
    private onGround = false;

    active: PieceId = 1;
    activeColor: SandColorId = 1;
    x = 3; // in coarse 10-col coordinates
    y = 0; // in coarse 20-row coordinates (fractional grain precision kept via subY)
    private grainY = 0;
    rot = 0;
    hold: { id: PieceId; color: SandColorId } | null = null;
    holdUsed = false;

    grainsCleared = 0;
    score = 0;
    pieces = 0;
    inputs = 0;
    combo = 0;
    maxCombo = 0;
    elapsedMs = 0;
    started = false;
    finished = false;
    dead = false;
    callout = '';
    calloutTimer = 0;

    constructor(seed: number | bigint = Date.now(), callbacks: SandCallbacks = {}) {
        this.bag = new Bag(seed);
        this.callbacks = callbacks;
        this.refillColors();
        this.spawn();
    }

    get level(): number {
        return 1 + Math.floor(this.grainsCleared / 1600);
    }

    get virtualLines(): number {
        return Math.floor(this.grainsCleared / 160);
    }

    get pps(): number {
        return this.started ? this.pieces / Math.max(0.05, this.elapsedMs / 1000) : 0;
    }

    get kpp(): number {
        return this.pieces > 0 ? this.inputs / this.pieces : 0;
    }

    nextQueue(count = 5): { id: PieceId; color: SandColorId }[] {
        const ids = this.bag.peek(count);
        while (this.colorQueue.length < count) this.refillColors();
        return ids.map((id, i) => ({ id, color: this.colorQueue[i]! }));
    }

    startClock(): void {
        if (!this.started && !this.finished) this.started = true;
    }

    private refillColors(): void {
        const cycle: SandColorId[] = [1, 2, 3, 4];
        for (let i = cycle.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [cycle[i], cycle[j]] = [cycle[j]!, cycle[i]!];
        }
        this.colorQueue.push(...cycle);
    }

    private takeColor(): SandColorId {
        if (this.colorQueue.length < 4) this.refillColors();
        return this.colorQueue.shift()!;
    }

    private fits(id: PieceId, coarseX: number, pixelY: number, rot: number): boolean {
        const baseX = coarseX * SAND_SCALE;
        for (const [dx, dy] of SHAPES[PIECE_BY_ID[id]][rot]!) {
            const gx0 = baseX + dx * SAND_SCALE;
            const gy0 = pixelY + dy * SAND_SCALE;
            if (gx0 < 0 || gx0 + SAND_SCALE > SAND_WIDTH || gy0 + SAND_SCALE > SAND_HEIGHT) return false;
            for (let sy = Math.max(0, gy0); sy < gy0 + SAND_SCALE; sy++) {
                const row = sy * SAND_WIDTH;
                for (let sx = gx0; sx < gx0 + SAND_SCALE; sx++) {
                    if (this.cells[row + sx] !== 0) return false;
                }
            }
        }
        return true;
    }

    ghostGrainY(): number {
        let py = this.grainY;
        while (this.fits(this.active, this.x, py + 1, this.rot)) py++;
        return py;
    }

    get currentGrainY(): number {
        return this.grainY;
    }

    move(dx: number): boolean {
        if (this.finished || this.dead) return false;
        if (!this.fits(this.active, this.x + dx, this.grainY, this.rot)) return false;
        this.x += dx;
        this.inputs++;
        this.onGround = !this.fits(this.active, this.x, this.grainY + 1, this.rot);
        if (this.onGround) this.lockTimer = 0;
        this.callbacks.onMove?.();
        return true;
    }

    moveToWall(dir: -1 | 1): boolean {
        let moved = false;
        while (this.fits(this.active, this.x + dir, this.grainY, this.rot)) {
            this.x += dir;
            moved = true;
        }
        if (moved) {
            this.inputs++;
            this.callbacks.onMove?.();
        }
        return moved;
    }

    rotate(delta: 1 | -1 | 2): boolean {
        if (this.finished || this.dead) return false;
        this.startClock();
        const nextRot = (this.rot + delta + 4) % 4;
        for (const [kx, ky] of kicksFor(this.active, this.rot, delta)) {
            const nx = this.x + kx;
            const ny = Math.max(0, this.grainY + ky * SAND_SCALE);
            if (this.fits(this.active, nx, ny, nextRot)) {
                this.x = nx;
                this.grainY = ny;
                this.y = ny / SAND_SCALE;
                this.rot = nextRot;
                this.inputs++;
                this.onGround = !this.fits(this.active, this.x, this.grainY + 1, this.rot);
                if (this.onGround) this.lockTimer = 0;
                this.callbacks.onRotate?.();
                return true;
            }
        }
        return false;
    }

    doHold(): boolean {
        if (this.finished || this.dead || this.holdUsed) return false;
        this.startClock();
        this.inputs++;
        const prev = this.hold;
        this.hold = { id: this.active, color: this.activeColor };
        if (prev) this.placeAtSpawn(prev.id, prev.color);
        else this.spawn();
        this.holdUsed = true;
        this.callbacks.onHold?.();
        return true;
    }

    hardDrop(): void {
        if (this.finished || this.dead) return;
        this.startClock();
        this.inputs++;
        const target = this.ghostGrainY();
        const dist = target - this.grainY;
        this.grainY = target;
        this.y = target / SAND_SCALE;
        this.score += Math.floor(dist / 4);
        this.callbacks.onDrop?.();
        this.shatterAndLock();
    }

    tick(dtMs: number, holdingSoftDrop = false, sdf = 10): void {
        if (this.finished || this.dead) return;
        if (this.calloutTimer > 0) {
            this.calloutTimer = Math.max(0, this.calloutTimer - dtMs);
            if (this.calloutTimer === 0) this.callout = '';
        }
        if (this.started) {
            this.elapsedMs += dtMs;
        }

        // 1. Handle active clearing flash before removing matched clusters.
        if (this.flashTimer > 0) {
            this.flashTimer -= dtMs;
            if (this.flashTimer <= 0) {
                this.flashTimer = 0;
                this.finishClearing();
            }
            return;
        }

        const steps = this.clock.advance(dtMs);
        for (let step = 0; step < steps && !this.finished && this.flashTimer <= 0; step++) {
            this.stepField(this.clock.stepMs, holdingSoftDrop, sdf);
        }
    }

    private stepField(dtMs: number, holdingSoftDrop: boolean, sdf: number): void {
        const moved = this.stepSand() | this.stepSand();
        if (!moved) {
            this.settleFrames++;
            if (this.settleFrames === 12) {
                if (this.checkLeftToRightClear()) return;
                if (this.hasSandAboveDanger()) {
                    this.dead = true;
                    this.finished = true;
                    this.callbacks.onFinish?.();
                    return;
                }
                this.combo = 0;
            }
        } else {
            this.settleFrames = 0;
            // Also check immediately when sand settles into a bridge.
            if (this.physicsStep % 6 === 0 && this.checkLeftToRightClear()) return;
        }

        const baseGrainsPerSec = Math.min(180, BASE_FALL_GRAINS_PER_SECOND + (this.level - 1) * 5);
        const speed = holdingSoftDrop ? Math.min(900, baseGrainsPerSec * sdf) : baseGrainsPerSec;
        this.gravityAcc += (speed * dtMs) / 1000;
        while (this.gravityAcc >= 1) {
            this.gravityAcc -= 1;
            if (this.fits(this.active, this.x, this.grainY + 1, this.rot)) {
                this.grainY++;
                this.y = this.grainY / SAND_SCALE;
                if (holdingSoftDrop && this.grainY % 4 === 0) this.score += 1;
                this.lockTimer = 0;
            } else {
                this.gravityAcc = 0;
                break;
            }
        }
        this.onGround = !this.fits(this.active, this.x, this.grainY + 1, this.rot);
        if (this.onGround) {
            this.lockTimer += dtMs;
            if (this.lockTimer >= LOCK_DELAY_MS) {
                this.shatterAndLock();
            }
        }
    }

    /** Advances falling-sand cellular automaton one step. Returns 1 if any grain moved. */
    stepSand(): number {
        this.physicsStep++;
        let moved = 0;
        for (let y = SAND_HEIGHT - 2; y >= 0; y--) {
            const leftToRight = ((y + this.physicsStep) & 1) === 0;
            const row = y * SAND_WIDTH;
            const below = (y + 1) * SAND_WIDTH;
            for (let i = 0; i < SAND_WIDTH; i++) {
                const x = leftToRight ? i : SAND_WIDTH - 1 - i;
                const idx = row + x;
                const color = this.cells[idx]!;
                if (color === 0) continue;
                // Fall straight down if free.
                if (this.cells[below + x] === 0) {
                    this.cells[below + x] = color;
                    this.shades[below + x] = this.shades[idx]!;
                    this.cells[idx] = 0;
                    moved = 1;
                    continue;
                }
                // Otherwise try tumbling diagonally left/right with unbiased order.
                const firstDir = ((x + y + this.physicsStep) & 1) === 0 ? -1 : 1;
                const d1 = x + firstDir;
                const d2 = x - firstDir;
                if (d1 >= 0 && d1 < SAND_WIDTH && this.cells[below + d1] === 0) {
                    this.cells[below + d1] = color;
                    this.shades[below + d1] = this.shades[idx]!;
                    this.cells[idx] = 0;
                    moved = 1;
                } else if (d2 >= 0 && d2 < SAND_WIDTH && this.cells[below + d2] === 0) {
                    this.cells[below + d2] = color;
                    this.shades[below + d2] = this.shades[idx]!;
                    this.cells[idx] = 0;
                    moved = 1;
                }
            }
        }
        return moved;
    }

    /** Flood-fills from left wall (x=0) with 8-connectivity; marks any single-color bridge reaching right wall (x=W-1). */
    checkLeftToRightClear(): boolean {
        this.visited.fill(0);
        this.clearing.fill(0);
        let found = 0;
        let lastColor: SandColorId = 2;

        for (let startY = 0; startY < SAND_HEIGHT; startY++) {
            const startIdx = startY * SAND_WIDTH;
            const color = this.cells[startIdx]!;
            if (color === 0 || this.visited[startIdx] !== 0) continue;

            let qHead = 0;
            let qTail = 0;
            let cLen = 0;
            let touchesRight = false;
            this.queue[qTail++] = startIdx;
            this.visited[startIdx] = 1;

            while (qHead < qTail) {
                const idx = this.queue[qHead++]!;
                this.cluster[cLen++] = idx;
                const cx = idx % SAND_WIDTH;
                const cy = (idx - cx) / SAND_WIDTH;
                if (cx === SAND_WIDTH - 1) touchesRight = true;

                for (let ny = Math.max(0, cy - 1); ny <= Math.min(SAND_HEIGHT - 1, cy + 1); ny++) {
                    const nrow = ny * SAND_WIDTH;
                    for (let nx = Math.max(0, cx - 1); nx <= Math.min(SAND_WIDTH - 1, cx + 1); nx++) {
                        if (nx === cx && ny === cy) continue;
                        const nIdx = nrow + nx;
                        if (this.visited[nIdx] === 0 && this.cells[nIdx] === color) {
                            this.visited[nIdx] = 1;
                            this.queue[qTail++] = nIdx;
                        }
                    }
                }
            }

            if (touchesRight) {
                for (let i = 0; i < cLen; i++) {
                    this.clearing[this.cluster[i]!] = 1;
                }
                found += cLen;
                lastColor = color as SandColorId;
            }
        }

        if (found > 0) {
            this.clearingGrains = found;
            this.clearingColor = lastColor;
            this.flashTimer = FLASH_DURATION_MS;
            this.combo++;
            this.maxCombo = Math.max(this.maxCombo, this.combo);
            this.callout = this.combo > 1
                ? `ПЕСОК ×${this.combo} · +${found}`
                : `ЛИНИЯ ПЕСКА · +${found}`;
            this.calloutTimer = 1700;
            this.callbacks.onClear?.(found, this.combo, lastColor);
            return true;
        }
        return false;
    }

    private finishClearing(): void {
        for (let i = 0; i < this.cells.length; i++) {
            if (this.clearing[i] !== 0) {
                this.cells[i] = 0;
                this.clearing[i] = 0;
            }
        }
        this.grainsCleared += this.clearingGrains;
        this.score += Math.round(this.clearingGrains * (1 + (this.combo - 1) * 0.5) * this.level);
        this.clearingGrains = 0;
        this.settleFrames = 0;
    }

    shatterAndLock(): void {
        const baseX = this.x * SAND_SCALE;
        for (const [dx, dy] of SHAPES[PIECE_BY_ID[this.active]][this.rot]!) {
            const gx0 = baseX + dx * SAND_SCALE;
            const gy0 = this.grainY + dy * SAND_SCALE;
            for (let sy = Math.max(0, gy0); sy < Math.min(SAND_HEIGHT, gy0 + SAND_SCALE); sy++) {
                const row = sy * SAND_WIDTH;
                for (let sx = Math.max(0, gx0); sx < Math.min(SAND_WIDTH, gx0 + SAND_SCALE); sx++) {
                    if (this.cells[row + sx] === 0) {
                        this.cells[row + sx] = this.activeColor;
                        this.shades[row + sx] = ((sx * 13 + sy * 7 + this.pieces * 5) & 3);
                    }
                }
            }
        }
        this.pieces++;
        this.settleFrames = 0;
        this.callbacks.onLock?.();
        this.checkLeftToRightClear();
        this.spawn();
    }

    private hasSandAboveDanger(): boolean {
        for (let y = 0; y < DANGER_ROW; y++) {
            const row = y * SAND_WIDTH;
            for (let x = 0; x < SAND_WIDTH; x++) {
                if (this.cells[row + x] !== 0) return true;
            }
        }
        return false;
    }

    private spawn(): void {
        this.holdUsed = false;
        this.placeAtSpawn(this.bag.next(), this.takeColor());
    }

    private placeAtSpawn(id: PieceId, color: SandColorId): void {
        this.active = id;
        this.activeColor = color;
        this.rot = 0;
        this.x = 3;
        this.grainY = 0;
        this.y = 0;
        this.lockTimer = 0;
        this.gravityAcc = 0;
        if (!this.fits(this.active, this.x, this.grainY, this.rot)) {
            this.dead = true;
            this.finished = true;
            this.callbacks.onFinish?.();
        }
        this.onGround = !this.fits(this.active, this.x, this.grainY + 1, this.rot);
    }
}

export class SandRenderer {
    private offscreen: HTMLCanvasElement;
    private offCtx: CanvasRenderingContext2D;
    private imageData: ImageData;

    constructor(private readonly canvas: HTMLCanvasElement) {
        this.offscreen = document.createElement('canvas');
        this.offscreen.width = SAND_WIDTH;
        this.offscreen.height = SAND_HEIGHT;
        this.offCtx = this.offscreen.getContext('2d')!;
        this.imageData = this.offCtx.createImageData(SAND_WIDTH, SAND_HEIGHT);
    }

    render(engine: SandEngine, settings: Settings): void {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const padLeft = 18;
        const boardW = 300;
        const boardH = 600;
        const logicalW = padLeft + boardW;
        const logicalH = boardH;
        if (this.canvas.width !== Math.round(logicalW * dpr) || this.canvas.height !== Math.round(logicalH * dpr)) {
            this.canvas.width = Math.round(logicalW * dpr);
            this.canvas.height = Math.round(logicalH * dpr);
            this.canvas.style.width = `${logicalW}px`;
            this.canvas.style.height = `${logicalH}px`;
        }
        const ctx = this.canvas.getContext('2d');
        if (!ctx) return;

        // Render settled sand grains into offscreen ImageData buffer (ultra-fast!).
        const data = this.imageData.data;
        const flashPulse = Math.floor(performance.now() / 45) % 2 === 0;
        for (let i = 0; i < SAND_WIDTH * SAND_HEIGHT; i++) {
            const p = i * 4;
            const val = engine.cells[i]!;
            if (val === 0) {
                data[p] = 22;
                data[p + 1] = 24;
                data[p + 2] = 30;
                data[p + 3] = 255;
            } else if (engine.clearing[i] !== 0) {
                data[p] = flashPulse ? 245 : 214;
                data[p + 1] = flashPulse ? 255 : 248;
                data[p + 2] = flashPulse ? 225 : 129;
                data[p + 3] = 255;
            } else {
                const rgb = SAND_RGB[val as SandColorId][engine.shades[i]! & 3]!;
                data[p] = rgb[0];
                data[p + 1] = rgb[1];
                data[p + 2] = rgb[2];
                data[p + 3] = 255;
            }
        }
        this.offCtx.putImageData(this.imageData, 0, 0);

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, logicalW, logicalH);

        // Left decorative indicator bar for visual alignment with regular board
        ctx.fillStyle = '#111318';
        ctx.beginPath();
        ctx.roundRect(0, 0, 10, logicalH, 5);
        ctx.fill();

        ctx.translate(padLeft, 0);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(0, 0, boardW, boardH, 8);
        ctx.clip();

        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this.offscreen, 0, 0, boardW, boardH);

        // Subtle danger line near top
        const dangerY = (DANGER_ROW / SAND_HEIGHT) * boardH;
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 138, 128, 0.35)';
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, dangerY);
        ctx.lineTo(boardW, dangerY);
        ctx.stroke();
        ctx.restore();

        // Subtle optional grid
        if (settings.grid) {
            ctx.strokeStyle = 'rgba(167, 173, 188, 0.06)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let x = 1; x < 10; x++) {
                ctx.moveTo(x * 30 + 0.5, 0);
                ctx.lineTo(x * 30 + 0.5, boardH);
            }
            for (let y = 1; y < 20; y++) {
                ctx.moveTo(0, y * 30 + 0.5);
                ctx.lineTo(boardW, y * 30 + 0.5);
            }
            ctx.stroke();
        }

        const scaleX = boardW / SAND_WIDTH;
        const scaleY = boardH / SAND_HEIGHT;
        const color = SAND_HEX[engine.activeColor];

        // Ghost outline
        if (!engine.dead && settings.ghost) {
            const gy = engine.ghostGrainY();
            ctx.save();
            ctx.strokeStyle = color;
            ctx.globalAlpha = 0.42;
            ctx.lineWidth = 1.6;
            for (const [dx, dy] of SHAPES[PIECE_BY_ID[engine.active]][engine.rot]!) {
                const px = (engine.x + dx) * SAND_SCALE * scaleX;
                const py = (gy + dy * SAND_SCALE) * scaleY;
                ctx.beginPath();
                ctx.roundRect(px + 2, py + 2, 30 - 4, 30 - 4, 4);
                ctx.stroke();
            }
            ctx.restore();
        }

        // Active falling piece (drawn with subtle sandy block texture)
        if (!engine.dead) {
            const shades = SAND_PALETTE[engine.activeColor];
            for (const [dx, dy] of SHAPES[PIECE_BY_ID[engine.active]][engine.rot]!) {
                const px = (engine.x + dx) * SAND_SCALE * scaleX;
                const py = (engine.currentGrainY + dy * SAND_SCALE) * scaleY;
                ctx.fillStyle = shades[1];
                ctx.fillRect(px, py, 30, 30);
                for (let sy = 0; sy < SAND_SCALE; sy++) {
                    for (let sx = 0; sx < SAND_SCALE; sx++) {
                        ctx.fillStyle = shades[(sx * 5 + sy * 3) & 3]!;
                        ctx.fillRect(px + sx * scaleX, py + sy * scaleY, Math.ceil(scaleX), Math.ceil(scaleY));
                    }
                }
            }
        }

        if (engine.dead) {
            ctx.fillStyle = 'rgba(20, 21, 26, 0.58)';
            ctx.fillRect(0, 0, boardW, boardH);
        }
        ctx.restore();

        // Crisp well border
        ctx.strokeStyle = '#373b46';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(0, 0, boardW, boardH, 8);
        ctx.stroke();
        ctx.restore();
    }
}

export function drawMiniSandPiece(canvas: HTMLCanvasElement, item: { id: PieceId; color: SandColorId } | null, dim = false): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = 96;
    const h = 58;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    if (!item) { ctx.restore(); return; }
    const shape = SHAPES[PIECE_BY_ID[item.id]][0];
    let minX = 4, maxX = 0, minY = 4, maxY = 0;
    for (const [x, y] of shape) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    const cell = 19;
    const ox = (w - (maxX - minX + 1) * cell) / 2;
    const oy = (h - (maxY - minY + 1) * cell) / 2;
    const shades = SAND_PALETTE[item.color];
    ctx.globalAlpha = dim ? 0.35 : 1;
    for (const [x, y] of shape) {
        const bx = ox + (x - minX) * cell;
        const by = oy + (y - minY) * cell;
        ctx.fillStyle = shades[1];
        ctx.beginPath();
        ctx.roundRect(bx + 1, by + 1, cell - 2, cell - 2, 3);
        ctx.fill();
        ctx.fillStyle = shades[2];
        ctx.fillRect(bx + 3, by + 2, cell - 6, 3);
    }
    ctx.restore();
}
