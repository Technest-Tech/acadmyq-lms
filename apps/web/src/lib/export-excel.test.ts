import { inflateRawSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { exportRowsToExcel } from "./export-excel";

// The file a trainer opens in Excel. Names, emails and phones are typed by strangers on a public
// site, so a cell must stay text whatever it starts with; an amount must stay a number.

const made: Buffer[] = [];

vi.mock("write-excel-file/browser", async () => {
  const write = (await import("write-excel-file/node")).default as unknown as (
    ...args: unknown[]
  ) => { toBuffer: () => Promise<Buffer> };
  return {
    default: (...args: unknown[]) => ({
      toFile: async () => {
        made.push(await write(...args).toBuffer());
      },
    }),
  };
});

/** The parts of the zip whose name matches, unpacked. */
function parts(file: Buffer, name: RegExp): string {
  let out = "";
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = file.readUInt32LE(end + 16);
  for (let i = 0; i < file.readUInt16LE(end + 10); i++) {
    const nameLength = file.readUInt16LE(at + 28);
    const local = file.readUInt32LE(at + 42);
    if (name.test(file.toString("utf8", at + 46, at + 46 + nameLength))) {
      const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
      const bytes = file.subarray(start, start + file.readUInt32LE(at + 20));
      out += (file.readUInt16LE(at + 10) === 0 ? bytes : inflateRawSync(bytes)).toString("utf8");
    }
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return out;
}

afterEach(() => {
  made.length = 0;
});

it("writes what looks like a formula as text, and an amount as a number", async () => {
  const names = ['=HYPERLINK("http://x.test","click")', "+201001234567", "-1+2", "@SUM(A1)"];
  await exportRowsToExcel({
    fileName: "learners",
    rows: names.map((name) => ({ name, amount: 350.5 })),
    columns: [
      { header: "Name", value: (r) => r.name },
      { header: "Amount", value: (r) => r.amount, numeric: true },
    ],
  });

  const sheet = parts(made[0]!, /worksheets\/sheet1\.xml$/);
  expect(sheet).not.toMatch(/<f[ >]/);
  expect(sheet.match(/<v>350\.5<\/v>/g)).toHaveLength(4);
  const text = sheet + parts(made[0]!, /sharedStrings\.xml$/);
  for (const name of names) expect(text).toContain(name.replaceAll('"', "&quot;").slice(0, 10));
  // Nothing but the amounts is a plain number cell.
  expect(sheet.match(/<c [^>]*r="A[2-5]"[^>]*>/g)!.every((cell) => /t="(s|inlineStr)"/.test(cell))).toBe(true);
});
