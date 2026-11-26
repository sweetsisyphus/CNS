// =========================================================
// firebase-init.js
// Pusat konfigurasi & inisialisasi Firebase untuk seluruh app CNS.
// Semua modul lain (map.js, room.js, facilities.js, login.js) import dari sini
// supaya hanya SATU sambungan Firebase dikongsi merentasi seluruh app.
// =========================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.1/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.13.1/firebase-firestore.js";

// Konfigurasi projek Firebase CNS-KMPk
const firebaseConfig = {
  apiKey: "AIzaSyA5yvte6_9ZLE8wo1J3EH-xUl-1tsbhq8E",
  authDomain: "cns-kmpk-1214.firebaseapp.com",
  projectId: "cns-kmpk-1214",
  storageBucket: "cns-kmpk-1214.firebasestorage.app",
  messagingSenderId: "444539696783",
  appId: "1:444539696783:web:0cf83b73e1fcfabae622fa",
  measurementId: "G-ZVZKPJJJ2K"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

// Export semula fungsi Firestore supaya map.js/room.js/facilities.js/login.js
// tak perlu import CDN Firebase berasingan setiap satu — cukup import dari fail ni.
export { collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot };
