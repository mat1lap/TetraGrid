import type { BindAction, Settings } from './types.js';

const KEY = 'tetragrid:settings';

export const PRESET_GUIDELINE: Record<BindAction, string[]> = {
    moveLeft: ['ArrowLeft'],
    moveRight: ['ArrowRight'],
    softDrop: ['ArrowDown'],
    hardDrop: ['Space'],
    rotateCW: ['ArrowUp', 'KeyX'],
    rotateCCW: ['KeyZ', 'ControlLeft'],
    rotate180: ['KeyA'],
    hold: ['ShiftLeft', 'KeyC'],
    retry: ['KeyR'],
};

export const PRESET_WASD: Record<BindAction, string[]> = {
    moveLeft: ['KeyA'],
    moveRight: ['KeyD'],
    softDrop: ['KeyS'],
    hardDrop: ['Space'],
    rotateCW: ['ArrowRight', 'KeyE'],
    rotateCCW: ['ArrowLeft', 'KeyQ'],
    rotate180: ['KeyW'],
    hold: ['ShiftLeft', 'KeyC'],
    retry: ['KeyR'],
};

export const ACTION_LABELS: Record<BindAction, string> = {
    moveLeft: 'Влево',
    moveRight: 'Вправо',
    softDrop: 'Мягкий сброс',
    hardDrop: 'Мгновенный сброс',
    rotateCW: 'Поворот по часовой',
    rotateCCW: 'Поворот против часовой',
    rotate180: 'Поворот 180°',
    hold: 'Удержать (Hold)',
    retry: 'Рестарт',
};

export function defaultSettings(): Settings {
    return {
        nick: 'Игрок' + Math.floor(100 + Math.random() * 899),
        das: 133,
        arr: 10,
        sdf: 10,
        dcd: 16,
        volume: 65,
        muted: false,
        ghost: true,
        grid: true,
        shake: true,
        particles: true,
        bindings: structuredClone(PRESET_GUIDELINE),
    };
}

export function loadSettings(): Settings {
    const base = defaultSettings();
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return base;
        const data = JSON.parse(raw) as Partial<Settings>;
        const clamp = (v: unknown, min: number, max: number, fb: number) =>
            typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fb;
        const nick = typeof data.nick === 'string' && data.nick.trim()
            ? data.nick.trim().slice(0, 20) : base.nick;
        const bindings = structuredClone(base.bindings);
        if (data.bindings && typeof data.bindings === 'object') {
            for (const action of Object.keys(bindings) as BindAction[]) {
                const entry = data.bindings[action];
                if (Array.isArray(entry) && entry.every(item => typeof item === 'string')) {
                    bindings[action] = entry.slice(0, 3);
                }
            }
        }
        return {
            nick,
            das: clamp(data.das, 0, 300, base.das),
            arr: clamp(data.arr, 0, 100, base.arr),
            sdf: data.sdf === 41 ? base.sdf : clamp(data.sdf, 2, 40, base.sdf),
            dcd: clamp(data.dcd, 0, 100, base.dcd),
            volume: clamp(data.volume, 0, 100, base.volume),
            muted: data.muted === true,
            ghost: data.ghost !== false,
            grid: data.grid !== false,
            shake: data.shake !== false,
            particles: data.particles !== false,
            bindings,
        };
    } catch {
        return base;
    }
}

export function saveSettings(settings: Settings): void {
    try {
        localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
        // Storage may be unavailable in restricted sessions.
    }
}

export function formatKey(code: string): string {
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    return ({
        ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
        Space: 'Space', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift',
        ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl',
    } as Record<string, string>)[code] ?? code;
}
