const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;

if (!requestUrl || !requestToken) {
  throw new Error("GitHub Actions OIDC test is missing its job-scoped request environment.");
}

async function requestJti() {
  const url = new URL(requestUrl);
  url.searchParams.set("audience", "bimehban-ai-center-agent");
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + requestToken },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.value !== "string") {
    throw new Error("GitHub OIDC token request failed with status " + response.status);
  }

  const parts = body.value.split(".");
  if (parts.length !== 3) throw new Error("GitHub OIDC response was not a JWT.");
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  if (typeof claims.jti !== "string" || claims.jti.length < 1) {
    throw new Error("GitHub OIDC JWT did not include a usable jti claim.");
  }
  return claims.jti;
}

const [firstJti, secondJti] = await Promise.all([requestJti(), requestJti()]);
if (firstJti === secondJti) {
  throw new Error("GitHub returned the same jti for two separate token requests in one job.");
}

console.log("GitHub OIDC issuance check passed: two token requests produced distinct jti values. No token or identifier was logged.");
