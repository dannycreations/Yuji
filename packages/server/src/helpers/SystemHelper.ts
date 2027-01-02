import os from 'node:os';
import path from 'node:path';
import { Effect, FileSystem } from 'effect';

export const getFriendlyOSName = (): string => {
  const platform = os.platform();
  switch (platform) {
    case 'win32':
      return 'Windows';
    case 'darwin':
      return 'macOS';
    case 'linux':
      return 'Linux';
    default:
      return `${platform} ${os.release()}`;
  }
};

export const getAvailableShells = (): Effect.Effect<string[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const platform = os.platform();
    const exists = (candidate: string) => fs.exists(candidate).pipe(Effect.catch(() => Effect.succeed(false)));

    const candidates = new Set<string>();

    if (platform === 'win32') {
      const systemRoot = process.env['SystemRoot'] || 'C:\\Windows';
      candidates.add(path.join(systemRoot, 'System32', 'cmd.exe'));
      candidates.add(path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
      candidates.add(path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'));
    } else {
      for (const shell of ['/bin/bash', '/bin/zsh', '/bin/sh', '/usr/bin/bash', '/usr/bin/zsh']) {
        candidates.add(shell);
      }

      const content = yield* fs.readFileString('/etc/shells', 'utf8').pipe(Effect.orElseSucceed(() => ''));
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#')) {
          candidates.add(trimmed);
        }
      }
    }

    const checks = yield* Effect.forEach(Array.from(candidates), (shell) => exists(shell).pipe(Effect.map((ok) => (ok ? shell : null))), {
      concurrency: 'unbounded',
    });
    const shells = checks.filter((shell): shell is string => shell !== null);

    if (shells.length > 0) {
      return shells;
    }

    return [process.env['SHELL'] || process.env['COMSPEC'] || 'unknown'];
  });
