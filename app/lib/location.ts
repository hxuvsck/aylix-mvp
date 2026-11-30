import * as Location from "expo-location";
import type { Fix } from "./types";

// Safety location checks (decision H11): asked when a Request starts, a guide goes online, in person and on SOS.
export async function getFix(timeoutMs = 10000): Promise<Fix | null> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (!perm.granted) return null;
  const pos = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
    new Promise<null>((res) => setTimeout(() => res(null), timeoutMs)),
  ]).catch(() => null);
  const p = pos ?? (await Location.getLastKnownPositionAsync().catch(() => null));
  if (!p) return null;
  let city: string | null = null;
  try {
    const [g] = await Location.reverseGeocodeAsync({ latitude: p.coords.latitude, longitude: p.coords.longitude });
    city = g?.city ?? g?.subregion ?? g?.region ?? null;
  } catch {}
  return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? null, city };
}

export const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
