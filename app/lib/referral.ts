import AsyncStorage from "@react-native-async-storage/async-storage";
import { Share } from "react-native";
import { api } from "./app";

const KEY = "aylix-ref";
export const inviteLink = (code: string) => `https://aylix.io/r/${code}`;

export async function savePendingReferral(code: string) {
  const c = code.trim().toUpperCase();
  if (c) await AsyncStorage.setItem(KEY, c);
}

// After sign-in: claim a code from a link or typed at sign-up. New accounts only; the server checks.
export async function claimPendingReferral() {
  const c = await AsyncStorage.getItem(KEY);
  if (!c) return;
  await api.claimReferral(c).catch(() => false);
  await AsyncStorage.removeItem(KEY);
}

export function shareInvite(code: string, message: string) {
  return Share.share({ message: `${message} ${inviteLink(code)}` });
}
