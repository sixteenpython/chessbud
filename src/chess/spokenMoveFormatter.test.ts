import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { formatEvaluationForSpeech, formatMoveForSpeech } from './spokenMoveFormatter';

describe('formatMoveForSpeech', () => {
  it('formats standard pawn and knight replies cleanly', () => {
    const chess = new Chess();
    const w1 = chess.move('e4');
    expect(formatMoveForSpeech(w1)).toBe('White plays pawn e4');

    const b1 = chess.move('e5');
    expect(formatMoveForSpeech(b1)).toBe('Black plays pawn e5');

    const w2 = chess.move('Nf3');
    expect(formatMoveForSpeech(w2)).toBe('White plays knight f3');
  });

  it('formats captures, castling, and check', () => {
    const chess = new Chess('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4');
    const castle = chess.move('O-O');
    expect(formatMoveForSpeech(castle)).toBe('White castles kingside');
  });

  it('adds the full origin square only when rooks or knights need disambiguation', () => {
    const rooks = new Chess('3k4/8/8/8/8/8/2K5/R6R w - - 0 1');
    expect(formatMoveForSpeech(rooks.move('Rae1'))).toBe('White plays rook a1 to e1');
    expect(formatMoveForSpeech(new Chess('3k4/8/8/8/8/8/2K5/R6R w - - 0 1').move('Rhe1')))
      .toBe('White plays rook h1 to e1');

    const knights = new Chess('4k3/8/8/8/8/8/8/KN3N2 w - - 0 1');
    expect(formatMoveForSpeech(knights.move('Nbd2'))).toBe('White plays knight b1 to d2');
    expect(formatMoveForSpeech(new Chess('4k3/8/8/8/8/8/8/KN3N2 w - - 0 1').move('Nfd2')))
      .toBe('White plays knight f1 to d2');
  });

  it('keeps ordinary unambiguous piece calls short', () => {
    const board = new Chess('k7/8/8/5B2/8/8/8/K7 w - - 0 1');
    expect(formatMoveForSpeech(board.move('Bg6'))).toBe('White plays bishop g6');
  });

  it('formats engine evaluation speech', () => {
    expect(formatEvaluationForSpeech(15, null, 'w')).toBe('Position is roughly equal');
    expect(formatEvaluationForSpeech(140, null, 'w')).toBe('White is ahead by 1.4 pawns');
    expect(formatEvaluationForSpeech(2, null, 'w')).toBe('Position is roughly equal');
    expect(formatEvaluationForSpeech(null, 3, 'b')).toBe('Mate in 3 for Black');
  });
});
