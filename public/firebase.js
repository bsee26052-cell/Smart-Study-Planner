// ---------- Firebase setup: connects our app to Google's servers ----------
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyC7S3-L5NbCCH3o2DaMhoq72mi5eB5uWcg",
  authDomain: "smart-study-planner-76959.firebaseapp.com",
  projectId: "smart-study-planner-76959",
  storageBucket: "smart-study-planner-76959.firebasestorage.app",
  messagingSenderId: "264787101289",
  appId: "1:264787101289:web:8c5d9803384185af2a04f8"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

// ----- Login -----
export function loginWithGoogle() {
  return signInWithPopup(auth, provider);
}

export function logout() {
  return signOut(auth);
}

export function watchLogin(callback) {
  onAuthStateChanged(auth, callback);
}

// ----- Student data (subjects and assignments) -----
export async function loadUserData(uid) {
  const snapshot = await getDoc(doc(db, "users", uid));
  if (snapshot.exists()) {
    return snapshot.data();
  }
  return null;
}

export function saveUserData(uid, data) {
  return setDoc(doc(db, "users", uid), data);
}

// ----- Database tools the teacher and class features use -----
export { db, doc, getDoc, setDoc, deleteDoc, collection, onSnapshot };
// Gives our app the signed-in user's token, which the server checks on every request
export async function getToken() {
  if (!auth.currentUser) {
    return null;
  }
  return auth.currentUser.getIdToken();
}