import { Stack } from "expo-router";
import { useEffect } from "react";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider, useApp } from "@/lib/app";
import { listenForTaps, registerPush } from "@/lib/push";
import { c } from "@/lib/theme";

// Registers this device for push once someone is signed in, and opens the Request when a notification is tapped.
function PushBridge() {
  const { me } = useApp();
  useEffect(() => listenForTaps(), []);
  useEffect(() => { if (me) registerPush().catch(() => {}); }, [me?.id]);
  return null;
}

function Nav() {
  const { t } = useApp();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: c.surface },
        headerTintColor: c.navy,
        headerTitleStyle: { fontWeight: "600", color: c.text },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: c.page },
        headerBackTitle: t("common.back"),
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="welcome" options={{ headerShown: false }} />
      <Stack.Screen name="sign-in" options={{ title: "" }} />
      <Stack.Screen name="verify" options={{ title: "" }} />
      <Stack.Screen name="(traveler)" options={{ headerShown: false }} />
      <Stack.Screen name="(operator)" options={{ headerShown: false }} />
      <Stack.Screen name="request/new" options={{ title: t("new.title") }} />
      <Stack.Screen name="request/[id]/index" options={{ title: "" }} />
      <Stack.Screen name="request/[id]/close" options={{ title: t("close.title"), presentation: "modal" }} />
      <Stack.Screen name="request/[id]/rate" options={{ title: "", presentation: "modal" }} />
      <Stack.Screen name="admin" options={{ title: t("admin.title") }} />
      <Stack.Screen name="sos/[id]" options={{ title: "SOS" }} />
      <Stack.Screen name="contacts" options={{ title: t("contacts.title") }} />
      <Stack.Screen name="r/[code]" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="dark" />
        <PushBridge />
        <Nav />
      </AppProvider>
    </SafeAreaProvider>
  );
}
