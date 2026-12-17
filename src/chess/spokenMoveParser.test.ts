import { describe, expect, it } from 'vitest';
import { Chess, type Move } from 'chess.js';
import { parseSpokenInput } from './spokenMoveParser';

function legalMovesFor(fen?: string): Move[] {
  const chess = new Chess(fen);
  return chess.moves({ verbose: true }) as Move[];
}

describe('parseSpokenInput', () => {
  it('parses "White plays pawn e4" from start position', () => {
    const res = parseSpokenInput('White plays pawn e4', legalMovesFor());
    expect(res.kind).toBe('move');
    if (res.kind === 'move') {
      expect(res.move.san).toBe('e4');
    }
  });

  it('handles common speech-to-text homophones like "e for", "before", "and f3"', () => {
    const e4 = parseSpokenInput('white plays pawn e for', legalMovesFor());
    expect(e4.kind).toBe('move');
    if (e4.kind === 'move') expect(e4.move.san).toBe('e4');

    const b4 = parseSpokenInput('i play before', legalMovesFor());
    expect(b4.kind).toBe('move');
    if (b4.kind === 'move') expect(b4.move.san).toBe('b4');

    const nf3 = parseSpokenInput('and f3', legalMovesFor());
    expect(nf3.kind).toBe('move');
    if (nf3.kind === 'move') expect(nf3.move.san).toBe('Nf3');
  });

  it('parses castling phrases and noisy Bluetooth STT variants', () => {
    const fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const res = parseSpokenInput('White castles kingside', legalMovesFor(fen));
    expect(res.kind).toBe('move');
    if (res.kind === 'move') expect(res.move.san).toBe('O-O');

    const noisyCastle = parseSpokenInput('White casts king site', legalMovesFor(fen));
    expect(noisyCastle.kind).toBe('move');
    if (noisyCastle.kind === 'move') expect(noisyCastle.move.san).toBe('O-O');

    const noisyPlace = parseSpokenInput('white place pawn e4', legalMovesFor());
    expect(noisyPlace.kind).toBe('move');
    if (noisyPlace.kind === 'move') expect(noisyPlace.move.san).toBe('e4');
  });

  it('detects ambiguity when two knights can reach the same square and resolves with file', () => {
    const fen = '4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1';
    const ambiguous = parseSpokenInput('knight d2', legalMovesFor(fen));
    expect(ambiguous.kind).toBe('ambiguous');

    const disambig = parseSpokenInput('knight b to d2', legalMovesFor(fen));
    expect(disambig.kind).toBe('move');
    if (disambig.kind === 'move') expect(disambig.move.from).toBe('b1');
  });

  it('parses utility voice commands', () => {
    expect(parseSpokenInput('undo', legalMovesFor())).toEqual({ kind: 'command', command: 'undo' });
    expect(parseSpokenInput('repeat', legalMovesFor())).toEqual({ kind: 'command', command: 'repeat' });
    expect(parseSpokenInput('new game', legalMovesFor())).toEqual({ kind: 'command', command: 'new_game' });
    expect(parseSpokenInput('i play black', legalMovesFor())).toEqual({ kind: 'command', command: 'play_black' });
  });
});
