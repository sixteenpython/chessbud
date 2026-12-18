import { Chess } from 'chess.js';

export interface EngineAnalysis {
  bestMoveUci: string;
  ponderUci: string | null;
  scoreCp: number | null;
  mateIn: number | null;
  depth: number;
}

export function buildPositionCommand(fen: string, historySan: string[] = []): string {
  if (historySan.length === 0) return `position fen ${fen}`;

  try {
    const replay = new Chess();
    const uciMoves: string[] = [];
    for (const san of historySan) {
      const move = replay.move(san);
      uciMoves.push(`${move.from}${move.to}${move.promotion ?? ''}`);
    }
    if (replay.fen() === fen) {
      return uciMoves.length > 0
        ? `position startpos moves ${uciMoves.join(' ')}`
        : 'position startpos';
    }
  } catch {
    // A FEN may have been imported without its matching move history.
  }
  return `position fen ${fen}`;
}

export class StockfishClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private currentJob: Promise<EngineAnalysis> | null = null;
  private skillLevel = 20;

  async init(skillLevel = 20): Promise<void> {
    this.skillLevel = skillLevel;
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<void>((resolve, reject) => {
      let worker: Worker | null = null;
      let timeoutId = 0;
      try {
        const engineWorker = new Worker('/stockfish/stockfish-19-lite-single.js');
        worker = engineWorker;
        this.worker = engineWorker;

        let uciOk = false;
        const onInitError = (err: ErrorEvent) => {
          engineWorker.removeEventListener('message', onInitMessage);
          engineWorker.removeEventListener('error', onInitError);
          engineWorker.terminate();
          if (this.worker === engineWorker) {
            this.worker = null;
            this.readyPromise = null;
          }
          window.clearTimeout(timeoutId);
          reject(new Error(err.message || 'Failed to start offline Stockfish worker.'));
        };
        const onInitMessage = (event: MessageEvent<unknown>) => {
          const line = String(event.data ?? '').trim();
          if (line === 'uciok' && !uciOk) {
            uciOk = true;
            engineWorker.postMessage(`setoption name Skill Level value ${this.skillLevel}`);
            engineWorker.postMessage('isready');
          } else if (line === 'readyok') {
            engineWorker.removeEventListener('message', onInitMessage);
            engineWorker.removeEventListener('error', onInitError);
            window.clearTimeout(timeoutId);
            resolve();
          }
        };

        engineWorker.addEventListener('message', onInitMessage);
        engineWorker.addEventListener('error', onInitError);
        timeoutId = window.setTimeout(() => {
          onInitError(new ErrorEvent('error', { message: 'Stockfish worker initialization timed out.' }));
        }, 15000);
        engineWorker.postMessage('uci');
      } catch (err) {
        worker?.terminate();
        if (this.worker === worker) this.worker = null;
        this.readyPromise = null;
        reject(err instanceof Error ? err : new Error('Failed to initialize Stockfish.'));
      }
    });

    return this.readyPromise;
  }

  async setSkillLevel(skillLevel: number): Promise<void> {
    this.skillLevel = Math.max(0, Math.min(20, Math.round(skillLevel)));
    await this.init(this.skillLevel);
    this.worker?.postMessage(`setoption name Skill Level value ${this.skillLevel}`);
  }

  async analyze(fen: string, movetimeMs = 750, historySan: string[] = []): Promise<EngineAnalysis> {
    await this.init(this.skillLevel);
    if (!this.worker) {
      throw new Error('Stockfish worker is unavailable.');
    }

    // Serialize engine requests cleanly
    const run = async (): Promise<EngineAnalysis> => {
      await this.init(this.skillLevel);
      const worker = this.worker!;
      return new Promise<EngineAnalysis>((resolve, reject) => {
        let latestCp: number | null = null;
        let latestMate: number | null = null;
        let latestDepth = 0;
        let timeoutId = 0;

        const cleanup = () => {
          window.clearTimeout(timeoutId);
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
        };

        const resetWorker = () => {
          if (this.worker === worker) {
            worker.terminate();
            this.worker = null;
            this.readyPromise = null;
          }
        };

        const onError = (event: ErrorEvent) => {
          cleanup();
          resetWorker();
          reject(new Error(event.message || 'Stockfish worker stopped unexpectedly.'));
        };

        const onMessage = (event: MessageEvent<unknown>) => {
          const line = String(event.data ?? '').trim();
          if (line.startsWith('info ')) {
            const depthMatch = line.match(/\bdepth\s+(\d+)/);
            if (depthMatch) latestDepth = Number(depthMatch[1]);
            const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
            if (cpMatch) {
              latestCp = Number(cpMatch[1]);
              latestMate = null;
            }
            const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
            if (mateMatch) {
              latestMate = Number(mateMatch[1]);
              latestCp = null;
            }
          } else if (line.startsWith('bestmove ')) {
            cleanup();
            const parts = line.split(/\s+/);
            const bestMoveUci = parts[1] ?? '(none)';
            const ponderIdx = parts.indexOf('ponder');
            const ponderUci = ponderIdx !== -1 && parts[ponderIdx + 1] ? parts[ponderIdx + 1] : null;
            resolve({
              bestMoveUci,
              ponderUci,
              scoreCp: latestCp,
              mateIn: latestMate,
              depth: latestDepth,
            });
          }
        };

        timeoutId = window.setTimeout(() => {
          cleanup();
          // Terminating prevents a late bestmove from a timed-out search being
          // mistaken for the next queued search's answer.
          resetWorker();
          reject(new Error('Stockfish analysis timed out.'));
        }, Math.max(20000, movetimeMs + 15000));

        worker.addEventListener('message', onMessage);
        worker.addEventListener('error', onError);
        worker.postMessage(buildPositionCommand(fen, historySan));
        worker.postMessage(`go movetime ${movetimeMs}`);
      });
    };

    const nextJob = (this.currentJob ? this.currentJob.catch(() => undefined) : Promise.resolve()).then(run);
    this.currentJob = nextJob;
    void nextJob.then(
      () => { if (this.currentJob === nextJob) this.currentJob = null; },
      () => { if (this.currentJob === nextJob) this.currentJob = null; },
    );
    return nextJob;
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.currentJob = null;
  }
}
