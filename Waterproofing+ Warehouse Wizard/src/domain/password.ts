/**
 * What counts as an acceptable password when the crew pick their own.
 *
 * Kept deliberately light. Tara's ask on 1 December was that each person sets
 * their own so records name a person instead of an account - not that we
 * impose a corporate policy on people typing with gloves on in a parkade.
 * Length and "not the one off the sheet" are what actually matter here; a
 * symbol requirement would mostly produce passwords written on the van.
 */

/** The two passwords the whole company has been sharing. */
export const SHARED_PASSWORDS = ["waterproof_it", "waterproof_admin"];

export const MIN_PASSWORD_LENGTH = 8;

/**
 * The problem with this password, or "" when there is none.
 *
 * Returns a sentence to show someone, not a code - this text goes straight on
 * screen, and it has to say what to do rather than just what is wrong.
 */
export function passwordProblem(next: string, confirm: string): string {
  const candidate = next.trim();
  if (!candidate) return "Type a new password.";
  if (candidate.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters. That one is ${candidate.length}.`;
  }
  if (SHARED_PASSWORDS.some((shared) => shared.toLowerCase() === candidate.toLowerCase())) {
    return "That is the shared password from the sheet. Pick one only you know.";
  }
  if (next !== confirm) return "The two passwords do not match.";
  return "";
}
