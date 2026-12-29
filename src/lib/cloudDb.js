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

export const SAVE_TIMEOUT_MS = 300000;

function withTimeout(promise, ms = SAVE_TIMEOUT_MS, label = "Operation") {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(
        new Error(
          `${label} timed out. Check your connection and try again.`
        )
      );
    }, ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutId);
  });
}

export function subscribeCollection(
  collectionName,
  callback,
  sortField = null,
) {
  const ref = collection(db, collectionName);
  const q = sortField ? query(ref, orderBy(sortField, "asc")) : ref;

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((item) => ({
        id: item.id,
        ...item.data(),
      }));
      callback(items);
    },
    (error) => {
      console.error(`Error subscribing to ${collectionName}:`, error);
    }
  );
}

export async function getSettingsDoc(docId = "class9b") {
  const snap = await withTimeout(
    getDoc(doc(db, "settings", docId)),
    SAVE_TIMEOUT_MS,
    "Loading settings"
  );
  return snap.exists() ? snap.data() : null;
}

export async function saveSettingsDoc(data, docId = "class9b") {
  await withTimeout(
    setDoc(doc(db, "settings", docId), data, { merge: true }),
    SAVE_TIMEOUT_MS,
    "Saving settings"
  );
}

export async function saveTeacherPasswordFast(
  newPassword,
  docId = "class9b",
  fieldName = "teacherPasscode"
) {
  const cleanPassword = String(newPassword ?? "").trim();
  if (!cleanPassword) {
    throw new Error("Please enter a new teacher password.");
  }

  await saveSettingsDoc(
    {
      [fieldName]: cleanPassword,
      passwordUpdatedAt: new Date().toISOString(),
    },
    docId
  );
}

export async function createItem(collectionName, data) {
  const docRef = await withTimeout(
    addDoc(collection(db, collectionName), {
      ...data,
      createdAt: serverTimestamp(),
    }),
    SAVE_TIMEOUT_MS,
    "Creating item"
  );
  return docRef.id;
}

export async function updateItem(collectionName, id, data) {
  await withTimeout(
    updateDoc(doc(db, collectionName, id), data),
    SAVE_TIMEOUT_MS,
    "Updating item"
  );
}

export async function removeItem(collectionName, id) {
  await withTimeout(
    deleteDoc(doc(db, collectionName, id)),
    SAVE_TIMEOUT_MS,
    "Deleting item"
  );
}
