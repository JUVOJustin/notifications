import { mkdir, readFile, writeFile } from "node:fs/promises";

import { build } from "esbuild";

import { exampleMatrix } from "../examples/subscriptions.mjs";

const snapshot = await exampleMatrix();

const { outputFiles, metafile } = await build({
  entryPoints: ["examples/profile.ts"],
  bundle: true,
  platform: "browser",
  define: { initialMatrix: JSON.stringify(snapshot) },
  write: false,
  metafile: true,
  minify: true,
});

const [script] = outputFiles;

if (
  !script ||
  Object.keys(metafile.inputs).some((path) => path.includes("node_modules/"))
) {
  throw new Error(
    "The browser example must bundle without runtime dependencies"
  );
}

const markup = await readFile("examples/profile.html", "utf-8");

const html = markup.replace("/* application */", () =>
  script.text.replaceAll("</script", "<\\/script")
);

await mkdir("artifacts", { recursive: true });

await writeFile("artifacts/profile.html", html);

process.stdout.write("Wrote the offline demo to artifacts/profile.html\n");
