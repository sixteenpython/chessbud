import { Chess } from 'chess.js';

export function restoreGame(fen: string, moveHistorySan: string[]): Chess {
  if (moveHistorySan.length === 0) return new Chess(fen);
  try {
    const replay = new Chess();
    for (const san of moveHistorySan) replay.move(san);
    if (replay.fen() === fen) return replay;
  } catch {
    // Keep compatibility with saved or imported positions without valid history.
  }
  return new Chess(fen);
}
