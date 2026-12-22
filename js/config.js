const DRIVE_UPLOAD_WEBHOOK_URL = "https://script.google.com/macros/s/AKfycbynS7C9dFnODH1ccMIfsAxrVLFTmkEANSMEUMFThYajlXi_0xuh3N1gEUBCpCAOqdc/exec";
const DRIVE_FETCH_PROXY_URL = "";
const DRIVE_API_KEY = "AIzaSyCVKSHZYNOdMU2fl79T-sIdxdgFFSFdzNQ";

const ISMusicConfig = {
  appVersion: "1.0.0",
  publicAppUrl: "https://staohcsis.github.io/ISMusic/",
  mobileLayoutQuery: "(max-width: 820px), (max-width: 1024px) and (orientation: portrait)",
  driveTimeoutMs: 25000,
  maxAudioUploadBytes: 100 * 1024 * 1024,
  maxFirestoreCoverLen: 700000,
  driveAccess: "public",
  driveFetchProxyUrl: ""
};

const firebaseConfig = {
  apiKey: "AIzaSyDkkv0PSGHfsQpf07-BOFQVrDRoMIhqVxs",
  authDomain: "ismusic-f248a.firebaseapp.com",
  projectId: "ismusic-f248a",
  storageBucket: "ismusic-f248a.firebasestorage.app",
  messagingSenderId: "859924073336",
  appId: "1:859924073336:web:0bdb99e20f1ecaf4e7d68d",
  measurementId: "G-RHB622FJV3"
};