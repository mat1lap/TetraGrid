package tetragrid.domain;

import static org.junit.jupiter.api.Assertions.*;

import java.util.HashSet;
import java.util.Set;
import org.junit.jupiter.api.Test;
import tetragrid.domain.AttackTable.SpinType;

class DomainTest {
    @Test void sevenBagContainsEveryPieceExactlyOncePerCycle() {
        BagGenerator bag = new BagGenerator(42L);
        for (int cycle = 0; cycle < 10; cycle++) {
            Set<Piece> seen = new HashSet<>();
            for (int i = 0; i < 7; i++) {
                assertTrue(seen.add(bag.next()), "Duplicate piece inside 7-bag cycle " + cycle);
            }
            assertEquals(7, seen.size());
        }
    }

    @Test void attackTableCalculatesQuadTspinComboAndAllClear() {
        var single = AttackTable.compute(1, SpinType.NONE, 0, false, 1, 1.0);
        assertEquals(0, single.attack());
        assertEquals("SINGLE", single.label());

        var quad = AttackTable.compute(4, SpinType.NONE, 0, false, 1, 1.0);
        assertEquals(4, quad.attack());
        assertEquals("QUAD", quad.label());

        var tsd = AttackTable.compute(2, SpinType.FULL, 1, false, 1, 1.0);
        assertTrue(tsd.attack() >= 4);
        assertEquals("T-SPIN DOUBLE", tsd.label());

        var allClear = AttackTable.compute(4, SpinType.NONE, 0, true, 1, 1.0);
        assertEquals(14, allClear.attack());
        assertEquals("ALL CLEAR", allClear.label());
    }

    @Test void boardHandlesHoldHardDropAndGarbageCanceling() {
        GameBoard board = new GameBoard(1234L, Rules.defaults());
        Piece first = board.active();
        assertTrue(board.doHold());
        assertEquals(first, board.hold());
        assertFalse(board.doHold()); // Cannot hold twice before locking

        board.enqueueGarbage(3);
        assertEquals(3, board.pendingGarbage());
        var dropped = board.hardDrop();
        assertNotNull(dropped);
        assertEquals(1, board.pieces());
        // With no line clear on first drop, queued garbage rises onto the bottom of the board.
        assertEquals(0, board.pendingGarbage());
        var rows = board.visibleRows();
        int garbageCells = 0;
        for (int i = 0; i < 10; i++) {
            if (rows.get(GameBoard.VISIBLE_HEIGHT - 1).charAt(i) == '8') garbageCells++;
        }
        assertEquals(9, garbageCells);
    }

    @Test void rulesRejectInvalidValues() {
        assertThrows(IllegalArgumentException.class, () -> new Rules(0, 1, 500, 1, 8, true, true, true, true).validated());
        assertThrows(IllegalArgumentException.class, () -> new Rules(3, 1, 500, 1, 50, true, true, true, true).validated());
    }
}
