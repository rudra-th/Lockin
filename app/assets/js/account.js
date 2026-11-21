/* Lockin — Google account.
   Signs in with Google (a popup on the web, the native sheet inside the
   Capacitor shell), restores the session on boot, and hands the user to the
   sync engine. The cloud is optional: everything works signed out, and
   signing out never touches local data. */

import { isNative } from './native.js';
import { loadFirebase } from './firebase.js';
import { startSync, stopSync, syncStatus, resetSyncMeta } from './sync.js';
import { Store } from './store.js';
import { ensurePairCode, resetSummarySignature } from './summary.js';
import { authErrorMessage, errorCodeOf, isCancel } from '../../shared/core/auth-errors.js';
import { ownership } from '../../shared/core/owner.js';
import { isTrial, TRIAL_ACCOUNT } from './trial.js';
import { el } from './util.js';
import { hint, openSheet, closeSheet } from './ui.js';

const FLAG = 'lockin.sync.on'; // "the user wants the cloud" — set on sign-in

let user = isTrial ? { ...TRIAL_ACCOUNT } : null; // { uid, name, email, photo }
let signingIn = false;
let listening = false;
let lastError = '';
let nativeProfile = null; // photo/name straight from the Google sheet, in case Firebase omits them
let pendingFbUser = null; // signed in, waiting on the ownership question
let ownershipAsked = false;

/* Inside the Capacitor shell the plugin is wired by cap sync and reached
   through the global bridge — no npm import, no bundler. */
const nativeAuth = () => globalThis.Capacitor?.Plugins?.FirebaseAuthentication || null;

function emit() {
  document.dispatchEvent(new CustomEvent('lockin:account', { detail: accountState() }));
}

/** Everything the Settings card needs, in one read. */
export function accountState() {
  const sync = syncStatus();
  return {
    user, signingIn, trial: isTrial, pending: Boolean(pendingFbUser), ...sync,
    error: lastError || sync.error,
  };
}

function photoOf(fbUser) {
  return fbUser?.photoURL
    || fbUser?.providerData?.find((p) => p?.photoURL)?.photoURL
    || nativeProfile?.photoUrl
    || nativeProfile?.photoURL
    || '';
}

function adopt(fbUser) {
  if (!fbUser) {
    if (ownershipAsked) closeSheet();
    ownershipAsked = false;
    pendingFbUser = null;
    user = null;
    try { localStorage.removeItem(FLAG); } catch (_) { /* flag is a bonus */ }
    stopSync();
    emit();
    return;
  }

  user = {
    uid: fbUser.uid,
    name: fbUser.displayName || nativeProfile?.displayName || '',
    email: fbUser.email || nativeProfile?.email || '',
    photo: photoOf(fbUser),
  };

  const owner = String(Store.state.settings?.ownerUid || '');
  const decision = ownership(owner, fbUser.uid);
  if (decision === 'ask') {
    /* Never upload this device's store into a different account's cloud. */
    pendingFbUser = fbUser;
    stopSync();
    lastError = 'This device belongs to another account';
    emit();
    askOwnership();
    return;
  }

  try { localStorage.setItem(FLAG, '1'); } catch (_) { /* flag is a bonus */ }
  rememberProfile(user, fbUser.uid); // claim on first sign-in, or confirm the match
  pendingFbUser = null;
  lastError = '';
  startSync(fbUser);
  emit();
}

/** Re-open the ownership sheet after it was dismissed without a choice. */
export function resolveOwnership() {
  if (pendingFbUser) askOwnership();
}

/** The sheet that stops a second account from inheriting the first's data. */
function askOwnership() {
  const account = user;
  ownershipAsked = true;
  openSheet('This device has another account’s data', (close) => [
    el('p', { class: 'muted' },
      `${account?.email || 'Another Google account'} is signing in, but this device is set up for a different account.`),
    el('p', { class: 'muted' },
      'Use this device keeps the tasks and sessions here and uploads them to this account. Keep this account replaces this device with what the account already has. Export a backup first if either matters.'),
    el('div', { class: 'actions' },
      el('button', {
        class: 'btn btn-primary',
        onclick: () => { close(); useDevice(); },
      }, 'Use this device'),
      el('button', {
        class: 'btn btn-subtle',
        onclick: () => { close(); keepAccount(); },
      }, 'Keep this account'),
    ),
  ]);
}

/** "Use this device": the local store joins the newly signed-in account. */
function useDevice() {
  const fbUser = pendingFbUser;
  if (!fbUser) return;
  ownershipAsked = false;
  /* The old shadow belongs to someone else's cloud. Left in place it would
     tombstone rows this account has and the local store never saw. */
  resetSyncMeta();
  rememberProfile(user, fbUser.uid);
  try { localStorage.setItem(FLAG, '1'); } catch (_) { /* flag is a bonus */ }
  pendingFbUser = null;
  lastError = '';
  startSync(fbUser);
  emit();
  hint('This device’s data now belongs to this account');
}

/** "Keep this account": the device is replaced by what the account has. */
function keepAccount() {
  const fbUser = pendingFbUser;
  if (!fbUser) return;
  ownershipAsked = false;
  Store.reset();
  resetSyncMeta();
  rememberProfile(user, fbUser.uid);
  try { localStorage.setItem(FLAG, '1'); } catch (_) { /* flag is a bonus */ }
  pendingFbUser = null;
  lastError = '';
  startSync(fbUser);
  emit();
  hint('This account’s data is on its way');
}

/** Keep the signed-in Google address (backup + account label), the extension
    pairing code and the device's owner in the store, so they sync with the
    account they belong to. */
function rememberProfile(account, ownerUid = '') {
  const email = String(account?.email || '').trim();
  const code = ensurePairCode();
  const s = Store.state;
  if (s.profile.email === email && s.settings.pairCode === code
    && (!ownerUid || s.settings.ownerUid === ownerUid)) return;
  Store.set((st) => {
    if (email) st.profile.email = email;
    st.settings.pairCode = code;
    if (ownerUid) st.settings.ownerUid = ownerUid;
  });
}

function rememberCloud() {
  try { localStorage.setItem(FLAG, '1'); } catch (_) { /* redirect still works this session */ }
}

function listen(auth, A) {
  if (listening) return;
  listening = true;
  A.onAuthStateChanged(auth, adopt);
}

/** Boot: only touches the network when the user has asked for the cloud. */
export async function initAccount() {
  if (isTrial) { emit(); return; } // the Test Account is local; Firebase never loads
  let wants = false;
  try { wants = localStorage.getItem(FLAG) === '1'; } catch (_) { /* fresh start */ }
  if (!wants) return;
  try {
    const { auth, A } = await loadFirebase();
    listen(auth, A);
    try { await A.getRedirectResult(auth); } catch (_) { /* a stale redirect is not fatal */ }
  } catch (_) {
    lastError = authErrorMessage({ code: 'auth/network-request-failed' }); // the flag stays; the next online moment retries
    emit();
  }
}

/**
 * The native sheet, then the Firebase credential. Credential Manager is the
 * modern path; some phones (older Play services, no saved Google account in
 * the manager) only work through the legacy GoogleSignIn intent, so a failed
 * first attempt that is not a cancellation retries there before giving up.
 */
async function nativeGoogleTokens(plugin) {
  if (!plugin) {
    const err = new Error('native Google sign-in is not available');
    err.code = 'lockin/native-auth-missing';
    throw err;
  }

  const options = { skipNativeAuth: true };
  let res;
  try {
    res = await plugin.signInWithGoogle({ ...options, useCredentialManager: true });
  } catch (err) {
    if (isCancel(err)) throw err;
    res = await plugin.signInWithGoogle({ ...options, useCredentialManager: false });
  }

  const cred = res?.credential || {};
  const idToken = cred.idToken || res?.idToken || '';
  const accessToken = cred.accessToken || res?.accessToken || '';
  if (!idToken) {
    const err = new Error('Google returned no ID token');
    err.code = 'lockin/no-id-token';
    throw err;
  }
  /* The native sheet knows the photo even when Firebase's restored profile
     drops it; keep it for adopt(). */
  nativeProfile = res?.user || null;
  return { idToken, accessToken };
}

export async function signIn() {
  if (isTrial) { emit(); return; } // already the Test Account
  if (signingIn || user) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    lastError = authErrorMessage({ code: 'auth/network-request-failed' });
    emit();
    return;
  }
  signingIn = true;
  lastError = '';
  emit();
  try {
    const { auth, A } = await loadFirebase();
    listen(auth, A);

    if (isNative) {
      /* Google blocks OAuth inside WebViews, so the shell uses the native
         sheet and hands the token to the JS SDK for Firestore. */
      const { idToken, accessToken } = await nativeGoogleTokens(nativeAuth());
      const cred = A.GoogleAuthProvider.credential(idToken, accessToken || undefined);
      await A.signInWithCredential(auth, cred);
    } else {
      try {
        await A.signInWithPopup(auth, new A.GoogleAuthProvider());
      } catch (err) {
        const code = errorCodeOf(err);
        if (code === 'auth/popup-blocked'
          || code === 'auth/operation-not-supported-in-this-environment') {
          /* The redirect navigates away; boot finishes the flow through
             getRedirectResult. Set the cloud flag first so initAccount runs. */
          rememberCloud();
          await A.signInWithRedirect(auth, new A.GoogleAuthProvider());
          return;
        }
        throw err;
      }
    }
    /* onAuthStateChanged adopts the user from here. */
  } catch (err) {
    if (!isCancel(err)) lastError = authErrorMessage(err, { native: isNative });
  } finally {
    signingIn = false;
    emit();
  }
}

export async function signOut() {
  if (isTrial) { emit(); return; } // the trial cannot sign out of its demo account
  try {
    const { auth, A } = await loadFirebase();
    await A.signOut(auth);
    if (isNative && nativeAuth()) await nativeAuth().signOut().catch(() => { /* best effort */ });
  } catch (_) { /* signing out locally must always succeed */ }
  adopt(null); // onAuthStateChanged also fires; adopt is idempotent
}

/** Removes the cloud copy, then signs out so nothing re-uploads it.
    This device keeps its data. */
export async function deleteCloudData() {
  if (isTrial || !user) return;
  try {
    const { db, F } = await loadFirebase();
    const uid = user.uid;
    for (const name of ['profile', 'settings', 'schedules', 'tasks', 'sessions', 'slips', 'screenTime']) {
      const snap = await F.getDocs(F.collection(db, 'users', uid, name));
      const docs = snap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = F.writeBatch(db);
        for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
        await batch.commit();
      }
    }
    /* The extension's public summary is part of the cloud copy too. */
    const code = Store.state.settings?.pairCode;
    if (code) {
      try { await F.deleteDoc(F.doc(db, 'public', code)); } catch (_) { /* already gone */ }
    }
    resetSummarySignature(); // the next sign-in republishes even if nothing changed
    resetSyncMeta(); // a later sign-in re-uploads from scratch
    await signOut();
  } catch (err) {
    lastError = String(err?.code || err?.message || 'delete failed');
    emit();
  }
}
