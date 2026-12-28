import { scanRepository } from "./ai-center-audit-scan.mjs";

const commitSha = process.env.GITHUB_SHA || "local";
const scan = scanRepository(process.cwd(), commitSha);

if (!scan.filesScanned) {
  throw new Error("No tracked source files were found for the local static audit");
}

const findingCounts = scan.staticFindings.reduce((counts, item) => {
  counts[item.severity] = (counts[item.severity] || 0) + 1;
  return counts;
}, {});

console.log("BimehBan Pro local static audit (no OpenAI/API request)");
console.log("Commit: " + scan.commitSha);
console.log("Files scanned: " + scan.filesScanned);
console.log("Source size: " + Math.round(scan.sourceBytes / 1024) + " KB");
console.log("Findings: " + scan.staticFindings.length + " " + JSON.stringify(findingCounts));

for (const item of scan.staticFindings) {
  console.log(
    "[" + item.severity + "] " + item.path + ":" + item.line +
    " · " + item.issue +
    " · Evidence: " + item.evidence +
    " · Recommendation: " + item.recommendation
  );
}

console.log("This is a heuristic scan; findings require human review and do not automatically block release.");
