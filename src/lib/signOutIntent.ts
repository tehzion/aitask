// When someone signs out on purpose, the next person to sign in on this browser
// should start on their own home page, not on the page the last account left
// open. An expired session is different: it should come back to the same page.
let signedOutOnPurpose = false;

/** Call just before clearing the session for a chosen sign-out. */
export const markSignedOutOnPurpose = () => { signedOutOnPurpose = true; };

export const wasSignedOutOnPurpose = () => signedOutOnPurpose;

/** The sign-in page calls this once it is showing. */
export const clearSignedOutOnPurpose = () => { signedOutOnPurpose = false; };
