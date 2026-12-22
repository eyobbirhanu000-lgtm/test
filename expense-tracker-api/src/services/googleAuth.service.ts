
import { OAuth2Client } from "google-auth-library";

const googleClient = new OAuth2Client(
  process.env.GOOGLE_WEB_CLIENT_ID
);

export const verifyGoogleToken = async (idToken: string) => {
  const audience = process.env.GOOGLE_WEB_CLIENT_ID;

  if (!audience) {
    throw new Error("GOOGLE_WEB_CLIENT_ID is not configured");
  }

  const ticket = await googleClient.verifyIdToken({
    idToken,
    audience,
  });

  const payload = ticket.getPayload();

  if (
    !payload?.sub ||
    !payload.email ||
    payload.email_verified !== true
  ) {
    throw new Error("Invalid or unverified Google account");
  }

  return {
    googleId: payload.sub,
    email: payload.email.toLowerCase(),
    name: payload.name?.trim() || null,
  };
};
