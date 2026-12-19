import assert from 'node:assert/strict';
import test from 'node:test';
import { SandEngine, SAND_HEIGHT, SAND_WIDTH } from '../dist/sand.js';

const rates = [30, 60, 120];

function stepFor(engine, hz, seconds, softDrop = false) {
    for (let frame = 0; frame < Math.round(hz * seconds); frame++) engine.tick(1000 / hz, softDrop);
}

function timeToLock(engine, hz, softDrop, maxMs) {
    engine.startClock();
    let elapsed = 0;
    while (engine.pieces === 0 && !engine.finished && elapsed < maxMs) {
        engine.tick(1000 / hz, softDrop);
        elapsed += 1000 / hz;
    }
    assert.equal(engine.pieces, 1, 'the first piece must lock within the expected time');
    return elapsed;
}

test('sand mode has a brisk drop and preserves instant hard drop', () => {
    const make = () => new SandEngine(44);
    const normal = rates.map(hz => timeToLock(make(), hz, false, 3600));
    assert.ok(Math.max(...normal) - Math.min(...normal) < 35);
    assert.ok(timeToLock(make(), 60, true, 650) < 650);
    const engine = make();
    engine.hardDrop();
    assert.equal(engine.pieces, 1);
});

test('sand grains do not settle faster at higher display refresh rates', () => {
    const snapshots = rates.map(hz => {
        const field = new SandEngine(44);
        field.cells[Math.floor(SAND_WIDTH / 2) + 10 * SAND_WIDTH] = 1;
        stepFor(field, hz, 0.5);
        return field.cells.indexOf(1);
    });
    assert.equal(new Set(snapshots).size, 1);
    assert.ok(snapshots[0] > SAND_WIDTH * 10 && snapshots[0] < SAND_WIDTH * SAND_HEIGHT);
});
