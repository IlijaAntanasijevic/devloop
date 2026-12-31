import { spawn } from 'node:child_process';

// The helper waits for this process and ends with it, also after a crash.
export function awakeCommand(platform: NodeJS.Platform, pid: number): string[] | null {
  if (platform === 'darwin') return ['caffeinate', '-i', '-w', String(pid)];
  if (platform === 'win32') {
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED holds while the thread that set it lives. Encoded, so no quoting rules apply.
    const script = `Add-Type -Namespace W -Name P -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; [void][W.P]::SetThreadExecutionState([uint32]2147483649); Wait-Process -Id ${pid}`;
    return ['powershell', '-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  }
  return null;
}

// Returns what ends it before the process does.
export function keepAwake(warn: (line: string) => void): () => void {
  const command = awakeCommand(process.platform, process.pid);
  if (!command) return () => {};
  const helper = spawn(command[0], command.slice(1), { stdio: 'ignore', windowsHide: true });
  helper.on('error', (e) => warn(`The computer may go to sleep during the debate: ${e.message}`)).unref();
  return () => helper.kill();
}
