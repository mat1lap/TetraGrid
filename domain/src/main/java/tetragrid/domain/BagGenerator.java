package tetragrid.domain;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.List;
import java.util.Random;

/**
 * Deterministic 7-bag generator matching seeded multiplayer matches.
 */
public final class BagGenerator {
    private final Random random;
    private final Deque<Piece> queue = new ArrayDeque<>();

    public BagGenerator(long seed) {
        this.random = new Random(seed);
        refill();
        refill();
    }

    public Piece next() {
        if (queue.size() < 7) refill();
        return queue.removeFirst();
    }

    public List<Piece> peek(int count) {
        while (queue.size() < count) refill();
        List<Piece> result = new ArrayList<>(count);
        int i = 0;
        for (Piece piece : queue) {
            if (i++ >= count) break;
            result.add(piece);
        }
        return result;
    }

    private void refill() {
        List<Piece> bag = new ArrayList<>(Piece.ALL);
        Collections.shuffle(bag, random);
        queue.addAll(bag);
    }
}
