package tetragrid.domain;

import java.util.List;

/**
 * Standard 7 tetrominoes with SRS+ shapes and kick tables (including 180-degree kicks like TETR.IO).
 * Coordinate system: +x right, +y down, rotation 0=spawn, 1=R (CW), 2=180, 3=L (CCW).
 */
public enum Piece {
    I(1, new int[][][]{
            {{0, 1}, {1, 1}, {2, 1}, {3, 1}},
            {{2, 0}, {2, 1}, {2, 2}, {2, 3}},
            {{0, 2}, {1, 2}, {2, 2}, {3, 2}},
            {{1, 0}, {1, 1}, {1, 2}, {1, 3}}
    }, 3, 0),
    O(2, new int[][][]{
            {{1, 0}, {2, 0}, {1, 1}, {2, 1}},
            {{1, 0}, {2, 0}, {1, 1}, {2, 1}},
            {{1, 0}, {2, 0}, {1, 1}, {2, 1}},
            {{1, 0}, {2, 0}, {1, 1}, {2, 1}}
    }, 3, 0),
    T(3, new int[][][]{
            {{1, 0}, {0, 1}, {1, 1}, {2, 1}},
            {{1, 0}, {1, 1}, {2, 1}, {1, 2}},
            {{0, 1}, {1, 1}, {2, 1}, {1, 2}},
            {{1, 0}, {0, 1}, {1, 1}, {1, 2}}
    }, 3, 0),
    S(4, new int[][][]{
            {{1, 0}, {2, 0}, {0, 1}, {1, 1}},
            {{1, 0}, {1, 1}, {2, 1}, {2, 2}},
            {{1, 1}, {2, 1}, {0, 2}, {1, 2}},
            {{0, 0}, {0, 1}, {1, 1}, {1, 2}}
    }, 3, 0),
    Z(5, new int[][][]{
            {{0, 0}, {1, 0}, {1, 1}, {2, 1}},
            {{2, 0}, {1, 1}, {2, 1}, {1, 2}},
            {{0, 1}, {1, 1}, {1, 2}, {2, 2}},
            {{1, 0}, {0, 1}, {1, 1}, {0, 2}}
    }, 3, 0),
    J(6, new int[][][]{
            {{0, 0}, {0, 1}, {1, 1}, {2, 1}},
            {{1, 0}, {2, 0}, {1, 1}, {1, 2}},
            {{0, 1}, {1, 1}, {2, 1}, {2, 2}},
            {{1, 0}, {1, 1}, {0, 2}, {1, 2}}
    }, 3, 0),
    L(7, new int[][][]{
            {{2, 0}, {0, 1}, {1, 1}, {2, 1}},
            {{1, 0}, {1, 1}, {1, 2}, {2, 2}},
            {{0, 1}, {1, 1}, {2, 1}, {0, 2}},
            {{0, 0}, {1, 0}, {1, 1}, {1, 2}}
    }, 3, 0);

    public static final int GARBAGE_ID = 8;
    public static final List<Piece> ALL = List.of(values());

    private final int id;
    private final int[][][] cells;
    private final int spawnX;
    private final int spawnY;

    // Kick offsets expressed in (dx, dy) with +y downward.
    private static final int[][][] JLSTZ_CW = {
            {{0, 0}, {-1, 0}, {-1, -1}, {0, 2}, {-1, 2}}, // 0 -> 1
            {{0, 0}, {1, 0}, {1, 1}, {0, -2}, {1, -2}},   // 1 -> 2
            {{0, 0}, {1, 0}, {1, -1}, {0, 2}, {1, 2}},    // 2 -> 3
            {{0, 0}, {-1, 0}, {-1, 1}, {0, -2}, {-1, -2}} // 3 -> 0
    };
    private static final int[][][] JLSTZ_CCW = {
            {{0, 0}, {1, 0}, {1, -1}, {0, 2}, {1, 2}},     // 0 -> 3
            {{0, 0}, {1, 0}, {1, 1}, {0, -2}, {1, -2}},    // 1 -> 0
            {{0, 0}, {-1, 0}, {-1, -1}, {0, 2}, {-1, 2}},  // 2 -> 1
            {{0, 0}, {-1, 0}, {-1, 1}, {0, -2}, {-1, -2}}  // 3 -> 2
    };
    private static final int[][][] I_CW = {
            {{0, 0}, {-2, 0}, {1, 0}, {-2, 1}, {1, -2}},  // 0 -> 1
            {{0, 0}, {-1, 0}, {2, 0}, {-1, -2}, {2, 1}},  // 1 -> 2
            {{0, 0}, {2, 0}, {-1, 0}, {2, -1}, {-1, 2}},  // 2 -> 3
            {{0, 0}, {1, 0}, {-2, 0}, {1, 2}, {-2, -1}}   // 3 -> 0
    };
    private static final int[][][] I_CCW = {
            {{0, 0}, {-1, 0}, {2, 0}, {-1, -2}, {2, 1}},  // 0 -> 3
            {{0, 0}, {2, 0}, {-1, 0}, {2, -1}, {-1, 2}},  // 1 -> 0
            {{0, 0}, {1, 0}, {-2, 0}, {1, 2}, {-2, -1}},  // 2 -> 1
            {{0, 0}, {-2, 0}, {1, 0}, {-2, 1}, {1, -2}}   // 3 -> 2
    };
    // SRS+ 180-degree kick table matching TETR.IO conventions (+y downward).
    private static final int[][][] KICKS_180 = {
            {{0, 0}, {0, -1}, {1, -1}, {-1, -1}, {1, 0}, {-1, 0}}, // 0 -> 2
            {{0, 0}, {1, 0}, {1, -2}, {1, -1}, {0, -2}, {0, -1}},  // 1 -> 3
            {{0, 0}, {0, 1}, {-1, 1}, {1, 1}, {-1, 0}, {1, 0}},    // 2 -> 0
            {{0, 0}, {-1, 0}, {-1, -2}, {-1, -1}, {0, -2}, {0, -1}} // 3 -> 1
    };

    Piece(int id, int[][][] cells, int spawnX, int spawnY) {
        this.id = id;
        this.cells = cells;
        this.spawnX = spawnX;
        this.spawnY = spawnY;
    }

    public int id() { return id; }
    public int spawnX() { return spawnX; }
    public int spawnY() { return spawnY; }
    public int[][] cells(int rotation) { return cells[Math.floorMod(rotation, 4)]; }

    public int[][] kicks(int from, int delta) {
        if (this == O) return new int[][]{{0, 0}};
        int state = Math.floorMod(from, 4);
        int normalized = Math.floorMod(delta, 4);
        if (normalized == 2) return KICKS_180[state];
        if (this == I) return normalized == 1 ? I_CW[state] : I_CCW[state];
        return normalized == 1 ? JLSTZ_CW[state] : JLSTZ_CCW[state];
    }

    public static Piece fromId(int id) {
        for (Piece piece : values()) {
            if (piece.id == id) return piece;
        }
        throw new IllegalArgumentException("Unknown piece id: " + id);
    }
}
