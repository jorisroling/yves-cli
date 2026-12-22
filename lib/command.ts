import { Command } from "@cliffy/command";
import { Main, type MainOptions } from "./main.ts";
import { reportError } from "./custom_error.ts";
import { VERSION } from "./version.ts";
import { checkForUpdate } from "./update_check.ts";

export default async function () {
  const isInfoFlag = Deno.args.includes("--version") ||
    Deno.args.includes("-V") || Deno.args.includes("--help") ||
    Deno.args.includes("-h");
  if (isInfoFlag) await checkForUpdate(true);

  await new Command()
    .name("yves")
    .version(VERSION)
    .arguments("[files...:string]")
    .option("--no-pretty", "no pretty formatting")
    .option("--no-color", "no color")
    .option("-m, --max-length <n:number>", "max length")
    .option("-r, --root <path:string>", "set dot notated root field")
    .option("-f, --fields <fields:string>", "comma separated fields")
    .option("-q, --query <expr:string>", "query data with expr (ala mongo)")
    .option("--no-json", "disable JSON output")
    .option("--js", "disable JSON output (alias for --no-json)")
    .action((opts, ...files: string[]) => {
      checkForUpdate();
      const options: MainOptions = {
        color: opts.color,
        pretty: opts.pretty,
        json: opts.js ? false : opts.json,
        root: opts.root,
        fields: opts.fields,
        query: opts.query,
      };
      if (opts.maxLength != null) {
        options.maxLength = opts.maxLength;
      }

      try {
        const main = new Main(options);
        main.command(files);
      } catch (err) {
        reportError(err, opts.color);
      }
    })
    .parse(Deno.args);
}
