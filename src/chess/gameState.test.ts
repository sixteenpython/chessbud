import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { restoreGame } from './gameState';

describe('restoreGame', () => {
  it('restores repetition history for long games and detects a threefold draw', () => {
    const history = ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8'];
    const replay = new Chess();
    history.forEach((san) => replay.move(san));

    const restored = restoreGame(replay.fen(), history);
    expect(restored.isThreefoldRepetition()).toBe(true);
    expect(restored.isDraw()).toBe(true);
  });

  it('falls back to a saved FEN when its history does not match', () => {
    const board = new Chess();
    const restored = restoreGame(board.fen(), ['e4']);
    expect(restored.fen()).toBe(board.fen());
    expect(restored.history()).toEqual([]);
  });
});
