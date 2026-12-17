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

  it('formats engine evaluation speech', () => {
    expect(formatEvaluationForSpeech(15, null, 'w')).toBe('Position is roughly equal');
    expect(formatEvaluationForSpeech(140, null, 'w')).toBe('White is ahead by 1.4 pawns');
    expect(formatEvaluationForSpeech(2, null, 'w')).toBe('Position is roughly equal');
    expect(formatEvaluationForSpeech(null, 3, 'b')).toBe('Mate in 3 for Black');
  });
});
