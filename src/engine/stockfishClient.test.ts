import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { buildPositionCommand } from './stockfishClient';

describe('buildPositionCommand', () => {
  it('sends the complete legal move history to Stockfish', () => {
    const history = ['e4', 'e5', 'Nf3', 'Nc6'];
    const board = new Chess();
    history.forEach((san) => board.move(san));

    expect(buildPositionCommand(board.fen(), history)).toBe(
      'position startpos moves e2e4 e7e5 g1f3 b8c6',
    );
  });

  it('falls back to the saved FEN if history does not match the position', () => {
    const fen = new Chess().fen();
    expect(buildPositionCommand(fen, ['e4'])).toBe(`position fen ${fen}`);
  });
});
