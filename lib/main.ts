import process from "node:process";
import yves from "yves";
import OutputStream from "./output_stream.ts";
import CustomError, { reportError } from "./custom_error.ts";
import _sift from "sift";
import _jsonic from "jsonic";

// These npm packages have type exports incompatible with Deno's module resolution
const sift = _sift as unknown as (
  query: Record<string, unknown>,
) => (item: unknown) => boolean;
const jsonic = _jsonic as unknown as (text: string) => Record<string, unknown>;

// deno-lint-ignore no-explicit-any
function defaults(target: any, ...sources: any[]): any {
  for (const source of sources) {
    if (source) {
      for (const key of Object.keys(source)) {
        if (target[key] === undefined) {
          target[key] = source[key];
        }
      }
    }
  }
  return target;
}

function get(obj: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce(
    (o: unknown, k: string) => (o as Record<string, unknown>)?.[k],
    obj,
  );
}

function pick(
  obj: Record<string, unknown>,
  keys: string[],
): Record<string, unknown> {
  return Object.fromEntries(
    keys.filter((k) => k in obj).map((k) => [k, obj[k]]),
  );
}

export interface MainOptions {
  color?: boolean;
  pretty?: boolean;
  json?: boolean;
  root?: string;
  fields?: string;
  query?: string;
  maxLength?: number;
  hideFunctions?: boolean;
  styles?: Record<string, string>;
}

/*
 * Gets input, parses as JSON, and writes output to its stream.
 */
export class Main {
  options: MainOptions;
  outputStream: OutputStream;
  outputFn: (obj: unknown) => void;

  constructor(options: MainOptions = {}) {
    this.options = defaults(
      {} as MainOptions,
      options,
      { color: true },
      yves.defaults,
    );
    defaults(this.options.styles ?? {}, yves.defaults.styles);
    this.outputStream = new OutputStream({ color: this.options.color });
    this.outputFn = this.getOutputFn();
  }

  getOutputFn(): (obj: unknown) => void {
    return yves.inspector({
      styles: this.options.styles,
      maxLength: this.options.maxLength,
      pretty: this.options.pretty,
      json: this.options.json,
      hideFunctions: this.options.hideFunctions,
      stream: this.outputStream,
    });
  }

  /*
   * Parse any JSON value. Returns undefined for empty input, so there is
   * nothing to print. Throws a CustomError for invalid JSON.
   */
  parse(json: string, source = "input"): unknown {
    const text = (json.startsWith(")]}',") ? json.substring(5) : json).trim();
    if (text === "") return undefined;
    try {
      return JSON.parse(text);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new CustomError(`invalid JSON in ${source}: ${reason}`);
    }
  }

  doProcess(object: unknown): void {
    if (this.options.root) {
      object = get(object as Record<string, unknown>, this.options.root);
    }

    if (this.options.query) {
      if (Array.isArray(object)) {
        const expr = JSON.parse(JSON.stringify(jsonic(this.options.query)));
        object = object.filter(sift(expr));
      } else {
        throw new CustomError(
          `Data root is not of type array (but of type ${typeof object}), so query is not possible.` +
            (this.options.root ? "" : " Maybe --root can help?"),
        );
      }
    }

    if (this.options.fields) {
      if (Array.isArray(object)) {
        const fields = this.options.fields.split(",");
        object = object.map((item: Record<string, unknown>) =>
          pick(item, fields)
        );
      } else {
        throw new CustomError(
          `Data root is not of type array (but of type ${typeof object}), so fields is not possible.` +
            (this.options.root ? "" : " Maybe --root can help?"),
        );
      }
    }

    this.outputFn(object);
  }

  /*
   * Accept input from a list of filenames.
   * Read, parse, and output each in sequence.
   */
  forFiles(filenames: string[]): void {
    for (const filename of filenames) {
      try {
        this.processText(this.readFile(filename), filename);
      } catch (err) {
        reportError(err, this.options.color);
      }
    }
  }

  readFile(filename: string): string {
    try {
      return Deno.readTextFileSync(filename);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new CustomError(`cannot read ${filename}: ${reason}`);
    }
  }

  processText(text: string, source: string): void {
    const object = this.parse(text, source);
    if (object === undefined) return;
    this.doProcess(object);
  }

  /*
   * Accept input from a stream, then parse and output.
   */
  fromStream(stream: NodeJS.ReadableStream): void {
    stream.on("data", (chunk: string) => {
      this._capture += chunk;
    });
    stream.on("end", () => {
      try {
        this.processText(this._capture, "stdin");
      } catch (err) {
        reportError(err, this.options.color);
      }
    });
  }

  private _capture = "";

  /*
   * Called for the command-line.
   */
  command(args: string[]): void {
    this.outputStream.pipe(process.stdout);
    if (args.length > 0) {
      this.forFiles(args);
    } else {
      process.stdin.resume();
      process.stdin.on("end", () => setTimeout(() => Deno.exit(), 0));
      this.fromStream(process.stdin);
    }
  }
}
