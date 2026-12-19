import { BUFFER_HEIGHT, PIECE_BY_ID, PIECE_COLORS, PIECE_GLOW, VISIBLE_HEIGHT, WIDTH } from './types.js';
import { SHAPES } from './engine.js';
import type { TetrisEngine } from './engine.js';
import type { CellValue, PieceId, PlayerView, Settings } from './types.js';

type Particle = {
    x: number; y: number; vx: number; vy: number; life: number; maxLife: number; color: string; size: number;
};

type Beam = {
    x: number; topY: number; bottomY: number; width: number; life: number; maxLife: number; color: string;
};

export class BoardRenderer {
    private particles: Particle[] = [];
    private beams: Beam[] = [];
    private flashRows: { row: number; life: number; maxLife: number }[] = [];
    private shakeX = 0;
    private shakeY = 0;
    private shakePower = 0;

    constructor(private readonly canvas: HTMLCanvasElement) {}

    addShake(power: number): void {
        this.shakePower = Math.min(10, Math.max(this.shakePower, power));
    }

    addDropBeam(x: number, fromY: number, toY: number, id: PieceId): void {
        const visibleFrom = Math.max(0, fromY - BUFFER_HEIGHT);
        const visibleTo = Math.max(0, toY - BUFFER_HEIGHT);
        if (visibleTo <= visibleFrom) return;
        this.beams.push({
            x, topY: visibleFrom, bottomY: visibleTo + 1.5, width: 3,
            life: 160, maxLife: 160, color: PIECE_COLORS[id],
        });
    }

    addLineClear(rows: number[], color = '#d6f881', particlesEnabled = true): void {
        for (const r of rows) {
            const vis = r - BUFFER_HEIGHT;
            if (vis < 0 || vis >= VISIBLE_HEIGHT) continue;
            this.flashRows.push({ row: vis, life: 200, maxLife: 200 });
            if (particlesEnabled) {
                for (let i = 0; i < 14; i++) {
                    const angle = (Math.random() - 0.5) * Math.PI * 1.4;
                    const speed = 1.8 + Math.random() * 4.2;
                    this.particles.push({
                        x: Math.random() * WIDTH,
                        y: vis + 0.5,
                        vx: Math.cos(angle) * speed * (Math.random() < 0.5 ? 1 : -1),
                        vy: -Math.abs(Math.sin(angle)) * speed - 0.6,
                        life: 320 + Math.random() * 240,
                        maxLife: 560,
                        color,
                        size: 2.5 + Math.random() * 2.5,
                    });
                }
            }
        }
    }

    render(engine: TetrisEngine, settings: Settings, dtMs: number): void {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cell = 30;
        const padLeft = 18; // room for garbage meter
        const logicalW = padLeft + WIDTH * cell;
        const logicalH = VISIBLE_HEIGHT * cell;
        if (this.canvas.width !== Math.round(logicalW * dpr) || this.canvas.height !== Math.round(logicalH * dpr)) {
            this.canvas.width = Math.round(logicalW * dpr);
            this.canvas.height = Math.round(logicalH * dpr);
            this.canvas.style.width = `${logicalW}px`;
            this.canvas.style.height = `${logicalH}px`;
        }
        const ctx = this.canvas.getContext('2d');
        if (!ctx) return;

        // Update FX
        if (this.shakePower > 0.1 && settings.shake) {
            this.shakeX = (Math.random() - 0.5) * 2 * this.shakePower;
            this.shakeY = (Math.random() - 0.5) * 2 * this.shakePower;
            this.shakePower *= Math.pow(0.84, dtMs / 16.6);
        } else {
            this.shakeX = 0;
            this.shakeY = 0;
            this.shakePower = 0;
        }
        this.beams = this.beams.filter(b => { b.life -= dtMs; return b.life > 0; });
        this.flashRows = this.flashRows.filter(f => { f.life -= dtMs; return f.life > 0; });
        this.particles = this.particles.filter(p => {
            p.life -= dtMs;
            p.x += p.vx * (dtMs / 100);
            p.y += p.vy * (dtMs / 100);
            p.vy += 0.9 * (dtMs / 100);
            return p.life > 0;
        });

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, logicalW, logicalH);

        // Garbage meter gauge on the left
        ctx.fillStyle = '#111318';
        ctx.beginPath();
        ctx.roundRect(0, 0, 10, logicalH, 5);
        ctx.fill();
        if (engine.pendingGarbage > 0) {
            const frac = Math.min(1, engine.pendingGarbage / VISIBLE_HEIGHT);
            const h = Math.max(8, frac * logicalH);
            const grad = ctx.createLinearGradient(0, logicalH - h, 0, logicalH);
            grad.addColorStop(0, '#ff8a80');
            grad.addColorStop(1, '#ffcd91');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.roundRect(1, logicalH - h + 1, 8, h - 2, 4);
            ctx.fill();
        }

        ctx.translate(padLeft + this.shakeX, this.shakeY);

        // Well background
        ctx.fillStyle = '#16181e';
        ctx.beginPath();
        ctx.roundRect(0, 0, WIDTH * cell, logicalH, 8);
        ctx.fill();
        ctx.strokeStyle = '#373b46';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Grid lines
        if (settings.grid) {
            ctx.strokeStyle = 'rgba(167, 173, 188, 0.08)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let x = 1; x < WIDTH; x++) {
                ctx.moveTo(x * cell + 0.5, 0);
                ctx.lineTo(x * cell + 0.5, logicalH);
            }
            for (let y = 1; y < VISIBLE_HEIGHT; y++) {
                ctx.moveTo(0, y * cell + 0.5);
                ctx.lineTo(WIDTH * cell, y * cell + 0.5);
            }
            ctx.stroke();
        }

        // Hard drop trails
        for (const beam of this.beams) {
            const alpha = (beam.life / beam.maxLife) * 0.22;
            const grad = ctx.createLinearGradient(0, beam.topY * cell, 0, beam.bottomY * cell);
            grad.addColorStop(0, 'transparent');
            grad.addColorStop(1, beam.color);
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.fillStyle = grad;
            ctx.fillRect(beam.x * cell + 4, beam.topY * cell, Math.min(WIDTH - beam.x, beam.width) * cell - 8, (beam.bottomY - beam.topY) * cell);
            ctx.restore();
        }

        // Locked cells
        for (let vy = 0; vy < VISIBLE_HEIGHT; vy++) {
            const row = engine.grid[BUFFER_HEIGHT + vy]!;
            for (let x = 0; x < WIDTH; x++) {
                const value = row[x]!;
                if (value !== 0) drawBlock(ctx, x * cell, vy * cell, cell, value, 1);
            }
        }

        // Ghost piece
        if (!engine.dead && settings.ghost) {
            const gy = engine.ghostY();
            ctx.save();
            ctx.strokeStyle = PIECE_COLORS[engine.active];
            ctx.lineWidth = 1.6;
            ctx.globalAlpha = 0.42;
            for (const [dx, dy] of SHAPES[PIECE_BY_ID[engine.active]][engine.rot]!) {
                const px = engine.x + dx;
                const py = gy + dy - BUFFER_HEIGHT;
                if (py < 0) continue;
                ctx.beginPath();
                ctx.roundRect(px * cell + 2.5, py * cell + 2.5, cell - 5, cell - 5, 4);
                ctx.stroke();
            }
            ctx.restore();
        }

        // Active piece
        if (!engine.dead) {
            for (const [px, by] of engine.activeCells()) {
                const py = by - BUFFER_HEIGHT;
                if (py < -1) continue;
                const a = engine.finished ? 0.72 : 1;
                drawBlock(ctx, px * cell, py * cell, cell, engine.active, a);
            }
        }

        // Line clear flashes
        for (const flash of this.flashRows) {
            ctx.save();
            ctx.globalAlpha = (flash.life / flash.maxLife) * 0.75;
            ctx.fillStyle = '#d6f881';
            ctx.fillRect(0, flash.row * cell, WIDTH * cell, cell);
            ctx.restore();
        }

        // Particles
        for (const p of this.particles) {
            ctx.save();
            ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x * cell, p.y * cell, p.size, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        // KO overlay tint
        if (engine.dead) {
            ctx.fillStyle = 'rgba(20, 21, 26, 0.58)';
            ctx.fillRect(0, 0, WIDTH * cell, logicalH);
        }

        ctx.restore();
    }
}

export function drawMiniPiece(canvas: HTMLCanvasElement, id: PieceId | null, dim = false): void {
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
    if (!id) { ctx.restore(); return; }
    const shape = SHAPES[PIECE_BY_ID[id]][0];
    let minX = 4, maxX = 0, minY = 4, maxY = 0;
    for (const [x, y] of shape) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    const cell = 19;
    const pw = (maxX - minX + 1) * cell;
    const ph = (maxY - minY + 1) * cell;
    const ox = (w - pw) / 2;
    const oy = (h - ph) / 2;
    for (const [x, y] of shape) {
        drawBlock(ctx, ox + (x - minX) * cell, oy + (y - minY) * cell, cell, id, dim ? 0.35 : 1);
    }
    ctx.restore();
}

const previewImages = new WeakMap<HTMLCanvasElement, { src: string; img: HTMLImageElement }>();

export function drawOpponentBoard(canvas: HTMLCanvasElement, player: PlayerView): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cell = 11;
    const padLeft = 8;
    const w = padLeft + WIDTH * cell;
    const h = VISIBLE_HEIGHT * cell;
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

    // Mini garbage bar
    ctx.fillStyle = '#111318';
    ctx.fillRect(0, 0, 4, h);
    if (player.garbage > 0) {
        const gh = Math.min(h, (player.garbage / VISIBLE_HEIGHT) * h);
        ctx.fillStyle = '#ff8a80';
        ctx.fillRect(0, h - gh, 4, gh);
    }

    ctx.translate(padLeft, 0);
    ctx.fillStyle = '#16181e';
    ctx.beginPath();
    ctx.roundRect(0, 0, WIDTH * cell, h, 4);
    ctx.fill();
    ctx.strokeStyle = player.alive ? '#373b46' : '#5e3535';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (player.preview) {
        let entry = previewImages.get(canvas);
        if (!entry) {
            entry = { src: '', img: new Image() };
            previewImages.set(canvas, entry);
        }
        if (entry.src !== player.preview) {
            entry.src = player.preview;
            entry.img.src = player.preview;
        }
        if (entry.img.complete && entry.img.naturalWidth > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(1, 1, WIDTH * cell - 2, h - 2, 3);
            ctx.clip();
            ctx.drawImage(entry.img, 0, 0, WIDTH * cell, h);
            ctx.restore();
        }
        if (!player.alive) {
            ctx.fillStyle = 'rgba(20, 21, 26, 0.72)';
            ctx.fillRect(0, 0, WIDTH * cell, h);
            ctx.fillStyle = '#ff8a80';
            ctx.font = 'bold 16px Inter, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('KO', (WIDTH * cell) / 2, h / 2 + 5);
        }
        ctx.restore();
        return;
    }

    const board = player.board;
    if (board && board.length === 200) {
        for (let y = 0; y < VISIBLE_HEIGHT; y++) {
            for (let x = 0; x < WIDTH; x++) {
                const code = Number(board[y * WIDTH + x]) as CellValue;
                if (code >= 1 && code <= 8) {
                    drawBlock(ctx, x * cell, y * cell, cell, code, player.alive ? 1 : 0.45);
                }
            }
        }
    }
    if (player.alive && player.activeId >= 1 && player.activeId <= 7) {
        const id = player.activeId as PieceId;
        const rot = ((player.activeRot % 4) + 4) % 4;
        for (const [dx, dy] of SHAPES[PIECE_BY_ID[id]][rot]!) {
            const px = player.activeX + dx;
            const py = player.activeY + dy - BUFFER_HEIGHT;
            if (px >= 0 && px < WIDTH && py >= 0 && py < VISIBLE_HEIGHT) {
                drawBlock(ctx, px * cell, py * cell, cell, id, 0.92);
            }
        }
    }
    if (!player.alive) {
        ctx.fillStyle = 'rgba(20, 21, 26, 0.55)';
        ctx.fillRect(0, 0, WIDTH * cell, h);
    }
    ctx.restore();
}

function drawBlock(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, value: CellValue, alpha: number): void {
    const color = PIECE_COLORS[value];
    const bevel = PIECE_GLOW[value];
    const inset = size >= 18 ? 1.5 : 0.6;
    const radius = size >= 18 ? 4 : 2;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x + inset, y + inset, size - inset * 2, size - inset * 2, radius);
    ctx.fill();
    if (size >= 16) {
        // Subtle top highlight & bottom bevel
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x + inset + 2, y + inset + 1, size - inset * 2 - 4, Math.max(2, size * 0.14));
        ctx.fillStyle = bevel;
        ctx.globalAlpha = alpha * 0.45;
        ctx.fillRect(x + inset + 1, y + size - inset - Math.max(2, size * 0.14), size - inset * 2 - 2, Math.max(2, size * 0.14));
    }
    ctx.restore();
}
