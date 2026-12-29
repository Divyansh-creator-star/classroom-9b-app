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
  serverTimestamp,
} from "firebase/firestore";
import { db } from "./firebase";

export function subscribeCollection(
  collectionName,
  callback,
  sortField = null,
) {
  const ref = collection(db, collectionName);
  const q = sortField ? query(ref, orderBy(sortField, "asc")) : ref;

  return onSnapshot(q, (snapshot) => {
    const items = snapshot.docs.map((item) => ({
      id: item.id,
      ...item.data(),
    }));
    callback(items);
  });
}

export async function getSettingsDoc(docId = "class9b") {
  const snap = await getDoc(doc(db, "settings", docId));
  return snap.exists() ? snap.data() : null;
}

export async function saveSettingsDoc(data, docId = "class9b") {
  await setDoc(doc(db, "settings", docId), data, { merge: true });
}

export async function createItem(collectionName, data) {
  const docRef = await addDoc(collection(db, collectionName), {
    ...data,
    createdAt: serverTimestamp(),
  });
  return docRef.id;
}

export async function updateItem(collectionName, id, data) {
  await updateDoc(doc(db, collectionName, id), data);
}

export async function removeItem(collectionName, id) {
  await deleteDoc(doc(db, collectionName, id));
}
