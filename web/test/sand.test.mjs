import assert from 'node:assert/strict';
import test from 'node:test';
import { SAND_HEIGHT, SAND_WIDTH, SandEngine } from '../dist/sand.js';

test('sand grains fall down and tumble diagonally around obstacles', () => {
    const engine = new SandEngine(7);
    const startIdx = (SAND_HEIGHT - 3) * SAND_WIDTH + 40;
    const midIdx = (SAND_HEIGHT - 2) * SAND_WIDTH + 40;
    const floorRow = (SAND_HEIGHT - 1) * SAND_WIDTH;
    engine.cells[floorRow + 40] = 1; // settled obstacle on the floor
    engine.cells[startIdx] = 2;
    assert.equal(engine.stepSand(), 1);
    assert.equal(engine.cells[startIdx], 0);
    assert.equal(engine.cells[midIdx], 2);

    // Block directly underneath on the floor -> grain tumbles diagonally left or right.
    assert.equal(engine.stepSand(), 1);
    assert.equal(engine.cells[midIdx], 0);
    assert.equal(
        engine.cells[floorRow + 39] === 2 || engine.cells[floorRow + 41] === 2,
        true,
    );
});

test('connected single-color bridge from left to right wall clears, broken bridge does not', () => {
    const engine = new SandEngine(11);
    const row = (SAND_HEIGHT - 1) * SAND_WIDTH;

    // Broken bridge (missing column 40)
    for (let x = 0; x < SAND_WIDTH; x++) {
        if (x !== 40) engine.cells[row + x] = 3;
    }
    assert.equal(engine.checkLeftToRightClear(), false);

    // Complete bridge with color 3
    engine.cells[row + 40] = 3;
    assert.equal(engine.checkLeftToRightClear(), true);
    assert.equal(engine.combo, 1);

    // Advance past flash timer so cluster gets cleared and scored
    engine.tick(300);
    assert.equal(engine.grainsCleared, SAND_WIDTH);
    assert.ok(engine.score > 0);
    assert.equal(engine.cells[row], 0);
});

test('hold works once per piece in sand mode', () => {
    const engine = new SandEngine(42);
    const first = engine.active;
    assert.equal(engine.doHold(), true);
    assert.equal(engine.hold?.id, first);
    assert.equal(engine.doHold(), false);
});

test('sand uses 4 colors only', () => {
    const engine = new SandEngine(101);
    const queue = engine.nextQueue(16);
    assert.equal(queue.length, 16);
    for (const item of queue) {
        assert.ok(item.color >= 1 && item.color <= 4);
    }
});
