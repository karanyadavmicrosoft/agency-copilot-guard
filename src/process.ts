import spawn from "cross-spawn";

const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;

export interface ProcessRequest {
  executable: string;
  args: string[];
  cwd: string;
  stdin?: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  shouldCancel?: (() => Promise<boolean>) | undefined;
}

export interface ProcessResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
  durationMs: number;
}

function appendBounded(current: string, chunk: Buffer): string {
  const next = current + chunk.toString("utf8");
  if (Buffer.byteLength(next) <= MAX_CAPTURE_BYTES) return next;
  return next.slice(next.length - MAX_CAPTURE_BYTES);
}

export async function runProcess(request: ProcessRequest): Promise<ProcessResult> {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(request.executable, request.args, {
      cwd: request.cwd,
      env: { ...process.env, ...request.env },
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let cancelled = false;
    let settled = false;

    child.stdout!.on("data", (chunk: Buffer) => { stdout = appendBounded(stdout, chunk); });
    child.stderr!.on("data", (chunk: Buffer) => { stderr = appendBounded(stderr, chunk); });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(cancellationPoll);
      reject(error);
    });
    child.on("close", (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(cancellationPoll);
      resolve({ exitCode, stdout, stderr, timedOut, cancelled, durationMs: Date.now() - startedAt });
    });

    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32" && child.pid) {
        spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
      } else {
        child.kill("SIGTERM");
      }
    }, request.timeoutMs);

    const cancellationPoll = setInterval(() => {
      if (!request.shouldCancel || settled || cancelled) return;
      void request.shouldCancel().then((requested) => {
        if (!requested || settled) return;
        cancelled = true;
        if (process.platform === "win32" && child.pid) {
          spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
        } else {
          child.kill("SIGTERM");
        }
      }).catch(() => undefined);
    }, 500);
    cancellationPoll.unref();

    if (request.stdin !== undefined) child.stdin!.end(request.stdin);
    else child.stdin!.end();
  });
}