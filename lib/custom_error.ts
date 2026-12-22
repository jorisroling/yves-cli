import { red } from "@std/fmt/colors";

export default class CustomError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "CustomError";
  }
}

/*
 * Print an expected failure as one line and mark the run as failed.
 * Anything that is not a CustomError is a bug and is rethrown.
 */
export function reportError(err: unknown, color = false): void {
  if (!(err instanceof CustomError)) throw err;
  const line = `ERROR: ${err.message}`;
  console.error(color ? red(line) : line);
  Deno.exitCode = 1;
}
