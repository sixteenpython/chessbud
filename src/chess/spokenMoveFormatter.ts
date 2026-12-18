import type { Move } from 'chess.js';

const PIECE_NAMES: Record<Move['piece'], string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const PROMOTION_NAMES: Record<string, string> = {
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
};

export function formatMoveForSpeech(
  move: Move,
  options?: { isCheck?: boolean; isCheckmate?: boolean; isStalemate?: boolean },
): string {
  const side = move.color === 'w' ? 'White' : 'Black';

  let body: string;
  if (move.san.startsWith('O-O-O')) {
    body = `${side} castles queenside`;
  } else if (move.san.startsWith('O-O')) {
    body = `${side} castles kingside`;
  } else {
    const piece = PIECE_NAMES[move.piece];
    const verb = move.captured ? 'takes' : '';
    const promotion = move.promotion
      ? `, promotes to ${PROMOTION_NAMES[move.promotion] ?? move.promotion}`
      : '';
    const sanWithoutSuffix = move.san.replace(/[+#]+$/, '');
    const destinationIndex = sanWithoutSuffix.lastIndexOf(move.to);
    const hasRequiredDisambiguation =
      (move.piece === 'r' || move.piece === 'n') &&
      destinationIndex > 1 &&
      sanWithoutSuffix.slice(1, destinationIndex).replace('x', '').length > 0;

    if (hasRequiredDisambiguation) {
      body = `${side} plays ${piece} ${move.from} ${verb || 'to'} ${move.to}${promotion}`;
    } else {
      body = verb
        ? `${side} plays ${piece} ${verb} ${move.to}${promotion}`
        : `${side} plays ${piece} ${move.to}${promotion}`;
    }
  }

  const suffix = options?.isCheckmate || move.san.endsWith('#')
    ? ', checkmate'
    : options?.isStalemate
      ? ', stalemate'
      : options?.isCheck || move.san.endsWith('+')
        ? ', check'
        : '';

  return `${body}${suffix}`;
}

export function formatEvaluationForSpeech(
  scoreCp: number | null,
  mateIn: number | null,
  turn: 'w' | 'b',
): string {
  if (mateIn !== null) {
    const winner = (mateIn > 0 && turn === 'w') || (mateIn < 0 && turn === 'b')
      ? 'White'
      : 'Black';
    return `Mate in ${Math.abs(mateIn)} for ${winner}`;
  }
  if (scoreCp === null) {
    return 'No evaluation available yet';
  }
  // UCI cp is from the side-to-move perspective
  const whiteCp = turn === 'w' ? scoreCp : -scoreCp;
  if (Math.abs(whiteCp) < 25) {
    return 'Position is roughly equal';
  }
  const pawns = (Math.abs(whiteCp) / 100).toFixed(1);
  const leader = whiteCp > 0 ? 'White' : 'Black';
  return `${leader} is ahead by ${pawns} pawns`;
}
