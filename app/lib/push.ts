import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { Platform } from "react-native";
import { api } from "./app";

// Show banners while the app is open too; the chat itself refreshes in real time.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let current: string | null = null;

// Called once someone is signed in. Asks for permission in context, never on first launch.
export async function registerPush() {
  if (Platform.OS === "web" || !Device.isDevice) return;
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("requests", {
      name: "Requests and messages",
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== "granted") return;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return; // set by `eas init`; without it Expo can't issue a token
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  current = data;
  await api.savePushToken(data, Platform.OS);
}

export async function unregisterPush() {
  if (current) await api.removePushToken(current).catch(() => {});
  current = null;
}

// Tapping a notification opens its Request.
export function listenForTaps() {
  if (Platform.OS === "web") return () => {};
  const open = (r: Notifications.NotificationResponse | null) => {
    const d = r?.notification.request.content.data;
    if (typeof d?.sosId === "string") router.push(`/sos/${d.sosId}`);
    else if (typeof d?.requestId === "string") router.push(`/request/${d.requestId}`);
  };
  Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
}
