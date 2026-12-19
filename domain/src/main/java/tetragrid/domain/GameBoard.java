package tetragrid.domain;

import tetragrid.domain.AttackTable.ClearResult;
import tetragrid.domain.AttackTable.SpinType;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;

/**
 * Core 10x40 Tetris board with SRS+ wall kicks, T-Spin detection, garbage canceling, and top-out checks.
 * Rows 0..19 are hidden buffer rows, rows 20..39 are visible playfield rows.
 */
public final class GameBoard {
    public static final int WIDTH = 10;
    public static final int VISIBLE_HEIGHT = 20;
    public static final int BUFFER_HEIGHT = 20;
    public static final int HEIGHT = VISIBLE_HEIGHT + BUFFER_HEIGHT;

    private final int[][] grid = new int[HEIGHT][WIDTH];
    private final Rules rules;
    private final BagGenerator bag;
    private final Random garbageRandom;

    private Piece active;
    private int pieceX;
    private int pieceY;
    private int rotation;
    private Piece hold;
    private boolean holdUsed;
    private boolean lastActionRotate;
    private boolean lastKickWasLarge;
    private int lastGarbageHole = -1;

    private int combo;
    private int lines;
    private int score;
    private int pieces;
    private int pendingGarbage;
    private boolean dead;

    public GameBoard(long seed, Rules rules) {
        this.rules = rules.validated();
        this.bag = new BagGenerator(seed);
        this.garbageRandom = new Random(seed ^ 0x9E3779B97F4A7C15L);
        spawn();
    }

    public Piece active() { return active; }
    public int pieceX() { return pieceX; }
    public int pieceY() { return pieceY; }
    public int rotation() { return rotation; }
    public Piece hold() { return hold; }
    public int combo() { return combo; }
    public int lines() { return lines; }
    public int score() { return score; }
    public int pieces() { return pieces; }
    public int pendingGarbage() { return pendingGarbage; }
    public boolean isDead() { return dead; }
    public List<Piece> nextQueue(int count) { return bag.peek(count); }

    public int cell(int x, int y) {
        if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return -1;
        return grid[y][x];
    }

    public boolean move(int dx, int dy) {
        if (dead || !fits(active, pieceX + dx, pieceY + dy, rotation)) return false;
        pieceX += dx;
        pieceY += dy;
        lastActionRotate = false;
        lastKickWasLarge = false;
        return true;
    }

    public boolean rotate(int delta) {
        if (dead) return false;
        if (Math.floorMod(delta, 4) == 2 && !rules.allow180()) return false;
        int nextRot = Math.floorMod(rotation + delta, 4);
        int[][] kicks = active.kicks(rotation, delta);
        for (int i = 0; i < kicks.length; i++) {
            int kx = kicks[i][0];
            int ky = kicks[i][1];
            if (fits(active, pieceX + kx, pieceY + ky, nextRot)) {
                pieceX += kx;
                pieceY += ky;
                rotation = nextRot;
                lastActionRotate = true;
                lastKickWasLarge = (i == 4) || (Math.abs(kx) >= 1 && Math.abs(ky) >= 2);
                return true;
            }
        }
        return false;
    }

    public boolean doHold() {
        if (dead || !rules.allowHold() || holdUsed) return false;
        Piece previous = hold;
        hold = active;
        if (previous == null) {
            spawn();
        } else {
            placeAtSpawn(previous);
        }
        holdUsed = true;
        return true;
    }

    public int ghostY() {
        int y = pieceY;
        while (fits(active, pieceX, y + 1, rotation)) y++;
        return y;
    }

    public ClearResult hardDrop() {
        if (dead || !rules.allowHardDrop()) {
            return new ClearResult(0, SpinType.NONE, combo, false, 0, 0, "");
        }
        int dropped = ghostY() - pieceY;
        pieceY += dropped;
        score += dropped * 2;
        return lock();
    }

    public void enqueueGarbage(int linesToAdd) {
        if (linesToAdd > 0 && !dead) {
            pendingGarbage = Math.min(40, pendingGarbage + linesToAdd);
        }
    }

    public ClearResult lock() {
        if (dead) return new ClearResult(0, SpinType.NONE, combo, false, 0, 0, "");
        SpinType spin = detectSpin();
        boolean lockedAboveVisible = true;
        for (int[] block : active.cells(rotation)) {
            int x = pieceX + block[0];
            int y = pieceY + block[1];
            if (y >= BUFFER_HEIGHT) lockedAboveVisible = false;
            if (y >= 0 && y < HEIGHT && x >= 0 && x < WIDTH) {
                grid[y][x] = active.id();
            }
        }
        pieces++;
        int cleared = clearFullLines();
        boolean allClear = cleared > 0 && isEmpty();
        int level = 1 + lines / 10;
        ClearResult result = AttackTable.compute(
                cleared, spin, combo, allClear, level, rules.garbageMultiplier());
        combo = result.combo();
        lines += cleared;
        score += result.score();

        // Cancel incoming garbage first, send remainder.
        int send = result.attack();
        if (pendingGarbage > 0 && send > 0) {
            int canceled = Math.min(pendingGarbage, send);
            pendingGarbage -= canceled;
            send -= canceled;
        }
        if (cleared == 0 && pendingGarbage > 0) {
            int rise = Math.min(pendingGarbage, rules.garbageCap());
            pendingGarbage -= rise;
            insertGarbage(rise);
        }
        if (lockedAboveVisible && cleared == 0) {
            dead = true;
        } else {
            spawn();
        }
        return new ClearResult(
                result.lines(), result.spin(),
                result.combo(), result.allClear(), send, result.score(), result.label());
    }

    private SpinType detectSpin() {
        if (active != Piece.T || !lastActionRotate) return SpinType.NONE;
        int cx = pieceX + 1;
        int cy = pieceY + 1;
        boolean tl = occupied(cx - 1, cy - 1);
        boolean tr = occupied(cx + 1, cy - 1);
        boolean bl = occupied(cx - 1, cy + 1);
        boolean br = occupied(cx + 1, cy + 1);
        int corners = (tl ? 1 : 0) + (tr ? 1 : 0) + (bl ? 1 : 0) + (br ? 1 : 0);
        if (corners < 3) return SpinType.NONE;
        int front = switch (rotation) {
            case 0 -> (tl ? 1 : 0) + (tr ? 1 : 0);
            case 1 -> (tr ? 1 : 0) + (br ? 1 : 0);
            case 2 -> (bl ? 1 : 0) + (br ? 1 : 0);
            default -> (tl ? 1 : 0) + (bl ? 1 : 0);
        };
        if (front == 2 || lastKickWasLarge) return SpinType.FULL;
        return SpinType.MINI;
    }

    private boolean occupied(int x, int y) {
        return x < 0 || x >= WIDTH || y >= HEIGHT || (y >= 0 && grid[y][x] != 0);
    }

    private boolean fits(Piece piece, int x, int y, int rot) {
        for (int[] block : piece.cells(rot)) {
            int nx = x + block[0];
            int ny = y + block[1];
            if (nx < 0 || nx >= WIDTH || ny < 0 || ny >= HEIGHT) return false;
            if (grid[ny][nx] != 0) return false;
        }
        return true;
    }

    private int clearFullLines() {
        int write = HEIGHT - 1;
        int cleared = 0;
        for (int read = HEIGHT - 1; read >= 0; read--) {
            boolean full = true;
            for (int x = 0; x < WIDTH; x++) {
                if (grid[read][x] == 0) {
                    full = false;
                    break;
                }
            }
            if (full) {
                cleared++;
            } else {
                if (write != read) System.arraycopy(grid[read], 0, grid[write], 0, WIDTH);
                write--;
            }
        }
        while (write >= 0) Arrays.fill(grid[write--], 0);
        return cleared;
    }

    private void insertGarbage(int count) {
        if (count <= 0) return;
        int hole = garbageRandom.nextInt(WIDTH);
        if (hole == lastGarbageHole) hole = (hole + 1 + garbageRandom.nextInt(WIDTH - 1)) % WIDTH;
        lastGarbageHole = hole;
        for (int i = 0; i < count; i++) {
            for (int x = 0; x < WIDTH; x++) {
                if (grid[0][x] != 0) {
                    dead = true;
                }
            }
            for (int y = 0; y < HEIGHT - 1; y++) {
                System.arraycopy(grid[y + 1], 0, grid[y], 0, WIDTH);
            }
            Arrays.fill(grid[HEIGHT - 1], Piece.GARBAGE_ID);
            grid[HEIGHT - 1][lastGarbageHole] = 0;
        }
    }

    private boolean isEmpty() {
        for (int y = 0; y < HEIGHT; y++) {
            for (int x = 0; x < WIDTH; x++) {
                if (grid[y][x] != 0) return false;
            }
        }
        return true;
    }

    private void spawn() {
        placeAtSpawn(bag.next());
        holdUsed = false;
    }

    private void placeAtSpawn(Piece next) {
        this.active = next;
        this.rotation = 0;
        this.pieceX = next.spawnX();
        this.pieceY = BUFFER_HEIGHT - 2 + next.spawnY();
        this.lastActionRotate = false;
        this.lastKickWasLarge = false;
        if (!fits(active, pieceX, pieceY, rotation)) {
            if (fits(active, pieceX, pieceY - 1, rotation)) {
                pieceY--;
            } else {
                dead = true;
            }
        }
    }

    public List<String> visibleRows() {
        List<String> rows = new ArrayList<>(VISIBLE_HEIGHT);
        for (int y = BUFFER_HEIGHT; y < HEIGHT; y++) {
            StringBuilder row = new StringBuilder(WIDTH);
            for (int x = 0; x < WIDTH; x++) row.append(grid[y][x]);
            rows.add(row.toString());
        }
        return rows;
    }
}
