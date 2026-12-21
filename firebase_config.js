/**
 * MTLE Licensure Examination Review Portal — Firebase Integration (Browser Modular SDK)
 * Connected to Firebase Project: mtle-simulator-2026
 *
 * Updated to support:
 * - Core Subjects + 5 Full Reinforcement Examinations (700 additional items)
 * - Persistent browser auth sessions & examinee profile updates
 * - Real-time Cloud Firestore attempt sync (latest & best take modes)
 * - Real-time Portal Messenger (Examinee <-> Admin & Fellow Takers)
 * - Official RA 5527 GWA & Preliminary Rating Calculator
 *
 * Note: Uses official Google CDN module URLs instead of bare "firebase/..." imports
 * so this file works directly in plain HTML/JS deployments on GitHub + Vercel
 * without requiring Node.js or a bundler.
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAnalytics, isSupported as isAnalyticsSupported } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-analytics.js';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getFirestore,
  doc,
  setDoc,
  updateDoc,
  getDoc,
  addDoc,
  getDocs,
  collection,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

// ---------------------------------------------------------------------------
// 1. Firebase Console Configuration (mtle-simulator-2026)
// ---------------------------------------------------------------------------
const firebaseConfig = {
  apiKey: "AIzaSyCs_zo4eJdBpwhxKmcP-CquFBl331EyzEs",
  authDomain: "mtle-simulator-2026.firebaseapp.com",
  projectId: "mtle-simulator-2026",
  storageBucket: "mtle-simulator-2026.firebasestorage.app",
  messagingSenderId: "799611016783",
  appId: "1:799611016783:web:790e0cb470993d36a87c3a",
  measurementId: "G-26B70J566W"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// Persist auth sessions across page reloads
setPersistence(auth, browserLocalPersistence).catch(() => {});

// Safely initialize Analytics (won't break login/exams if blocked by browser privacy settings)
export let analytics = null;
isAnalyticsSupported()
  .then((supported) => {
    if (supported) analytics = getAnalytics(app);
  })
  .catch(() => {});

export const ADMIN_AUTH_EMAIL = 'admin@mtle-portal.local';

export function isAdminUser(user) {
  return Boolean(user && (user.email || '').toLowerCase() === ADMIN_AUTH_EMAIL);
}

// ---------------------------------------------------------------------------
// 2. Exam Subject & Reinforcement Catalog Metadata
// ---------------------------------------------------------------------------
export const BOARD_CLUSTER_MAP = {
  cc: 'clinical_chemistry',
  clinical_chemistry: 'clinical_chemistry',
  mp: 'microbiology_parasitology',
  microbiology_parasitology: 'microbiology_parasitology',
  hema: 'hematology',
  hematology: 'hematology',
  bbis: 'blood_banking_serology',
  blood_banking_serology: 'blood_banking_serology',
  cm: 'clinical_microscopy',
  clinical_microscopy: 'clinical_microscopy',
  htmle: 'htmle'
};

export const REINFORCEMENT_SUBJECTS = [
  { id: 'cc_reinf',    name: 'Clinical Chemistry Reinforcement',                     boardCluster: 'clinical_chemistry',  items: 200, day: 'Day 1' },
  { id: 'ua_reinf',    name: 'Clinical Microscopy: Urinalysis Reinforcement',        boardCluster: 'clinical_microscopy', items: 100, day: 'Day 1' },
  { id: 'obf_reinf',   name: 'Clinical Microscopy: Other Body Fluids Reinforcement', boardCluster: 'clinical_microscopy', items: 100, day: 'Day 1' },
  { id: 'hema_reinf',  name: 'Hematology Reinforcement',                             boardCluster: 'hematology',          items: 200, day: 'Day 2' },
  { id: 'htmle_reinf', name: 'Histopathology, MT Laws & Ethics Reinforcement',       boardCluster: 'htmle',               items: 100, day: 'Day 2' }
];

export const REINFORCEMENT_SUBJECT_IDS = new Set(REINFORCEMENT_SUBJECTS.map((s) => s.id));

export function isReinforcementSubject(subjectId) {
  return REINFORCEMENT_SUBJECT_IDS.has(String(subjectId || ''));
}

export function normalizeBoardCluster(clusterKey) {
  return BOARD_CLUSTER_MAP[String(clusterKey || '').toLowerCase()] || String(clusterKey || '');
}

// ---------------------------------------------------------------------------
// 3. Authentication & Profile Management
// ---------------------------------------------------------------------------

/**
 * Registers a new MTLE examinee account and creates their Firestore profile.
 */
export async function registerExaminee({
  fullName,
  email,
  password,
  school = '',
  targetExamDate = '',
  phone = '',
  bio = ''
}) {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const { user } = credential;

  await updateProfile(user, { displayName: fullName.trim() });

  const profileData = {
    uid: user.uid,
    fullName: fullName.trim(),
    email: user.email,
    school: school.trim(),
    targetExamDate: targetExamDate.trim(),
    phone: phone.trim(),
    bio: bio.trim(),
    role: 'examinee',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  await setDoc(doc(db, 'users', user.uid), profileData);
  return { user, profile: profileData };
}

/**
 * Updates an examinee's profile fields in Firebase Auth and Cloud Firestore.
 */
export async function updateExamineeProfile(uid, updates) {
  if (!uid) throw new Error('Authenticated examinee UID is required.');

  const clean = {
    updatedAt: serverTimestamp()
  };
  if (updates.fullName !== undefined) clean.fullName = String(updates.fullName).trim();
  if (updates.school !== undefined) clean.school = String(updates.school).trim();
  if (updates.targetExamDate !== undefined) clean.targetExamDate = String(updates.targetExamDate).trim();
  if (updates.phone !== undefined) clean.phone = String(updates.phone).trim();
  if (updates.bio !== undefined) clean.bio = String(updates.bio).trim();

  if (auth.currentUser && auth.currentUser.uid === uid && clean.fullName) {
    await updateProfile(auth.currentUser, { displayName: clean.fullName });
  }

  await setDoc(doc(db, 'users', uid), clean, { merge: true });
  return clean;
}

/**
 * Signs in an existing examinee using Email and Password.
 */
export async function loginExaminee(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  return credential.user;
}

/**
 * Signs out the current examinee.
 */
export async function logoutExaminee() {
  await signOut(auth);
}

/**
 * Subscribes to authentication state changes and returns the examinee profile.
 */
export function onAuthChange(callback) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      callback(null, null);
      return;
    }
    const profileSnap = await getDoc(doc(db, 'users', user.uid));
    const profile = profileSnap.exists()
      ? profileSnap.data()
      : { uid: user.uid, fullName: user.displayName || '', email: user.email };
    callback(user, profile);
  });
}

// ---------------------------------------------------------------------------
// 4. Exam Attempts & Multi-Take Score Recording (Core + Reinforcement Exams)
// ---------------------------------------------------------------------------

/**
 * Records a submitted core or reinforcement exam attempt (supports early submission).
 * Stored at: /users/{uid}/attempts/{attemptId}
 */
export async function saveExamAttempt(uid, attempt) {
  if (!uid) throw new Error('Authenticated examinee UID is required.');

  const subjectId = String(attempt.subjectId);
  const totalItems = Number(attempt.totalItems) || 0;
  const correctCount = Number(attempt.correctCount) || 0;
  const answeredCount = Number(attempt.answeredCount) || 0;
  const incorrectCount = Math.max(0, answeredCount - correctCount);
  const unansweredCount = Math.max(0, totalItems - answeredCount);
  const percentage = totalItems > 0 ? Number(((correctCount / totalItems) * 100).toFixed(2)) : 0;
  const attemptedAccuracy = answeredCount > 0 ? Number(((correctCount / answeredCount) * 100).toFixed(2)) : 0;
  const isReinforcement = attempt.isReinforcement !== undefined
    ? Boolean(attempt.isReinforcement)
    : isReinforcementSubject(subjectId);

  const payload = {
    subjectId,
    subjectName: String(attempt.subjectName),
    boardCluster: normalizeBoardCluster(attempt.boardCluster || attempt.boardGroup),
    isReinforcement,
    examType: isReinforcement ? 'reinforcement' : 'core',
    totalItems,
    answeredCount,
    correctCount,
    incorrectCount,
    unansweredCount,
    percentage,
    attemptedAccuracy,
    passed: percentage >= 75,
    earlySubmission: answeredCount < totalItems,
    durationSeconds: Number(attempt.durationSeconds) || 0,
    answers: attempt.answers || {},
    submittedAt: serverTimestamp()
  };

  const attemptsRef = collection(db, 'users', uid, 'attempts');
  const docRef = await addDoc(attemptsRef, payload);
  return { id: docRef.id, ...payload };
}

/**
 * Fetches recorded exam attempts for an examinee (newest first).
 * Optionally filters by a specific `subjectId`.
 */
export async function getExamineeAttempts(uid, subjectId = null) {
  if (!uid) return [];

  const attemptsRef = collection(db, 'users', uid, 'attempts');
  const q = subjectId
    ? query(attemptsRef, where('subjectId', '==', subjectId), orderBy('submittedAt', 'desc'))
    : query(attemptsRef, orderBy('submittedAt', 'desc'));

  const snapshot = await getDocs(q);
  return snapshot.docs.map((d) => ({
    id: d.id,
    ...d.data(),
    boardCluster: normalizeBoardCluster(d.data().boardCluster),
    isReinforcement: d.data().isReinforcement ?? isReinforcementSubject(d.data().subjectId),
    submittedAt: d.data().submittedAt?.toDate?.() || null
  }));
}

/**
 * Real-time listener for an examinee's exam attempts (syncs across devices).
 * Returns the Firestore unsubscribe function.
 */
export function subscribeExamineeAttempts(uid, callback, subjectId = null) {
  if (!uid) return () => {};

  const attemptsRef = collection(db, 'users', uid, 'attempts');
  const q = subjectId
    ? query(attemptsRef, where('subjectId', '==', subjectId), orderBy('submittedAt', 'desc'))
    : query(attemptsRef, orderBy('submittedAt', 'desc'));

  return onSnapshot(q, (snapshot) => {
    const list = snapshot.docs.map((d) => ({
      id: d.id,
      ...d.data(),
      boardCluster: normalizeBoardCluster(d.data().boardCluster),
      isReinforcement: d.data().isReinforcement ?? isReinforcementSubject(d.data().subjectId),
      submittedAt: d.data().submittedAt?.toDate?.() || null
    }));
    callback(list);
  });
}

// ---------------------------------------------------------------------------
// 5. Real-Time Portal Messaging (Cloud Firestore)
// ---------------------------------------------------------------------------

/**
 * Sends a direct message between an examinee and admin (or fellow examinee).
 * Stored at: /portal_messages/{messageId}
 */
export async function sendPortalMessage({ fromUid, fromName, toUid, text }) {
  const cleanText = String(text || '').trim();
  if (!fromUid || !toUid || !cleanText) {
    throw new Error('Sender, recipient, and message text are required.');
  }
  const participants = [String(fromUid), String(toUid)].sort();
  const payload = {
    fromUid: String(fromUid),
    fromName: String(fromName || ''),
    toUid: String(toUid),
    participants,
    threadKey: participants.join('__'),
    text: cleanText,
    readBy: [String(fromUid)],
    createdAt: serverTimestamp()
  };
  const docRef = await addDoc(collection(db, 'portal_messages'), payload);
  return { id: docRef.id, ...payload };
}

/**
 * Subscribes to real-time messages for a specific conversation thread.
 */
export function subscribeThreadMessages(uidA, uidB, callback) {
  if (!uidA || !uidB) return () => {};
  const threadKey = [String(uidA), String(uidB)].sort().join('__');
  const q = query(
    collection(db, 'portal_messages'),
    where('threadKey', '==', threadKey),
    orderBy('createdAt', 'asc')
  );
  return onSnapshot(q, (snapshot) => {
    const messages = snapshot.docs.map((d) => ({
      id: d.id,
      ...d.data(),
      createdAt: d.data().createdAt?.toDate?.() || null
    }));
    callback(messages);
  });
}

/**
 * Marks a message as read by a specific UID.
 */
export async function markMessageRead(messageId, readerUid, currentReadBy = []) {
  if (!messageId || !readerUid || currentReadBy.includes(readerUid)) return;
  await updateDoc(doc(db, 'portal_messages', messageId), {
    readBy: [...currentReadBy, String(readerUid)]
  });
}

// ---------------------------------------------------------------------------
// 6. RA 5527 MTLE General Weighted Average (GWA) & Passing Rating Calculator
// ---------------------------------------------------------------------------
export const MTLE_BOARD_CLUSTERS = [
  { id: 'clinical_chemistry', name: 'Clinical Chemistry', weight: 0.20, isMajor: true },
  { id: 'microbiology_parasitology', name: 'Microbiology & Parasitology', weight: 0.20, isMajor: true },
  { id: 'hematology', name: 'Hematology', weight: 0.20, isMajor: true },
  { id: 'blood_banking_serology', name: 'Blood Banking & Serology', weight: 0.20, isMajor: true },
  { id: 'clinical_microscopy', name: 'Clinical Microscopy', weight: 0.10, isMajor: false },
  { id: 'htmle', name: 'Histopathologic Techniques, MT Laws & Ethics', weight: 0.10, isMajor: false }
];

/**
 * Computes the official PRC MTLE summary rating using each cluster's latest or best attempt.
 * Supports filtering reinforcement drills via `options.includeReinforcement` (default: true).
 *
 * Rules (RA 5527, Sec. 17, 19 & 21):
 * - GWA >= 75.00%
 * - No major subject rating below 50.00%
 * - Total relative weight of failed subjects (< 75%) must be < 60%
 * - GWA >= 70.00% (if not passed) qualifies for Medical Laboratory Technician (MLT)
 */
export function computeMtleSummary(attempts, options = {}) {
  const { mode = 'latest', includeReinforcement = true } = options;

  const filtered = (attempts || []).filter((a) => {
    if (!includeReinforcement && (a.isReinforcement ?? isReinforcementSubject(a.subjectId))) {
      return false;
    }
    return true;
  });

  // Group attempts by normalized boardCluster (assumes newest-first order from Firestore)
  const selectedByCluster = {};
  for (const attempt of filtered) {
    const clusterId = normalizeBoardCluster(attempt.boardCluster || attempt.boardGroup);
    if (!clusterId) continue;

    if (!selectedByCluster[clusterId]) {
      selectedByCluster[clusterId] = attempt;
    } else if (mode === 'best' && Number(attempt.percentage) > Number(selectedByCluster[clusterId].percentage)) {
      selectedByCluster[clusterId] = attempt;
    }
  }

  let weightedSum = 0;
  let completedWeight = 0;
  let failedWeight = 0;
  let hasMajorBelow50 = false;
  let completedClusters = 0;

  const breakdown = MTLE_BOARD_CLUSTERS.map((cluster) => {
    const record = selectedByCluster[cluster.id] || null;
    const rating = record ? Number(record.percentage) : null;

    if (rating !== null) {
      completedClusters += 1;
      completedWeight += cluster.weight;
      weightedSum += rating * cluster.weight;
      if (rating < 75) failedWeight += cluster.weight;
      if (cluster.isMajor && rating < 50) hasMajorBelow50 = true;
    }

    return {
      ...cluster,
      rating,
      weightedContribution: rating !== null ? Number((rating * cluster.weight).toFixed(2)) : null,
      sourceSubjectId: record ? record.subjectId : null,
      isReinforcementSource: record ? Boolean(record.isReinforcement ?? isReinforcementSubject(record.subjectId)) : false,
      status: rating === null ? 'Pending' : rating >= 75 ? 'Passed' : 'Failed'
    };
  });

  const gwa = Number(weightedSum.toFixed(2));
  const preliminaryGwa = completedWeight > 0 ? Number((weightedSum / completedWeight).toFixed(2)) : null;
  const passed =
    completedClusters === MTLE_BOARD_CLUSTERS.length &&
    gwa >= 75 &&
    !hasMajorBelow50 &&
    failedWeight < 0.60;

  const mltEligible = !passed && completedClusters === MTLE_BOARD_CLUSTERS.length && gwa >= 70;

  return {
    gwa,
    preliminaryGwa,
    mode,
    includeReinforcement,
    completedClusters,
    totalClusters: MTLE_BOARD_CLUSTERS.length,
    failedWeightPercent: Math.round(failedWeight * 100),
    hasMajorBelow50,
    verdict:
      completedClusters < MTLE_BOARD_CLUSTERS.length
        ? 'Incomplete'
        : passed
          ? 'PASSED (RMT)'
          : mltEligible
            ? 'ELIGIBLE FOR MLT (RA 5527 Sec. 21)'
            : 'FAILED',
    breakdown
  };
}