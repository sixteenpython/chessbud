import type { Move } from 'chess.js';

export type VoiceCommand =
  | { kind: 'command'; command: 'undo' | 'repeat' | 'new_game' | 'play_white' | 'play_black' | 'hint' | 'evaluate' | 'legal_moves' | 'stop' }
  | { kind: 'move'; move: Move }
  | { kind: 'ambiguous'; candidates: Move[]; prompt: string }
  | { kind: 'unrecognized'; raw: string; cleaned: string };

const PIECE_WORDS: Record<string, Move['piece']> = {
  pawn: 'p',
  pond: 'p',
  porn: 'p',
  upon: 'p',
  pan: 'p',
  phone: 'p',
  bond: 'p',
  born: 'p',
  p: 'p',
  knight: 'n',
  night: 'n',
  nite: 'n',
  light: 'n',
  right: 'n',
  knit: 'n',
  horse: 'n',
  n: 'n',
  bishop: 'b',
  b: 'b',
  rook: 'r',
  rock: 'r',
  r: 'r',
  queen: 'q',
  q: 'q',
  king: 'k',
  k: 'k',
};

const PROMOTION_WORDS: Record<string, 'q' | 'r' | 'b' | 'n'> = {
  queen: 'q',
  q: 'q',
  rook: 'r',
  rock: 'r',
  r: 'r',
  bishop: 'b',
  b: 'b',
  knight: 'n',
  night: 'n',
  nite: 'n',
  n: 'n',
};

const NUMBER_WORDS: Record<string, string> = {
  one: '1',
  won: '1',
  two: '2',
  to: '2',
  too: '2',
  three: '3',
  tree: '3',
  free: '3',
  four: '4',
  for: '4',
  five: '5',
  six: '6',
  sex: '6',
  seven: '7',
  eight: '8',
  ate: '8',
};

const FILE_WORDS: Record<string, string> = {
  a: 'a',
  alpha: 'a',
  b: 'b',
  be: 'b',
  bee: 'b',
  bravo: 'b',
  c: 'c',
  see: 'c',
  sea: 'c',
  charlie: 'c',
  d: 'd',
  dee: 'd',
  delta: 'd',
  e: 'e',
  echo: 'e',
  f: 'f',
  foxtrot: 'f',
  g: 'g',
  gee: 'g',
  golf: 'g',
  h: 'h',
  aitch: 'h',
  hotel: 'h',
};

const COMBINED_SQUARE_FIXES: Array<[RegExp, string]> = [
  [/\bbefore\b/g, 'b4'],
  [/\bb\s+for\b/g, 'b4'],
  [/\bbe\s+for\b/g, 'b4'],
  [/\bsee\s+for\b/g, 'c4'],
  [/\bc\s+for\b/g, 'c4'],
  [/\bsea\s+for\b/g, 'c4'],
  [/\bdee\s+for\b/g, 'd4'],
  [/\bthe\s+for\b/g, 'd4'],
  [/\bd\s+for\b/g, 'd4'],
  [/\bhe\s+for\b/g, 'e4'],
  [/\be\s+for\b/g, 'e4'],
  [/\beat\s+for\b/g, 'e4'],
  [/\bkey\s+for\b/g, 'e4'],
  [/\bi\s*4\b/g, 'e4'],
  [/\bi\s+for\b/g, 'e4'],
  [/\bif\s+for\b/g, 'f4'],
  [/\bf\s+for\b/g, 'f4'],
  [/\bgee\s+for\b/g, 'g4'],
  [/\bg\s+for\b/g, 'g4'],
  [/\bage\s+for\b/g, 'h4'],
  [/\bh\s+for\b/g, 'h4'],
  [/\ba\s+for\b/g, 'a4'],
  [/\ba\s+too\b/g, 'a2'],
  [/\b([a-h])\s+to(?!\s+[a-h](?:[1-8]|\s+[1-8])\b)\b/g, '$12'],
  [/\band\s+([a-h])\s*([1-8])\b/g, 'knight $1$2'],
  [/\b([a-h])\s+([1-8])\b/g, '$1$2'],
];

const PIECE_FULL_NAME: Record<Move['piece'], string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export function normalizeSpokenChessText(raw: string): string {
  let text = raw.toLowerCase().trim();
  text = text.replace(/[,!.?;:'"()-]/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();

  // Replace number words contextually: "to"/"too" becomes "2" only when preceded by a file and NOT followed by a square
  const rawTokens = text.split(' ');
  const tokens = rawTokens.map((tok, idx) => {
    if (tok === 'to' || tok === 'too') {
      const prev = rawTokens[idx - 1] ?? '';
      const next = rawTokens[idx + 1] ?? '';
      const nextIsSquareOrFile = /^[a-h]([1-8]|one|two|three|four|five|six|seven|eight)?$/.test(next);
      if (FILE_WORDS[prev] && !nextIsSquareOrFile) {
        return '2';
      }
      return 'to';
    }
    return NUMBER_WORDS[tok] ?? tok;
  });
  text = tokens.join(' ');

  // Normalize NATO / phonetic files when paired with a rank
  text = text.replace(
    /\b(alpha|bravo|charlie|delta|echo|foxtrot|golf|hotel|see|sea|dee|bee|gee|aitch)\s+([1-8])\b/g,
    (_, fileWord: string, rank: string) => `${FILE_WORDS[fileWord] ?? fileWord}${rank}`,
  );

  for (const [pattern, replacement] of COMBINED_SQUARE_FIXES) {
    text = text.replace(pattern, replacement);
  }

  // Collapse tight algebraic pairs like "e 4" -> "e4"
  text = text.replace(/\b([a-h])\s+([1-8])\b/g, '$1$2');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

function detectCommand(cleaned: string): VoiceCommand | null {
  if (/^(undo|take back|takeback|go back)$/.test(cleaned)) {
    return { kind: 'command', command: 'undo' };
  }
  if (/^(repeat|say again|what did you play|again)$/.test(cleaned)) {
    return { kind: 'command', command: 'repeat' };
  }
  if (/^(new game|restart|reset|reset game|start over)$/.test(cleaned)) {
    return { kind: 'command', command: 'new_game' };
  }
  if (/^(i play white|play as white|switch to white|be white)$/.test(cleaned)) {
    return { kind: 'command', command: 'play_white' };
  }
  if (/^(i play black|play as black|switch to black|be black)$/.test(cleaned)) {
    return { kind: 'command', command: 'play_black' };
  }
  if (/^(hint|suggest|best move|what should i play)$/.test(cleaned)) {
    return { kind: 'command', command: 'hint' };
  }
  if (/^(evaluate|evaluation|score|who is winning|analysis)$/.test(cleaned)) {
    return { kind: 'command', command: 'evaluate' };
  }
  if (/^(legal moves|what are my moves|moves)$/.test(cleaned)) {
    return { kind: 'command', command: 'legal_moves' };
  }
  if (/^(stop|stop listening|pause|mute|quiet)$/.test(cleaned)) {
    return { kind: 'command', command: 'stop' };
  }
  return null;
}

function stripLeadingFiller(cleaned: string): string {
  return cleaned
    .replace(/^(white|black)\s+(plays|play|played|place|placed|moves|move|goes|go|says|said|to)\s+/, '')
    .replace(/^(white|black)\s+(?=castles?\b|casts?\b)/, '')
    .replace(/^(i\s+play|i\s+place|i\s+move|play|place|move|my\s+move\s+is)\s+/, '')
    .trim();
}

export function describeMoveShort(move: Move): string {
  if (move.san === 'O-O' || move.san === 'O-O+' || move.san === 'O-O#') {
    return 'castle kingside';
  }
  if (move.san === 'O-O-O' || move.san === 'O-O-O+' || move.san === 'O-O-O#') {
    return 'castle queenside';
  }
  const piece = PIECE_FULL_NAME[move.piece];
  const action = move.captured ? 'takes' : 'to';
  return `${piece} ${move.from} ${action} ${move.to}`;
}

export function parseSpokenInput(raw: string, legalMoves: Move[]): VoiceCommand {
  const cleaned = normalizeSpokenChessText(raw);
  if (!cleaned) {
    return { kind: 'unrecognized', raw, cleaned };
  }

  const command = detectCommand(cleaned);
  if (command) {
    return command;
  }

  const phrase = stripLeadingFiller(cleaned);

  // 1. Direct SAN / UCI match (typed or clean STT like "Nf3" or "e2e4")
  const compact = phrase.replace(/\s+/g, '');
  const exactSan = legalMoves.find(
    (m) => m.san.replace(/[+#]/g, '').toLowerCase() === compact,
  );
  if (exactSan) {
    return { kind: 'move', move: exactSan };
  }
  const exactUci = legalMoves.find((m) => `${m.from}${m.to}${m.promotion ?? ''}` === compact);
  if (exactUci) {
    return { kind: 'move', move: exactUci };
  }

  // 2. Castling phrases (including common STT mishearings like "casts king site")
  if (/(castles?|casts?)\s*(king\s*side|king\s*site|short)|short\s*(castles?|casts?)|(king\s*side|king\s*site)\s*(castles?|casts?)|^o\s*o$/.test(phrase)) {
    const castle = legalMoves.find((m) => m.san.startsWith('O-O') && !m.san.startsWith('O-O-O'));
    if (castle) return { kind: 'move', move: castle };
  }
  if (/(castles?|casts?)\s*(queen\s*side|queen\s*site|long)|long\s*(castles?|casts?)|(queen\s*side|queen\s*site)\s*(castles?|casts?)|^o\s*o\s*o$/.test(phrase)) {
    const castle = legalMoves.find((m) => m.san.startsWith('O-O-O'));
    if (castle) return { kind: 'move', move: castle };
  }

  // 3. Extract squares, piece, capture intent, and promotion piece
  const squares = phrase.match(/\b[a-h][1-8]\b/g) ?? [];
  const words = phrase.split(' ');
  const wantsCapture = words.some((w) => w === 'takes' || w === 'capture' || w === 'captures' || w === 'x');

  // Check promotion hint at end of phrase (e.g. "e8 queen", "promote to knight")
  let promotion: 'q' | 'r' | 'b' | 'n' | undefined;
  if (words.length >= 2) {
    const lastWord = words[words.length - 1];
    const promoIndex = words.findIndex((w) => w === 'promote' || w === 'promotes' || w === 'promotion' || w === 'equals');
    if (promoIndex !== -1 && words[promoIndex + 1] && PROMOTION_WORDS[words[promoIndex + 1]]) {
      promotion = PROMOTION_WORDS[words[promoIndex + 1]];
    } else if (PROMOTION_WORDS[lastWord] && squares.some((sq) => sq.endsWith('8') || sq.endsWith('1'))) {
      promotion = PROMOTION_WORDS[lastWord];
    }
  }

  // Identify piece word (first non-square piece keyword, excluding trailing promotion word)
  let piece: Move['piece'] | undefined;
  const searchWords = promotion ? words.slice(0, -1) : words;
  for (const w of searchWords) {
    if (PIECE_WORDS[w] && !/^[a-h][1-8]$/.test(w)) {
      piece = PIECE_WORDS[w];
      break;
    }
  }

  // Disambiguation file/rank before destination square (e.g. "knight b to d2" or "pawn c takes d5")
  let disambigFile: string | undefined;
  if (squares.length === 1) {
    const destIdx = words.indexOf(squares[0]);
    for (let i = 0; i < destIdx; i += 1) {
      const w = words[i];
      if (w === 'takes' || w === 'to' || w === 'captures') continue;
      if (FILE_WORDS[w] && FILE_WORDS[w] !== piece) {
        disambigFile = FILE_WORDS[w];
      } else if (/^[a-h]$/.test(w) && (piece !== 'b' || i > 0)) {
        disambigFile = w;
      }
    }
  }

  let candidates: Move[] = [];

  if (squares.length >= 2) {
    const fromSq = squares[0];
    const toSq = squares[squares.length - 1];
    candidates = legalMoves.filter((m) => m.from === fromSq && m.to === toSq);
  } else if (squares.length === 1) {
    const targetSq = squares[0];
    candidates = legalMoves.filter((m) => m.to === targetSq);

    if (piece) {
      const byPiece = candidates.filter((m) => m.piece === piece);
      if (byPiece.length > 0) {
        candidates = byPiece;
      } else if (piece === 'b' && disambigFile === undefined) {
        // Common STT edge: "b takes c4" vs "bishop c4" — if no bishop goes there, allow b-pawn
        const byBFile = candidates.filter((m) => m.piece === 'p' && m.from.startsWith('b'));
        if (byBFile.length > 0) candidates = byBFile;
      }
    } else if (!wantsCapture && candidates.length > 1) {
      // If user just says "e4" or "pawn e4" without a piece name, prefer pawn move if unique
      const pawnMoves = candidates.filter((m) => m.piece === 'p');
      if (pawnMoves.length === 1) {
        candidates = pawnMoves;
      }
    }

    if (disambigFile && candidates.length > 1) {
      const byOrigin = candidates.filter((m) => m.from.startsWith(disambigFile!));
      if (byOrigin.length > 0) candidates = byOrigin;
    }

    if (wantsCapture && candidates.length > 1) {
      const captures = candidates.filter((m) => Boolean(m.captured));
      if (captures.length > 0) candidates = captures;
    }
  }

  if (candidates.length > 1 && promotion) {
    const byPromo = candidates.filter((m) => m.promotion === promotion);
    if (byPromo.length > 0) candidates = byPromo;
  } else if (candidates.length > 1 && candidates.every((m) => m.promotion)) {
    // Default spoken promotion without piece specified to Queen only if user didn't pick
    const queenPromo = candidates.find((m) => m.promotion === 'q');
    if (queenPromo && !promotion) {
      candidates = [queenPromo];
    }
  }

  if (candidates.length === 1) {
    return { kind: 'move', move: candidates[0] };
  }

  if (candidates.length > 1) {
    const options = candidates.slice(0, 3).map(describeMoveShort).join(' or ');
    return {
      kind: 'ambiguous',
      candidates,
      prompt: `Did you mean ${options}?`,
    };
  }

  return { kind: 'unrecognized', raw, cleaned };
}
