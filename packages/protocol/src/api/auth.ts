/** API contracts: auth. */
import { z } from 'zod';

export const AuthState = z.object({
  setupRequired: z.boolean(),
  /** Why this visitor may not choose the first password (not on the home network). */
  setupRefused: z.string().optional(),
  authenticated: z.boolean(),
  /** This visitor gets in without the password (`POST /api/auth/enter`): the home network needs none here. */
  openAtHome: z.literal(true).optional(),
  /** Why a session cookie the browser holds no longer signs it in (e.g. its network address changed). */
  signedOut: z.string().optional(),
  /** What this install is called (EMBERLINE_INSTANCE_NAME), to tell two of them apart. */
  instanceName: z.string().optional(),
  /** Core's container, only while signed out: the sign-in page names it in the reset command. */
  containerId: z.string().optional(),
});
export type AuthState = z.infer<typeof AuthState>;

/** Why a session from before 0.5.0, or one whose key this browser lost, no longer signs it in. */
export const SESSION_KEY_MISSING_MESSAGE = 'signed out: Emberline now ties each sign-in to this browser';

/**
 * What setup, login and a password change answer. The browser keeps `sessionKey` (localStorage) and
 * sends it on every change and live connection; the cookie alone only authorises plain reads.
 */
export const SessionIssued = z.object({ ok: z.literal(true), sessionKey: z.string().min(1) });
export type SessionIssued = z.infer<typeof SessionIssued>;

export const MIN_PASSWORD_LENGTH = 10;

export const SetupBody = z.object({
  password: z.string().min(MIN_PASSWORD_LENGTH).max(1024),
});
export type SetupBody = z.infer<typeof SetupBody>;

/** A code from an authenticator app, or a recovery code; spaces and dashes in it do not matter. */
const SecondStepCode = z.string().trim().min(1).max(32);

export const LoginBody = z.object({
  password: z.string().min(1).max(1024),
  /** Asked for with {@link SECOND_STEP_REQUIRED} once the password is right, where the second step is on. */
  code: SecondStepCode.optional(),
});
export type LoginBody = z.infer<typeof LoginBody>;

export const ChangePasswordBody = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(MIN_PASSWORD_LENGTH).max(1024),
});
export type ChangePasswordBody = z.infer<typeof ChangePasswordBody>;

/** Whether the password is asked for on the home network (`/api/auth/at-home`). */
export const AtHome = z.object({ ask: z.boolean() });
export type AtHome = z.infer<typeof AtHome>;
export const SetAtHomeBody = AtHome.extend({
  /** Needed to stop asking. */
  password: z.string().max(1024).optional(),
  code: SecondStepCode.optional(),
});

/** A browser that is signed in. */
export const SignIn = z.object({
  id: z.string(),
  /** The one that asks. */
  current: z.boolean(),
  createdAt: z.string(),
  expiresAt: z.string(),
  /** Where it signed in from; a sign-in is tied to it unless that is switched off. */
  address: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export type SignIn = z.infer<typeof SignIn>;

/** The error of a sign-in whose password is right and that sent no code. */
export const SECOND_STEP_REQUIRED = 'second_step_required';
/** The error of a code that is not right. */
export const INVALID_CODE = 'invalid_code';

/** `GET /api/auth/second-step`. */
export const SecondStepStatus = z.object({
  on: z.boolean(),
  since: z.string().nullable(),
  recoveryCodesLeft: z.number().int(),
});
export type SecondStepStatus = z.infer<typeof SecondStepStatus>;

/** What an authenticator app needs: the address in a QR code, or the secret typed by hand. */
export const SecondStepOffer = z.object({ secret: z.string(), uri: z.string() });
export type SecondStepOffer = z.infer<typeof SecondStepOffer>;

export const OfferSecondStepBody = z.object({ password: z.string().min(1).max(1024) });
export const TurnOnSecondStepBody = z.object({ code: SecondStepCode });
/** Told once: only their hashes are kept. */
export const SecondStepTurnedOn = z.object({ status: SecondStepStatus, recoveryCodes: z.array(z.string()) });
export type SecondStepTurnedOn = z.infer<typeof SecondStepTurnedOn>;
export const TurnOffSecondStepBody = z.object({
  password: z.string().min(1).max(1024),
  code: SecondStepCode,
});

/** `POST /api/auth/secrets-key`: the key stored secrets are encrypted with; `code` while the second step is on. */
export const SecretsKeyBody = z.object({
  password: z.string().min(1).max(1024),
  code: SecondStepCode.optional(),
});
export const SecretsKeyResponse = z.object({ key: z.string() });
export type SecretsKeyResponse = z.infer<typeof SecretsKeyResponse>;
