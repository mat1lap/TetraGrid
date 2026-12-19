import assert from 'node:assert/strict';
import test from 'node:test';
import { Bag, computeAttack, TetrisEngine } from '../dist/engine.js';

test('7-bag yields every tetromino once per cycle', () => {
    const bag = new Bag(1337);
    for (let cycle = 0; cycle < 10; cycle++) {
        const seen = new Set();
        for (let i = 0; i < 7; i++) seen.add(bag.next());
        assert.equal(seen.size, 7);
    }
});

test('attack table computes Quad, T-Spin Double, Combo, and All Clear', () => {
    assert.equal(computeAttack(1, 'NONE', 0, false, 1, 1).attack, 0);
    const quad = computeAttack(4, 'NONE', 0, false, 1, 1);
    assert.equal(quad.attack, 4);
    assert.equal(quad.label, 'QUAD');

    const tsd = computeAttack(2, 'FULL', 1, false, 1, 1);
    assert.equal(tsd.label, 'T-SPIN DOUBLE');
    assert.ok(tsd.attack >= 4);

    const ac = computeAttack(4, 'NONE', 0, true, 1, 1);
    assert.equal(ac.attack, 14);
    assert.equal(ac.label, 'ALL CLEAR');
});

test('hold, instant wall move, hard drop, and garbage canceling work as expected', () => {
    const engine = new TetrisEngine('VERSUS', 42);
    const first = engine.active;
    assert.equal(engine.doHold(), true);
    assert.equal(engine.hold, first);
    assert.equal(engine.doHold(), false);

    assert.equal(engine.moveToWall(-1), true);
    engine.enqueueGarbage(3);
    assert.equal(engine.pendingGarbage, 3);
    const event = engine.hardDrop();
    assert.ok(event);
    assert.equal(engine.pieces, 1);
    assert.equal(engine.pendingGarbage, 0);
    const encoded = engine.encodeBoard();
    assert.equal(encoded.length, 200);
    assert.equal([...encoded.slice(190)].filter(ch => ch === '8').length, 9);
});

test('180 degree rotation works when enabled and respects rules', () => {
    const engine = new TetrisEngine('SPRINT40', 99);
    const initialRot = engine.rot;
    assert.equal(engine.rotate(2), true);
    assert.equal(engine.rot, (initialRot + 2) % 4);
});

test('smooth soft drop clamps SDF at 40 without instant teleport', () => {
    const engine = new TetrisEngine('SPRINT40', 11);
    const startY = engine.y;
    engine.tick(16, true, 41);
    assert.ok(engine.y < engine.ghostY());
    assert.ok(engine.y >= startY);
});

test('BLITZ finishes at 120 seconds with victory', () => {
    const engine = new TetrisEngine('BLITZ', 12);
    engine.startClock();
    engine.tick(120_000);
    assert.equal(engine.finished, true);
    assert.equal(engine.victory, true);
    assert.equal(engine.blitzRemainingMs, 0);
});
