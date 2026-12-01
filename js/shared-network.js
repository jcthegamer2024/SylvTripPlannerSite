import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getFirestore, onSnapshot, runTransaction } from 'firebase/firestore';

const emptyNetwork = { routes: [], interchangeMinutes: 2, revision: 0 };

function assertRevision(actual, expected) {
  if (actual === expected) return;
  const error = new Error('The network changed before your edit could be saved.');
  error.code = 'network-conflict';
  throw error;
}

export function connectNetwork(config, { onNetwork, onNetworkError, onSession, onDraft, onDraftError }) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const database = getFirestore(app);
  const network = doc(database, 'public', 'network');
  const draft = doc(database, 'private', 'networkDraft');
  let stopWatchingStaff;
  let stopWatchingDraft;

  onSnapshot(network, (snapshot) => {
    onNetwork(snapshot.data() ?? emptyNetwork);
  }, onNetworkError);

  onAuthStateChanged(auth, (user) => {
    stopWatchingStaff?.();
    stopWatchingDraft?.();
    stopWatchingDraft = undefined;
    onSession({ user, allowed: false, pending: Boolean(user) });
    if (!user) return;
    stopWatchingStaff = onSnapshot(doc(database, 'staff', user.uid), (snapshot) => {
      const allowed = snapshot.data()?.active === true;
      onSession({ user, allowed });
      if (allowed && !stopWatchingDraft) {
        stopWatchingDraft = onSnapshot(draft, (current) => onDraft(current.data() ?? null), onDraftError);
      } else if (!allowed) {
        stopWatchingDraft?.();
        stopWatchingDraft = undefined;
      }
    }, () => {
      stopWatchingDraft?.();
      stopWatchingDraft = undefined;
      onSession({ user, allowed: false, error: true });
    });
  });

  return {
    signIn: () => signInWithPopup(auth, new GoogleAuthProvider()),
    signOut: () => signOut(auth),
    save: (routes, interchangeMinutes, expectedRevision) => runTransaction(database, async (transaction) => {
      const published = (await transaction.get(network)).data() ?? emptyNetwork;
      const previous = (await transaction.get(draft)).data();
      const revision = Math.max(published.revision, previous?.revision ?? 0);
      assertRevision(revision, expectedRevision);
      const next = { routes, interchangeMinutes, revision: revision + 1 };
      transaction.set(draft, next);
      return next;
    }),
    publish: (expectedRevision) => runTransaction(database, async (transaction) => {
      const published = (await transaction.get(network)).data() ?? emptyNetwork;
      const pending = (await transaction.get(draft)).data();
      assertRevision(pending?.revision, expectedRevision);
      if (pending.revision <= published.revision) return published;
      transaction.set(network, pending);
      return pending;
    }),
  };
}
