/** Medición del arranque real del sidecar con una base cifrada sintética grande. */
import { spawn } from 'node:child_process';

/** Clave sintética fija (nunca es una clave real ni se escribe en logs). */
export const SYNTHETIC_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => 0x51 + i));

export interface SidecarRun {
  ms: number;
}

/** Lanza el sidecar, mide hasta `storage_state` con `phase: ready` y lo cierra con `shutdown`. */
export async function measureSidecarOnce(
  binary: string,
  dataDir: string,
  cacheDir: string,
  timeoutMs = 30_000,
): Promise<SidecarRun> {
  const started = process.hrtime.bigint();
  const child = spawn(
    binary,
    ['--data-dir', dataDir, '--cache-dir', cacheDir, '--key-fd', '3'],
    {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      env: { ...process.env, WA_SIDECAR_LOG: 'error' },
    },
  );
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-4000);
  });
  const keyPipe = child.stdio[3];
  if (!keyPipe || !('end' in keyPipe)) {
    child.kill('SIGKILL');
    throw new Error('No se pudo abrir la tubería de la clave del sidecar');
  }
  keyPipe.end(SYNTHETIC_KEY);

  const readyMs = await new Promise<number>((resolve, reject) => {
    let buffer = '';
    let settled = false;
    const finish = (error?: Error, value?: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.off('data', onStdout);
      child.off('exit', onExit);
      if (error) reject(error);
      else resolve(value ?? 0);
    };
    const onStdout = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) {
          try {
            const message = JSON.parse(line) as {
              event?: string;
              data?: { phase?: string; code?: string };
            };
            if (message.event === 'storage_state' && message.data?.phase === 'ready') {
              const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
              finish(undefined, elapsed);
              return;
            }
            if (message.event === 'storage_state' && message.data?.phase === 'error') {
              finish(new Error(`El sidecar falló al arrancar: ${message.data.code ?? 'error'}`));
              return;
            }
          } catch {
            // Línea no JSON: se ignora.
          }
        }
        newline = buffer.indexOf('\n');
      }
    };
    const onExit = (code: number | null) => {
      finish(new Error(`El sidecar terminó antes de estar listo (código ${code}): ${stderr.slice(-500)}`));
    };
    const timer = setTimeout(() => {
      finish(new Error(`El sidecar no estuvo listo en ${timeoutMs} ms: ${stderr.slice(-500)}`));
    }, timeoutMs);
    child.stdout?.on('data', onStdout);
    child.on('exit', onExit);
  });

  // Cierre ordenado para no dejar el WAL sucio en la siguiente repetición.
  try {
    child.stdin?.write('{"v":1,"id":"fin","cmd":"shutdown","args":{}}\n');
    child.stdin?.end();
  } catch {
    // El proceso ya pudo haber terminado.
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 10_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  return { ms: readyMs };
}

export interface SidecarMeasurement {
  warmupMs: number;
  runs: SidecarRun[];
  databaseBytes: number;
}

export async function measureSidecar(
  binary: string,
  dataDir: string,
  cacheDir: string,
  databaseBytes: number,
  runs: number,
  warmups: number,
): Promise<SidecarMeasurement> {
  const warmup: number[] = [];
  for (let i = 0; i < warmups; i += 1) {
    warmup.push((await measureSidecarOnce(binary, dataDir, cacheDir)).ms);
  }
  const measured: SidecarRun[] = [];
  for (let i = 0; i < runs; i += 1) measured.push(await measureSidecarOnce(binary, dataDir, cacheDir));
  return {
    warmupMs: warmup[warmup.length - 1] ?? 0,
    runs: measured,
    databaseBytes,
  };
}
