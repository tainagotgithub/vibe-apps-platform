import { headers } from "next/headers";
import { OAuth2Client } from "google-auth-library";

const client = new OAuth2Client();

// Identity comes from the IAP JWT — the portal never implements its own login.
// Locally (no IAP), DEV_USER pretends to be the logged-in developer.
export async function currentUser(): Promise<string> {
  if (process.env.DEV_USER && !process.env.IAP_AUDIENCE) {
    return process.env.DEV_USER;
  }

  const h = await headers();
  const jwt = h.get("x-goog-iap-jwt-assertion");
  if (!jwt) {
    throw new Error("Missing IAP assertion — is the portal behind IAP?");
  }

  const { pubkeys } = await client.getIapPublicKeys();
  const ticket = await client.verifySignedJwtWithCertsAsync(
    jwt,
    pubkeys,
    process.env.IAP_AUDIENCE,
    ["https://cloud.google.com/iap"]
  );
  const email = ticket.getPayload()?.email;
  if (!email) throw new Error("IAP JWT has no email claim");
  return email;
}
