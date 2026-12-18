import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move } from 'chess.js';
import { restoreGame } from './chess/gameState';
import { parseSpokenInput } from './chess/spokenMoveParser';
import { formatEvaluationForSpeech, formatMoveForSpeech } from './chess/spokenMoveFormatter';
import { StockfishClient } from './engine/stockfishClient';
import {
  VoiceListener,
  getSpeechRecognitionCtor,
  hasAndroidNativeVoice,
  playCue,
  speakText,
  stopAndroidVoiceService,
  stopSpeaking,
} from './voice/speechController';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
type Side = 'w' | 'b';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PersistedState {
  fen: string;
  userSide: Side;
  autoLoop: boolean;
  skillLevel: number;
  movetimeMs: number;
  lastUserSpeech: string;
  lastEngineSpeech: string;
  moveHistorySan: string[];
}

const STORAGE_KEY = 'chessbud_state_v1';

function loadPersistedState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (parsed.fen) {
        const probe = new Chess(parsed.fen);
        return {
          fen: probe.fen(),
          userSide: parsed.userSide === 'b' ? 'b' : 'w',
          autoLoop: parsed.autoLoop ?? true,
          skillLevel: typeof parsed.skillLevel === 'number' ? parsed.skillLevel : 20,
          movetimeMs: typeof parsed.movetimeMs === 'number' ? parsed.movetimeMs : 750,
          lastUserSpeech: parsed.lastUserSpeech ?? 'Tap the mic and say your move',
          lastEngineSpeech: parsed.lastEngineSpeech ?? 'Example: "White plays pawn e4"',
          moveHistorySan: Array.isArray(parsed.moveHistorySan) ? parsed.moveHistorySan : [],
        };
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return {
    fen: new Chess().fen(),
    userSide: 'w',
    autoLoop: true,
    skillLevel: 20,
    movetimeMs: 750,
    lastUserSpeech: 'Tap the mic and say your move',
    lastEngineSpeech: 'Example: "White plays pawn e4"',
    moveHistorySan: [],
  };
}

export function App() {
  const initial = useMemo(() => loadPersistedState(), []);
  const [fen, setFen] = useState<string>(initial.fen);
  const [userSide, setUserSide] = useState<Side>(initial.userSide);
  const [autoLoop, setAutoLoop] = useState<boolean>(initial.autoLoop);
  const [skillLevel, setSkillLevel] = useState<number>(initial.skillLevel);
  const [movetimeMs, setMovetimeMs] = useState<number>(initial.movetimeMs);
  const [lastUserSpeech, setLastUserSpeech] = useState<string>(initial.lastUserSpeech);
  const [lastEngineSpeech, setLastEngineSpeech] = useState<string>(initial.lastEngineSpeech);
  const [moveHistorySan, setMoveHistorySan] = useState<string[]>(initial.moveHistorySan);
  const [phase, setPhase] = useState<Phase>('idle');
  const [caption, setCaption] = useState<string>('Ready. 100% offline Stockfish 19 engine.');
  const [engineReady, setEngineReady] = useState<boolean>(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [online, setOnline] = useState<boolean>(() => navigator.onLine);
  const [typedInput, setTypedInput] = useState<string>('');
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true),
  );
  const [installHelp, setInstallHelp] = useState<string | null>(null);

  const engineRef = useRef<StockfishClient | null>(null);
  const listenerRef = useRef<VoiceListener>(new VoiceListener());
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const autoLoopRef = useRef<boolean>(autoLoop);
  autoLoopRef.current = autoLoop;

  const sttSupported = useMemo(() => hasAndroidNativeVoice() || getSpeechRecognitionCtor() !== null, []);

  const game = useMemo(() => restoreGame(fen, moveHistorySan), [fen, moveHistorySan]);
  const currentTurn = game.turn();
  const isUserTurn = currentTurn === userSide && !game.isGameOver();

  // Persist canonical state locally for offline resumption
  useEffect(() => {
    try {
      const payload: PersistedState = {
        fen,
        userSide,
        autoLoop,
        skillLevel,
        movetimeMs,
        lastUserSpeech,
        lastEngineSpeech,
        moveHistorySan,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore quota errors
    }
  }, [fen, userSide, autoLoop, skillLevel, movetimeMs, lastUserSpeech, lastEngineSpeech, moveHistorySan]);

  // Network badge + PWA install prompt listener
  useEffect(() => {
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      setInstallHelp(null);
    };
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // Initialize offline Stockfish 19 WASM worker once
  useEffect(() => {
    const client = new StockfishClient();
    engineRef.current = client;
    client
      .init(skillLevel)
      .then(() => {
        setEngineReady(true);
        setEngineError(null);
      })
      .catch((err) => {
        setEngineError(err instanceof Error ? err.message : 'Stockfish failed to load');
      });
    return () => {
      listenerRef.current.stop();
      stopSpeaking();
      void stopAndroidVoiceService();
      void wakeLockRef.current?.release();
      client.terminate();
    };
  }, []);

  const acquireWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock && !wakeLockRef.current) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
    } catch {
      // Wake lock optional
    }
  }, []);

  const speakAndMaybeResume = useCallback(
    async (text: string, resumeListen: boolean) => {
      listenerRef.current.stop();
      setPhase('speaking');
      setCaption(text);
      await speakText(text);
      if (resumeListen && autoLoopRef.current && sttSupported) {
        window.setTimeout(() => {
          startListeningRef.current();
        }, 250);
      } else {
        await stopAndroidVoiceService();
        setPhase('idle');
      }
    },
    [sttSupported],
  );

  const playStockfishReply = useCallback(
    async (board: Chess, historySoFar: string[], shouldResumeListen: boolean) => {
      if (!engineRef.current) return;
      if (board.isGameOver()) {
        const endText = board.isCheckmate()
          ? 'Checkmate! Game over.'
          : board.isStalemate()
            ? 'Stalemate! Draw.'
            : 'Game over. Draw.';
        setLastEngineSpeech(endText);
        await speakAndMaybeResume(endText, false);
        return;
      }

      setPhase('thinking');
      setCaption('Stockfish is calculating best move...');
      try {
        const analysis = await engineRef.current.analyze(board.fen(), movetimeMs, historySoFar);
        if (!analysis.bestMoveUci || analysis.bestMoveUci === '(none)') {
          setPhase('idle');
          return;
        }
        const from = analysis.bestMoveUci.slice(0, 2);
        const to = analysis.bestMoveUci.slice(2, 4);
        const promotion = analysis.bestMoveUci.length > 4 ? analysis.bestMoveUci[4] : undefined;
        const replyMove = board.move({ from, to, promotion });
        const nextFen = board.fen();
        const nextHistory = [...historySoFar, replyMove.san];
        setFen(nextFen);
        setMoveHistorySan(nextHistory);

        const spoken = formatMoveForSpeech(replyMove, {
          isCheck: board.isCheck(),
          isCheckmate: board.isCheckmate(),
          isStalemate: board.isStalemate(),
        });
        setLastEngineSpeech(spoken);
        await speakAndMaybeResume(spoken, shouldResumeListen && !board.isGameOver());
      } catch (err) {
        playCue('error');
        const msg = err instanceof Error ? err.message : 'Stockfish error';
        setCaption(msg);
        setPhase('idle');
      }
    },
    [movetimeMs, speakAndMaybeResume],
  );

  const handleNewGame = useCallback(
    async (side: Side, announce: boolean) => {
      listenerRef.current.stop();
      stopSpeaking();
      const fresh = new Chess();
      setFen(fresh.fen());
      setUserSide(side);
      setMoveHistorySan([]);
      setLastUserSpeech(side === 'w' ? 'New game. You play White.' : 'New game. You play Black.');
      setLastEngineSpeech(side === 'w' ? 'Say your opening move' : 'Stockfish is thinking...');
      if (side === 'b') {
        await playStockfishReply(fresh, [], true);
      } else if (announce) {
        await speakAndMaybeResume('New game started. White to move.', true);
      } else {
        setPhase('idle');
        setCaption('New game ready. White to move.');
      }
    },
    [playStockfishReply, speakAndMaybeResume],
  );

  const processTranscriptAlternatives = useCallback(
    async (alternatives: string[]) => {
      const currentBoard = restoreGame(fen, moveHistorySan);
      const legalMoves = currentBoard.moves({ verbose: true }) as Move[];

      // Score alternatives cleanly: pick first valid move or command
      let resolved = parseSpokenInput(alternatives[0] ?? '', legalMoves);
      for (const alt of alternatives) {
        const candidate = parseSpokenInput(alt, legalMoves);
        if (candidate.kind === 'move' || candidate.kind === 'command') {
          resolved = candidate;
          break;
        }
        if (candidate.kind === 'ambiguous' && resolved.kind === 'unrecognized') {
          resolved = candidate;
        }
      }

      if (resolved.kind === 'command') {
        playCue('ack');
        switch (resolved.command) {
          case 'stop':
            setAutoLoop(false);
            listenerRef.current.stop();
            stopSpeaking();
            void stopAndroidVoiceService();
            setPhase('idle');
            setCaption('Paused listening.');
            return;
          case 'repeat':
            await speakAndMaybeResume(lastEngineSpeech, true);
            return;
          case 'new_game':
            await handleNewGame(userSide, true);
            return;
          case 'play_white':
            await handleNewGame('w', true);
            return;
          case 'play_black':
            await handleNewGame('b', true);
            return;
          case 'undo': {
            if (moveHistorySan.length === 0) {
              await speakAndMaybeResume('Nothing to undo.', true);
              return;
            }
            const replay = new Chess();
            const dropCount = currentBoard.turn() === userSide && moveHistorySan.length >= 2 ? 2 : 1;
            const kept = moveHistorySan.slice(0, Math.max(0, moveHistorySan.length - dropCount));
            for (const san of kept) {
              replay.move(san);
            }
            setFen(replay.fen());
            setMoveHistorySan(kept);
            setLastUserSpeech('Move undone');
            await speakAndMaybeResume('Move undone. Your turn.', true);
            return;
          }
          case 'hint':
          case 'evaluate': {
            if (!engineRef.current) return;
            setPhase('thinking');
            const analysis = await engineRef.current.analyze(currentBoard.fen(), movetimeMs, moveHistorySan);
            if (resolved.command === 'evaluate') {
              const evalText = formatEvaluationForSpeech(
                analysis.scoreCp,
                analysis.mateIn,
                currentBoard.turn(),
              );
              await speakAndMaybeResume(evalText, true);
            } else if (analysis.bestMoveUci && analysis.bestMoveUci !== '(none)') {
              const probe = new Chess(currentBoard.fen());
              const hintMove = probe.move({
                from: analysis.bestMoveUci.slice(0, 2),
                to: analysis.bestMoveUci.slice(2, 4),
                promotion: analysis.bestMoveUci.length > 4 ? analysis.bestMoveUci[4] : undefined,
              });
              const hintSpeech = `Suggested move: ${formatMoveForSpeech(hintMove)}`;
              await speakAndMaybeResume(hintSpeech, true);
            }
            return;
          }
          case 'legal_moves': {
            const sample = legalMoves
              .slice(0, 6)
              .map((m) => m.san.replace(/[+#]/g, ''))
              .join(', ');
            await speakAndMaybeResume(
              `${legalMoves.length} legal moves. For example: ${sample}.`,
              true,
            );
            return;
          }
        }
      }

      if (resolved.kind === 'move') {
        if (currentBoard.turn() !== userSide) {
          await speakAndMaybeResume('Wait, it is Stockfish turn.', false);
          return;
        }
        playCue('ack');
        const executed = currentBoard.move(resolved.move.san);
        const nextHistory = [...moveHistorySan, executed.san];
        setFen(currentBoard.fen());
        setMoveHistorySan(nextHistory);
        const userText = formatMoveForSpeech(executed, {
          isCheck: currentBoard.isCheck(),
          isCheckmate: currentBoard.isCheckmate(),
          isStalemate: currentBoard.isStalemate(),
        });
        setLastUserSpeech(userText);
        await playStockfishReply(currentBoard, nextHistory, true);
        return;
      }

      if (resolved.kind === 'ambiguous') {
        playCue('error');
        await speakAndMaybeResume(resolved.prompt, true);
        return;
      }

      playCue('error');
      const heard = alternatives[0] ? `Heard "${alternatives[0]}". ` : '';
      setCaption(`${heard}Didn't catch a legal move. Try "pawn e4" or "echo 4".`);
      await speakAndMaybeResume('Say again, like pawn e4.', true);
    },
    [
      fen,
      handleNewGame,
      lastEngineSpeech,
      moveHistorySan,
      movetimeMs,
      playStockfishReply,
      speakAndMaybeResume,
      userSide,
    ],
  );

  const startListening = useCallback(() => {
    if (!sttSupported) {
      setCaption('Browser mic recognition unavailable here — use the text input below.');
      return;
    }
    if (game.isGameOver()) {
      void speakAndMaybeResume('Game is over. Say new game to play again.', false);
      return;
    }
    void acquireWakeLock();
    stopSpeaking();
    playCue('listen');
    setPhase('listening');
    setCaption('Listening... say your move (e.g. "White plays pawn e4")');

    listenerRef.current.start({
      onInterim: (text) => setCaption(`Hearing: "${text}"`),
      onFinal: (alternatives) => {
        void processTranscriptAlternatives(alternatives);
      },
      onError: (code) => {
        void stopAndroidVoiceService();
        if (code === 'not-allowed') {
          setAutoLoop(false);
          setPhase('idle');
          setCaption('Microphone permission blocked. Allow mic access or type moves below.');
        } else if (code === 'network') {
          setAutoLoop(false);
          setPhase('idle');
          setCaption(
            'Browser SpeechRecognition needs network on this device; use typed moves below offline.',
          );
        } else if (code === 'no-speech') {
          setPhase('idle');
          setCaption('No speech heard. Tap the mic to try again.');
        } else {
          setPhase('idle');
          setCaption(`Mic paused (${code}). Tap to talk.`);
        }
      },
      onEnd: () => {
        setPhase((prev) => (prev === 'listening' ? 'idle' : prev));
      },
    });
  }, [acquireWakeLock, game, processTranscriptAlternatives, speakAndMaybeResume, sttSupported]);

  const startListeningRef = useRef<() => void>(startListening);
  startListeningRef.current = startListening;

  const handleMainTap = () => {
    if (phase === 'listening') {
      listenerRef.current.stop();
      void stopAndroidVoiceService();
      setPhase('idle');
      setCaption('Paused. Tap to talk.');
      return;
    }
    if (phase === 'speaking') {
      stopSpeaking();
      startListening();
      return;
    }
    if (phase === 'thinking') {
      return;
    }
    startListening();
  };

  const handleTypedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = typedInput.trim();
    if (!text) return;
    setTypedInput('');
    void processTranscriptAlternatives([text]);
  };

  const handleSkillChange = (nextSkill: number) => {
    setSkillLevel(nextSkill);
    void engineRef.current?.setSkillLevel(nextSkill);
  };

  const handleInstallClick = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
        setInstallPrompt(null);
      }
      return;
    }
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    setInstallHelp(
      isIos
        ? 'On iPhone Safari: tap Share (↑) at the bottom, then "Add to Home Screen".'
        : 'In Chrome/Edge: open browser menu (⋮) → "Install app" (or "Add to Home screen").',
    );
  };

  const talkTitle =
    phase === 'listening'
      ? 'Listening...'
      : phase === 'thinking'
        ? 'Thinking...'
        : phase === 'speaking'
          ? 'Speaking...'
          : 'Tap to Talk';

  const talkSub =
    phase === 'listening'
      ? 'Tap to pause mic'
      : phase === 'thinking'
        ? 'Stockfish 19 computing'
        : phase === 'speaking'
          ? 'Tap to interrupt & reply'
          : isUserTurn
            ? `${userSide === 'w' ? 'White' : 'Black'} to move`
            : game.isGameOver()
              ? 'Game over — tap New Game'
              : 'Tap to resume';

  return (
    <main className="app">
      <header className="topbar">
        <div className="brand">
          <img src="/icon.svg" alt="ChessBud" />
          <div>
            <div className="brand-title">ChessBud</div>
            <div className="brand-sub">Audio-Only Voice Chess</div>
          </div>
        </div>
        <div className="pills">
          <span className={`pill ${engineReady ? 'ok' : engineError ? 'warn' : ''}`}>
            {engineReady ? 'Stockfish 19 Offline' : engineError ? 'Engine Error' : 'Loading Engine...'}
          </span>
          <span className={`pill ${online ? 'ok' : 'warn'}`}>
            {online ? 'Online' : 'Offline Mode'}
          </span>
        </div>
      </header>

      {!isInstalled && (
        <div className="install-banner">
          <span>
            {installHelp ?? 'Install ChessBud on your device for 1-tap offline use.'}
          </span>
          <button type="button" className="install-btn" onClick={() => void handleInstallClick()}>
            ⬇️ Install App
          </button>
        </div>
      )}

      <a
        className="download-apk"
        href="https://github.com/sixteenpython/chessbud/releases/latest/download/ChessBud.apk"
        target="_blank"
        rel="noreferrer"
      >
        ⬇️ Download Android APK
      </a>

      <section className="exchange-card" aria-live="polite">
        <div className="exchange-row">
          <span className="exchange-label">You ({userSide === 'w' ? 'White' : 'Black'})</span>
          <span className="exchange-text">{lastUserSpeech}</span>
        </div>
        <div className="exchange-row">
          <span className="exchange-label">
            ChessBud ({userSide === 'w' ? 'Black' : 'White'} · Stockfish)
          </span>
          <span className="exchange-text reply">{lastEngineSpeech}</span>
        </div>
        <div className="turn-meta">
          <span>Move {Math.floor(moveHistorySan.length / 2) + 1}</span>
          <span>
            {game.isCheckmate()
              ? 'Checkmate'
              : game.isDraw()
                ? 'Draw'
                : game.isCheck()
                  ? 'Check!'
                  : `${currentTurn === 'w' ? 'White' : 'Black'} to move`}
          </span>
        </div>
      </section>

      <section className="talk-stage">
        <button
          type="button"
          className={`talk-btn ${phase}`}
          onClick={handleMainTap}
          disabled={!engineReady}
          aria-label={talkTitle}
        >
          <span className="talk-icon" aria-hidden="true">
            {phase === 'listening' ? '🎙️' : phase === 'thinking' ? '⚙️' : phase === 'speaking' ? '🔊' : '♟️'}
          </span>
          <span className="talk-label">{talkTitle}</span>
          <span className="talk-hint">{talkSub}</span>
        </button>
        <div className="live-caption">
          <strong>Status:</strong> {engineError ?? caption}
        </div>
      </section>

      <div className="toggles-row">
        <button
          type="button"
          className={`toggle-chip ${autoLoop ? 'active' : ''}`}
          onClick={() => setAutoLoop((v) => !v)}
        >
          {autoLoop ? '🔁 Hands-Free Loop: ON' : '⏯️ Push-to-Talk'}
        </button>
        <button
          type="button"
          className="toggle-chip"
          onClick={() => void handleNewGame(userSide === 'w' ? 'b' : 'w', true)}
          disabled={phase === 'thinking'}
        >
          🔄 Play as {userSide === 'w' ? 'Black' : 'White'}
        </button>
      </div>

      <div className="controls-grid">
        <button
          type="button"
          className="btn"
          onClick={() => void speakAndMaybeResume(lastEngineSpeech, false)}
        >
          Repeat
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => void processTranscriptAlternatives(['undo'])}
          disabled={moveHistorySan.length === 0 || phase === 'thinking'}
        >
          Undo
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => void processTranscriptAlternatives(['hint'])}
          disabled={game.isGameOver() || phase === 'thinking' || !engineReady}
        >
          Hint
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => void handleNewGame(userSide, true)}
          disabled={phase === 'thinking'}
        >
          New Game
        </button>
      </div>

      <form className="fallback-form" onSubmit={handleTypedSubmit}>
        <input
          className="fallback-input"
          type="text"
          value={typedInput}
          onChange={(e) => setTypedInput(e.target.value)}
          placeholder='Say or type a move (e.g. "White plays pawn e4")'
          aria-label="Type a chess move or command"
        />
        <button className="btn primary" type="submit" disabled={!engineReady || phase === 'thinking'}>
          Send
        </button>
      </form>

      <button
        type="button"
        className="btn"
        onClick={() => setShowDetails((s) => !s)}
      >
        {showDetails ? 'Hide Engine & Move Log ▲' : `Engine Settings & Move Log (${moveHistorySan.length}) ▼`}
      </button>

      {showDetails && (
        <section className="drawer">
          <div className="settings-row">
            <label htmlFor="skill-select">Stockfish Skill Level</label>
            <select
              id="skill-select"
              value={skillLevel}
              onChange={(e) => handleSkillChange(Number(e.target.value))}
            >
              <option value={5}>Casual (Skill 5)</option>
              <option value={10}>Club (Skill 10)</option>
              <option value={15}>Strong (Skill 15)</option>
              <option value={20}>Maximum (Skill 20 · Stockfish 19)</option>
            </select>
          </div>
          <div className="settings-row">
            <label htmlFor="time-select">Think Time</label>
            <select
              id="time-select"
              value={movetimeMs}
              onChange={(e) => setMovetimeMs(Number(e.target.value))}
            >
              <option value={300}>Instant (0.3s)</option>
              <option value={750}>Balanced (0.75s)</option>
              <option value={1500}>Deep (1.5s)</option>
            </select>
          </div>
          <div className="history-list">
            <strong>Moves:</strong>{' '}
            {moveHistorySan.length === 0
              ? 'No moves yet.'
              : moveHistorySan
                  .reduce<string[]>((acc, san, idx) => {
                    if (idx % 2 === 0) acc.push(`${Math.floor(idx / 2) + 1}. ${san}`);
                    else acc[acc.length - 1] += ` ${san}`;
                    return acc;
                  }, [])
                  .join('  ')}
          </div>
        </section>
      )}
    </main>
  );
}
