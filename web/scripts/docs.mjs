import { copyFile, mkdir } from "node:fs/promises";
import SwaggerParser from "@apidevtools/swagger-parser";

await SwaggerParser.validate("public/openapi.json", {
  resolve: { external: false },
});
await mkdir("public/swagger", { recursive: true });
for (const file of ["swagger-ui.css", "swagger-ui-bundle.js", "LICENSE"]) {
  await copyFile(
    "node_modules/swagger-ui-dist/" + file,
    "public/swagger/" + file,
  );
}
