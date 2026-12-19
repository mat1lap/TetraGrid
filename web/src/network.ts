import type { ChatMessage, LeaderboardMode, PlayerView, RoomSnapshot, RoomSummary, Rules, ScoreEntry } from './types.js';

export async function api<T>(url: string, body?: unknown): Promise<T> {
    const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
    });
    if (!response.ok) {
        const problem = await response.json().catch(() => ({})) as { detail?: string };
        throw new Error(problem.detail ?? 'Сервер не смог обработать запрос.');
    }
    return await response.json() as T;
}

export const getLeaderboard = (mode: LeaderboardMode) =>
    api<ScoreEntry[]>(`/api/v1/leaderboards/${mode}`);

export const submitScore = (payload: {
    mode: LeaderboardMode;
    nick: string;
    timeMs: number;
    score: number;
    lines: number;
    pieces: number;
    pps: number;
    apm: number;
    maxCombo: number;
}) => api<ScoreEntry>('/api/v1/scores', payload);

export const listRooms = () => api<RoomSummary[]>('/api/v1/rooms');
export const createRoom = (name: string, rules: Rules) => api<RoomSummary>('/api/v1/rooms', { name, rules });

export type RoomCallbacks = {
    onWelcome: (playerId: string, spectator: boolean) => void;
    onSnapshot: (snapshot: RoomSnapshot) => void;
    onPlayerState: (player: PlayerView) => void;
    onChat: (message: ChatMessage) => void;
    onGarbage: (fromNick: string, lines: number) => void;
    onAttackFx: (fromId: string, toId: string, lines: number) => void;
    onError: (message: string) => void;
    onStatus: (connected: boolean) => void;
    onKicked: (message: string) => void;
};

export class RoomClient {
    private ws: WebSocket | undefined;
    private closed = false;
    private reconnectTimer: number | undefined;
    private pingTimer: number | undefined;

    constructor(
        readonly code: string,
        private readonly nick: string,
        private readonly spectator: boolean,
        private readonly callbacks: RoomCallbacks,
    ) {}

    connect(): void {
        if (this.closed) return;
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = `${protocol}//${location.host}/ws/rooms/${encodeURIComponent(this.code)}`;
        const ws = new WebSocket(url);
        this.ws = ws;
        ws.addEventListener('open', () => {
            this.send({ type: 'join', nick: this.nick, spectator: this.spectator });
            this.pingTimer = window.setInterval(() => this.send({ type: 'ping' }), 20_000);
        });
        ws.addEventListener('message', event => {
            try {
                const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
                switch (msg.type) {
                    case 'welcome':
                        this.callbacks.onStatus(true);
                        this.callbacks.onWelcome(String(msg.playerId), Boolean(msg.spectator));
                        break;
                    case 'snapshot':
                        this.callbacks.onSnapshot(msg as unknown as RoomSnapshot);
                        break;
                    case 'playerState':
                        this.callbacks.onPlayerState(msg.player as PlayerView);
                        break;
                    case 'chat':
                        this.callbacks.onChat(msg.message as ChatMessage);
                        break;
                    case 'garbage':
                        this.callbacks.onGarbage(String(msg.fromNick), Number(msg.lines));
                        break;
                    case 'attackFx':
                        this.callbacks.onAttackFx(String(msg.fromId), String(msg.toId), Number(msg.lines));
                        break;
                    case 'error':
                        if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL') {
                            this.close();
                            this.callbacks.onKicked(String(msg.message));
                        } else {
                            this.callbacks.onError(String(msg.message));
                        }
                        break;
                    case 'kicked':
                        this.closed = true;
                        this.callbacks.onKicked(String(msg.message));
                        break;
                }
            } catch { /* Ignore malformed frames. */ }
        });
        ws.addEventListener('close', () => {
            window.clearInterval(this.pingTimer);
            if (this.closed) return;
            this.callbacks.onStatus(false);
            this.reconnectTimer = window.setTimeout(() => this.connect(), 1800);
        });
        ws.addEventListener('error', () => {
            ws.close();
        });
    }

    send(payload: Record<string, unknown>): boolean {
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(payload));
            return true;
        }
        return false;
    }

    setSpectator(spectator: boolean): boolean { return this.send({ type: 'spectate', spectator }); }
    setRules(rules: Rules, name?: string): boolean {
        return this.send(name === undefined ? { type: 'rules', rules } : { type: 'rules', rules, name });
    }
    start(): boolean { return this.send({ type: 'start' }); }
    kick(playerId: string): boolean { return this.send({ type: 'kick', playerId }); }
    chat(text: string): boolean { return this.send({ type: 'chat', text }); }
    attack(lines: number): boolean { return this.send({ type: 'attack', lines }); }
    ko(): boolean { return this.send({ type: 'ko' }); }

    close(): void {
        this.closed = true;
        window.clearTimeout(this.reconnectTimer);
        window.clearInterval(this.pingTimer);
        this.ws?.close();
    }
}
