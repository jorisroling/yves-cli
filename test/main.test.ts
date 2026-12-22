import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import CustomError from "../lib/custom_error.ts";
import { Main } from "../lib/main.ts";
import { PassThrough } from "node:stream";
import { compareVersions } from "../lib/update_check.ts";

const fixtures = new URL("./fixtures/", import.meta.url).pathname;
const cli = new URL("../cli.ts", import.meta.url).pathname;

// deno-lint-ignore no-control-regex
const stripAnsi = (str: string): string => str.replace(/\x1B\[[0-9;]*m/g, "");

function collect(main: Main): () => string {
  let output = "";
  main.outputStream.on("data", (chunk: string) => {
    output += chunk;
  });
  return () => output;
}

function run(...args: string[]): string {
  const cmd = new Deno.Command("deno", {
    args: ["run", "--allow-read", "--allow-env", cli, ...args],
    stdout: "piped",
    stderr: "piped",
  });
  const { stdout } = cmd.outputSync();
  return new TextDecoder().decode(stdout);
}

async function runWithStdin(input: string, ...args: string[]): Promise<string> {
  const cmd = new Deno.Command("deno", {
    args: ["run", "--allow-read", "--allow-env", cli, ...args],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  });
  const child = cmd.spawn();
  const writer = child.stdin.getWriter();
  writer.write(new TextEncoder().encode(input));
  writer.close();
  const { stdout } = await child.output();
  return new TextDecoder().decode(stdout);
}

// --- parse ---

Deno.test("parse - parses valid JSON", () => {
  const main = new Main({ color: false });
  assertEquals(main.parse('{"a": 1}'), { a: 1 });
});

Deno.test("parse - strips XSSI prefix", () => {
  const main = new Main({ color: false });
  assertEquals(main.parse(')]}\',{"a": 1}'), { a: 1 });
});

Deno.test("parse - accepts any JSON value, not only objects", () => {
  const main = new Main({ color: false });
  assertEquals(main.parse("[1, 2, 3]"), [1, 2, 3]);
  assertEquals(main.parse('"hi"'), "hi");
  assertEquals(main.parse("42"), 42);
  assertEquals(main.parse("null"), null);
});

Deno.test("parse - returns undefined for empty input", () => {
  const main = new Main({ color: false });
  assertEquals(main.parse(""), undefined);
  assertEquals(main.parse("  \n"), undefined);
});

Deno.test("parse - throws a CustomError naming the source for invalid JSON", () => {
  const main = new Main({ color: false });
  const err = assertThrows(
    () => main.parse("hello world", "x.json"),
    CustomError,
  );
  assertStringIncludes(err.message, "invalid JSON in x.json");
});

// --- file reading ---

Deno.test("file reading - reads and outputs a JSON file", () => {
  const main = new Main({ color: false, pretty: true });
  const getOutput = collect(main);
  main.forFiles([fixtures + "a.json"]);
  assertStringIncludes(stripAnsi(getOutput()), "a: 1");
});

Deno.test("file reading - reads multiple files", () => {
  const main = new Main({ color: false, pretty: true });
  const getOutput = collect(main);
  main.forFiles([fixtures + "a.json", fixtures + "a.json"]);
  const output = stripAnsi(getOutput());
  assertEquals(output.split("a: 1").length - 1, 2);
});

// --- stream reading ---

Deno.test("stream reading - reads JSON from a stream", async () => {
  const main = new Main({ color: false, pretty: true });
  const getOutput = collect(main);

  const stream = new PassThrough();
  main.fromStream(stream);
  stream.end('{"a": 9}');

  await new Promise((resolve) => setTimeout(resolve, 50));
  assertStringIncludes(stripAnsi(getOutput()), "a: 9");
});

// --- --root option ---

Deno.test("--root - navigates to a nested field", () => {
  const main = new Main({ color: false, pretty: true, root: "foo.bar" });
  const getOutput = collect(main);
  main.doProcess({ foo: { bar: { baz: 42 } } });
  assertStringIncludes(stripAnsi(getOutput()), "baz: 42");
});

Deno.test("--root - navigates into a wrapped response", () => {
  const data = JSON.parse(Deno.readTextFileSync(fixtures + "b.json"));
  const main = new Main({
    color: false,
    pretty: true,
    root: "results",
    fields: "id",
  });
  const getOutput = collect(main);
  main.doProcess(data);
  assertStringIncludes(stripAnsi(getOutput()), "id: 199356");
});

// --- --query option ---

Deno.test("--query - filters array by exact match", () => {
  const data = JSON.parse(Deno.readTextFileSync(fixtures + "c.json"));
  const main = new Main({
    color: false,
    pretty: true,
    query: '{"id": 199356}',
  });
  const getOutput = collect(main);
  main.doProcess(data);
  const output = stripAnsi(getOutput());
  assertStringIncludes(output, "199356");
  assert(!output.includes("199368"));
});

Deno.test("--query - accepts jsonic relaxed syntax (unquoted keys, no braces)", () => {
  const data = JSON.parse(Deno.readTextFileSync(fixtures + "c.json"));
  const main = new Main({ color: false, pretty: true, query: "id:199356" });
  const getOutput = collect(main);
  main.doProcess(data);
  const output = stripAnsi(getOutput());
  assertStringIncludes(output, "199356");
  assert(!output.includes("199368"));
});

Deno.test("--query - accepts jsonic single-quoted string values", () => {
  const data = JSON.parse(Deno.readTextFileSync(fixtures + "c.json"));
  const main = new Main({
    color: false,
    pretty: true,
    query: "author:'Piet Pieterse'",
  });
  const getOutput = collect(main);
  main.doProcess(data);
  const output = stripAnsi(getOutput());
  assertStringIncludes(output, "Piet Pieterse");
  assertStringIncludes(output, "199356");
  assert(!output.includes("199368"));
});

Deno.test("--query - accepts jsonic multiple key-value pairs", () => {
  const data = JSON.parse(Deno.readTextFileSync(fixtures + "c.json"));
  const main = new Main({
    color: false,
    pretty: true,
    query: "status:published,premium:false,id:199356",
  });
  const getOutput = collect(main);
  main.doProcess(data);
  const output = stripAnsi(getOutput());
  assertStringIncludes(output, "199356");
  assert(!output.includes("199368"));
});

Deno.test("--query - accepts jsonic nested object syntax", () => {
  const data = JSON.parse(Deno.readTextFileSync(fixtures + "c.json"));
  const main = new Main({
    color: false,
    pretty: true,
    query: "properties:{kiosk_type:Article},id:172106",
  });
  const getOutput = collect(main);
  main.doProcess(data);
  const output = stripAnsi(getOutput());
  assertStringIncludes(output, "172106");
  assert(!output.includes("199356"));
});

Deno.test("--query - filters with $in operator", () => {
  const data = JSON.parse(Deno.readTextFileSync(fixtures + "c.json"));
  const main = new Main({
    color: false,
    pretty: true,
    query: "id:{$in:[199356,199368]}",
  });
  const getOutput = collect(main);
  main.doProcess(data);
  const output = stripAnsi(getOutput());
  assertStringIncludes(output, "199356");
  assertStringIncludes(output, "199368");
  assert(!output.includes("199365"));
});

Deno.test("--query - errors when data is not an array", () => {
  const main = new Main({ color: false, query: '{"id": 1}' });
  assertThrows(
    () => main.doProcess({ id: 1 }),
    CustomError,
    "not of type array",
  );
});

// --- --fields option ---

Deno.test("--fields - picks specified fields from array items", () => {
  const main = new Main({ color: false, pretty: true, fields: "id,title" });
  const getOutput = collect(main);
  main.doProcess([
    { id: 1, title: "a", extra: "x" },
    { id: 2, title: "b", extra: "y" },
  ]);
  const output = stripAnsi(getOutput());
  assertStringIncludes(output, "id: 1");
  assertStringIncludes(output, "title: 'a'");
  assert(!output.includes("extra"));
});

Deno.test("--fields - errors when data is not an array", () => {
  const main = new Main({ color: false, fields: "id" });
  assertThrows(
    () => main.doProcess({ id: 1 }),
    CustomError,
    "not of type array",
  );
});

// --- color output ---

Deno.test("color - strips ANSI codes when color is disabled", () => {
  const main = new Main({ color: false, pretty: true });
  const getOutput = collect(main);
  main.doProcess({ hello: "world" });
  // deno-lint-ignore no-control-regex
  assert(!/\x1B\[/.test(getOutput()));
});

Deno.test("color - does not strip output when color is enabled", () => {
  const main = new Main({ color: true, pretty: true });
  const getOutput = collect(main);
  main.doProcess({ hello: "world" });
  assertStringIncludes(getOutput(), "hello: 'world'");
});

// --- CLI integration ---

Deno.test("CLI - reads a file", () => {
  const output = run(fixtures + "a.json");
  assertStringIncludes(output, '"a": 1');
});

Deno.test("CLI - reads from stdin", async () => {
  const output = await runWithStdin('{"a":9}');
  assertStringIncludes(output, '"a": 9');
});

Deno.test("CLI - supports --no-json for yves-style output", async () => {
  const output = await runWithStdin('{"a":1}', "--no-json");
  assertStringIncludes(output, "a: 1");
  assert(!output.includes('"a"'));
});

Deno.test("CLI - outputs correct version", () => {
  const output = stripAnsi(run("--version"));
  assertMatch(output.trim(), /\d+\.\d+\.\d+/);
});

Deno.test("CLI - supports --query flag", () => {
  const output = run("--query", '{"id": 199356}', fixtures + "c.json");
  assertStringIncludes(output, "199356");
  assert(!output.includes("199368"));
});

// --- version comparison ---

Deno.test("compareVersions - detects newer major version", () => {
  assert(compareVersions("1.1.5", "2.0.0"));
});

Deno.test("compareVersions - detects newer minor version", () => {
  assert(compareVersions("1.1.5", "1.2.0"));
});

Deno.test("compareVersions - detects newer patch version", () => {
  assert(compareVersions("1.1.5", "1.1.6"));
});

Deno.test("compareVersions - returns false for same version", () => {
  assert(!compareVersions("1.1.5", "1.1.5"));
});

Deno.test("compareVersions - returns false for older version", () => {
  assert(!compareVersions("1.1.5", "1.1.4"));
  assert(!compareVersions("1.1.5", "1.0.9"));
  assert(!compareVersions("2.0.0", "1.9.9"));
});

// --- CLI error handling and exit status ---

async function runFull(
  input: string | null,
  ...args: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  const cmd = new Deno.Command("deno", {
    args: ["run", "--allow-read", "--allow-env", cli, "--no-color", ...args],
    stdin: input === null ? "null" : "piped",
    stdout: "piped",
    stderr: "piped",
  });
  const child = cmd.spawn();
  if (input !== null) {
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode(input));
    await writer.close();
  }
  const { code, stdout, stderr } = await child.output();
  const dec = new TextDecoder();
  return { code, stdout: dec.decode(stdout), stderr: dec.decode(stderr) };
}

Deno.test("CLI - prints a top-level array from stdin", async () => {
  const r = await runFull("[1,2,3]");
  assertEquals(r.code, 0);
  assertStringIncludes(r.stdout, "1");
  assert(!r.stdout.includes("undefined"));
});

Deno.test("CLI - prints a top-level string from stdin", async () => {
  const r = await runFull('"hi"');
  assertEquals(r.code, 0);
  assertStringIncludes(r.stdout, "hi");
});

Deno.test("CLI - empty stdin prints nothing and succeeds", async () => {
  const r = await runFull("");
  assertEquals(r.code, 0);
  assertEquals(r.stdout, "");
  assertEquals(r.stderr, "");
});

Deno.test("CLI - invalid JSON on stdin: one-line error, exit 1", async () => {
  const r = await runFull("{bad");
  assertEquals(r.code, 1);
  assertStringIncludes(r.stderr, "ERROR: invalid JSON in stdin");
  assert(!r.stderr.includes("Uncaught"), r.stderr);
});

Deno.test("CLI - invalid JSON in a file: one-line error, exit 1", async () => {
  const file = await Deno.makeTempFile({ suffix: ".json" });
  try {
    await Deno.writeTextFile(file, "{bad");
    const r = await runFull(null, file);
    assertEquals(r.code, 1);
    assertStringIncludes(r.stderr, `ERROR: invalid JSON in ${file}`);
    assert(!r.stderr.includes("Uncaught"), r.stderr);
  } finally {
    await Deno.remove(file);
  }
});

Deno.test("CLI - missing file: one-line error, exit 1", async () => {
  const r = await runFull(null, "/nonexistent/yves-test.json");
  assertEquals(r.code, 1);
  assertStringIncludes(
    r.stderr,
    "ERROR: cannot read /nonexistent/yves-test.json",
  );
  assert(!r.stderr.includes("Uncaught"), r.stderr);
});

Deno.test("CLI - a bad file does not stop the next one", async () => {
  const r = await runFull(
    null,
    "/nonexistent/yves-test.json",
    `${fixtures}a.json`,
  );
  assertEquals(r.code, 1);
  assert(r.stdout.length > 0);
});

Deno.test("CLI - --query on a non-array exits 1", async () => {
  const r = await runFull('{"a":1}', "-q", "{a:1}");
  assertEquals(r.code, 1);
  assertStringIncludes(r.stderr, "not of type array");
});
