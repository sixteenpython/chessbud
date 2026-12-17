export interface EngineAnalysis {
  bestMoveUci: string;
  ponderUci: string | null;
  scoreCp: number | null;
  mateIn: number | null;
  depth: number;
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
      try {
        const worker = new Worker('/stockfish/stockfish-19-lite-single.js');
        this.worker = worker;

        let uciOk = false;
        const onInitMessage = (event: MessageEvent<unknown>) => {
          const line = String(event.data ?? '').trim();
          if (line === 'uciok' && !uciOk) {
            uciOk = true;
            worker.postMessage(`setoption name Skill Level value ${this.skillLevel}`);
            worker.postMessage('isready');
          } else if (line === 'readyok') {
            worker.removeEventListener('message', onInitMessage);
            resolve();
          }
        };

        worker.addEventListener('message', onInitMessage);
        worker.addEventListener('error', (err) => {
          reject(new Error(err.message || 'Failed to start offline Stockfish worker.'));
        });
        worker.postMessage('uci');
      } catch (err) {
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

  async analyze(fen: string, movetimeMs = 750): Promise<EngineAnalysis> {
    await this.init(this.skillLevel);
    if (!this.worker) {
      throw new Error('Stockfish worker is unavailable.');
    }

    // Serialize engine requests cleanly
    const run = async (): Promise<EngineAnalysis> => {
      const worker = this.worker!;
      return new Promise<EngineAnalysis>((resolve, reject) => {
        let latestCp: number | null = null;
        let latestMate: number | null = null;
        let latestDepth = 0;

        const timeoutId = window.setTimeout(() => {
          worker.removeEventListener('message', onMessage);
          worker.postMessage('stop');
          reject(new Error('Stockfish analysis timed out.'));
        }, Math.max(8000, movetimeMs + 7000));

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
            window.clearTimeout(timeoutId);
            worker.removeEventListener('message', onMessage);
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

        worker.addEventListener('message', onMessage);
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage(`go movetime ${movetimeMs}`);
      });
    };

    const nextJob = (this.currentJob ? this.currentJob.catch(() => undefined) : Promise.resolve()).then(run);
    this.currentJob = nextJob;
    return nextJob;
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.currentJob = null;
  }
}
