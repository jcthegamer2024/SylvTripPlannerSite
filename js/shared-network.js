import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getFirestore, onSnapshot, runTransaction } from 'firebase/firestore';

export function connectNetwork(config, { onNetwork, onNetworkError, onSession }) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const database = getFirestore(app);
  const network = doc(database, 'public', 'network');
  let stopWatchingStaff;

  onSnapshot(network, (snapshot) => {
    onNetwork(snapshot.exists() ? snapshot.data() : { routes: [], interchangeMinutes: 2, revision: 0 });
  }, onNetworkError);

  onAuthStateChanged(auth, (user) => {
    stopWatchingStaff?.();
    onSession({ user, allowed: false, pending: Boolean(user) });
    if (!user) return;
    stopWatchingStaff = onSnapshot(doc(database, 'staff', user.uid), (snapshot) => {
      onSession({ user, allowed: snapshot.exists() && snapshot.data().active === true });
    }, () => onSession({ user, allowed: false, error: true }));
  });

  return {
    signIn: () => signInWithPopup(auth, new GoogleAuthProvider()),
    signOut: () => signOut(auth),
    save: (routes, interchangeMinutes, expectedRevision) => runTransaction(database, async (transaction) => {
      const previous = await transaction.get(network);
      const revision = previous.exists() ? previous.data().revision : 0;
      if (revision !== expectedRevision) {
        const error = new Error('The network changed before your edit could be saved.');
        error.code = 'network-conflict';
        throw error;
      }
      transaction.set(network, { routes, interchangeMinutes, revision: revision + 1 });
    }),
  };
}
