import { Effect, Schema } from 'effect';
import { ChildProcess } from 'effect/process';

import { collectProcessOutput, defineTool } from '@yuji/server/helpers/ToolHelper';

const ExecuteCommandSchema = Schema.Struct({
  command: Schema.String.annotate({
    description: 'The precise and pragmatic OS-native shell command to be executed.',
  }),
  cwd: Schema.String.annotate({
    description: 'The designated working directory for command execution.',
  }),
});

export const ExecuteCommand = defineTool(
  'execute_command',
  `USE this as the tool of last resort, only when no existing specialized function can fulfill the directive. The command hierarchy is as follows: first, attempt modern, powerful CLI tools if available (e.g., prefer 'rg' over 'grep'); second, as a final fallback, use OS-native commands, being acutely aware of platform-specific syntax (e.g., 'findstr' on Windows vs. 'grep' on Linux). Chain multiple commands with shell operators like '&&' or ';' within a single invocation. A silent, non-error response signifies success; do not speculate on failure without explicit evidence.`,
  ExecuteCommandSchema,
  ({ command, cwd }) =>
    Effect.gen(function* () {
      const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
      const flag = process.platform === 'win32' ? '/c' : '-c';
      const { stdout, stderr, exitCode } = yield* collectProcessOutput(ChildProcess.make(shell, [flag, command], { cwd }));
      if (exitCode !== 0) {
        return { error: stderr.trim() || stdout.trim() || `Command exited with code ${exitCode}` };
      }
      return stdout;
    }).pipe(Effect.catch((error) => Effect.succeed({ error: String(error) }))),
);
