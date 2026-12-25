// The same renderer as server.mjs, run as a Vercel function: only the browser
// and its fonts differ. Deploy this folder as its own Vercel project.
import chromium from "@sparticuz/chromium";
import { allowed, server } from "../server.mjs";

process.env.FONTCONFIG_FILE = `${process.cwd()}/fonts/fonts.conf`;

let queue = Promise.resolve();

export default function handler(req, res) {
  // no browser, and no waiting, for a caller without the secret
  if (req.method !== "POST" || !allowed(req.headers.authorization)) return server.emit("request", req, res);
  // one browser at a time: two would not fit in the function's memory
  queue = queue
    .then(async () => {
      if (res.destroyed) return; // the caller gave up while waiting
      process.env.CHROME_PATH = await chromium.executablePath();
      process.env.CHROME_FLAGS = chromium.args.filter((a) => !a.startsWith("--headless")).join(" ");
      const closed = new Promise((done) => res.once("close", done));
      server.emit("request", req, res);
      await closed;
    })
    .catch((error) => {
      console.error("render failed:", error.message);
      res.writeHead(500).end();
    });
  return queue;
}
