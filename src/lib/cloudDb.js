import {
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
} from "firebase/firestore";
import { db } from "./firebase";

export function subscribeCollection(
  collectionName,
  onData,
  orderByField = "time",
  onError,
) {
  const ref = collection(db, collectionName);
  const q = orderByField ? query(ref, orderBy(orderByField)) : ref;

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
      }));
      onData(items);
    },
    (err) => {
      console.error(`Firestore subscribe error (${collectionName}):`, err);
      onError?.(err);
    },
  );
}

export async function getSettingsDoc(docId = "class9b") {
  const ref = doc(db, "settings", docId);
  const snap = await getDoc(ref);
  return snap.exists() ? snap.data() : null;
}

export async function saveSettingsDoc(data, docId = "class9b") {
  const ref = doc(db, "settings", docId);
  await setDoc(ref, data, { merge: true });
}

export async function createItem(collectionName, data) {
  const ref = collection(db, collectionName);
  const docRef = await addDoc(ref, data);
  return docRef.id;
}

export async function updateItem(collectionName, id, data) {
  const ref = doc(db, collectionName, id);
  await updateDoc(ref, data);
}

export async function deleteItem(collectionName, id) {
  const ref = doc(db, collectionName, id);
  await deleteDoc(ref);
}
