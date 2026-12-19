import { SoundEffects } from './audio.js';
import { TetrisBot } from './bot.js';
import { TetrisEngine } from './engine.js';
import { createRoom, getLeaderboard, listRooms, RoomClient, submitScore } from './network.js';
import { BoardRenderer, drawMiniPiece, drawOpponentBoard } from './renderer.js';
import { drawMiniSandPiece, SandEngine, SandRenderer } from './sand.js';
import { ACTION_LABELS, formatKey, loadSettings, PRESET_GUIDELINE, PRESET_WASD, saveSettings } from './settings.js';
import { DEFAULT_RULES, PIECE_COLORS } from './types.js';
import type { BindAction, BotDifficulty, GameMode, LeaderboardMode, PieceId, PlayerView, RoomMode, RoomSnapshot, RoomSummary, Rules } from './types.js';

type ViewName = 'home' | 'rooms' | 'leaderboard' | 'game';

function el<T extends HTMLElement>(id: string): T {
    const node = document.getElementById(id);
    if (!node) throw new Error(`Missing #${id}`);
    return node as T;
}

const MODE_TITLES: Record<GameMode, string> = {
    SPRINT40: '40L Спринт',
    BLITZ: 'Блиц · 2 мин',
    ZEN: 'Дзен',
    SAND: 'Тетрис-песок',
    BOT: 'Дуэль с ботом',
    VERSUS: 'Классика Versus',
};

const settings = loadSettings();
const sfx = new SoundEffects();
sfx.configure(settings.volume, settings.muted);

const boardCanvas = el<HTMLCanvasElement>('board-canvas');
const renderer = new BoardRenderer(boardCanvas);
const sandRenderer = new SandRenderer(boardCanvas);
const holdCanvas = el<HTMLCanvasElement>('hold-canvas');
const nextCanvases = Array.from(document.querySelectorAll<HTMLCanvasElement>('.next-canvas'));
const previewCanvas = document.createElement('canvas');
previewCanvas.width = 56;
previewCanvas.height = 112;
const previewCtx = previewCanvas.getContext('2d');

let currentView: ViewName = 'home';
let currentLbMode: LeaderboardMode = 'SPRINT40';
let leaderboardRequest = 0;
let activeMode: GameMode = 'SPRINT40';
let botDifficulty: BotDifficulty = 'normal';
let engine: TetrisEngine | undefined;
let sandEngine: SandEngine | undefined;
let bot: TetrisBot | undefined;
let botCanvas: HTMLCanvasElement | undefined;
let roomClient: RoomClient | undefined;
let roomSnapshot: RoomSnapshot | undefined;
let myPlayerId: string | undefined;
let amSpectator = false;
let editingRules = false;
let serverTimeOffsetMs = 0;
let lastCountdownNumber = 0;
let lastStatePush = 0;
let lastFrameTime = performance.now();
let toastTimer: number | undefined;
let listeningBind: { action: BindAction; button: HTMLButtonElement } | undefined;
let exitHoldTimer: number | undefined;
const EXIT_HOLD_MS = 3000;
const gameExit = el('game-exit-btn');

const heldActions = new Set<BindAction>();
let horizDir: -1 | 0 | 1 = 0;
let dasTimer = 0;
let arrTimer = 0;
let dcdTimer = 0;
const opponentCanvases = new Map<string, HTMLCanvasElement>();

const inRoom = (): boolean => Boolean(roomClient && roomSnapshot);

function showToast(message: string): void {
    const node = el('toast');
    node.textContent = message;
    node.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { node.hidden = true; }, 3200);
}

function setStatus(state: 'local' | 'online' | 'offline', text: string): void {
    el('status').dataset.state = state;
    el('status-text').textContent = text;
}

function updateNickBadge(): void {
    el('nick-label').textContent = settings.nick;
}

function updateKeyboardHint(): void {
    const fmt = (action: BindAction) => settings.bindings[action].map(formatKey).join(' / ') || '—';
    el('keyboard-hint').textContent =
        `${fmt('moveLeft')} ${fmt('moveRight')} — движение · ${fmt('rotateCCW')} / ${fmt('rotateCW')} — поворот · `
        + `${fmt('rotate180')} — 180° · ${fmt('softDrop')} — быстрее · ${fmt('hardDrop')} — сброс · `
        + `${fmt('hold')} — Hold · ${fmt('retry')} — рестарт`;
}

function formatTime(ms: number): string {
    const total = Math.max(0, Math.floor(ms));
    const min = Math.floor(total / 60000);
    const sec = Math.floor((total % 60000) / 1000);
    const hundredths = Math.floor((total % 1000) / 10);
    return `${min}:${String(sec).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function capturePreview(): string {
    if (!previewCtx) return '';
    previewCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    previewCtx.drawImage(boardCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
    return previewCanvas.toDataURL('image/jpeg', 0.6);
}

function switchView(view: ViewName): void {
    cancelHeldExit();
    currentView = view;
    for (const section of document.querySelectorAll<HTMLElement>('.view')) {
        section.hidden = section.id !== `view-${view}`;
    }
    for (const link of document.querySelectorAll<HTMLButtonElement>('.nav-link')) {
        link.classList.toggle('active', link.dataset.view === view);
    }
    if (view === 'home' || view === 'rooms') void refreshRooms();
    if (view === 'leaderboard') void refreshLeaderboard(currentLbMode);
    if (view !== 'game') {
        el('result-overlay').hidden = true;
        heldActions.clear();
        horizDir = 0;
    }
}

function leaveRoom(): void {
    cancelHeldExit();
    roomClient?.close();
    roomClient = undefined;
    roomSnapshot = undefined;
    myPlayerId = undefined;
    amSpectator = false;
    bot = undefined;
    botCanvas = undefined;
    opponentCanvases.clear();
    el('opponents-grid').replaceChildren();
    el('chat-messages').replaceChildren();
    el('chat-input').closest('.chat-panel')?.removeAttribute('hidden');
    el('room-lobby-bar').hidden = true;
    el('room-side').hidden = true;
    el('room-code-badge').hidden = true;
    el('room-invite-btn').hidden = true;
    el('room-rules-btn').hidden = true;
    el('countdown-overlay').hidden = true;
    el('game-retry-btn').hidden = false;
    setStatus('local', 'Локально');
    const url = new URL(location.href);
    url.searchParams.delete('room');
    history.replaceState(null, '', url);
}

function buildEngine(mode: GameMode, seed: number | bigint, rules: Rules, isRoom = false): TetrisEngine {
    const instance = new TetrisEngine(mode, seed, rules, {
        onMove: () => sfx.move(),
        onRotate: spin => sfx.rotate(spin),
        onHold: () => {
            sfx.hold();
            if (settings.dcd > 0) dcdTimer = settings.dcd;
        },
        onDrop: (hard, dist) => {
            if (hard && engine) {
                sfx.hardDrop();
                if (dist > 0) renderer.addDropBeam(engine.x, engine.y - dist, engine.y, engine.active);
                renderer.addShake(Math.min(5, 1.5 + dist * 0.22));
            }
        },
        onLock: event => {
            if (settings.dcd > 0) dcdTimer = settings.dcd;
            if (event.lines > 0) {
                sfx.clear(event.lines, event.combo, event.allClear);
                const color = event.allClear ? '#f4df7a' : event.spin !== 'NONE' ? '#b6a7ef' : event.lines === 4 ? '#d6f881' : PIECE_COLORS[engine?.active ?? 4];
                renderer.addLineClear(event.clearedRows, color, settings.particles);
                renderer.addShake(event.allClear ? 8 : event.lines === 4 || event.spin !== 'NONE' ? 5 : 2);
            } else {
                sfx.lock();
            }
        },
        onGarbage: lines => {
            sfx.garbage(lines);
            renderer.addShake(Math.min(6, 2 + lines * 0.6));
        },
        onAttack: lines => {
            if (inRoom() && roomSnapshot?.state === 'PLAYING') {
                roomClient?.attack(lines);
            } else if (activeMode === 'BOT' && bot && !bot.engine.dead) {
                bot.engine.enqueueGarbage(lines);
            }
        },
        onFinish: victory => {
            if (inRoom()) {
                if (!victory) {
                    sfx.ko();
                    roomClient?.ko();
                } else {
                    sfx.victory();
                }
                return;
            }
            if (activeMode === 'BOT') {
                if (victory) sfx.victory(); else sfx.ko();
                showBotResult(victory);
                return;
            }
            if (victory) sfx.victory(); else sfx.ko();
            showSoloResult(victory);
        },
    });
    instance.versus = isRoom || mode === 'VERSUS' || mode === 'BOT';
    return instance;
}

function buildSandEngine(seed: number | bigint, isRoom: boolean): SandEngine {
    return new SandEngine(seed, {
        onMove: () => sfx.move(),
        onRotate: () => sfx.rotate(false),
        onHold: () => sfx.hold(),
        onDrop: () => sfx.hardDrop(),
        onLock: () => sfx.lock(),
        onClear: (grains, combo) => sfx.clear(grains > 900 ? 4 : grains > 500 ? 3 : 2, combo, false),
        onFinish: () => {
            sfx.ko();
            if (isRoom) roomClient?.ko();
            else showSandResult();
        },
    });
}

function startSolo(mode: GameMode): void {
    leaveRoom();
    activeMode = mode;
    heldActions.clear();
    horizDir = 0;
    dasTimer = 0;
    arrTimer = 0;
    dcdTimer = 0;
    el('result-overlay').hidden = true;
    el('result-retry').hidden = false;
    el('countdown-overlay').hidden = true;
    el('game-retry-btn').hidden = false;
    el('room-side').hidden = true;
    el('game-title').textContent = MODE_TITLES[mode];
    el('game-context').textContent = mode === 'BOT' ? 'ОФЛАЙН · 1v1' : 'СОЛО';

    const seed = Date.now();
    if (mode === 'SAND') {
        engine = undefined;
        sandEngine = buildSandEngine(seed, false);
    } else if (mode === 'BOT') {
        sandEngine = undefined;
        engine = buildEngine('BOT', seed, DEFAULT_RULES);
        const botEngine = new TetrisEngine('BOT', seed ^ 0x424f54, DEFAULT_RULES, {
            onAttack: lines => {
                if (engine && !engine.dead) engine.enqueueGarbage(lines);
            },
            onFinish: victory => {
                if (!victory && engine && !engine.finished) {
                    engine.finished = true;
                    engine.victory = true;
                    sfx.victory();
                    showBotResult(true);
                }
            },
        });
        bot = new TetrisBot(botEngine, botDifficulty);
        setupBotPanel();
    } else {
        sandEngine = undefined;
        engine = buildEngine(mode, seed, DEFAULT_RULES);
    }
    updateKeyboardHint();
    switchView('game');
}

function setupBotPanel(): void {
    const grid = el('opponents-grid');
    const card = document.createElement('div');
    card.className = 'opp-card';
    const head = document.createElement('div');
    head.className = 'opp-head';
    const title = document.createElement('strong');
    const labels: Record<BotDifficulty, string> = { easy: 'Новичок', normal: 'Любитель', pro: 'Про' };
    title.textContent = `Бот (${labels[botDifficulty]})`;
    head.append(title);
    const canvas = document.createElement('canvas');
    botCanvas = canvas;
    const stats = document.createElement('span');
    stats.id = 'bot-stats';
    stats.className = 'opp-stats';
    stats.textContent = '0.0 PPS · 0 APM';
    card.append(head, canvas, stats);
    grid.replaceChildren(card);
    el('room-side').hidden = false;
    el('chat-messages').replaceChildren();
    el('chat-input').closest('.chat-panel')?.setAttribute('hidden', '');
}

async function submitLeaderboardIfValid(mode: LeaderboardMode, payload: {
    timeMs: number; score: number; lines: number; pieces: number; pps: number; apm: number; maxCombo: number;
}): Promise<void> {
    const feedback = el('result-feedback');
    try {
        await submitScore({ mode, nick: settings.nick, ...payload });
        feedback.textContent = 'Результат сохранён в таблицу рекордов!';
    } catch (err) {
        feedback.textContent = err instanceof Error ? err.message : 'Не удалось сохранить результат.';
    }
}

function showSoloResult(victory: boolean): void {
    if (!engine) return;
    el('result-overlay').hidden = false;
    el('result-kicker').textContent = victory ? 'ФИНИШ' : 'ПОРАЖЕНИЕ';
    el('result-title').textContent = activeMode === 'SPRINT40' ? formatTime(engine.elapsedMs) : engine.score.toLocaleString('ru');
    el('result-summary').textContent = `${engine.lines} линий · ${engine.pieces} фиг. · ${engine.pps.toFixed(2)} PPS · ${engine.apm.toFixed(0)} APM`;
    el('result-retry').hidden = false;
    el('result-feedback').textContent = '';
    if (victory && (activeMode === 'SPRINT40' || activeMode === 'BLITZ')) {
        void submitLeaderboardIfValid(activeMode, {
            timeMs: Math.round(engine.elapsedMs),
            score: engine.score,
            lines: engine.lines,
            pieces: engine.pieces,
            pps: Number(engine.pps.toFixed(2)),
            apm: Number(engine.apm.toFixed(1)),
            maxCombo: engine.maxCombo,
        });
    }
}

function showSandResult(): void {
    if (!sandEngine) return;
    el('result-overlay').hidden = false;
    el('result-kicker').textContent = 'ПЕРЕПОЛНЕНО';
    el('result-title').textContent = sandEngine.score.toLocaleString('ru');
    el('result-summary').textContent = `${sandEngine.virtualLines} мостов · ${sandEngine.pieces} фиг. · ${sandEngine.pps.toFixed(2)} PPS`;
    el('result-retry').hidden = false;
    el('result-feedback').textContent = '';
    if (sandEngine.score > 0) {
        void submitLeaderboardIfValid('SAND', {
            timeMs: Math.round(sandEngine.elapsedMs),
            score: sandEngine.score,
            lines: sandEngine.virtualLines,
            pieces: sandEngine.pieces,
            pps: Number(sandEngine.pps.toFixed(2)),
            apm: 0,
            maxCombo: sandEngine.maxCombo,
        });
    }
}

function showBotResult(victory: boolean): void {
    if (!engine) return;
    el('result-overlay').hidden = false;
    el('result-kicker').textContent = 'ДУЭЛЬ С БОТОМ';
    el('result-title').textContent = victory ? 'Победа!' : 'Поражение';
    el('result-summary').textContent = `${engine.lines} линий · ${engine.pps.toFixed(2)} PPS · ${engine.apm.toFixed(0)} APM`;
    el('result-feedback').textContent = 'Нажмите «Ещё раз», чтобы начать реванш.';
    el('result-retry').hidden = false;
}

function resetRoomEngines(mode: RoomMode, seed: number | bigint, rules: Rules): void {
    activeMode = mode;
    if (mode === 'SAND') {
        engine = undefined;
        sandEngine = buildSandEngine(seed, true);
    } else {
        sandEngine = undefined;
        engine = buildEngine('VERSUS', seed, rules, true);
    }
    heldActions.clear();
    horizDir = 0;
}

function joinRoom(code: string, spectator = false): void {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) {
        showToast('Код комнаты должен содержать 6 символов.');
        return;
    }
    leaveRoom();
    activeMode = 'VERSUS';
    resetRoomEngines('VERSUS', Date.now(), DEFAULT_RULES);
    el('chat-input').closest('.chat-panel')?.removeAttribute('hidden');
    el('game-context').textContent = 'ОНЛАЙН-КОМНАТА';
    el('game-title').textContent = `Комната ${normalized}`;
    el('room-code-badge').textContent = normalized;
    el('room-code-badge').hidden = false;
    el('room-invite-btn').hidden = false;
    el('room-lobby-bar').hidden = false;
    el('room-side').hidden = false;
    el('game-retry-btn').hidden = true;
    el('result-overlay').hidden = true;
    updateKeyboardHint();
    setStatus('offline', 'Подключаемся…');
    switchView('game');

    const url = new URL(location.href);
    url.searchParams.set('room', normalized);
    history.replaceState(null, '', url);

    roomClient = new RoomClient(normalized, settings.nick, spectator, {
        onWelcome: (playerId, isSpec) => {
            myPlayerId = playerId;
            amSpectator = isSpec;
            setStatus('online', `В комнате ${normalized}`);
        },
        onSnapshot: snapshot => applySnapshot(snapshot),
        onPlayerState: player => updateOpponentState(player),
        onChat: msg => appendChat(msg),
        onGarbage: (_from, lines) => {
            if (roomSnapshot?.state === 'PLAYING' && !amSpectator && engine && !engine.dead) {
                engine.enqueueGarbage(lines);
            }
        },
        onAttackFx: () => { /* Reserved for future attack FX. */ },
        onError: message => showToast(message),
        onStatus: connected => setStatus(connected ? 'online' : 'offline', connected ? `В комнате ${normalized}` : 'Переподключение…'),
        onKicked: message => {
            showToast(message);
            leaveRoom();
            switchView('rooms');
        },
    });
    roomClient.connect();
}

function applySnapshot(snapshot: RoomSnapshot): void {
    const prevState = roomSnapshot?.state;
    const prevRound = roomSnapshot?.round;
    const prevMode: RoomMode = roomSnapshot?.rules.mode ?? 'VERSUS';
    if (typeof snapshot.serverTime === 'number' && Number.isFinite(snapshot.serverTime)) {
        serverTimeOffsetMs = snapshot.serverTime - Date.now();
    }
    roomSnapshot = snapshot;
    const roomMode: RoomMode = snapshot.rules.mode ?? 'VERSUS';
    activeMode = roomMode;
    el('game-title').textContent = snapshot.name;
    el('game-context').textContent = `${MODE_TITLES[roomMode]} · FT ${snapshot.rules.firstTo} · РАУНД ${snapshot.round || 1}`;
    const me = snapshot.players.find(p => p.id === myPlayerId);
    const isHost = Boolean(me?.host);
    amSpectator = Boolean(me?.spectator);

    el('room-rules-btn').hidden = !isHost;
    const startButton = el<HTMLButtonElement>('start-match-btn');
    startButton.hidden = !isHost || snapshot.state === 'PLAYING' || snapshot.state === 'COUNTDOWN';
    startButton.textContent = snapshot.state === 'FINISHED' ? 'Новый матч' : 'Начать матч';
    el('lobby-wait-note').hidden = isHost || snapshot.state === 'PLAYING' || snapshot.state === 'COUNTDOWN';
    el('toggle-spectate-btn').textContent = amSpectator ? 'Играть' : 'Наблюдать';
    el('room-lobby-bar').hidden = snapshot.state === 'PLAYING' || snapshot.state === 'COUNTDOWN';

    renderLobbyPlayers(snapshot, isHost);
    renderChat(snapshot.chat);
    syncOpponentCards(snapshot.players);

    if (snapshot.state === 'COUNTDOWN' && (prevState !== 'COUNTDOWN' || prevRound !== snapshot.round)) {
        resetRoomEngines(roomMode, snapshot.seed || Date.now(), snapshot.rules);
        el('result-overlay').hidden = true;
        lastCountdownNumber = 0;
    } else if (snapshot.state === 'PLAYING' && prevState !== 'PLAYING') {
        sfx.countdown(true);
        el('countdown-overlay').hidden = true;
        if (!amSpectator) {
            if (roomMode === 'SAND') sandEngine?.startClock();
            else engine?.startClock();
        }
    } else if (snapshot.state === 'FINISHED' && prevState !== 'FINISHED') {
        el('countdown-overlay').hidden = true;
        el('result-overlay').hidden = false;
        el('result-kicker').textContent = 'МАТЧ ЗАВЕРШЁН';
        el('result-title').textContent = snapshot.lastWinnerNick ? `Победа: ${snapshot.lastWinnerNick}` : 'Конец матча';
        el('result-summary').textContent = snapshot.players
            .filter(p => !p.spectator)
            .sort((a, b) => b.wins - a.wins)
            .map(p => `${p.nick}: ${p.wins}`)
            .join(' · ');
        el('result-feedback').textContent = isHost ? 'Нажмите «Новый матч», чтобы сыграть снова.' : 'Ожидание ведущего…';
    } else if (snapshot.state === 'LOBBY') {
        el('countdown-overlay').hidden = true;
        el('result-overlay').hidden = true;
        if (prevMode !== roomMode || (!engine && !sandEngine)) {
            resetRoomEngines(roomMode, snapshot.seed || Date.now(), snapshot.rules);
        }
    }
    el('result-retry').hidden = true;
}

function renderLobbyPlayers(snapshot: RoomSnapshot, isHost: boolean): void {
    el('lobby-players').replaceChildren(...snapshot.players.map(p => {
        const pill = document.createElement('span');
        pill.className = 'player-pill';
        if (p.host) pill.classList.add('host');
        if (p.spectator) pill.classList.add('spectator');
        const label = document.createElement('span');
        label.textContent = `${p.nick}${p.wins > 0 ? ` (${p.wins})` : ''}${p.spectator ? ' · зритель' : ''}`;
        pill.append(label);
        if (isHost && p.id !== myPlayerId) {
            const kick = document.createElement('button');
            kick.type = 'button';
            kick.className = 'pill-kick';
            kick.textContent = '×';
            kick.title = 'Исключить';
            kick.addEventListener('click', () => roomClient?.kick(p.id));
            pill.append(kick);
        }
        return pill;
    }));
}

function syncOpponentCards(players: PlayerView[]): void {
    const others = players.filter(p => !p.spectator && p.id !== myPlayerId);
    const keepIds = new Set(others.map(p => p.id));
    for (const [id] of opponentCanvases) {
        if (!keepIds.has(id)) opponentCanvases.delete(id);
    }
    el('opponents-grid').replaceChildren(...others.map(p => {
        const card = document.createElement('div');
        card.className = 'opp-card';
        const head = document.createElement('div');
        head.className = 'opp-head';
        const title = document.createElement('strong');
        title.textContent = p.nick;
        const wins = document.createElement('span');
        wins.className = 'mono';
        wins.textContent = String(p.wins);
        head.append(title, wins);
        let canvas = opponentCanvases.get(p.id);
        if (!canvas) {
            canvas = document.createElement('canvas');
            opponentCanvases.set(p.id, canvas);
        }
        const stats = document.createElement('span');
        stats.id = `opp-stats-${p.id}`;
        stats.className = 'opp-stats';
        stats.textContent = p.alive ? `${p.pps.toFixed(1)} PPS · ${p.score}` : 'KO';
        card.append(head, canvas, stats);
        drawOpponentBoard(canvas, p);
        return card;
    }));
}

function updateOpponentState(player: PlayerView): void {
    if (!roomSnapshot) return;
    const idx = roomSnapshot.players.findIndex(p => p.id === player.id);
    if (idx >= 0) roomSnapshot.players[idx] = player;
    const canvas = opponentCanvases.get(player.id);
    if (canvas) drawOpponentBoard(canvas, player);
    const stats = document.getElementById(`opp-stats-${player.id}`);
    if (stats) stats.textContent = player.alive ? `${player.pps.toFixed(1)} PPS · ${player.score}` : 'KO';
}

function renderChat(messages: RoomSnapshot['chat']): void {
    const box = el('chat-messages');
    box.replaceChildren();
    for (const msg of messages) appendChat(msg);
}

function appendChat(msg: RoomSnapshot['chat'][number]): void {
    const box = el('chat-messages');
    const line = document.createElement('div');
    line.className = msg.system ? 'chat-line system' : 'chat-line';
    if (!msg.system) {
        const who = document.createElement('strong');
        who.textContent = msg.from + ':';
        line.append(who, msg.text);
    } else {
        line.textContent = msg.text;
    }
    box.append(line);
    box.scrollTop = box.scrollHeight;
}

function matchAction(code: string): BindAction | undefined {
    for (const [action, keys] of Object.entries(settings.bindings) as [BindAction, string[]][]) {
        if (keys.includes(code)) return action;
    }
    return undefined;
}

function canControlEngine(): boolean {
    if (currentView !== 'game') return false;
    if (inRoom() && (amSpectator || roomSnapshot?.state !== 'PLAYING')) return false;
    if (activeMode === 'SAND') return Boolean(sandEngine && !sandEngine.finished && !sandEngine.dead);
    return Boolean(engine && !engine.finished && !engine.dead);
}

function cancelHeldExit(): void {
    window.clearTimeout(exitHoldTimer);
    exitHoldTimer = undefined;
    gameExit.removeAttribute('data-holding');
}

function startHeldExit(): void {
    gameExit.setAttribute('data-holding', '');
    exitHoldTimer = window.setTimeout(() => {
        cancelHeldExit();
        if (currentView === 'game' && !document.hidden && !document.querySelector('dialog[open]')) exitGame();
    }, EXIT_HOLD_MS);
}

function pressAction(action: BindAction): void {
    if (!canControlEngine()) return;
    heldActions.add(action);
    if (activeMode === 'SAND' && sandEngine) {
        switch (action) {
            case 'moveLeft': sandEngine.startClock(); horizDir = -1; dasTimer = 0; arrTimer = 0; sandEngine.move(-1); break;
            case 'moveRight': sandEngine.startClock(); horizDir = 1; dasTimer = 0; arrTimer = 0; sandEngine.move(1); break;
            case 'rotateCW': sandEngine.rotate(1); break;
            case 'rotateCCW': sandEngine.rotate(-1); break;
            case 'rotate180': sandEngine.rotate(2); break;
            case 'hold': sandEngine.doHold(); break;
            case 'hardDrop': sandEngine.hardDrop(); break;
            case 'softDrop': sandEngine.startClock(); break;
        }
        return;
    }
    if (!engine) return;
    switch (action) {
        case 'moveLeft': engine.startClock(); horizDir = -1; dasTimer = 0; arrTimer = 0; engine.move(-1, 0); break;
        case 'moveRight': engine.startClock(); horizDir = 1; dasTimer = 0; arrTimer = 0; engine.move(1, 0); break;
        case 'rotateCW': engine.rotate(1); if (settings.dcd > 0) dcdTimer = settings.dcd; break;
        case 'rotateCCW': engine.rotate(-1); if (settings.dcd > 0) dcdTimer = settings.dcd; break;
        case 'rotate180': engine.rotate(2); if (settings.dcd > 0) dcdTimer = settings.dcd; break;
        case 'hold': engine.doHold(); break;
        case 'hardDrop': engine.hardDrop(); break;
        case 'softDrop': engine.startClock(); break;
    }
}

function releaseAction(action: BindAction): void {
    heldActions.delete(action);
    if (action === 'moveLeft' && horizDir === -1) {
        horizDir = heldActions.has('moveRight') ? 1 : 0;
        dasTimer = 0;
    } else if (action === 'moveRight' && horizDir === 1) {
        horizDir = heldActions.has('moveLeft') ? -1 : 0;
        dasTimer = 0;
    }
}

function updateHandling(dtMs: number): void {
    if (dcdTimer > 0) {
        dcdTimer = Math.max(0, dcdTimer - dtMs);
        return;
    }
    if (horizDir === 0) return;
    const active = activeMode === 'SAND' ? sandEngine : engine;
    if (!active) return;
    dasTimer += dtMs;
    if (dasTimer < settings.das) return;
    if (settings.arr === 0) {
        if (active instanceof SandEngine) active.moveToWall(horizDir);
        else active.moveToWall(horizDir);
        return;
    }
    arrTimer += dtMs;
    while (arrTimer >= settings.arr) {
        arrTimer -= settings.arr;
        if (active instanceof SandEngine) {
            if (!active.move(horizDir)) break;
        } else {
            if (!active.move(horizDir, 0)) break;
        }
    }
}

function renderHud(): void {
    if (!engine) return;
    el('stat-primary-label').textContent = activeMode === 'BLITZ' ? 'ОСТАЛОСЬ' : 'ВРЕМЯ';
    el('stat-primary').textContent = activeMode === 'BLITZ' ? formatTime(Math.max(0, 120_000 - engine.elapsedMs)) : formatTime(engine.elapsedMs);
    el('stat-lines-label').textContent = 'ЛИНИИ';
    el('stat-lines').textContent = activeMode === 'SPRINT40' ? `${engine.lines} / 40` : String(engine.lines);
    el('stat-pieces').textContent = String(engine.pieces);
    el('stat-pps').textContent = engine.pps.toFixed(2);
    el('stat-apm').textContent = engine.apm.toFixed(1);
    el('stat-kpp').textContent = engine.kpp.toFixed(2);
    el('stat-score').textContent = engine.score.toLocaleString('ru');
    el('board-callout').textContent = engine.callout;
    el('board-combo').textContent = engine.combo >= 2 ? `COMBO ×${engine.combo}` : '';
    drawMiniPiece(holdCanvas, engine.hold, engine.holdUsed);
    const queue = engine.nextQueue(5);
    nextCanvases.forEach((canvas, i) => drawMiniPiece(canvas, (queue[i] ?? null) as PieceId | null));
}

function renderSandHud(): void {
    if (!sandEngine) return;
    el('stat-primary-label').textContent = 'ВРЕМЯ';
    el('stat-primary').textContent = formatTime(sandEngine.elapsedMs);
    el('stat-lines-label').textContent = 'МОСТЫ';
    el('stat-lines').textContent = String(sandEngine.virtualLines);
    el('stat-pieces').textContent = String(sandEngine.pieces);
    el('stat-pps').textContent = sandEngine.pps.toFixed(2);
    el('stat-apm').textContent = '—';
    el('stat-kpp').textContent = sandEngine.kpp.toFixed(2);
    el('stat-score').textContent = sandEngine.score.toLocaleString('ru');
    el('board-callout').textContent = sandEngine.callout;
    el('board-combo').textContent = sandEngine.combo >= 2 ? `COMBO ×${sandEngine.combo}` : '';
    drawMiniSandPiece(holdCanvas, sandEngine.hold, sandEngine.holdUsed);
    const queue = sandEngine.nextQueue(5);
    nextCanvases.forEach((canvas, i) => drawMiniSandPiece(canvas, queue[i] ?? null));
}

function loop(now: number): void {
    const dtMs = Math.min(50, Math.max(0, now - lastFrameTime));
    lastFrameTime = now;

    if (currentView === 'game') {
        if (inRoom() && roomSnapshot?.state === 'COUNTDOWN') {
            const left = Math.max(0, roomSnapshot.countdownEndsAt - (Date.now() + serverTimeOffsetMs));
            const num = Math.ceil(left / 1000);
            const overlay = el('countdown-overlay');
            overlay.hidden = false;
            overlay.textContent = num > 0 ? String(num) : 'GO!';
            if (num > 0 && num !== lastCountdownNumber) {
                lastCountdownNumber = num;
                sfx.countdown(false);
            }
        }

        if (activeMode === 'SAND' && sandEngine) {
            if (canControlEngine()) {
                updateHandling(dtMs);
                sandEngine.tick(dtMs, heldActions.has('softDrop'), settings.sdf);
            }
            sandRenderer.render(sandEngine, settings);
            renderSandHud();
            if (inRoom() && !amSpectator && roomSnapshot?.state === 'PLAYING' && now - lastStatePush > 260) {
                lastStatePush = now;
                roomClient?.send({
                    type: 'state',
                    pps: Number(sandEngine.pps.toFixed(2)),
                    apm: 0,
                    lines: sandEngine.virtualLines,
                    score: sandEngine.score,
                    combo: sandEngine.combo,
                    garbage: 0,
                    callout: sandEngine.callout,
                    preview: capturePreview(),
                });
            }
        } else if (engine) {
            if (canControlEngine()) {
                updateHandling(dtMs);
                engine.tick(dtMs, heldActions.has('softDrop'), settings.sdf);
                if (activeMode === 'BOT' && bot && engine.started && !engine.finished) {
                    bot.tick(dtMs);
                }
            }
            renderer.render(engine, settings, dtMs);
            renderHud();
            if (activeMode === 'BOT' && bot && botCanvas) {
                drawOpponentBoard(botCanvas, {
                    id: 'bot', nick: 'Бот', host: false, spectator: false, alive: !bot.engine.dead,
                    wins: 0, kos: 0, lastAttackerId: null,
                    pps: bot.engine.pps, apm: bot.engine.apm, lines: bot.engine.lines, score: bot.engine.score,
                    combo: bot.engine.combo, garbage: bot.engine.pendingGarbage,
                    board: bot.engine.encodeBoard(), activeId: bot.engine.active, activeX: bot.engine.x,
                    activeY: bot.engine.y, activeRot: bot.engine.rot, holdId: bot.engine.hold ?? 0, nextIds: [], callout: '',
                });
                const stats = document.getElementById('bot-stats');
                if (stats) stats.textContent = bot.engine.dead ? 'KO' : `${bot.engine.pps.toFixed(1)} PPS · ${bot.engine.apm.toFixed(0)} APM`;
            }
            if (inRoom() && !amSpectator && roomSnapshot?.state === 'PLAYING' && now - lastStatePush > 80) {
                lastStatePush = now;
                roomClient?.send({
                    type: 'state',
                    board: engine.encodeBoard(),
                    activeId: engine.active,
                    activeX: engine.x,
                    activeY: engine.y,
                    activeRot: engine.rot,
                    holdId: engine.hold ?? 0,
                    nextIds: engine.nextQueue(5),
                    pps: Number(engine.pps.toFixed(2)),
                    apm: Number(engine.apm.toFixed(1)),
                    lines: engine.lines,
                    score: engine.score,
                    combo: engine.combo,
                    garbage: engine.pendingGarbage,
                    callout: engine.callout,
                });
            }
        }
    }
    requestAnimationFrame(loop);
}

async function refreshRooms(): Promise<void> {
    try {
        const rooms = await listRooms();
        renderRoomList(el('home-rooms-list'), rooms.slice(0, 5));
        renderRoomList(el('rooms-list'), rooms);
    } catch {
        el('home-rooms-list').textContent = 'Не удалось загрузить список комнат.';
        el('rooms-list').textContent = 'Не удалось загрузить список комнат.';
    }
}

function renderRoomList(target: HTMLElement, rooms: RoomSummary[]): void {
    if (!rooms.length) {
        const empty = document.createElement('p');
        empty.className = 'room-empty';
        empty.textContent = 'Пока нет открытых комнат. Создайте первую!';
        target.replaceChildren(empty);
        return;
    }
    target.replaceChildren(...rooms.map(room => {
        const row = document.createElement('div');
        row.className = 'room-row';
        const info = document.createElement('div');
        info.className = 'room-row-info';
        const name = document.createElement('strong');
        name.textContent = room.name;
        const meta = document.createElement('span');
        meta.className = 'room-row-meta';
        const modeLabel = MODE_TITLES[room.rules.mode ?? 'VERSUS'];
        meta.textContent = `${room.code} · ${modeLabel} · ${room.players} игр. / ${room.spectators} зр. · FT ${room.rules.firstTo} · ${room.state === 'PLAYING' ? 'Идёт матч' : 'Лобби'}`;
        info.append(name, meta);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'button secondary compact';
        btn.textContent = room.state === 'PLAYING' ? 'Наблюдать' : 'Войти';
        btn.addEventListener('click', () => joinRoom(room.code, room.state === 'PLAYING'));
        row.append(info, btn);
        return row;
    }));
}

async function refreshLeaderboard(mode: LeaderboardMode): Promise<void> {
    currentLbMode = mode;
    el<HTMLSelectElement>('lb-mode-select').value = mode;
    el('lb-primary-col').textContent = mode === 'SPRINT40' ? 'Время' : 'Очки';
    const request = ++leaderboardRequest;
    const body = el('lb-body');
    try {
        const entries = await getLeaderboard(mode);
        if (request !== leaderboardRequest) return;
        if (!entries.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 8;
            td.textContent = 'Пока нет записей. Сыграйте первым!';
            tr.append(td);
            body.replaceChildren(tr);
            return;
        }
        const fmtDate = new Intl.DateTimeFormat('ru', { dateStyle: 'short' });
        body.replaceChildren(...entries.map((entry, index) => {
            const tr = document.createElement('tr');
            const cells = [
                String(index + 1),
                entry.nick,
                mode === 'SPRINT40' ? formatTime(entry.timeMs) : entry.score.toLocaleString('ru'),
                String(entry.lines),
                entry.pps.toFixed(2),
                entry.apm.toFixed(0),
                String(entry.maxCombo),
                fmtDate.format(new Date(entry.createdAt)),
            ];
            tr.append(...cells.map(text => {
                const td = document.createElement('td');
                td.textContent = text;
                return td;
            }));
            return tr;
        }));
    } catch {
        if (request !== leaderboardRequest) return;
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 8;
        td.textContent = 'Ошибка загрузки таблицы рекордов.';
        tr.append(td);
        body.replaceChildren(tr);
    }
}

function openRulesModal(editExisting: boolean): void {
    editingRules = editExisting;
    const rules = editExisting && roomSnapshot ? roomSnapshot.rules : DEFAULT_RULES;
    el('create-room-title').textContent = editExisting ? 'Настройки комнаты' : 'Создать комнату';
    el('create-room-submit').textContent = editExisting ? 'Сохранить настройки' : 'Создать';
    const nameInput = el<HTMLInputElement>('room-name-input');
    if (editExisting && roomSnapshot) nameInput.value = roomSnapshot.name;
    else if (!nameInput.value.trim()) nameInput.value = 'Вечерний Versus';
    el<HTMLSelectElement>('rule-mode').value = rules.mode ?? 'VERSUS';
    el<HTMLInputElement>('rule-ft').value = String(rules.firstTo);
    el<HTMLInputElement>('rule-gravity').value = String(rules.gravity);
    el<HTMLInputElement>('rule-garbage-mult').value = String(rules.garbageMultiplier);
    el<HTMLInputElement>('rule-garbage-cap').value = String(rules.garbageCap);
    el<HTMLInputElement>('rule-lock').value = String(rules.lockDelayMs);
    el<HTMLInputElement>('rule-hold').checked = rules.allowHold;
    el<HTMLInputElement>('rule-180').checked = rules.allow180;
    el<HTMLInputElement>('rule-harddrop').checked = rules.allowHardDrop;
    el<HTMLInputElement>('rule-public').checked = rules.publicRoom;
    el('create-room-error').textContent = '';
    el<HTMLDialogElement>('create-room-dialog').showModal();
}

function readRulesForm(): Rules {
    return {
        firstTo: Number(el<HTMLInputElement>('rule-ft').value),
        gravity: Number(el<HTMLInputElement>('rule-gravity').value),
        garbageMultiplier: Number(el<HTMLInputElement>('rule-garbage-mult').value),
        garbageCap: Number(el<HTMLInputElement>('rule-garbage-cap').value),
        lockDelayMs: Number(el<HTMLInputElement>('rule-lock').value),
        allowHold: el<HTMLInputElement>('rule-hold').checked,
        allow180: el<HTMLInputElement>('rule-180').checked,
        allowHardDrop: el<HTMLInputElement>('rule-harddrop').checked,
        publicRoom: el<HTMLInputElement>('rule-public').checked,
        mode: el<HTMLSelectElement>('rule-mode').value as RoomMode,
    };
}

function openInviteModal(): void {
    if (!roomSnapshot) return;
    const code = roomSnapshot.code;
    el('invite-code').textContent = code;
    el<HTMLInputElement>('invite-url-input').value = `${location.origin}/?room=${code}`;
    el<HTMLDialogElement>('invite-dialog').showModal();
}

function openSettingsModal(): void {
    el<HTMLInputElement>('set-nick').value = settings.nick;
    el<HTMLInputElement>('set-das').value = String(settings.das);
    el<HTMLInputElement>('set-arr').value = String(settings.arr);
    el<HTMLInputElement>('set-sdf').value = String(settings.sdf);
    el<HTMLInputElement>('set-dcd').value = String(settings.dcd);
    el<HTMLInputElement>('set-vol').value = String(settings.volume);
    el<HTMLInputElement>('set-muted').checked = settings.muted;
    el<HTMLInputElement>('set-ghost').checked = settings.ghost;
    el<HTMLInputElement>('set-grid').checked = settings.grid;
    el<HTMLInputElement>('set-shake').checked = settings.shake;
    el<HTMLInputElement>('set-particles').checked = settings.particles;
    syncSettingLabels();
    renderKeybinds();
    el<HTMLDialogElement>('settings-dialog').showModal();
}

function syncSettingLabels(): void {
    el('val-das').textContent = String(settings.das);
    el('val-arr').textContent = String(settings.arr);
    el('val-sdf').textContent = `${settings.sdf}×`;
    el('val-dcd').textContent = String(settings.dcd);
    el('val-vol').textContent = String(settings.volume);
}

function renderKeybinds(): void {
    el('keybinds-list').replaceChildren(...(Object.keys(ACTION_LABELS) as BindAction[]).map(action => {
        const row = document.createElement('div');
        row.className = 'bind-row';
        const label = document.createElement('span');
        label.textContent = ACTION_LABELS[action];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bind-btn';
        if (listeningBind?.action === action) {
            btn.classList.add('listening');
            btn.textContent = 'Нажмите клавишу…';
        } else {
            btn.textContent = settings.bindings[action].map(formatKey).join(' / ') || '—';
        }
        btn.addEventListener('click', () => {
            listeningBind = { action, button: btn };
            renderKeybinds();
        });
        row.append(label, btn);
        return row;
    }));
}

function exitGame(): void {
    const wasRoom = inRoom();
    leaveRoom();
    switchView(wasRoom ? 'rooms' : 'home');
}

// Event listeners
document.addEventListener('keydown', event => {
    if (listeningBind) {
        event.preventDefault();
        if (event.code !== 'Escape') {
            const list = settings.bindings[listeningBind.action];
            if (!list.includes(event.code)) {
                settings.bindings[listeningBind.action] = [event.code, ...list.slice(0, 1)];
            }
            saveSettings(settings);
        }
        listeningBind = undefined;
        renderKeybinds();
        updateKeyboardHint();
        return;
    }
    if (document.querySelector('dialog[open]')) return;
    if (event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return;
    if (event.code === 'Escape' && currentView === 'game' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (!event.repeat && exitHoldTimer === undefined) startHeldExit();
        return;
    }
    const action = matchAction(event.code);
    if (!action) return;
    if (currentView === 'game') event.preventDefault();
    if (action === 'retry' && !inRoom() && currentView === 'game' && !event.repeat) {
        startSolo(activeMode);
        return;
    }
    if (event.repeat || !canControlEngine()) return;
    pressAction(action);
});

document.addEventListener('keyup', event => {
    if (event.code === 'Escape') cancelHeldExit();
    const action = matchAction(event.code);
    if (action) releaseAction(action);
});

for (const button of document.querySelectorAll<HTMLButtonElement>('#touch-controls [data-action]')) {
    const action = button.dataset.action as BindAction;
    const clear = () => {
        button.classList.remove('active');
        releaseAction(action);
    };
    button.addEventListener('pointerdown', event => {
        event.preventDefault();
        button.classList.add('active');
        pressAction(action);
    });
    button.addEventListener('pointerup', clear);
    button.addEventListener('pointercancel', clear);
    button.addEventListener('pointerleave', clear);
}

document.addEventListener('visibilitychange', () => { if (document.hidden) cancelHeldExit(); });
document.addEventListener('focusin', event => {
    if (event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest('input, textarea, select, dialog'))) cancelHeldExit();
});
window.addEventListener('blur', () => {
    cancelHeldExit();
    heldActions.clear();
    horizDir = 0;
    for (const btn of document.querySelectorAll('#touch-controls .touch-btn.active')) btn.classList.remove('active');
});

document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view as ViewName));
});
el('nav-home').addEventListener('click', event => { event.preventDefault(); switchView('home'); });

document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => startSolo(btn.dataset.mode as GameMode));
});
document.querySelectorAll<HTMLButtonElement>('[data-bot]').forEach(btn => {
    btn.addEventListener('click', () => {
        botDifficulty = btn.dataset.bot as BotDifficulty;
        for (const other of document.querySelectorAll<HTMLButtonElement>('[data-bot]')) {
            other.classList.toggle('active', other === btn);
        }
    });
});
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => el<HTMLDialogElement>(btn.dataset.close!).close());
});

el('home-quick-sprint').addEventListener('click', () => startSolo('SPRINT40'));
el('card-bot').addEventListener('click', () => startSolo('BOT'));
el('card-multiplayer').addEventListener('click', () => switchView('rooms'));
el('home-create-room').addEventListener('click', () => openRulesModal(false));
el('rooms-create-button').addEventListener('click', () => openRulesModal(false));
el('room-rules-btn').addEventListener('click', () => openRulesModal(true));
el('home-refresh-rooms').addEventListener('click', () => void refreshRooms());
el('rooms-refresh').addEventListener('click', () => void refreshRooms());
el('lb-refresh').addEventListener('click', () => void refreshLeaderboard(currentLbMode));
el('room-invite-btn').addEventListener('click', openInviteModal);
el('nick-button').addEventListener('click', openSettingsModal);
el('game-exit-btn').addEventListener('click', exitGame);
el('game-retry-btn').addEventListener('click', () => { if (!inRoom()) startSolo(activeMode); });
el('result-retry').addEventListener('click', () => { if (!inRoom()) startSolo(activeMode); });
el('result-close').addEventListener('click', () => { el('result-overlay').hidden = true; });
el('lb-mode-select').addEventListener('change', event => {
    void refreshLeaderboard((event.target as HTMLSelectElement).value as LeaderboardMode);
});

el('join-code-form').addEventListener('submit', event => {
    event.preventDefault();
    joinRoom(el<HTMLInputElement>('join-code-input').value);
});

el('create-room-form').addEventListener('submit', async event => {
    event.preventDefault();
    const errorEl = el('create-room-error');
    errorEl.textContent = '';
    const rules = readRulesForm();
    const roomName = el<HTMLInputElement>('room-name-input').value.trim();
    if (editingRules && roomClient) {
        if (!roomClient.setRules(rules, roomName)) {
            errorEl.textContent = 'Нет подключения к комнате. Попробуйте через секунду.';
            return;
        }
        el<HTMLDialogElement>('create-room-dialog').close();
        showToast('Настройки комнаты сохранены.');
        return;
    }
    try {
        const created = await createRoom(roomName, rules);
        el<HTMLDialogElement>('create-room-dialog').close();
        joinRoom(created.code);
    } catch (err) {
        errorEl.textContent = err instanceof Error ? err.message : 'Не удалось создать комнату.';
    }
});

el('toggle-spectate-btn').addEventListener('click', () => {
    if (!roomClient?.setSpectator(!amSpectator)) showToast('Нет подключения к комнате. Попробуйте через секунду.');
});
el('start-match-btn').addEventListener('click', () => {
    if (!roomClient?.start()) showToast('Нет подключения к комнате. Попробуйте через секунду.');
});
el('chat-form').addEventListener('submit', event => {
    event.preventDefault();
    const input = el<HTMLInputElement>('chat-input');
    const text = input.value.trim();
    if (!text) return;
    if (!roomClient?.chat(text)) {
        showToast('Сообщение не отправлено: нет подключения к комнате.');
        return;
    }
    input.value = '';
});
el('copy-invite-btn').addEventListener('click', () => {
    const input = el<HTMLInputElement>('invite-url-input');
    void (navigator.clipboard?.writeText(input.value) ?? Promise.reject())
        .then(() => showToast('Ссылка скопирована!'))
        .catch(() => { input.select(); showToast('Ссылка выделена — скопируйте вручную.'); });
});

el<HTMLInputElement>('set-nick').addEventListener('input', event => {
    const value = (event.target as HTMLInputElement).value.trim().slice(0, 20);
    if (value) {
        settings.nick = value;
        saveSettings(settings);
        updateNickBadge();
    }
});
const bindRange = (id: string, apply: (v: number) => void) => {
    el<HTMLInputElement>(id).addEventListener('input', event => {
        apply(Number((event.target as HTMLInputElement).value));
        saveSettings(settings);
        syncSettingLabels();
    });
};
bindRange('set-das', v => { settings.das = v; });
bindRange('set-arr', v => { settings.arr = v; });
bindRange('set-sdf', v => { settings.sdf = v; });
bindRange('set-dcd', v => { settings.dcd = v; });
bindRange('set-vol', v => { settings.volume = v; sfx.configure(settings.volume, settings.muted); });

const bindCheck = (id: string, apply: (checked: boolean) => void) => {
    el<HTMLInputElement>(id).addEventListener('change', event => {
        apply((event.target as HTMLInputElement).checked);
        saveSettings(settings);
    });
};
bindCheck('set-muted', v => { settings.muted = v; sfx.configure(settings.volume, settings.muted); });
bindCheck('set-ghost', v => { settings.ghost = v; });
bindCheck('set-grid', v => { settings.grid = v; });
bindCheck('set-shake', v => { settings.shake = v; });
bindCheck('set-particles', v => { settings.particles = v; });

el('preset-guideline').addEventListener('click', () => {
    settings.bindings = structuredClone(PRESET_GUIDELINE);
    saveSettings(settings);
    renderKeybinds();
    updateKeyboardHint();
});
el('preset-wasd').addEventListener('click', () => {
    settings.bindings = structuredClone(PRESET_WASD);
    saveSettings(settings);
    renderKeybinds();
    updateKeyboardHint();
});

// Bootstrap
updateNickBadge();
updateKeyboardHint();
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) joinRoom(urlRoom);
else switchView('home');
requestAnimationFrame(loop);
