import { Effect, FileSystem, Schema, Scope, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import type { ToolDefinition } from '@yuji/client/app/Schema';

type ToolServices = FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner;

interface ToolImplementation {
  readonly name: string;
  readonly readOnly: boolean;
  readonly definition: ToolDefinition;
  readonly execute: (args: unknown) => Effect.Effect<unknown, unknown, ToolServices>;
}

export const defineTool = <A>(
  name: string,
  description: string,
  schema: Schema.ConstraintDecoder<A>,
  execute: (args: A) => Effect.Effect<unknown, unknown, Scope.Scope | ToolServices>,
  options?: { readonly readOnly?: boolean },
): ToolImplementation => {
  const parameters = Schema.toJsonSchemaDocument(schema);
  return {
    name,
    readOnly: options?.readOnly ?? false,
    definition: {
      type: 'function',
      function: {
        name,
        description,
        parameters,
      },
    },
    execute: (args: unknown) =>
      Effect.gen(function* () {
        const decoded = yield* Schema.decodeUnknownEffect(schema)(args);
        return yield* execute(decoded).pipe(Effect.scoped);
      }),
  };
};

export const collectProcessOutput = (command: ChildProcess.Command) =>
  Effect.gen(function* () {
    const child = yield* command;
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [Stream.mkString(Stream.decodeText(child.stdout)), Stream.mkString(Stream.decodeText(child.stderr)), child.exitCode],
      { concurrency: 'unbounded' },
    );
    return { stdout, stderr, exitCode };
  });

interface FileProcessingError {
  readonly path: string;
  readonly error: string;
}

export const forEachFile = <F extends { readonly path: string }, R>(
  files: ReadonlyArray<F>,
  processFile: (file: F) => Effect.Effect<R, unknown, Scope.Scope | ToolServices>,
): Effect.Effect<Array<R | FileProcessingError>, never, Scope.Scope | ToolServices> => {
  const hasUniquePaths = files.length <= 1 || new Set(files.map((f) => f.path)).size === files.length;
  return Effect.forEach(
    files,
    (file) => processFile(file).pipe(Effect.catch((error) => Effect.succeed<FileProcessingError>({ path: file.path, error: String(error) }))),
    { concurrency: hasUniquePaths ? 'unbounded' : 1 },
  );
};
