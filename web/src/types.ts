export type PieceKey = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';
export type PieceId = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type CellValue = 0 | PieceId | 8;
export type GameMode = 'SPRINT40' | 'BLITZ' | 'ZEN' | 'SAND' | 'BOT' | 'VERSUS';

export type RoomMode = 'VERSUS' | 'SAND';

export type LeaderboardMode = 'SPRINT40' | 'BLITZ' | 'SAND';

export type BotDifficulty = 'easy' | 'normal' | 'pro';
export type SpinType = 'NONE' | 'MINI' | 'FULL';

export const WIDTH = 10;
export const VISIBLE_HEIGHT = 20;
export const BUFFER_HEIGHT = 20;
export const HEIGHT = VISIBLE_HEIGHT + BUFFER_HEIGHT;
export const GARBAGE_ID = 8;

export const PIECE_KEYS: readonly PieceKey[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
export const PIECE_BY_ID: Record<PieceId, PieceKey> = {
    1: 'I', 2: 'O', 3: 'T', 4: 'S', 5: 'Z', 6: 'J', 7: 'L',
};

// Luminous piece colors for the dark game board.
export const PIECE_COLORS: Record<CellValue, string> = {
    0: 'transparent',
    1: '#7ce8f5', // I - crisp cyan
    2: '#f4df7a', // O - warm gold
    3: '#b6a7ef',
    4: '#d6f881',
    5: '#ff8a80', // Z - coral red
    6: '#7aa7ff', // J - cobalt blue
    7: '#ffcd91',
    8: '#596070', // Garbage - slate steel
};

export const PIECE_GLOW: Record<CellValue, string> = {
    0: 'transparent',
    1: '#2e8d9c',
    2: '#a68c2e',
    3: '#685aa6',
    4: '#7fa133',
    5: '#a84742',
    6: '#3f62ad',
    7: '#b07b41',
    8: '#363b47',
};

export type Rules = {
    firstTo: number;
    gravity: number;
    lockDelayMs: number;
    garbageMultiplier: number;
    garbageCap: number;
    allowHold: boolean;
    allow180: boolean;
    allowHardDrop: boolean;
    publicRoom: boolean;
    mode?: RoomMode;
};

export const DEFAULT_RULES: Rules = {
    firstTo: 3,
    gravity: 1.0,
    lockDelayMs: 500,
    garbageMultiplier: 1.0,
    garbageCap: 8,
    allowHold: true,
    allow180: true,
    allowHardDrop: true,
    publicRoom: true,
    mode: 'VERSUS',
};

export type ClearEvent = {
    lines: number;
    clearedRows: number[];
    spin: SpinType;
    combo: number;
    allClear: boolean;
    attackSent: number;
    attackCanceled: number;
    score: number;
    label: string;
};

export type ScoreEntry = {
    id: string;
    mode: LeaderboardMode;
    nick: string;
    timeMs: number;
    score: number;
    lines: number;
    pieces: number;
    pps: number;
    apm: number;
    maxCombo: number;
    createdAt: string;
};

export type RoomSummary = {
    code: string;
    name: string;
    state: 'LOBBY' | 'COUNTDOWN' | 'PLAYING' | 'FINISHED';
    players: number;
    spectators: number;
    rules: Rules;
    createdAt: number;
};

export type PlayerView = {
    id: string;
    nick: string;
    host: boolean;
    spectator: boolean;
    alive: boolean;
    wins: number;
    kos: number;
    lastAttackerId: string | null;
    pps: number;
    apm: number;
    lines: number;
    score: number;
    combo: number;
    garbage: number;
    board: string;
    activeId: number;
    activeX: number;
    activeY: number;
    activeRot: number;
    holdId: number;
    nextIds: number[];
    callout: string;
    preview?: string;
};

export type ChatMessage = {
    id: string;
    from: string;
    text: string;
    at: number;
    system: boolean;
};

export type RoomSnapshot = {
    type: 'snapshot';
    code: string;
    name: string;
    state: 'LOBBY' | 'COUNTDOWN' | 'PLAYING' | 'FINISHED';
    round: number;
    seed: number;
    countdownEndsAt: number;
    rules: Rules;
    players: PlayerView[];
    chat: ChatMessage[];
    lastWinnerId: string | null;
    lastWinnerNick: string | null;
    matchFinished: boolean;
    serverTime?: number;
};

export type BindAction =
    | 'moveLeft' | 'moveRight' | 'softDrop' | 'hardDrop'
    | 'rotateCW' | 'rotateCCW' | 'rotate180' | 'hold' | 'retry';

export type Settings = {
    nick: string;
    das: number;      // ms (default 133)
    arr: number;      // ms (0 = instant teleport, default 10)
    sdf: number;      // multiplier (2..40, default 10)
    dcd: number;      // ms (default 16)
    volume: number;   // 0..100
    muted: boolean;
    ghost: boolean;
    grid: boolean;
    shake: boolean;
    particles: boolean;
    bindings: Record<BindAction, string[]>;
};
