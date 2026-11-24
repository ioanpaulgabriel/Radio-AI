import { RadioStationConfig } from "../types";

const DB_NAME = "radio_gemini_db";
const STORE_NAME = "user_shows";
const STATIONS_STORE = "radio_stations";
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

function getDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => {
      console.error("IndexedDB failed to open:", request.error);
      reject(request.error);
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "title" });
      }
      if (!db.objectStoreNames.contains(STATIONS_STORE)) {
        db.createObjectStore(STATIONS_STORE, { keyPath: "id" });
      }
    };
  });

  return dbPromise;
}

export async function saveUserShow(show: any): Promise<void> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.put(show);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.error("IndexedDB saveUserShow failed:", err);
  }
}

export async function getUserShows(): Promise<any[]> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        const shows = request.result || [];
        shows.sort((a, b) => {
          const dateA = new Date(a.date || 0).getTime();
          const dateB = new Date(b.date || 0).getTime();
          return dateB - dateA;
        });
        resolve(shows);
      };
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.error("IndexedDB getUserShows failed:", err);
    return [];
  }
}

export async function deleteUserShow(title: string): Promise<void> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.delete(title);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.error("IndexedDB deleteUserShow failed:", err);
  }
}

export async function saveStationPreset(station: RadioStationConfig): Promise<void> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STATIONS_STORE, "readwrite");
      const req = tx.objectStore(STATIONS_STORE).put(station);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.error("IndexedDB saveStationPreset failed:", err);
  }
}

export async function getStationPresets(): Promise<RadioStationConfig[]> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STATIONS_STORE, "readonly");
      const req = tx.objectStore(STATIONS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as RadioStationConfig[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.error("IndexedDB getStationPresets failed:", err);
    return [];
  }
}

export async function deleteStationPreset(id: string): Promise<void> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STATIONS_STORE, "readwrite");
      const req = tx.objectStore(STATIONS_STORE).delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.error("IndexedDB deleteStationPreset failed:", err);
  }
}
