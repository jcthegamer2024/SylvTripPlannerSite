import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { collection, doc, getFirestore, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp } from 'firebase/firestore';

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
  const auditLogs = collection(database, 'auditLogs');
  let stopWatchingStaff;
  let stopWatchingDraft;

  function writeAudit(transaction, kind, revision, { action, subject = '' }) {
    const user = auth.currentUser;
    if (!user) throw new Error('Staff sign-in is required.');
    transaction.set(doc(auditLogs, kind + '-' + revision), {
      action, subject, revision,
      actorUid: user.uid,
      actorEmail: user.email ?? '',
      createdAt: serverTimestamp(),
    });
  }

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
    watchAudit: (onLogs, onError) => onSnapshot(query(auditLogs, orderBy('createdAt', 'desc'), limit(30)), (snapshot) => {
      onLogs(snapshot.docs.map((entry) => entry.data()));
    }, onError),
    save: (routes, interchangeMinutes, expectedRevision, change) => runTransaction(database, async (transaction) => {
      const published = (await transaction.get(network)).data() ?? emptyNetwork;
      const previous = (await transaction.get(draft)).data();
      const revision = Math.max(published.revision, previous?.revision ?? 0);
      assertRevision(revision, expectedRevision);
      const next = { routes, interchangeMinutes, revision: revision + 1 };
      transaction.set(draft, next);
      writeAudit(transaction, 'draft', next.revision, change);
      return next;
    }),
    publish: (expectedRevision) => runTransaction(database, async (transaction) => {
      const published = (await transaction.get(network)).data() ?? emptyNetwork;
      const pending = (await transaction.get(draft)).data();
      assertRevision(pending?.revision, expectedRevision);
      if (pending.revision <= published.revision) return published;
      transaction.set(network, pending);
      writeAudit(transaction, 'publish', pending.revision, { action: 'published' });
      return pending;
    }),
  };
}
