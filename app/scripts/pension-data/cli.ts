/**
 * Daily job: checks data.gov.il for Gemel-Net, Pension-Net, and Bituach-Net updates, downloads
 * the last 12 months (+ 1 spare month) only when data actually changed, and writes
 * `pension-products.json` and `pension-products.state.json`.
 *
 * Run from the `app` folder:
 *
 *   npm run pension-data -- [--out public/pension-data] [--force] [--raw-dir <dir>]
 *
 * Setting FORCE=true (or FORCE=1) also skips the catalogue hash pre-check.
 */
import { appendFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { PENSION_DATA_DIR } from "../../src/pensionProducts/format.ts";
import { syncPensionProducts } from "./sync.ts";

function isTruthyEnv(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

function escapeAnnotation(message: string): string {
  return message.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      out: { type: "string", default: `public/${PENSION_DATA_DIR}` },
      force: { type: "boolean", default: false },
      "raw-dir": { type: "string" },
    },
  });

  const force = values.force || isTruthyEnv(process.env.FORCE);
  const result = await syncPensionProducts({
    outDir: values.out,
    force,
    rawDir: values["raw-dir"],
  });

  for (const diag of result.diagnostics) {
    const line = `::${diag.level}::${escapeAnnotation(diag.message)}`;
    if (diag.level === "error") {
      console.error(line);
    } else {
      console.log(line);
    }
  }

  for (const summary of result.summaries) {
    console.log(summary);
  }

  if (process.env.GITHUB_OUTPUT) {
    const changed = result.dataWritten || result.stateWritten;
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `changed=${changed}\ndata_written=${result.dataWritten}\nstate_written=${result.stateWritten}\ndownloaded=${result.downloadedAny}\n`,
    );
  }

  if (result.exitCode !== 0) {
    process.exitCode = result.exitCode;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`::error::${escapeAnnotation(message)}`);
  process.exitCode = 1;
});
