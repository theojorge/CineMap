import process from "node:process";
import { readFileSync } from "node:fs";
import { createSession } from "wreq-js";

const raw = readFileSync(0, "utf8");
const { url, headers, payload } = JSON.parse(raw);
let session = null;
try {
  session = await createSession({ browser: "chrome_149", os: "windows" });
  const res = await session.fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  if (res.status < 200 || res.status >= 300) {
    console.error(`HTTP ${res.status} ${text.slice(0, 300)}`);
    process.exitCode = 1;
  } else {
    process.stdout.write(text);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (session) await session.close().catch(() => {});
}
