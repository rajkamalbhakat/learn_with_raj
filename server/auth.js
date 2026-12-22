import { createRemoteJWKSet, jwtVerify, errors } from 'jose';
import { HttpError } from './errors.js';

const GOOGLE_KEYS = new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');

// Checks the login token that Firebase gives the browser. This needs no secret:
// Google signs the token and publishes the keys to check it with.
export function firebaseVerifier(projectId, keys = createRemoteJWKSet(GOOGLE_KEYS)) {
  return async token => {
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: `https://securetoken.google.com/${projectId}`,
        audience: projectId,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'exp'],
      });
      if (!payload.sub) throw new HttpError(401, 'Please log in again.');
      // Never fall back to the email address: names are shown to everyone.
      const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 80) : '';
      // Anyone can sign up with an address they do not own, so only a verified one counts.
      const email = payload.email_verified === true && typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
      return { id: payload.sub, name, email };
    } catch (err) {
      if (err instanceof errors.JWKSTimeout || !(err instanceof errors.JOSEError || err instanceof HttpError)) throw err;
      throw new HttpError(401, 'Please log in again.');
    }
  };
}
